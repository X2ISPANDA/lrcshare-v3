/**
 * POST /api/auth/reset-password-short { code, newPassword }
 * 服务端消费一次性重置短票据，再调用 Better Auth 原重置端点。
 * 不在 URL、响应或前端状态中暴露原始重置 token。
 */
import { getAuth } from './_lib/auth.mjs'
import { consumeEmailLink } from './_lib/email-link-ticket.mjs'
import { passwordPolicyError } from './_lib/password-policy.mjs'
import {
  assertSameOrigin,
  handleUserError,
  json,
  readJsonBody,
  userHandler,
} from './_lib/user-http.mjs'

export default userHandler(async request => {
  if (request.method !== 'POST') {
    return json({ success: false, error: 'Method not allowed' }, 405)
  }
  try {
    assertSameOrigin(request)
    const body = await readJsonBody(request, 16 * 1024)
    const policyError = passwordPolicyError(body.newPassword)
    if (policyError) {
      return json({ success: false, code: policyError.code, error: policyError.message }, 400)
    }
    const token = await consumeEmailLink(body.code, request, 'reset-password')
    await getAuth().api.resetPassword({
      body: { token, newPassword: body.newPassword },
    })
    // onPasswordReset 已删除数据库会话；再走一次标准 sign-out，清除浏览器短期缓存 Cookie。
    const signOutUrl = new URL(request.url)
    signOutUrl.pathname = '/api/auth/sign-out'
    const signOutResponse = await getAuth().handler(new Request(signOutUrl, {
      method: 'POST',
      headers: request.headers,
    }))
    const headers = new Headers(signOutResponse.headers)
    headers.set('Content-Type', 'application/json; charset=utf-8')
    headers.set('Cache-Control', 'no-store')
    return new Response(JSON.stringify({ success: true, status: true }), {
      status: 200,
      headers,
    })
  } catch (error) {
    if (Number.isInteger(error?.status) && error.body !== undefined) {
      return json(error.body, error.status)
    }
    return handleUserError(error, '密码重置失败，请重新申请重置邮件')
  }
})
