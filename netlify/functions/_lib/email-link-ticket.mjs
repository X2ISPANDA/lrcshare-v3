/**
 * 验证邮件短票据：生成、加密保存、原子消费与失败频控。
 * 短码和原始 token 均不以明文落库；日志不得输出二者。
 */
import crypto from 'node:crypto'
import { getAuthPool } from './auth-db.mjs'

const CODE_BYTES = 18 // 24 个 base64url 字符，约 144 位熵
const KEY_CONTEXT = 'lrcshare-email-link-v1'
const FAILED_WINDOW_SECONDS = 15 * 60
const FAILED_MAX_ATTEMPTS = 20

function authSecret() {
  const secret = process.env.AUTH_SECRET
  if (!secret) throw new Error('缺少 AUTH_SECRET')
  return secret
}

function codeHash(code) {
  return crypto.createHash('sha256').update(code, 'utf8').digest('hex')
}

function encryptionKey() {
  // 域分离：即使 AUTH_SECRET 已用于 Better Auth 签名，也不直接复用为加密密钥。
  return crypto.createHash('sha256').update(`${KEY_CONTEXT}:${authSecret()}`, 'utf8').digest()
}

function encryptToken(token) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv)
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), ciphertext.toString('base64url')].join('.')
}

function decryptToken(payload) {
  const [version, ivText, tagText, dataText] = String(payload || '').split('.')
  if (version !== 'v1' || !ivText || !tagText || !dataText) throw new Error('短票据密文格式错误')
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    encryptionKey(),
    Buffer.from(ivText, 'base64url'),
  )
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'))
  return Buffer.concat([
    decipher.update(Buffer.from(dataText, 'base64url')),
    decipher.final(),
  ]).toString('utf8')
}

export function createEmailLinkCode() {
  return crypto.randomBytes(CODE_BYTES).toString('base64url')
}

export async function saveEmailLink({ code, token, userId, purpose = 'verify-email', expiresAt }) {
  if (!['verify-email', 'reset-password'].includes(purpose)) throw new Error('邮件链接用途无效')
  const expires = new Date(expiresAt)
  if (!Number.isFinite(expires.getTime())) throw new Error('验证链接过期时间无效')
  await getAuthPool().query(
    `INSERT INTO auth_email_verification_link
       (code_hash, token_ciphertext, user_id, purpose, expires_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [codeHash(code), encryptToken(token), userId, purpose, expires.toISOString()],
  )
}

// 保留原验证邮件调用名，避免无关调用改动。
export const saveVerificationLink = saveEmailLink

function requestIp(request) {
  const xff = request.headers.get('x-forwarded-for')
  const first = xff?.split(',')[0]?.trim()
  return (first || request.headers.get('x-nf-client-connection-ip') || 'unknown').slice(0, 128)
}

async function checkFailureRate(request) {
  const key = `email-link-failure:${requestIp(request)}`
  const result = await getAuthPool().query(
    `SELECT count(*)::int AS total
       FROM auth_rate_limit
      WHERE key = $1
        AND count >= $2
        AND "lastRequest" > $3`,
    [key, FAILED_MAX_ATTEMPTS, Date.now() - FAILED_WINDOW_SECONDS * 1000],
  )
  if ((result.rows[0]?.total || 0) >= FAILED_MAX_ATTEMPTS) {
    const error = new Error('尝试次数过多，请稍后再打开邮件链接')
    error.status = 429
    error.code = 'EMAIL_LINK_RATE_LIMITED'
    throw error
  }
}

async function recordFailure(request) {
  try {
    const now = Date.now()
    await getAuthPool().query(
      `INSERT INTO auth_rate_limit (id, key, count, "lastRequest")
       VALUES ($1, $2, 1, $3)
       ON CONFLICT (key) DO UPDATE
          SET count = CASE
                WHEN auth_rate_limit."lastRequest" <= $4 THEN 1
                ELSE auth_rate_limit.count + 1
              END,
              "lastRequest" = $3`,
      [
        crypto.randomUUID(),
        `email-link-failure:${requestIp(request)}`,
        now,
        now - FAILED_WINDOW_SECONDS * 1000,
      ],
    )
  } catch {
    // 频控写入失败不覆盖原始兑换错误；数据库整体不可用时由读取/消费步骤 fail-closed。
  }
}

/**
 * 原子取出并标记使用。只有未过期、未使用的短码能返回原 token。
 * 已使用链接不再次返回 token，避免重放和重复创建会话。
 */
export async function consumeEmailLink(code, request, purpose = 'verify-email') {
  if (!['verify-email', 'reset-password'].includes(purpose)) {
    const error = new Error('邮件链接用途无效')
    error.status = 400
    error.code = 'INVALID_EMAIL_LINK_PURPOSE'
    throw error
  }
  const normalized = String(code || '').trim()
  if (!/^[A-Za-z0-9_-]{24}$/.test(normalized)) {
    const error = new Error('验证链接格式无效')
    error.status = 400
    error.code = 'INVALID_EMAIL_LINK'
    throw error
  }
  await checkFailureRate(request)
  const result = await getAuthPool().query(
    `UPDATE auth_email_verification_link
        SET used_at = now()
      WHERE id = (
        SELECT id
          FROM auth_email_verification_link
         WHERE code_hash = $1
           AND purpose = $2
           AND used_at IS NULL
           AND expires_at > now()
         FOR UPDATE SKIP LOCKED
         LIMIT 1
      )
      RETURNING token_ciphertext`,
    [codeHash(normalized), purpose],
  )
  if (result.rowCount !== 1) {
    await recordFailure(request)
    const error = new Error('验证链接无效、已使用或已过期')
    error.status = 400
    error.code = 'INVALID_EMAIL_LINK'
    throw error
  }
  try {
    return decryptToken(result.rows[0].token_ciphertext)
  } catch (error) {
    console.error('[email-link] decrypt failed:', error?.message || 'unknown')
    const safeError = new Error('验证链接暂时无法处理，请重新发送验证邮件')
    safeError.status = 500
    safeError.code = 'EMAIL_LINK_DECRYPT_FAILED'
    throw safeError
  }
}

export const consumeVerificationLink = consumeEmailLink
