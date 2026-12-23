/**
 * POST /api/admin/auth-users { ids: string[] }
 * 仅允许 Supabase 管理员查询当前投稿涉及的 Better Auth 账号展示信息。
 * 不返回密码、会话、连接串或完整账号目录。
 */
import { getAuthPool } from './_lib/auth-db.mjs'
import { readJsonBody, json, userHandler } from './_lib/user-http.mjs'

export async function assertSupabaseAdmin(request) {
  const token = String(request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim()
  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!token || !url || !key) return false
  try {
    const response = await fetch(`${url}/auth/v1/user`, {
      headers: { apikey: key, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) return false
    const user = await response.json()
    return user?.app_metadata?.role === 'admin' ? user : false
  } catch {
    return false
  }
}

export default userHandler(async request => {
  if (request.method !== 'POST') return json({ success: false, error: 'Method not allowed' }, 405)
  try {
    if (!await assertSupabaseAdmin(request)) {
      return json({ success: false, code: 'FORBIDDEN', error: '需要管理员权限' }, 403)
    }
    const body = await readJsonBody(request, 32 * 1024)
    const ids = [...new Set((Array.isArray(body.ids) ? body.ids : [])
      .filter(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(id)))].slice(0, 200)
    if (!ids.length) return json({ success: true, data: { users: [] } })
    const result = await getAuthPool().query(
      `SELECT id, name, email, "emailVerified"
         FROM auth_user
        WHERE id = ANY($1::text[])
        ORDER BY "createdAt" ASC`,
      [ids],
    )
    return json({
      success: true,
      data: {
        users: result.rows.map(user => ({
          id: user.id,
          name: user.name,
          email: user.email,
          emailVerified: user.emailVerified,
        })),
      },
    })
  } catch (error) {
    console.error('[admin-auth-users]', error?.message || 'unknown')
    return json({ success: false, error: '读取账号信息失败' }, 500)
  }
})
