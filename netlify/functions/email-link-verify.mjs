/**
 * POST /api/email-link/verify { code }
 * 消费一次性短票据后，调用 Better Auth 原邮箱验证端点。
 * 不自行更新 emailVerified，也不自行签发会话。
 */
import { getAuth } from './_lib/auth.mjs'
import { consumeVerificationLink } from './_lib/email-link-ticket.mjs'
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
    const body = await readJsonBody(request, 4096)
    const token = await consumeVerificationLink(body.code, request)
    const response = await getAuth().api.verifyEmail({
      query: { token },
      asResponse: true,
    })
    const headers = new Headers(response.headers)
    headers.set('Cache-Control', 'no-store')
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    })
  } catch (error) {
    return handleUserError(error, '验证链接暂时无法使用，请稍后重试或重新发送验证邮件')
  }
})
