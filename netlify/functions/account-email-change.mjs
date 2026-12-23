/**
 * POST /api/account/email/change { newEmail }
 * 已验证账号发起邮箱换绑：
 * 1. 同源校验 + Better Auth 会话 + 邮箱已验证（未验证账号视为注册未完成，不提供换绑）；
 * 2. 校验邮箱格式、与当前邮箱不同、未被其他账号占用（产品口径：明确提示占用，不做防枚举静默）；
 * 3. 按用户做轻量频控，避免登录态查重接口被当作邮箱枚举入口；
 * 4. 调用 Better Auth 原生 changeEmail，由其向新邮箱发送确认邮件（复用 /v/:code 短链）。
 *
 * 本函数不直接修改 auth_user.email：邮箱只有在新邮箱链接确认后，
 * 才由 Better Auth 的 /verify-email（经 /api/email-link/verify 透传）完成更新。
 */
import { randomUUID } from 'node:crypto'
import { getAuth } from './_lib/auth.mjs'
import { getAuthPool } from './_lib/auth-db.mjs'
import {
  assertSameOrigin,
  handleUserError,
  json,
  readJsonBody,
  requireVerifiedUser,
  userHandler,
} from './_lib/user-http.mjs'

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const CHECK_WINDOW_MS = 60_000
const CHECK_MAX_PER_WINDOW = 20

/** 登录态查重/发起接口的用户级固定窗口频控，复用 Better Auth 的 auth_rate_limit 表。 */
async function enforceEmailCheckRate(userId) {
  const pool = getAuthPool()
  const now = Date.now()
  const windowStart = now - CHECK_WINDOW_MS
  const key = `email-change-check:${userId}`
  const result = await pool.query(
    `INSERT INTO auth_rate_limit (id, key, count, "lastRequest")
     VALUES ($1, $2, 1, $3)
     ON CONFLICT (key) DO UPDATE
       SET count = CASE WHEN auth_rate_limit."lastRequest" < $4
                        THEN 1 ELSE auth_rate_limit.count + 1 END,
           "lastRequest" = CASE WHEN auth_rate_limit."lastRequest" < $4
                        THEN $3 ELSE auth_rate_limit."lastRequest" END
     RETURNING count`,
    [randomUUID(), key, now, windowStart],
  )
  if (Number(result.rows[0]?.count || 1) > CHECK_MAX_PER_WINDOW) {
    const error = new Error('操作过于频繁，请稍后再试')
    error.status = 429
    error.code = 'RATE_LIMITED'
    throw error
  }
}

export default userHandler(async request => {
  if (request.method !== 'POST') {
    return json({ success: false, error: 'Method not allowed' }, 405)
  }
  try {
    assertSameOrigin(request)
    const session = await requireVerifiedUser(request, {
      requireEmail: true,
      emailMessage: '请先完成当前邮箱验证后再换绑',
    })
    const body = await readJsonBody(request, 4096)

    const newEmail = typeof body.newEmail === 'string' ? body.newEmail.trim().toLowerCase() : ''
    if (!newEmail || newEmail.length > 254 || !EMAIL_REGEX.test(newEmail)) {
      return json({ success: false, code: 'INVALID_EMAIL', error: '请输入有效的新邮箱地址' }, 400)
    }
    const currentEmail = String(session.user.email || '').trim().toLowerCase()
    if (currentEmail && newEmail === currentEmail) {
      return json({ success: false, code: 'EMAIL_SAME', error: '新邮箱与当前登录邮箱相同' }, 400)
    }

    await enforceEmailCheckRate(session.user.id)

    const pool = getAuthPool()
    const occupied = await pool.query(
      `SELECT 1 FROM auth_user
        WHERE lower(email) = $1 AND id <> $2
        LIMIT 1`,
      [newEmail, session.user.id],
    )
    if (occupied.rowCount > 0) {
      return json({ success: false, code: 'EMAIL_TAKEN', error: '该邮箱已被其他账号使用，请更换一个邮箱' }, 409)
    }

    // 调用 Better Auth 原生端点：内部会生成 change-email-verification token 并触发发信回调。
    const baResponse = await getAuth().api.changeEmail({
      body: { newEmail },
      headers: request.headers,
      asResponse: true,
    })

    if (!baResponse.ok) {
      let baBody = null
      try { baBody = await baResponse.json() } catch { /* 非 JSON 错误体 */ }
      const code = baBody?.code || 'CHANGE_EMAIL_FAILED'
      const messageMap = {
        CHANGE_EMAIL_DISABLED: '邮箱换绑功能暂未开启',
        EMAIL_ALREADY_IN_USE: '该邮箱已被其他账号使用，请更换一个邮箱',
      }
      const errorMessage = baResponse.status === 429
        ? '操作过于频繁，请稍后再试'
        : (messageMap[code] || '邮箱换绑请求未成功，请稍后重试')
      return json({ success: false, code, error: errorMessage }, baResponse.status || 400)
    }

    const headers = new Headers(baResponse.headers)
    headers.set('Cache-Control', 'no-store')
    return new Response(baResponse.body, {
      status: baResponse.status,
      statusText: baResponse.statusText,
      headers,
    })
  } catch (error) {
    return handleUserError(error, '邮箱换绑请求失败，请稍后重试')
  }
})
