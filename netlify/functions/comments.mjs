/**
 * GET  /api/comments?path=/song/id&cursor=ISO&limit=20&rootId=uuid
 * POST /api/comments { action:'create'|'delete'|'like', ... }
 *
 * 游客可读；发表/回复/点赞/自删需 Better Auth 登录且邮箱已验证。
 */
import { sendCommentReplyNotification } from './_lib/comment-notify.mjs'
import {
  attachProfiles,
  cleanCommentContent,
  enforceCommentRateLimit,
  normalizeCommentError,
  normalizeThreadPath,
  parseUuid,
  rest,
} from './_lib/comments-store.mjs'
import {
  assertSameOrigin,
  handleUserError,
  json,
  readJsonBody,
  requireVerifiedUser,
  userHandler,
} from './_lib/user-http.mjs'

const ROOT_PAGE_MAX = 30
const REPLY_PAGE_MAX = 100

async function readComments(request) {
  const url = new URL(request.url)
  const threadPath = normalizeThreadPath(url.searchParams.get('path'))
  const rootId = url.searchParams.get('rootId')
  const limit = Math.min(ROOT_PAGE_MAX, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '20', 10) || 20))
  const cursor = url.searchParams.get('cursor')
  const session = await requireVerifiedUser(request, { requireEmail: false }).catch(error => {
    if (error?.status === 401) return null
    throw error
  })
  const viewerId = session?.user?.id || null

  if (rootId) {
    const id = parseUuid(rootId, '主评论 ID')
    const result = await rest('comments', {
      query: {
        select: 'id,thread_path,parent_id,root_id,author_account_id,reply_to_account_id,content,status,like_count,reply_count,created_at,deleted_at',
        or: `(root_id.eq.${id},id.eq.${id})`,
        status: 'in.(visible,deleted)',
        order: 'created_at.asc',
        limit: REPLY_PAGE_MAX,
      },
    })
    const rows = (result.data || []).filter(row => row.thread_path === threadPath)
    return json({ success: true, data: { items: await attachProfiles(rows, viewerId), rootId: id } })
  }

  const query = {
    select: 'id,thread_path,parent_id,root_id,author_account_id,reply_to_account_id,content,status,like_count,reply_count,created_at,deleted_at',
    thread_path: `eq.${threadPath}`,
    parent_id: 'is.null',
    // 已删除的主评论只在仍有子回复时保留占位（子回复依赖 root_id 挂载，父行不能消失）；
    // 没有子回复的已删除主评论不再返回，避免删除后残留“该评论已删除”。
    or: '(status.eq.visible,and(status.eq.deleted,reply_count.gt.0))',
    order: 'created_at.desc',
    limit: limit + 1,
  }
  if (cursor) {
    const date = new Date(cursor)
    if (Number.isNaN(date.getTime())) {
      return json({ success: false, error: '分页游标无效' }, 400)
    }
    query.created_at = `lt.${date.toISOString()}`
  }
  const result = await rest('comments', { query })
  const rows = result.data || []
  const hasMore = rows.length > limit
  const pageRows = rows.slice(0, limit)
  const nextCursor = hasMore ? pageRows[pageRows.length - 1]?.created_at || null : null
  return json({
    success: true,
    data: {
      items: await attachProfiles(pageRows, viewerId),
      hasMore,
      nextCursor,
    },
  })
}

async function writeComment(request) {
  assertSameOrigin(request)
  const session = await requireVerifiedUser(request, { emailMessage: '请先验证邮箱后再评论' })
  const accountId = session.user.id
  const body = await readJsonBody(request, 32 * 1024)
  const action = String(body.action || '')

  if (action === 'create') {
    const threadPath = normalizeThreadPath(body.path)
    const content = cleanCommentContent(body.content)
    const parentId = body.parentId ? parseUuid(body.parentId, '父评论 ID') : null
    await enforceCommentRateLimit(request, accountId, 'create')
    const result = await rest('rpc/comment_create', {
      method: 'POST',
      body: {
        p_thread_path: threadPath,
        p_account_id: accountId,
        p_content: content,
        p_parent_id: parentId,
      },
    })
    const row = Array.isArray(result.data) ? result.data[0] : result.data
    const [comment] = await attachProfiles([row], accountId)
    // 异步旁路但在函数返回前等待，避免 Serverless 冻结后台任务；内部已捕获所有邮件错误。
    if (row.parent_id) {
      await sendCommentReplyNotification({ replyRow: row, replierName: comment.author?.name })
    }
    return json({ success: true, data: { comment } }, 201)
  }

  if (action === 'like') {
    const commentId = parseUuid(body.commentId, '评论 ID')
    const liked = !!body.liked
    if (typeof body.liked !== 'boolean') {
      return json({ success: false, error: '点赞状态无效' }, 400)
    }
    await enforceCommentRateLimit(request, accountId, 'like')
    const result = await rest('rpc/comment_toggle_like', {
      method: 'POST',
      body: { p_comment_id: commentId, p_account_id: accountId, p_liked: liked },
    })
    return json({ success: true, data: result.data })
  }

  if (action === 'delete') {
    const commentId = parseUuid(body.commentId, '评论 ID')
    await rest('rpc/comment_moderate', {
      method: 'POST',
      body: {
        p_comment_id: commentId,
        p_action: 'delete',
        p_account_id: accountId,
        p_is_admin: false,
      },
    })
    return json({ success: true })
  }

  return json({ success: false, error: '不支持的评论操作' }, 400)
}

export default userHandler(async request => {
  try {
    if (request.method === 'GET') return await readComments(request)
    if (request.method === 'POST') return await writeComment(request)
    return json({ success: false, error: 'Method not allowed' }, 405)
  } catch (error) {
    return handleUserError(normalizeCommentError(error), '评论服务暂时不可用')
  }
})
