/**
 * Better Auth 服务端单例。
 * 表名与 sql/29-better-auth-neon.sql 保持一致。
 */
import { betterAuth } from 'better-auth'
import { captcha } from 'better-auth/plugins'
import { createAuthMiddleware, APIError } from 'better-auth/api'
import { twoFactor } from 'better-auth/plugins/two-factor'
import { getAuthPool } from './auth-db.mjs'
import { passwordPolicyError } from './password-policy.mjs'
import { nicknamePolicyError, assertNicknameAvailable } from './nickname-policy.mjs'
import { sendChangeEmailEmail, sendResetPasswordEmail, sendVerificationEmail } from './auth-mailer.mjs'
import { createEmailLinkCode, saveEmailLink, saveVerificationLink } from './email-link-ticket.mjs'

const EMAIL_VERIFICATION_EXPIRES_IN = 60 * 60 * 24
const RESET_PASSWORD_EXPIRES_IN = 60 * 60

let authInstance = null

/**
 * 读取 Better Auth 自签 JWT payload 中的 requestType，仅用于选择邮件模板。
 * 这里不做验签：token 由本服务端在发送回调中生成，最终验签/换绑由
 * Better Auth 的 /verify-email 端点负责。
 */
function readTokenRequestType(token) {
  try {
    const payloadPart = String(token || '').split('.')[1]
    if (!payloadPart) return ''
    const payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'))
    return typeof payload.requestType === 'string' ? payload.requestType : ''
  } catch {
    return ''
  }
}

function requiredOrigin() {
  const value = process.env.AUTH_APP_ORIGIN || process.env.URL
  if (!value) throw new Error('缺少 AUTH_APP_ORIGIN')
  return value.replace(/\/+$/, '')
}

/**
 * 懒初始化：main 的现有函数站点即使没有 AUTH_* 变量，也不会因加载本模块
 * 影响其他函数；只有实际调用账号接口时才报告缺少配置。
 */
export function getAuth() {
  if (authInstance) return authInstance
  const appOrigin = requiredOrigin()
  const extraOrigins = (process.env.AUTH_TRUSTED_ORIGINS || '')
    .split(',')
    .map(v => v.trim().replace(/\/+$/, ''))
    .filter(Boolean)

  authInstance = betterAuth({
    secret: process.env.AUTH_SECRET,
    baseURL: process.env.AUTH_BASE_URL || appOrigin,
    basePath: '/api/auth',
    trustedOrigins: [appOrigin, ...extraOrigins],
    database: getAuthPool(),
    user: {
      modelName: 'auth_user',
      // 邮箱换绑：Better Auth 原生 /change-email（一步式，向新邮箱发确认链接）。
      // 自定义函数 account-email-change 会先做登录/验证/查重校验后再调用该端点。
      changeEmail: { enabled: true },
    },
    account: { modelName: 'auth_account' },
    verification: { modelName: 'auth_verification' },
    rateLimit: {
      storage: 'database',
      modelName: 'auth_rate_limit',
      window: 60,
      max: 120,
      customRules: {
        '/sign-in/email': { window: 60, max: 8 },
        '/sign-up/email': { window: 3600, max: 8 },
        '/request-password-reset': { window: 3600, max: 5 },
        '/forget-password': { window: 3600, max: 5 },
        '/send-verification-email': { window: 3600, max: 5 },
        '/change-email': { window: 3600, max: 5 },
      },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      // 允许未验证邮箱登录后查看提示；投稿接口单独强制 emailVerified=true。
      requireEmailVerification: false,
      sendResetPassword: async ({ user, token }) => {
        let url = new URL('/reset-password', appOrigin)
        url.searchParams.set('token', token)
        try {
          const code = createEmailLinkCode()
          await saveEmailLink({
            code,
            token,
            userId: user.id,
            purpose: 'reset-password',
            expiresAt: new Date(Date.now() + RESET_PASSWORD_EXPIRES_IN * 1000),
          })
          url = new URL(`/r/${code}`, appOrigin)
        } catch (error) {
          console.error('[auth] create short reset link failed, fallback to signed URL:', error?.message || 'unknown')
        }
        await sendResetPasswordEmail({ user, url: url.toString() })
      },
      onPasswordReset: async ({ user }) => {
        // Better Auth 1.7.30 重置密码不会自动撤销已有会话；改密后强制重新登录。
        await getAuthPool().query('DELETE FROM auth_session WHERE "userId" = $1', [user.id])
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      expiresIn: EMAIL_VERIFICATION_EXPIRES_IN,
      sendVerificationEmail: async ({ user, token }) => {
        let url = new URL('/verify-email', appOrigin)
        url.searchParams.set('token', token)
        try {
          const code = createEmailLinkCode()
          await saveVerificationLink({
            code,
            token,
            userId: user.id,
            expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_EXPIRES_IN * 1000),
          })
          url = new URL(`/v/${code}`, appOrigin)
        } catch (error) {
          // 短链是展示层增强：建表/写入失败时保留原长链，不阻断注册和验证邮件。
          console.error('[auth] create short verification link failed, fallback to signed URL:', error?.message || 'unknown')
        }
        const verificationUrl = url.toString()
        if (readTokenRequestType(token) === 'change-email-verification') {
          // 换绑确认邮件的收件人是新邮箱（Better Auth 已把 user.email 替换为待生效的新邮箱）。
          await sendChangeEmailEmail({ user, url: verificationUrl })
        } else {
          await sendVerificationEmail({ user, url: verificationUrl })
        }
      },
    },
    session: {
      modelName: 'auth_session',
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: true, maxAge: 5 * 60 },
    },
    hooks: {
      // 新密码复杂度统一校验：注册/重置/改密三条写入路径（登录旧密码不受影响）。
      before: createAuthMiddleware(async (ctx) => {
        // 注册昵称统一策略（与邀请激活/本人资料保存同一套规则）。
        if (ctx.path === '/sign-up/email') {
          const nameError = nicknamePolicyError(ctx.body?.name)
          if (nameError) {
            throw new APIError('BAD_REQUEST', { message: nameError.message, code: nameError.code })
          }
          // 昵称全量唯一查重（注册无排除自身）；并发漏判由 sql/45 唯一索引兜底。
          try {
            await assertNicknameAvailable(ctx.body?.name)
          } catch (error) {
            if (error?.code === 'NICKNAME_TAKEN') {
              throw new APIError('CONFLICT', { message: error.message, code: error.code })
            }
            throw error
          }
        }
        const field = ctx.path === '/sign-up/email'
          ? 'password'
          : (ctx.path === '/reset-password' || ctx.path === '/change-password') ? 'newPassword' : null
        if (!field) return
        const policyError = passwordPolicyError(ctx.body?.[field])
        if (policyError) {
          throw new APIError('BAD_REQUEST', { message: policyError.message, code: policyError.code })
        }
      }),
    },
    // 让底层错误（含昵称唯一索引并发冲突 23505）抛出到 netlify/functions/auth.mjs
    // 统一边界处理；APIError 仍由 better-call 转成对应 4xx 响应，行为不变。
    onAPIError: { throw: true },
    plugins: [
      // 注册必须通过 Cloudflare Turnstile 人机验证（严格模式：缺 token 400 / 验证失败 403 / 服务异常 fail-closed）。
      captcha({
        provider: 'cloudflare-turnstile',
        secretKey: process.env.TURNSTILE_SECRET_KEY,
        endpoints: ['/sign-up/email'],
      }),
      twoFactor({
        issuer: 'LrcShare',
        twoFactorTable: 'auth_two_factor',
        trustDeviceMaxAge: 60 * 60 * 24 * 30,
        backupCodeOptions: {
          amount: 10,
          length: 10,
          storeBackupCodes: 'encrypted',
        },
        totpOptions: {
          digits: 6,
          period: 30,
        },
      }),
    ],
    advanced: {
      cookiePrefix: 'lrcshare_user',
      useSecureCookies: appOrigin.startsWith('https://'),
    },
  })
  return authInstance
}

/** 统一读取会话；不向业务接口暴露原始 token。 */
export async function getAuthSession(request) {
  return getAuth().api.getSession({ headers: request.headers })
}
