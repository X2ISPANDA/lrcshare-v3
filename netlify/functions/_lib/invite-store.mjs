/**
 * 历史贡献者邀请激活存储。
 *
 * 安全边界：
 * - 邀请令牌和邮箱验证码只保存 SHA-256 哈希；
 * - 激活事务内锁定邀请、账号和最新验证码，避免并发重放；
 * - 只有 status='invited' 的账号可被邀请流程激活，不覆盖 active 账号密码；
 * - 本模块只做数据读写，密码哈希由调用方使用 Better Auth 官方 crypto 生成。
 */
import crypto from 'node:crypto'
import { getAuthPool } from './auth-db.mjs'
import { nicknameTakenError, NICKNAME_UNIQUE_INDEX } from './nickname-policy.mjs'

const INVITE_TTL_DAYS = 30
const EMAIL_CODE_TTL_MINUTES = 10
const EMAIL_CODE_MAX_ATTEMPTS = 5
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,128}$/

export function inviteError(message, status = 400, code = 'INVALID_INVITE') {
  const error = new Error(message)
  error.status = status
  error.code = code
  return error
}

export function hashInviteSecret(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex')
}

export function normalizeInviteEmail(value) {
  return String(value || '').trim().toLowerCase()
}

export function isValidInviteEmail(value) {
  const email = normalizeInviteEmail(value)
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

function generateInviteToken() {
  return crypto.randomBytes(32).toString('base64url')
}

function generateEmailCode() {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0')
}

/** 创建新邀请；调用方应先作废旧邀请，满足每账号一个有效邀请的部分唯一索引。 */
export async function createInviteToken({ userId, createdBy = null, ttlDays = INVITE_TTL_DAYS, sentToEmail = null }) {
  if (!userId) throw inviteError('缺少邀请账号 ID', 500, 'INVITE_USER_REQUIRED')
  const rawToken = generateInviteToken()
  const id = `inv_${crypto.randomUUID()}`
  const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000)
  const pool = getAuthPool()
  await pool.query(
    `INSERT INTO auth_invite_token
       (id, token_hash, user_id, created_by, expires_at, sent_to_email)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, hashInviteSecret(rawToken), userId, createdBy, expiresAt.toISOString(), sentToEmail],
  )
  return { id, token: rawToken, expiresAt }
}

/** 重新生成邀请前调用；作废所有未使用邀请，保留审计记录。 */
export async function revokeActiveInvitesForUser(userId) {
  const result = await getAuthPool().query(
    `UPDATE auth_invite_token
        SET revoked_at = now()
      WHERE user_id = $1
        AND used_at IS NULL
        AND revoked_at IS NULL
      RETURNING id`,
    [userId],
  )
  return result.rowCount
}

/** 公开邀请页检查令牌；只返回展示所需字段，不返回占位邮箱或哈希。 */
export async function getActiveInviteByToken(rawToken) {
  const token = String(rawToken || '').trim()
  if (!TOKEN_PATTERN.test(token)) {
    throw inviteError('邀请链接无效', 400, 'INVALID_INVITE_TOKEN')
  }
  const result = await getAuthPool().query(
    `SELECT i.id,
            i.user_id,
            i.expires_at,
            i.sent_to_email,
            u.name,
            u.image,
            u.status
       FROM auth_invite_token i
       JOIN auth_user u ON u.id = i.user_id
      WHERE i.token_hash = $1
        AND i.used_at IS NULL
        AND i.revoked_at IS NULL
        AND i.expires_at > now()
        AND u.status = 'invited'
      LIMIT 1`,
    [hashInviteSecret(token)],
  )
  if (result.rowCount !== 1) {
    throw inviteError('邀请链接无效、已作废或已过期', 400, 'INVALID_INVITE_TOKEN')
  }
  return result.rows[0]
}

/** 使旧验证码过期；同一邀请只保留最新一封验证码有效。 */
export async function createInviteEmailCode({ inviteId, userId, email }) {
  const code = generateEmailCode()
  const expiresAt = new Date(Date.now() + EMAIL_CODE_TTL_MINUTES * 60 * 1000)
  const pool = getAuthPool()
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `UPDATE auth_invite_email_code
          SET expires_at = now()
        WHERE invite_id = $1
          AND consumed_at IS NULL
          AND expires_at > now()`,
      [inviteId],
    )
    const inserted = await client.query(
      `INSERT INTO auth_invite_email_code
         (invite_id, user_id, email, code_hash, expires_at, last_sent_at)
       VALUES ($1, $2, $3, $4, $5, now())
       RETURNING id`,
      [inviteId, userId, email, hashInviteSecret(code), expiresAt.toISOString()],
    )
    await client.query('COMMIT')
    return { id: inserted.rows[0].id, code, expiresAt }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

export async function getLatestActiveEmailCode(inviteId, email) {
  const result = await getAuthPool().query(
    `SELECT id, code_hash, attempts, expires_at, last_sent_at
       FROM auth_invite_email_code
      WHERE invite_id = $1
        AND email = $2
        AND consumed_at IS NULL
        AND expires_at > now()
      ORDER BY created_at DESC
      LIMIT 1`,
    [inviteId, email],
  )
  return result.rows[0] || null
}

export async function markInviteEmailCodeFailure(codeId, attempts) {
  await getAuthPool().query(
    `UPDATE auth_invite_email_code
        SET attempts = $2
      WHERE id = $1`,
    [codeId, attempts],
  )
}

export async function invalidateInviteEmailCode(codeId) {
  await getAuthPool().query(
    `UPDATE auth_invite_email_code
        SET expires_at = now()
      WHERE id = $1`,
    [codeId],
  )
}

function safeCodeEqual(storedHash, inputCode) {
  const actual = Buffer.from(hashInviteSecret(inputCode), 'hex')
  const expected = Buffer.from(String(storedHash), 'hex')
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected)
}

/**
 * 原子完成邀请激活：校验验证码 → 更新账号邮箱/状态 → 写入密码凭证 → 消费邀请。
 * passwordHash 必须由 Better Auth 官方密码工具生成。
 */
export async function activateInviteWithCode({ rawToken, email, code, name, passwordHash }) {
  const token = String(rawToken || '').trim()
  const normalizedEmail = normalizeInviteEmail(email)
  const normalizedCode = String(code || '').trim()
  if (!TOKEN_PATTERN.test(token)) throw inviteError('邀请链接无效', 400, 'INVALID_INVITE_TOKEN')
  if (!isValidInviteEmail(normalizedEmail)) throw inviteError('请填写有效的邮箱地址', 400, 'INVALID_EMAIL')
  if (!passwordHash) throw inviteError('密码处理失败', 500, 'PASSWORD_HASH_REQUIRED')

  const pool = getAuthPool()
  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    const inviteResult = await client.query(
      `SELECT id, user_id, expires_at, used_at, revoked_at, sent_to_email
         FROM auth_invite_token
        WHERE token_hash = $1
        FOR UPDATE`,
      [hashInviteSecret(token)],
    )
    if (inviteResult.rowCount !== 1) {
      throw inviteError('邀请链接无效', 400, 'INVALID_INVITE_TOKEN')
    }
    const invite = inviteResult.rows[0]
    if (invite.used_at || invite.revoked_at || new Date(invite.expires_at).getTime() <= Date.now()) {
      throw inviteError('邀请链接已使用、已作废或已过期', 400, 'INVALID_INVITE_TOKEN')
    }

    const userResult = await client.query(
      `SELECT id, email, status
         FROM auth_user
        WHERE id = $1
        FOR UPDATE`,
      [invite.user_id],
    )
    if (userResult.rowCount !== 1) throw inviteError('邀请账号不存在', 404, 'INVITE_USER_NOT_FOUND')
    const user = userResult.rows[0]
    if (user.status !== 'invited') {
      throw inviteError('该邀请账号已激活或已停用，请直接登录或重置密码', 409, 'INVITE_NOT_PENDING')
    }

    const emailConflict = await client.query(
      `SELECT id
         FROM auth_user
        WHERE lower(email) = lower($1)
          AND id <> $2
        LIMIT 1`,
      [normalizedEmail, user.id],
    )
    if (emailConflict.rowCount > 0) {
      throw inviteError('该邮箱已被其他账号使用，请更换邮箱或直接登录', 409, 'EMAIL_ALREADY_EXISTS')
    }

    // 昵称全量唯一查重（排除受邀账号自身）；并发漏判由 sql/45 唯一索引兜底。
    const nameConflict = await client.query(
      `SELECT id
         FROM auth_user
        WHERE lower(btrim(name)) = lower(btrim($1))
          AND id <> $2
        LIMIT 1`,
      [name, user.id],
    )
    if (nameConflict.rowCount > 0) throw nicknameTakenError()

    if (invite.sent_to_email) {
      // 邮件直达邀请：链接已投递到该邮箱并被点击，视为邮箱已验证，免验证码。
      if (normalizedEmail !== normalizeInviteEmail(invite.sent_to_email)) {
        throw inviteError('邮箱与邀请收件邮箱不一致', 400, 'EMAIL_MISMATCH')
      }
    } else {
      if (!/^\d{6}$/.test(normalizedCode)) throw inviteError('请输入 6 位邮箱验证码', 400, 'INVALID_EMAIL_CODE')
      const codeResult = await client.query(
        `SELECT id, code_hash, attempts
           FROM auth_invite_email_code
          WHERE invite_id = $1
            AND email = $2
            AND consumed_at IS NULL
            AND expires_at > now()
          ORDER BY created_at DESC
          LIMIT 1
          FOR UPDATE`,
        [invite.id, normalizedEmail],
      )
      if (codeResult.rowCount !== 1) {
        throw inviteError('请先获取并填写有效的邮箱验证码', 400, 'EMAIL_CODE_REQUIRED')
      }
      const emailCode = codeResult.rows[0]
      if (emailCode.attempts >= EMAIL_CODE_MAX_ATTEMPTS) {
        // 失败计数必须在激活事务回滚后独立落库，避免攻击者靠回滚无限重试。
        const error = inviteError('验证码错误次数过多，请重新获取', 429, 'EMAIL_CODE_EXHAUSTED')
        error.inviteCodeFailure = { codeId: emailCode.id, exhausted: true }
        throw error
      }
      if (!safeCodeEqual(emailCode.code_hash, normalizedCode)) {
        const error = inviteError('邮箱验证码不正确', 400, 'INVALID_EMAIL_CODE')
        error.inviteCodeFailure = { codeId: emailCode.id, attempts: emailCode.attempts + 1 }
        throw error
      }

      await client.query(
        `UPDATE auth_invite_email_code
            SET consumed_at = now(), attempts = attempts + 1
          WHERE id = $1`,
        [emailCode.id],
      )
    }

    await client.query(
      `UPDATE auth_user
          SET name = $2,
              email = $3,
              "emailVerified" = true,
              status = 'active',
              activated_at = COALESCE(activated_at, now()),
              "updatedAt" = now()
        WHERE id = $1`,
      [user.id, name, normalizedEmail],
    )

    const credentialResult = await client.query(
      `SELECT id
         FROM auth_account
        WHERE "userId" = $1
          AND "providerId" = 'credential'
        LIMIT 1
        FOR UPDATE`,
      [user.id],
    )
    if (credentialResult.rowCount > 0) {
      await client.query(
        `UPDATE auth_account
            SET password = $2,
                "accountId" = $3,
                "updatedAt" = now()
          WHERE id = $1`,
        [credentialResult.rows[0].id, passwordHash, user.id],
      )
    } else {
      await client.query(
        `INSERT INTO auth_account
           (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
         VALUES ($1, $2, 'credential', $3, $4, now(), now())`,
        [crypto.randomUUID(), user.id, user.id, passwordHash],
      )
    }

    await client.query(
      `UPDATE auth_invite_token
          SET used_at = now()
        WHERE id = $1`,
      [invite.id],
    )

    await client.query('COMMIT')
    return { userId: user.id, email: normalizedEmail, name }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    const codeFailure = error?.inviteCodeFailure
    if (codeFailure?.exhausted) {
      await invalidateInviteEmailCode(codeFailure.codeId).catch(() => {})
    } else if (codeFailure?.codeId && Number.isInteger(codeFailure.attempts)) {
      await markInviteEmailCodeFailure(codeFailure.codeId, codeFailure.attempts).catch(() => {})
    }
    if (error?.code === '23505' && error?.constraint === NICKNAME_UNIQUE_INDEX) {
      throw nicknameTakenError()
    }
    if (error?.code === '23505') {
      throw inviteError('账号凭证或邮箱冲突，请联系管理员核对', 409, 'INVITE_ACCOUNT_CONFLICT')
    }
    throw error
  } finally {
    client.release()
  }
}
