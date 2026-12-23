/**
 * /api/auth/* → Better Auth
 * netlify.toml 将 /api/auth/* 重写到本函数。
 */
import { getAuth } from './_lib/auth.mjs'
import { NICKNAME_TAKEN_MESSAGE, NICKNAME_UNIQUE_INDEX } from './_lib/nickname-policy.mjs'
import { userHandler } from './_lib/user-http.mjs'

export default userHandler(async request => {
  try {
    return await getAuth().handler(request)
  } catch (error) {
    // 注册昵称并发兜底：查重通过后另一请求抢先写入，唯一索引冲突归因为昵称占用。
    if (error?.code === '23505' && error?.constraint === NICKNAME_UNIQUE_INDEX) {
      return Response.json(
        { code: 'NICKNAME_TAKEN', message: NICKNAME_TAKEN_MESSAGE },
        { status: 409, headers: { 'Cache-Control': 'no-store' } },
      )
    }
    if (error?.code === 'AUTH_EMAIL_RATE_LIMITED') {
      return Response.json(
        { code: 'EMAIL_RATE_LIMITED', message: error.message },
        { status: 429, headers: { 'Cache-Control': 'no-store' } },
      )
    }
    // Better Auth 的 APIError 带有正确的 4xx 状态和响应体（例如登录失败、
    // 令牌无效）。不能统一吞成 500，否则前端无法给出正确提示。
    if (Number.isInteger(error?.status) && error.body !== undefined) {
      return Response.json(error.body, {
        status: error.status,
        headers: { 'Cache-Control': 'no-store', ...(error.headers || {}) },
      })
    }
    console.error('[auth] request failed:', error?.message || 'unknown')
    return Response.json(
      { code: 'AUTH_ERROR', message: '认证服务暂时不可用，请稍后重试' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    )
  }
})
