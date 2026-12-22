/**
 * 历史贡献者邀请激活公开接口。
 *
 * POST /api/invite/accept
 * action:
 *   inspect   检查一次性邀请令牌
 *   send-code 向受邀人填写的真实邮箱发送 6 位验证码
 *   activate  校验验证码并设置昵称/密码，激活预建账号
 *
 * 本接口不建立登录会话；激活成功后由前端调用 Better Auth 登录接口。
 */
import { hashPassword } from 'better-auth/crypto'
import {
  assertSameOrigin,
  handleUserError,
  json,
  readJsonBody,
} from './_lib/user-http.mjs'
import { sendInviteEmailCode } from './_lib/auth-mailer.mjs'
import { getAuthPool } from './_lib/auth-db.mjs'
import {
  activateInviteWithCode,
  createInviteEmailCode,
  getActiveInviteByToken,
  getLatestActiveEmailCode,
  invalidateInviteEmailCode,
  isValidInviteEmail,
  normalizeInviteEmail,
} from './_lib/invite-store.mjs'

const NAME_MIN = 1
const NAME_MAX = 50
const PASSWORD_MIN = 8
const PASSWORD_MAX = 128
const RESEND_SECONDS = 60

function validateName(value) {
  const name = String(value || '').trim()
  const length = [...name].length
  if (length < NAME_MIN || length > NAME_MAX) {
    const error = new Error(`昵称长度需为 ${NAME_MIN}-${NAME_MAX} 个字符`)
    error.status = 400
    error.code = 'INVALID_NAME'
    throw error
  }
  return name
}

function validatePassword(value) {
  const password = String(value || '')
  if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
    const error = new Error(`密码长度需为 ${PASSWORD_MIN}-${PASSWORD_MAX} 位`)
    error.status = 400
    error.code = 'INVALID_PASSWORD'
    throw error
  }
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
  return json({
    success: true,
    data: {
      name: invite.name || '',
      avatar: invite.image || '',
      expiresAt: invite.expires_at,
      emailRequired: true,
      emailVerificationRequired: true,
    },
  })
}

async function sendCode(body) {
  const invite = await getActiveInviteByToken(body.token)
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

export default async function handler(request) {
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
