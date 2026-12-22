/**
 * GET  /api/account/profile：当前账号资料（含私有邮箱/联系方式）
 * PUT  /api/account/profile：修改昵称、QQ 头像、简介、联系方式及公开开关
 *
 * 不接受 account_id、emailVerified、tags、is_owner、show_in_contributors、
 * status、contributor_legacy_id 等管理/认证字段。
 */
import { getAuthPool } from './_lib/auth-db.mjs'
import { invalidatePublicProfiles } from './_lib/comments-store.mjs'
import {
  assertSameOrigin,
  handleUserError,
  json,
  readJsonBody,
  requireVerifiedUser,
} from './_lib/user-http.mjs'

const CONTACT_KEYS = new Set([
  'qq', 'wechat', 'email', 'bilibili', 'github', 'blog', 'douyin', 'weibo',
  'twitter', 'xiaohongshu', 'netease', 'homepage', 'phone', 'mobile',
])

function validateContact(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    const error = new Error('联系方式格式无效')
    error.status = 400
    throw error
  }
  const entries = Object.entries(value)
  if (entries.length > 20) {
    const error = new Error('联系方式过多')
    error.status = 400
    throw error
  }
  const result = {}
  for (const [key, raw] of entries) {
    if (!CONTACT_KEYS.has(key)) {
      const error = new Error(`不支持的联系方式：${key}`)
      error.status = 400
      throw error
    }
    if (typeof raw !== 'string') {
      const error = new Error('联系方式内容必须是文本')
      error.status = 400
      throw error
    }
    const text = raw.trim()
    if (!text) continue
    if (text.length > 500) {
      const error = new Error('单项联系方式过长')
      error.status = 400
      throw error
    }
    if (['github', 'blog', 'bilibili', 'douyin', 'weibo', 'twitter', 'xiaohongshu', 'netease', 'homepage'].includes(key)) {
      let url
      try { url = new URL(text) } catch { url = null }
      if (!url || !['http:', 'https:'].includes(url.protocol)) {
        const error = new Error(`${key} 请填写完整 http(s) 主页链接`)
        error.status = 400
        throw error
      }
    }
    result[key] = text
  }
  return result
}

function publicProfile(row, includePrivate = false) {
  const qq = row.qq_number || (!row.image ? String(row.email || '').match(/^(\d{5,12})@qq\.com$/i)?.[1] : null)
  const qqAvatar = qq ? `https://q1.qlogo.cn/g?b=qq&nk=${encodeURIComponent(qq)}&s=100` : null
  return {
    id: row.id,
    name: row.name,
    image: row.image || qqAvatar,
    bio: row.bio || '',
    public_bio: row.public_bio !== false,
    contact_value: includePrivate ? (row.contact_value || {}) : (row.public_contact ? (row.contact_value || {}) : {}),
    public_contact: !!row.public_contact,
    qq_number: includePrivate ? (row.qq_number || '') : undefined,
    tags: row.tags || [],
    is_owner: !!row.is_owner,
    show_in_contributors: !!row.show_in_contributors,
    notify_comment_reply: row.notify_comment_reply !== false,
    contributor_legacy_id: includePrivate ? (row.contributor_legacy_id || null) : undefined,
    status: row.status,
    email_verified: !!row.emailVerified,
    ...(includePrivate ? { email: row.email } : {}),
  }
}

async function loadUser(accountId) {
  const result = await getAuthPool().query(
    `SELECT id, name, email, "emailVerified", image, bio, public_bio,
            contact_value, public_contact, qq_number, tags, is_owner,
            show_in_contributors, notify_comment_reply, contributor_legacy_id, status
       FROM auth_user
      WHERE id = $1`,
    [accountId],
  )
  return result.rows[0] || null
}

export default async request => {
  try {
    if (request.method !== 'GET' && request.method !== 'PUT') {
      return json({ success: false, error: 'Method not allowed' }, 405)
    }
    if (request.method === 'PUT') assertSameOrigin(request)
    // 资料读取允许未验证邮箱；修改必须已验证，避免未激活/未验证账号改公开内容。
    const session = await requireVerifiedUser(request, {
      requireEmail: request.method === 'PUT',
      emailMessage: '请先验证邮箱后再修改资料',
    })
    const accountId = session.user.id

    if (request.method === 'GET') {
      const row = await loadUser(accountId)
      if (!row) return json({ success: false, error: '账号不存在' }, 404)
      return json({ success: true, data: publicProfile(row, true) })
    }

    const body = await readJsonBody(request, 64 * 1024)
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name || name.length > 100) {
      return json({ success: false, error: '昵称需为 1–100 个字符' }, 400)
    }
    const bio = typeof body.bio === 'string' ? body.bio.trim() : ''
    if (bio.length > 5000) return json({ success: false, error: '简介不能超过 5000 字' }, 400)
    const qqNumber = typeof body.qq_number === 'string' ? body.qq_number.trim() : ''
    if (qqNumber && !/^\d{5,12}$/.test(qqNumber)) {
      return json({ success: false, error: 'QQ 号需为 5–12 位数字，或留空使用默认头像' }, 400)
    }
    const publicBio = body.public_bio !== false
    const publicContact = body.public_contact === true
    if (body.notify_comment_reply !== undefined && typeof body.notify_comment_reply !== 'boolean') {
      return json({ success: false, error: '通知设置无效' }, 400)
    }
    const contacts = validateContact(body.contact_value)

    const result = await getAuthPool().query(
      `UPDATE auth_user
          SET name = $2,
              bio = $3,
              public_bio = $4,
              contact_value = $5::jsonb,
              public_contact = $6,
              qq_number = $7,
              notify_comment_reply = COALESCE($8, notify_comment_reply),
              "updatedAt" = now()
        WHERE id = $1
        RETURNING id, name, email, "emailVerified", image, bio, public_bio,
                  contact_value, public_contact, qq_number, tags, is_owner,
                  show_in_contributors, notify_comment_reply, contributor_legacy_id, status`,
      [accountId, name, bio, publicBio, JSON.stringify(contacts), publicContact, qqNumber || null,
        typeof body.notify_comment_reply === 'boolean' ? body.notify_comment_reply : null],
    )
    if (!result.rowCount) return json({ success: false, error: '账号不存在' }, 404)
    invalidatePublicProfiles([accountId])
    return json({ success: true, data: publicProfile(result.rows[0], true) })
  } catch (error) {
    return handleUserError(error, '账号资料服务暂时不可用')
  }
}
