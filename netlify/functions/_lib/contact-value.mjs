/**
 * 联系方式（identity.auth_user.contact_value）校验与键白名单。
 * 前台资料页（account-profile）与后台审核回写（admin-accounts）共用同一套规则，
 * 避免两处校验口径漂移。
 */

export const CONTACT_KEYS = new Set([
  'qq', 'wechat', 'email', 'bilibili', 'github', 'blog', 'douyin', 'weibo',
  'twitter', 'xiaohongshu', 'netease', 'homepage', 'phone', 'mobile',
])

/** 需要校验为完整 http(s) 链接的键 */
const URL_KEYS = [
  'github', 'blog', 'bilibili', 'douyin', 'weibo', 'twitter', 'xiaohongshu', 'netease', 'homepage',
]

export function validateContact(value) {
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
    if (URL_KEYS.includes(key)) {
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
