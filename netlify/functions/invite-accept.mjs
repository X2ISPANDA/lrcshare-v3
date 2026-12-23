/**
 * 历史贡献者邀请激活公开接口。
 *
 * POST /api/invite/accept
 * action:
 *   inspect   检查一次性邀请令牌（邮件直达邀请返回收件邮箱并标记免验证）
 *   send-code 向受邀人填写的真实邮箱发送 6 位验证码（邮件直达邀请不需要）
 *   activate  设置昵称/密码激活预建账号；邮件直达邀请免验证码，私发邀请校验验证码
 *
 * 本接口不建立登录会话；激活成功后由前端调用 Better Auth 登录接口。
 */
import { hashPassword } from 'better-auth/crypto'
import {
  assertSameOrigin,
  handleUserError,
  json,
  readJsonBody,
  userHandler,
} from './_lib/user-http.mjs'
import { sendInviteEmailCode } from './_lib/auth-mailer.mjs'
import { getAuthPool } from './_lib/auth-db.mjs'
import { passwordPolicyError } from './_lib/password-policy.mjs'
import { nicknamePolicyError } from './_lib/nickname-policy.mjs'
import {
  activateInviteWithCode,
  createInviteEmailCode,
  getActiveInviteByToken,
  getLatestActiveEmailCode,
  invalidateInviteEmailCode,
  isValidInviteEmail,
  normalizeInviteEmail,
} from './_lib/invite-store.mjs'

const RESEND_SECONDS = 60

function validateName(value) {
  const name = String(value || '').trim()
  const policyError = nicknamePolicyError(name)
  if (policyError) throw policyError
  return name
}

function validatePassword(value) {
  const password = String(value || '')
  const policyError = passwordPolicyError(password)
  if (policyError) throw policyError
  return password
}

async function assertEmailAvailableForInvite(invite, email) {
  const result = await getAuthPool().query(
    `SELECT id
       FROM auth_user
      WHERE lower(email) = lower($1)
        AND id <> $2
      LIMIT 1`,
    [email, invite.user_id],
  )
  if (result.rowCount > 0) {
    const error = new Error('该邮箱已被其他账号使用，请更换邮箱或直接登录')
    error.status = 409
    error.code = 'EMAIL_ALREADY_EXISTS'
    throw error
  }
}

async function inspect(body) {
  const invite = await getActiveInviteByToken(body.token)
  const emailDelivered = !!invite.sent_to_email
  return json({
    success: true,
    data: {
      name: invite.name || '',
      avatar: invite.image || '',
      expiresAt: invite.expires_at,
      email: invite.sent_to_email || '',
      emailRequired: !emailDelivered,
      emailVerificationRequired: !emailDelivered,
    },
  })
}

async function sendCode(body) {
  const invite = await getActiveInviteByToken(body.token)
  if (invite.sent_to_email) {
    return json({ success: false, code: 'EMAIL_CODE_NOT_REQUIRED', error: '该邀请已通过邮件确认邮箱，无需验证码' }, 400)
  }
  const email = normalizeInviteEmail(body.email)
  if (!isValidInviteEmail(email)) {
    return json({ success: false, code: 'INVALID_EMAIL', error: '请填写有效的邮箱地址' }, 400)
  }
  await assertEmailAvailableForInvite(invite, email)

  const latest = await getLatestActiveEmailCode(invite.id, email)
  if (latest?.last_sent_at && Date.now() - new Date(latest.last_sent_at).getTime() < RESEND_SECONDS * 1000) {
    return json({ success: false, code: 'EMAIL_CODE_RATE_LIMITED', error: '验证码发送过于频繁，请 60 秒后再试' }, 429)
  }

  const created = await createInviteEmailCode({
    inviteId: invite.id,
    userId: invite.user_id,
    email,
  })
  try {
    await sendInviteEmailCode({ email, name: invite.name, code: created.code })
  } catch (error) {
    await invalidateInviteEmailCode(created.id).catch(() => {})
    throw error
  }

  return json({
    success: true,
    data: {
      sent: true,
      expiresAt: created.expiresAt,
      resendAfterSeconds: RESEND_SECONDS,
    },
  })
}

async function activate(body) {
  const invite = await getActiveInviteByToken(body.token)
  const name = validateName(body.name)
  const email = normalizeInviteEmail(body.email)
  if (!isValidInviteEmail(email)) {
    return json({ success: false, code: 'INVALID_EMAIL', error: '请填写有效的邮箱地址' }, 400)
  }
  await assertEmailAvailableForInvite(invite, email)
  const password = validatePassword(body.password)
  const passwordHash = await hashPassword(password)

  const user = await activateInviteWithCode({
    rawToken: body.token,
    email,
    code: body.code,
    name,
    passwordHash,
  })

  return json({
    success: true,
    data: {
      activated: true,
      email: user.email,
      name: user.name,
    },
  })
}

async function handler(request) {
  if (request.method !== 'POST') {
    return json({ success: false, code: 'METHOD_NOT_ALLOWED', error: '仅支持 POST' }, 405)
  }
  try {
    assertSameOrigin(request)
    const body = await readJsonBody(request, 64 * 1024)
    switch (body.action) {
      case 'inspect':
        return await inspect(body)
      case 'send-code':
        return await sendCode(body)
      case 'activate':
        return await activate(body)
      default:
        return json({ success: false, code: 'UNKNOWN_ACTION', error: '不支持的邀请操作' }, 400)
    }
  } catch (error) {
    return handleUserError(error, '邀请激活服务暂时不可用，请稍后重试')
  }
}

export default userHandler(handler)
