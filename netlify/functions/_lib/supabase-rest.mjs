/**
 * 服务端 Supabase REST 客户端。
 * 仅使用 SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY，禁止导入前端代码。
 */
const REQUEST_TIMEOUT_MS = 12_000

function config() {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '')
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('缺少 SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY')
  return { url, key }
}

export async function supabaseRest(path, { method = 'GET', body, prefer, query } = {}) {
  const { url, key } = config()
  const target = new URL(`${url}/rest/v1/${path}`)
  if (query) {
    for (const [name, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') target.searchParams.set(name, String(value))
    }
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(target, {
      method,
      signal: controller.signal,
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        ...(prefer ? { Prefer: prefer } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const text = await response.text()
    let data = null
    if (text) {
      try { data = JSON.parse(text) } catch { data = text }
    }
    if (!response.ok) {
      const message = typeof data === 'object' && data
        ? data.message || data.error || data.details || `Supabase HTTP ${response.status}`
        : `Supabase HTTP ${response.status}`
      const error = new Error(message)
      error.status = response.status
      error.code = 'SUPABASE_ERROR'
      throw error
    }
    return { data, status: response.status, headers: response.headers }
  } finally {
    clearTimeout(timer)
  }
}
