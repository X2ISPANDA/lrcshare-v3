/**
 * POST /api/admin/comments { action:'list'|'hide'|'restore'|'purge'|'delete', ... }
 * 使用现有 Supabase 管理员 Bearer Token，普通 Better Auth 账号无权调用。
 */
import { assertSupabaseAdmin } from './admin-auth-users.mjs'
import { attachProfiles, normalizeCommentError, normalizeThreadPath, parseUuid, rest } from './_lib/comments-store.mjs'
import { handleUserError, json, readJsonBody, userHandler } from './_lib/user-http.mjs'

/** 前端分页需要一次取够数据，上限放宽到 500；批量操作单次最多 200 条。 */
const LIST_LIMIT_MAX = 500
const BATCH_IDS_MAX = 200

/** PostgREST 的 ilike 用 * 作通配，只保留中英文、数字、空格与少量安全符号。 */
function sanitizeKeyword(value) {
  return String(value || '').replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().slice(0, 50)
}

function parseTime(value, label) {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    const error = new Error(`${label}无效`)
    error.status = 400
    throw error
  }
  return date.toISOString()
}

export default userHandler(async request => {
  if (request.method !== 'POST') return json({ success: false, error: 'Method not allowed' }, 405)
  try {
    if (!await assertSupabaseAdmin(request)) {
      return json({ success: false, code: 'FORBIDDEN', error: '需要管理员权限' }, 403)
    }
    const body = await readJsonBody(request, 32 * 1024)
    const action = String(body.action || 'list')

    if (action === 'list') {
      const limit = Math.min(LIST_LIMIT_MAX, Math.max(1, Number(body.limit) || 50))
      const status = ['visible', 'deleted', 'hidden'].includes(body.status) ? body.status : null
      const query = {
        select: 'id,thread_path,parent_id,root_id,author_account_id,reply_to_account_id,content,status,like_count,reply_count,created_at,deleted_at,hidden_at',
        order: 'created_at.desc',
        limit,
      }
      if (status) query.status = `eq.${status}`
      if (body.path) query.thread_path = `eq.${normalizeThreadPath(body.path)}`

      const keyword = sanitizeKeyword(body.keyword)
      if (keyword) query.content = `ilike.*${keyword}*`

      // 时间范围与游标都作用于 created_at，统一放进 and 组，避免同一列多个运算符互相覆盖。
      const ranges = []
      const from = parseTime(body.from, '开始时间')
      const to = parseTime(body.to, '结束时间')
      if (from) ranges.push(['created_at', `gte.${from}`])
      if (to) ranges.push(['created_at', `lte.${to}`])
      if (body.cursor) {
        const cursor = parseTime(body.cursor, '分页游标')
        if (cursor) ranges.push(['created_at', `lt.${cursor}`])
      }
      if (ranges.length === 1) {
        query[ranges[0][0]] = ranges[0][1]
      } else if (ranges.length > 1) {
        query.and = `(${ranges.map(([column, operator]) => `${column}.${operator}`).join(',')})`
      }

      const result = await rest('comments', { query })
      return json({ success: true, data: { items: await attachProfiles(result.data || []) } })
    }

    const moderateAction = { hide: 'hide', restore: 'restore', purge: 'purge', delete: 'delete' }[action]
    if (!moderateAction) return json({ success: false, error: '不支持的管理操作' }, 400)

    // 兼容单条 commentId 与批量 commentIds；逐条执行并汇总失败项，避免一条失败中断整批。
    const rawIds = Array.isArray(body.commentIds) ? body.commentIds : (body.commentId ? [body.commentId] : [])
    if (!rawIds.length) return json({ success: false, error: '评论 ID 无效' }, 400)
    const ids = rawIds.slice(0, BATCH_IDS_MAX).map(id => parseUuid(id, '评论 ID'))

    let succeeded = 0
    const failed = []
    for (const id of ids) {
      try {
        await rest('rpc/comment_moderate', {
          method: 'POST',
          body: {
            p_comment_id: id,
            p_action: moderateAction,
            p_account_id: null,
            p_is_admin: true,
          },
        })
        succeeded += 1
      } catch (error) {
        failed.push({ id, error: normalizeCommentError(error)?.message || '处理失败' })
      }
    }
    return json({ success: true, data: { succeeded, failed } })
  } catch (error) {
    return handleUserError(normalizeCommentError(error), '评论管理服务暂时不可用')
  }
})
