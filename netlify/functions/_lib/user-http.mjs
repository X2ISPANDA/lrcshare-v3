/** 用户业务函数共用的请求解析、Origin 校验和会话守卫。 */
import { getAuthSession } from './auth.mjs'

export function json(data, status = 200, extraHeaders = {}) {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store', ...extraHeaders },
  })
}

export function trustedOrigins() {
  return (process.env.AUTH_TRUSTED_ORIGINS || '')
    .split(',')
    .map(v => v.trim().replace(/\/+$/, ''))
    .filter(Boolean)
    .concat(process.env.AUTH_APP_ORIGIN || process.env.URL || [])
    .filter(Boolean)
    .map(v => v.replace(/\/+$/, ''))
}

export function assertSameOrigin(request) {
  const origin = request.headers.get('origin')
  if (!origin) return // 非浏览器客户端由 Cookie / SameSite 与会话校验保护
  if (!trustedOrigins().includes(origin.replace(/\/+$/, ''))) {
    const error = new Error('请求来源不受信任')
    error.status = 403
    throw error
  }
}

export async function readJsonBody(request, maxBytes = 2 * 1024 * 1024) {
  const contentType = request.headers.get('content-type') || ''
  if (!contentType.toLowerCase().includes('application/json')) {
    const error = new Error('请使用 application/json 提交')
    error.status = 415
    throw error
  }
  const length = Number(request.headers.get('content-length') || 0)
  if (length > maxBytes) {
    const error = new Error('请求内容过大')
    error.status = 413
    throw error
  }
  const text = await request.text()
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    const error = new Error('请求内容过大')
    error.status = 413
    throw error
  }
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    const error = new Error('请求 JSON 格式错误')
    error.status = 400
    throw error
  }
}

export async function requireVerifiedUser(request, {
  requireEmail = true,
  emailMessage = '请先验证邮箱后再投稿',
} = {}) {
  const session = await getAuthSession(request)
  if (!session?.user?.id) {
    const error = new Error('请先登录')
    error.status = 401
    error.code = 'UNAUTHORIZED'
    throw error
  }
  if (requireEmail && !session.user.emailVerified) {
    const error = new Error(emailMessage)
    error.status = 403
    error.code = 'EMAIL_NOT_VERIFIED'
    throw error
  }
  return session
}

export function handleUserError(error, fallback = '请求失败，请稍后重试') {
  const status = Number(error?.status) || (error?.code === 'EMAIL_NOT_VERIFIED' ? 403 : 500)
  if (status >= 500) console.error('[user-api]', error?.message || 'unknown')
  return json({
    success: false,
    code: error?.code || (status === 401 ? 'UNAUTHORIZED' : status === 403 ? 'FORBIDDEN' : 'BAD_REQUEST'),
    error: status >= 500 ? fallback : (error?.message || fallback),
  }, status)
}

/** 只允许站内路径作为登录后的回跳，防止开放重定向。 */
export function safeRedirectPath(value, fallback = '/account/submissions') {
  const raw = String(value || '')
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return fallback
  try {
    const url = new URL(raw, 'https://lrcshare.local')
    if (url.origin !== 'https://lrcshare.local') return fallback
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return fallback
  }
}

/** CORS 预检：better-call 不处理 OPTIONS，由函数层自行应答；白名单复用 trustedOrigins()。 */
export function preflight(request) {
  const origin = (request.headers.get('origin') || '').replace(/\/+$/, '')
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': request.headers.get('access-control-request-headers') || 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
  if (origin && trustedOrigins().includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin
    headers['Access-Control-Allow-Credentials'] = 'true'
  }
  return new Response(null, { status: 204, headers })
}

/** 用户侧函数统一包装：先应答 OPTIONS 预检，再为受信来源的响应补凭证 CORS 头。 */
export function userHandler(handler) {
  return async request => {
    if (request.method === 'OPTIONS') return preflight(request)
    const response = await handler(request)
    const origin = (request.headers.get('origin') || '').replace(/\/+$/, '')
    if (origin && trustedOrigins().includes(origin)) {
      response.headers.set('Access-Control-Allow-Origin', origin)
      response.headers.set('Access-Control-Allow-Credentials', 'true')
      const vary = response.headers.get('Vary') || ''
      if (!/(^|,)\s*Origin\s*(,|$)/i.test(vary)) {
        response.headers.set('Vary', vary ? `${vary}, Origin` : 'Origin')
      }
    }
    return response
  }
}
