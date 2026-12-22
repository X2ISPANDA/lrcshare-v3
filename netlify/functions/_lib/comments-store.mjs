/**
 * 评论数据访问与作者资料组装。
 * Supabase 只存账号 ID；Better Auth 是昵称/头像的唯一来源。
 */
import { getAuthPool } from './auth-db.mjs'
import { supabaseRest } from './supabase-rest.mjs'

const PROFILE_CACHE_TTL_MS = 60_000
const profileCache = new Map()
const PROFILE_CACHE_MAX = 2000
let qqColumnCheck = null

async function qqNumberExpression() {
  if (!qqColumnCheck) {
    qqColumnCheck = getAuthPool().query(
      `SELECT 1
         FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name = 'auth_user'
          AND column_name = 'qq_number'
        LIMIT 1`,
    ).then(result => result.rowCount > 0).catch(() => false)
  }
  return (await qqColumnCheck) ? 'qq_number' : 'NULL::text'
}

export function normalizeThreadPath(value) {
  let path = String(value || '').trim()
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) {
    const error = new Error('评论页面路径无效')
    error.status = 400
    throw error
  }
  if (path.includes('://') || path.includes('\n') || path.includes('\r')) {
    const error = new Error('评论页面路径无效')
    error.status = 400
    throw error
  }
  // query/hash 不参与评论分区；同一歌曲的 ?tab=lyric 仍是同一评论区。
  path = path.split(/[?#]/, 1)[0]
  path = path.replace(/\/{2,}/g, '/')
  if (path.length > 500) {
    const error = new Error('评论页面路径过长')
    error.status = 400
    throw error
  }
  return path
}

export function invalidatePublicProfiles(ids) {
  for (const id of ids) profileCache.delete(id)
}

export async function getPublicProfiles(ids) {
  const unique = [...new Set(ids.filter(id => typeof id === 'string' && id))].slice(0, 500)
  const now = Date.now()
  const result = {}
  const missing = []
  for (const id of unique) {
    const cached = profileCache.get(id)
    if (cached && cached.expiresAt > now) result[id] = cached.value
    else missing.push(id)
  }
  if (missing.length) {
    const qqColumn = await qqNumberExpression()
    const db = await getAuthPool().query(
      `SELECT id, name, email, image, ${qqColumn} AS qq_number
         FROM auth_user
        WHERE id = ANY($1::text[])`,
      [missing],
    )
    for (const row of db.rows) {
      // 数字 QQ 邮箱可直接使用 QQ 头像；Foxmail 别名不做不可靠推断。
      // 邮箱只在服务端用于生成公开头像 URL，不进入接口响应或缓存。
      const qq = row.qq_number || String(row.email || '').trim().toLowerCase().match(/^(\d{5,12})@qq\.com$/)?.[1]
      const candidate = row.image || (qq ? `https://q1.qlogo.cn/g?b=qq&nk=${qq}&s=100` : null)
      const image = typeof candidate === 'string' && /^https:\/\//i.test(candidate) ? candidate : null
      const value = {
        id: row.id,
        name: String(row.name || '用户').slice(0, 100),
        image,
      }
      result[row.id] = value
      if (profileCache.size >= PROFILE_CACHE_MAX) {
        const oldestKey = profileCache.keys().next().value
        if (oldestKey) profileCache.delete(oldestKey)
      }
      profileCache.set(row.id, { value, expiresAt: now + PROFILE_CACHE_TTL_MS })
    }
    // 账号已删除时给稳定占位，不把邮箱等私有字段带到公开响应。
    for (const id of missing) {
      if (!result[id]) result[id] = { id, name: '已注销用户', image: null }
    }
  }
  return result
}

export function parseUuid(value, field = '评论 ID') {
  const id = String(value || '')
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    const error = new Error(`${field}无效`)
    error.status = 400
    throw error
  }
  return id
}

export function cleanCommentContent(value) {
  const content = typeof value === 'string' ? value.trim() : ''
  if (!content || content.length > 2000) {
    const error = new Error('评论内容需为 1–2000 字')
    error.status = 400
    throw error
  }
  // 统一换行，保留用户输入；前端只以 textContent/插值渲染。
  return content.replace(/\r\n?/g, '\n')
}

export async function rest(path, options = {}) {
  return supabaseRest(path, options)
}

/** 将数据库函数中可预期的中文校验异常映射为合适的 HTTP 状态。 */
export function normalizeCommentError(error) {
  const message = String(error?.message || '')
  // PostgREST 会把 RPC 异常统一标成 400；已知权限/不存在语义必须优先覆盖。
  if (message.includes('只能删除自己的评论') || message.includes('需要管理员权限')) {
    error.status = 403
    error.code = 'FORBIDDEN'
    return error
  }
  if (message.includes('评论不存在')) {
    error.status = 404
    return error
  }
  if (Number.isInteger(error?.status)) return error
  if (
    message.includes('评论')
    || message.includes('回复')
    || message.includes('页面路径')
    || message.includes('点赞账号')
  ) {
    error.status = 400
  }
  return error
}

export async function getLikedCommentIds(accountId, commentIds) {
  if (!accountId || !commentIds.length) return new Set()
  const result = await supabaseRest('comment_likes', {
    query: {
      select: 'comment_id',
      account_id: `eq.${accountId}`,
      comment_id: `in.(${commentIds.join(',')})`,
    },
  })
  return new Set((result.data || []).map(row => row.comment_id))
}

export async function attachProfiles(rows, viewerAccountId = null) {
  if (!rows.length) return []
  const ids = rows.flatMap(row => [row.author_account_id, row.reply_to_account_id])
  const [profiles, liked] = await Promise.all([
    getPublicProfiles(ids),
    getLikedCommentIds(viewerAccountId, rows.map(row => row.id)),
  ])
  return rows.map(row => ({
    id: row.id,
    thread_path: row.thread_path,
    parent_id: row.parent_id,
    root_id: row.root_id,
    author: profiles[row.author_account_id] || null,
    reply_to: row.reply_to_account_id ? profiles[row.reply_to_account_id] || null : null,
    content: row.status === 'deleted' ? '' : row.content,
    status: row.status,
    like_count: row.like_count || 0,
    reply_count: row.reply_count || 0,
    liked: liked.has(row.id),
    can_delete: !!viewerAccountId && row.author_account_id === viewerAccountId && row.status === 'visible',
    created_at: row.created_at,
    deleted_at: row.deleted_at || null,
  }))
}

/** 持久化账号/IP 频率限制；失败时 fail-closed，避免数据库异常时绕过限制。 */
export async function enforceCommentRateLimit(request, accountId, action) {
  const ip = String(request.headers.get('x-nf-client-connection-ip')
    || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || 'unknown').slice(0, 128)
  const key = `comment:${action}:${accountId}:${ip}`
  const windows = {
    create: { windowMs: 60_000, max: 10 },
    like: { windowMs: 60_000, max: 60 },
  }
  const rule = windows[action] || windows.create
  const now = Date.now()
  const result = await getAuthPool().query(
    `INSERT INTO auth_rate_limit (id, key, count, "lastRequest")
     VALUES ($1, $2, 1, $3)
     ON CONFLICT (key) DO UPDATE
       SET count = CASE
             WHEN auth_rate_limit."lastRequest" <= $4 THEN 1
             ELSE auth_rate_limit.count + 1
           END,
           "lastRequest" = $3
     RETURNING count`,
    [crypto.randomUUID(), key, now, now - rule.windowMs],
  )
  if ((result.rows[0]?.count || 0) > rule.max) {
    const error = new Error('操作过于频繁，请稍后再试')
    error.status = 429
    error.code = 'COMMENT_RATE_LIMITED'
    throw error
  }
}
