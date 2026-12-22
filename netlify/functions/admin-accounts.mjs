/**
 * POST /api/admin/accounts
 * action: list | update | legacy-list | invite-create | invite-revoke
 * Supabase 管理员专用：维护作者目录、标签、历史贡献者映射和邀请激活。
 * 不返回邮箱、密码哈希、会话或完整联系方式。
 */
import { getAuthPool } from './_lib/auth-db.mjs'
import { assertSupabaseAdmin } from './admin-auth-users.mjs'
import { handleUserError, json, readJsonBody } from './_lib/user-http.mjs'
import {
  createInviteToken,
  revokeActiveInvitesForUser,
  revokeInviteByContributorId,
} from './_lib/invite-store.mjs'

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

export default async request => {
  if (request.method !== 'POST') return json({ success: false, error: 'Method not allowed' }, 405)
  try {
    const adminUser = await assertSupabaseAdmin(request)
    if (!adminUser) {
      return json({ success: false, code: 'FORBIDDEN', error: '需要管理员权限' }, 403)
    }
    const body = await readJsonBody(request, 64 * 1024)
    const pool = getAuthPool()

    if (body.action === 'legacy-list') {
      const query = typeof body.query === 'string' ? body.query.trim().slice(0, 100) : ''
      const limit = Math.min(200, Math.max(1, Number(body.limit) || 100))
      const values = []
      let where = ''
      if (query) {
        values.push(`%${query}%`)
        where = `WHERE c.name ILIKE $${values.length} OR c.id ILIKE $${values.length}`
      }
      values.push(limit)
      const result = await pool.query(
        `SELECT c.id,
                c.name,
                c.avatar,
                c.is_owner,
                c.created_at,
                (nullif(c.contact_value->>'email', '') IS NOT NULL) AS has_legacy_email,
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
           FROM public.contributors c
           LEFT JOIN identity.auth_user u ON u.contributor_legacy_id = c.id
           LEFT JOIN LATERAL (
             SELECT latest.id, latest.expires_at, latest.used_at, latest.revoked_at
               FROM identity.auth_invite_token latest
              WHERE latest.user_id = u.id
              ORDER BY latest.created_at DESC
              LIMIT 1
           ) i ON true
           ${where}
           ORDER BY c.is_owner DESC, c.created_at ASC NULLS LAST, c.id
           LIMIT $${values.length}`,
        values,
      )
      return json({ success: true, data: { items: result.rows } })
    }

    if (body.action === 'invite-create') {
      const contributorId = String(body.contributor_id || '').trim()
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(contributorId)) {
        return json({ success: false, code: 'INVALID_CONTRIBUTOR_ID', error: '历史贡献者 ID 无效' }, 400)
      }

      const contributorResult = await pool.query(
        `SELECT id, name, avatar, bio, public_bio, contact_value, public_contact,
                tags, is_owner, created_at
           FROM public.contributors
          WHERE id = $1`,
        [contributorId],
      )
      if (contributorResult.rowCount !== 1) {
        return json({ success: false, code: 'CONTRIBUTOR_NOT_FOUND', error: '历史贡献者不存在' }, 404)
      }
      const contributor = contributorResult.rows[0]

      let accountResult = await pool.query(
        `SELECT id, status, email
           FROM identity.auth_user
          WHERE contributor_legacy_id = $1
          LIMIT 1`,
        [contributorId],
      )
      let account = accountResult.rows[0]

      if (!account) {
        const sameIdResult = await pool.query(
          `SELECT id, status, contributor_legacy_id
             FROM identity.auth_user
            WHERE id = $1
            LIMIT 1`,
          [contributorId],
        )
        if (sameIdResult.rowCount > 0) {
          return json({
            success: false,
            code: 'LEGACY_ID_CONFLICT',
            error: '已存在同 ID 账号但未绑定该历史贡献者，请先在账号管理中核对绑定',
          }, 409)
        }

        const placeholderEmail = `${contributorId}@legacy.invalid`
        const inserted = await pool.query(
          `INSERT INTO identity.auth_user
             (id, name, email, "emailVerified", image, bio, public_bio,
              contact_value, public_contact, tags, is_owner, show_in_contributors,
              contributor_legacy_id, status, "createdAt", "updatedAt", invite_sent_at)
           VALUES ($1, $2, $3, false, $4, $5, $6, $7, $8, $9, $10, true, $11,
                   'invited', COALESCE($12, now()), now(), now())
           RETURNING id, status, email`,
          [
            contributor.id,
            contributor.name,
            placeholderEmail,
            contributor.avatar || null,
            contributor.bio || '',
            contributor.public_bio ?? true,
            contributor.contact_value || {},
            contributor.public_contact ?? false,
            contributor.tags || [],
            contributor.is_owner || false,
            contributor.id,
            contributor.created_at || null,
          ],
        )
        account = inserted.rows[0]
      }

      if (account.status === 'active') {
        return json({
          success: false,
          code: 'INVITE_ACCOUNT_ACTIVE',
          error: '该贡献者已激活；如需更换密码，请使用密码重置，不要重新生成邀请',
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
          contributorId,
          accountId: account.id,
          status: 'invited',
          inviteUrl: buildInviteUrl(invite.token),
          expiresAt: invite.expiresAt,
        },
      })
    }

    if (body.action === 'invite-revoke') {
      const contributorId = String(body.contributor_id || '').trim()
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(contributorId)) {
        return json({ success: false, code: 'INVALID_CONTRIBUTOR_ID', error: '历史贡献者 ID 无效' }, 400)
      }
      const revoked = await revokeInviteByContributorId(contributorId)
      return json({ success: true, data: { revoked } })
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
}
