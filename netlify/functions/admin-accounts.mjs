/**
 * POST /api/admin/accounts
 * action: list | update | contact-emails | profile-update | profile-clear | legacy-list | invite-create | invite-send-email | invite-revoke
 * Supabase 管理员专用：维护作者目录、标签、账号展示资料和邀请激活。
 * 不返回邮箱（contact-emails 仅供审核通知取件）、密码哈希、会话或完整联系方式。
 */
import { getAuthPool } from './_lib/auth-db.mjs'
import { assertSupabaseAdmin } from './admin-auth-users.mjs'
import { handleUserError, json, readJsonBody, userHandler } from './_lib/user-http.mjs'
import { validateContact } from './_lib/contact-value.mjs'
import { invalidatePublicProfiles } from './_lib/comments-store.mjs'
import {
  createInviteToken,
  revokeActiveInvitesForUser,
} from './_lib/invite-store.mjs'
import { assertSendWindow, sendInviteActivationEmail } from './_lib/auth-mailer.mjs'

function cleanTags(value) {
  if (!Array.isArray(value)) return null
  const tags = [...new Set(value
    .filter(tag => typeof tag === 'string')
    .map(tag => tag.trim())
    .filter(Boolean))].slice(0, 30)
  if (tags.some(tag => tag.length > 30)) {
    const error = new Error('单个标签不能超过 30 字')
    error.status = 400
    throw error
  }
  return tags
}

function buildInviteUrl(rawToken) {
  const base = String(process.env.AUTH_APP_ORIGIN || process.env.URL || '').trim().replace(/\/+$/, '')
  if (!base) {
    const error = new Error('缺少 AUTH_APP_ORIGIN / URL，无法生成邀请链接')
    error.status = 500
    error.code = 'INVITE_ORIGIN_MISSING'
    throw error
  }
  return `${base}/invite?token=${encodeURIComponent(rawToken)}`
}

export default userHandler(async request => {
  if (request.method !== 'POST') return json({ success: false, error: 'Method not allowed' }, 405)
  try {
    const adminUser = await assertSupabaseAdmin(request)
    if (!adminUser) {
      return json({ success: false, code: 'FORBIDDEN', error: '需要管理员权限' }, 403)
    }
    const body = await readJsonBody(request, 64 * 1024)
    const pool = getAuthPool()

    if (body.action === 'legacy-list') {
      // 历史贡献者已全部迁入账号体系：列表直接读 auth_user，不再 JOIN public.contributors
      const query = typeof body.query === 'string' ? body.query.trim().slice(0, 100) : ''
      const limit = Math.min(200, Math.max(1, Number(body.limit) || 100))
      const values = []
      // 已激活账号不再出现在邀请列表（归「账号」tab 管理）；前端对激活/停用态另有按钮兜底防护
      let where = `WHERE u.contributor_legacy_id IS NOT NULL AND u.status <> 'active'`
      if (query) {
        values.push(`%${query}%`)
        where += ` AND (u.name ILIKE $${values.length} OR u.id ILIKE $${values.length} OR u.contributor_legacy_id ILIKE $${values.length})`
      }
      values.push(limit)
      const result = await pool.query(
        `SELECT u.id,
                u.name,
                u.image AS avatar,
                u.is_owner,
                u."createdAt" AS created_at,
                u.contributor_legacy_id,
                (NULLIF(u.contact_value->>'email', '') IS NOT NULL) AS has_legacy_email,
                u.id AS account_id,
                u.status AS account_status,
                u."emailVerified" AS email_verified,
                i.id AS invite_id,
                i.expires_at AS invite_expires_at,
                i.used_at AS invite_used_at,
                i.revoked_at AS invite_revoked_at,
                (
                  i.id IS NOT NULL
                  AND i.used_at IS NULL
                  AND i.revoked_at IS NULL
                  AND i.expires_at > now()
                ) AS invite_active
           FROM identity.auth_user u
           LEFT JOIN LATERAL (
             SELECT latest.id, latest.expires_at, latest.used_at, latest.revoked_at
               FROM identity.auth_invite_token latest
              WHERE latest.user_id = u.id
              ORDER BY latest.created_at DESC
              LIMIT 1
           ) i ON true
           ${where}
           ORDER BY u.is_owner DESC, u."createdAt" ASC
           LIMIT $${values.length}`,
        values,
      )
      return json({ success: true, data: { items: result.rows } })
    }

    if (body.action === 'invite-create') {
      // 入参沿用 contributor_id 键名（前端历史调用），语义已是账号 ID
      const accountId = String(body.account_id || body.contributor_id || '').trim()
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(accountId)) {
        return json({ success: false, code: 'INVALID_ACCOUNT_ID', error: '账号 ID 无效' }, 400)
      }

      const accountResult = await pool.query(
        `SELECT id, status
           FROM identity.auth_user
          WHERE id = $1`,
        [accountId],
      )
      if (accountResult.rowCount !== 1) {
        return json({ success: false, code: 'ACCOUNT_NOT_FOUND', error: '账号不存在' }, 404)
      }
      const account = accountResult.rows[0]

      if (account.status === 'active') {
        return json({
          success: false,
          code: 'INVITE_ACCOUNT_ACTIVE',
          error: '该账号已激活；如需更换密码，请使用密码重置，不要重新生成邀请',
        }, 409)
      }
      if (account.status === 'disabled') {
        return json({ success: false, code: 'INVITE_ACCOUNT_DISABLED', error: '该账号已停用，不能生成邀请' }, 409)
      }

      await revokeActiveInvitesForUser(account.id)
      const invite = await createInviteToken({
        userId: account.id,
        createdBy: adminUser.id || null,
      })
      await pool.query(
        `UPDATE identity.auth_user
            SET invite_sent_at = now(),
                "updatedAt" = now()
          WHERE id = $1`,
        [account.id],
      )

      return json({
        success: true,
        data: {
          accountId: account.id,
          status: 'invited',
          inviteUrl: buildInviteUrl(invite.token),
          expiresAt: invite.expiresAt,
        },
      })
    }

    if (body.action === 'invite-send-email') {
      // 与 invite-create 同逻辑生成邀请，并直接向预建账号的真实邮箱发送激活邮件。
      // 入参沿用 contributor_id 键名（前端历史调用），语义已是账号 ID
      const accountId = String(body.account_id || body.contributor_id || '').trim()
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(accountId)) {
        return json({ success: false, code: 'INVALID_ACCOUNT_ID', error: '账号 ID 无效' }, 400)
      }

      const accountResult = await pool.query(
        `SELECT id, status, email, name
           FROM identity.auth_user
          WHERE id = $1`,
        [accountId],
      )
      if (accountResult.rowCount !== 1) {
        return json({ success: false, code: 'ACCOUNT_NOT_FOUND', error: '账号不存在' }, 404)
      }
      const account = accountResult.rows[0]

      if (account.status === 'active') {
        return json({ success: false, code: 'INVITE_ACCOUNT_ACTIVE', error: '该账号已激活，无需发送激活邮件' }, 409)
      }
      if (account.status === 'disabled') {
        return json({ success: false, code: 'INVITE_ACCOUNT_DISABLED', error: '该账号已停用，不能发送激活邮件' }, 409)
      }
      if (account.status !== 'invited') {
        return json({ success: false, code: 'INVITE_NOT_PENDING', error: '只有待激活账号可以发送激活邮件' }, 409)
      }

      // 无邮箱贡献者预建时使用 <id>@legacy.invalid 占位，不能收信，只能私发邀请链接。
      const email = String(account.email || '').trim().toLowerCase()
      if (!email || email.endsWith('@legacy.invalid') || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return json({ success: false, code: 'INVITE_EMAIL_MISSING', error: '该贡献者没有真实邮箱，请使用「生成邀请链接」私发' }, 400)
      }

      // 先预检频控再生成邀请：避免 429 拒绝时已作废旧链接，导致上一封邮件里的链接失效。
      try {
        await assertSendWindow(email, 'invite-otp')
      } catch (error) {
        if (error?.code === 'AUTH_EMAIL_RATE_LIMITED') {
          return json({ success: false, code: 'INVITE_EMAIL_RATE_LIMITED', error: '激活邮件发送过于频繁，请稍后再试' }, 429)
        }
        throw error
      }

      await revokeActiveInvitesForUser(account.id)
      const invite = await createInviteToken({
        userId: account.id,
        createdBy: adminUser.id || null,
        sentToEmail: email,
      })
      await pool.query(
        `UPDATE identity.auth_user
            SET invite_sent_at = now(),
                "updatedAt" = now()
          WHERE id = $1`,
        [account.id],
      )

      try {
        await sendInviteActivationEmail({
          user: { email, name: account.name },
          url: buildInviteUrl(invite.token),
        })
      } catch (error) {
        // 发信失败不作废已生成的邀请：重试会自动作废旧链接重新生成；频控已在 mailer 内释放。
        if (error?.code === 'AUTH_EMAIL_RATE_LIMITED') {
          return json({ success: false, code: 'INVITE_EMAIL_RATE_LIMITED', error: '激活邮件发送过于频繁，请稍后再试' }, 429)
        }
        console.error('[admin-accounts] invite-send-email failed:', error?.message || error)
        return json({ success: false, code: 'INVITE_EMAIL_SEND_FAILED', error: '激活邮件发送失败，请稍后重试' }, 502)
      }

      const [localPart, domain] = email.split('@')
      return json({
        success: true,
        data: {
          accountId: account.id,
          expiresAt: invite.expiresAt,
          to: `${localPart.slice(0, 1)}***@${domain}`,
        },
      })
    }

    if (body.action === 'invite-revoke') {
      const accountId = String(body.account_id || body.contributor_id || '').trim()
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(accountId)) {
        return json({ success: false, code: 'INVALID_ACCOUNT_ID', error: '账号 ID 无效' }, 400)
      }
      const revoked = await revokeActiveInvitesForUser(accountId)
      return json({ success: true, data: { revoked } })
    }

    if (body.action === 'contact-emails') {
      // 审核通知邮件用：按账号 id 批量取联系方式里的邮箱（管理员专用，不返回其它字段）
      const ids = Array.isArray(body.ids)
        ? body.ids
            .filter(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(id))
            .slice(0, 200)
        : []
      if (!ids.length) return json({ success: true, data: { items: [] } })
      const result = await pool.query(
        `SELECT id,
                COALESCE(NULLIF(contact_value->>'email', ''), NULLIF(contact_value->>'邮箱', ''), '') AS email
           FROM identity.auth_user
          WHERE id = ANY($1::text[])`,
        [ids],
      )
      return json({ success: true, data: { items: result.rows } })
    }

    if (body.action === 'profile-update') {
      // 投稿审核「更新我的资料」回写：只允许展示资料白名单列，不接受邮箱/昵称/状态
      const id = String(body.id || '')
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return json({ success: false, error: '账号 ID 无效' }, 400)
      const contacts = validateContact(body.contact_value || {})
      const publicContact = body.public_contact === true
      const bio = typeof body.bio === 'string' ? body.bio.trim() : null
      if (bio !== null && bio.length > 5000) return json({ success: false, error: '简介不能超过 5000 字' }, 400)
      const result = await pool.query(
        `UPDATE identity.auth_user
            SET contact_value = $2::jsonb,
                public_contact = $3,
                bio = COALESCE($4, bio),
                "updatedAt" = now()
          WHERE id = $1
          RETURNING id`,
        [id, JSON.stringify(contacts), publicContact, bio],
      )
      if (!result.rowCount) return json({ success: false, error: '账号不存在' }, 404)
      invalidatePublicProfiles([id])
      return json({ success: true, data: { id } })
    }

    if (body.action === 'profile-clear') {
      // 投稿审核「清空我的资料」：只清展示资料，不动邮箱、昵称、状态与密码
      const id = String(body.id || '')
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return json({ success: false, error: '账号 ID 无效' }, 400)
      const result = await pool.query(
        `UPDATE identity.auth_user
            SET image = NULL,
                avatar_backup = NULL,
                bio = '',
                public_bio = true,
                contact_value = '{}'::jsonb,
                public_contact = false,
                "updatedAt" = now()
          WHERE id = $1
          RETURNING id`,
        [id],
      )
      if (!result.rowCount) return json({ success: false, error: '账号不存在' }, 404)
      invalidatePublicProfiles([id])
      return json({ success: true, data: { id } })
    }

    if (body.action === 'list') {
      const query = typeof body.query === 'string' ? body.query.trim().slice(0, 100) : ''
      const limit = Math.min(100, Math.max(1, Number(body.limit) || 50))
      const values = []
      let where = ''
      if (query) {
        values.push(`%${query}%`)
        where = `WHERE name ILIKE $${values.length} OR id ILIKE $${values.length} OR contributor_legacy_id ILIKE $${values.length}`
      }
      values.push(limit)
      const result = await pool.query(
        `SELECT id, name, image, bio, public_bio, public_contact, tags,
                is_owner, show_in_contributors, contributor_legacy_id,
                status, "emailVerified", "createdAt", "activated_at"
           FROM auth_user
           ${where}
           ORDER BY is_owner DESC, show_in_contributors DESC, "createdAt" ASC
           LIMIT $${values.length}`,
        values,
      )
      return json({ success: true, data: { items: result.rows } })
    }

    if (body.action === 'update') {
      const id = String(body.id || '')
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return json({ success: false, error: '账号 ID 无效' }, 400)
      const tags = cleanTags(body.tags)
      const show = body.show_in_contributors
      const owner = body.is_owner
      const legacyId = body.contributor_legacy_id === null || body.contributor_legacy_id === ''
        ? null
        : String(body.contributor_legacy_id).trim()
      if (legacyId && legacyId.length > 100) return json({ success: false, error: '历史贡献者 ID 过长' }, 400)
      if (show !== undefined && typeof show !== 'boolean') return json({ success: false, error: '目录开关无效' }, 400)
      if (owner !== undefined && typeof owner !== 'boolean') return json({ success: false, error: '站长标识无效' }, 400)

      const result = await pool.query(
        `UPDATE auth_user
            SET tags = COALESCE($2::text[], tags),
                show_in_contributors = COALESCE($3, show_in_contributors),
                is_owner = COALESCE($4, is_owner),
                contributor_legacy_id = CASE WHEN $5::boolean THEN $6 ELSE contributor_legacy_id END,
                "updatedAt" = now()
          WHERE id = $1
          RETURNING id, name, tags, is_owner, show_in_contributors, contributor_legacy_id`,
        [id, tags, show, owner, Object.prototype.hasOwnProperty.call(body, 'contributor_legacy_id'), legacyId],
      )
      if (!result.rowCount) return json({ success: false, error: '账号不存在' }, 404)
      // tags / is_owner / show_in_contributors 影响公开目录与下拉缓存，需失效
      invalidatePublicProfiles([id])
      return json({ success: true, data: result.rows[0] })
    }

    return json({ success: false, error: '不支持的操作' }, 400)
  } catch (error) {
    if (error?.code === '23505') {
      error.status = 409
      error.message = '该历史贡献者已绑定其他账号'
    }
    return handleUserError(error, '账号管理服务暂时不可用')
  }
})
