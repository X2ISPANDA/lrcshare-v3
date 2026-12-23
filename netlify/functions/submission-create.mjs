/**
 * POST /api/submissions/create
 * body: { kind: 'lyric' | 'music_share', payload: {...} }
 */
import { randomUUID } from 'node:crypto'
import { supabaseRest } from './_lib/supabase-rest.mjs'
import { buildLyricSubmission, buildMusicShareSubmission } from './_lib/submission-payload.mjs'
import {
  assertSameOrigin,
  handleUserError,
  json,
  readJsonBody,
  requireVerifiedUser,
  userHandler,
} from './_lib/user-http.mjs'

async function assertBatchOwner(batchId, accountId) {
  if (!batchId) return
  const result = await supabaseRest('submissions', {
    query: {
      select: 'submitter_account_id',
      batch_id: `eq.${batchId}`,
      limit: 1,
    },
  })
  const existing = Array.isArray(result.data) ? result.data[0] : null
  if (existing?.submitter_account_id && existing.submitter_account_id !== accountId) {
    const error = new Error('该批次已被其他账号使用')
    error.status = 403
    throw error
  }
}

export default userHandler(async request => {
  if (request.method !== 'POST') return json({ success: false, error: 'Method not allowed' }, 405)
  try {
    assertSameOrigin(request)
    const session = await requireVerifiedUser(request)
    const body = await readJsonBody(request, 2 * 1024 * 1024)
    const kind = body.kind
    const input = body.payload
    const requestId = randomUUID()

    if (kind === 'lyric') {
      const row = buildLyricSubmission(input, session.user.id)
      await assertBatchOwner(row.batch_id, session.user.id)
      await supabaseRest('submissions', {
        method: 'POST',
        body: row,
        prefer: 'return=minimal',
      })
      return json({ success: true, id: row.id, requestId }, 201)
    }

    if (kind === 'music_share') {
      const row = buildMusicShareSubmission(input, session.user.id)
      await supabaseRest('music_shares', {
        method: 'POST',
        body: row,
        prefer: 'return=minimal',
      })
      return json({ success: true, id: row.id, requestId }, 201)
    }

    return json({ success: false, error: '未知投稿类型' }, 400)
  } catch (error) {
    return handleUserError(error, '投稿提交失败，请稍后重试')
  }
})
