/**
 * LrcShare 开放 API 网关（Cloudflare Worker）
 * 部署：本目录（cloudflare/）下 `npx wrangler deploy`（wrangler.toml main=open-api.js，
 *       esbuild 会把 import 的 ./shared/lang.mjs 一并打包；Dashboard 粘贴单文件的旧方式不再支持）
 * 环境变量（Worker Settings → Variables 或 wrangler secret put）：
 *   SUPABASE_URL       形如 https://spb-xxx.supabase.opentrust.net（不带尾斜杠、不带反引号）
 *   SUPABASE_ANON_KEY  anon key（仅 anon，service_role 禁止配置）
 *   SESSION_SECRET     HMAC 签名密钥，用于签发/校验 session_token（随机长字符串）
 * KV 绑定（wrangler.toml kv_namespaces）：
 *   API_KV             存鉴权快照（active key hash 列表 + 封禁 IP 列表）+ catalog 数据本体
 *
 * 设计要点：
 * - 鉴权（2026-10 升级）：所有 /v1/* 端点强制要求 X-API-Key 头（注册制，后台手动签发）；
 *   除 /v1 和 /v1/catalog 外，还要求 X-LrcShare-Session 头（从 /v1/catalog 响应获取，24h 有效）。
 *   API Key 校验走 KV 缓存（兜底 1h），封禁后调 POST /internal/refresh-keys 主动清缓存即时生效。
 * - catalog-first：调用方必须先调 GET /v1/catalog 获取 session_token，才能访问其他端点。
 *   catalog 数据本体缓存到 KV（1h），响应附带 per-client token，不走边缘缓存（no-store）。
 * - 两段式流程：搜索/列表只返回轻量歌曲摘要（id/歌名/歌手/专辑名+年份/风格/封面），
 *   调用方确认目标后再经 /v1/song/:id 获取含歌词、词曲编、comment 在内的全部数据
 * - 回源只用 anon key：数据库层 RLS + 列级收权是第二道防线
 * - 只暴露定义好的端点与字段，内部表结构不出门
 * - 隐藏歌曲（is_hidden）不过滤：网站隐藏逻辑仅作用于前台，API 全量开放
 * - 署名链路：song.comment 与 LRC 末尾统一追加「本歌词来自于:贡献者名@lrcshare.com」；
 *   phase5 起署名按歌词版本（lyric_versions）各自携带，顶层 comment = 默认版本署名
 * - 缓存：详情 1h / 列表搜索 10min（Cache API，GET 才缓存）；另有 zone 级 Cache Rule
 *   让 JSON 进 CDN 缓存（命中不进 Worker，不消耗请求额度）、WAF 速率限制拦单 IP 洪峰
 * - CORS：预检头带 Access-Control-Max-Age 24h。OPTIONS 预检按规范不带 X-API-Key，
 *   因此 WAF 白名单规则必须豁免 OPTIONS（`method ne "OPTIONS"`），否则浏览器跨域调用全部失败；
 *   缓存预检结果可避免 OPTIONS 反复进 Worker 白名单豁免路径消耗配额
 * - 目录快照 /v1/catalog：全库可搜索文本，供调用方本地负向预过滤（批量工具省无效请求）
 * - 子域治理：通配符 Route（*.lrcshare.com/*）接住任意子域。未知子域返回 HTML
 *   404 页；灰云（仅 DNS）子域不进 CF 网络，不受影响
 * - 文档站：https://api.lrcshare.com/docs/（VitePress base=/docs/，Worker 剥掉
 *   /docs 前缀反代 Pages 源站，源站内容仍在根路径）
 */

// TTML 解析采用 AMLL 官方库 @applemusic-like-lyrics/ttml（AGPL-3.0）。
// Worker 无 DOMParser，注入 @xmldom/xmldom 供其解析。
import { TTMLParser } from '@applemusic-like-lyrics/ttml'
import { DOMParser } from '@xmldom/xmldom'
import { normalizeTtmlLang, lrcLangToTtml } from './shared/lang.mjs'

// ============ 常量 ============

const SITE_DOMAIN = 'lrcshare.com'

/** ilike 模式串转义：% _ * 是 PostgREST/PG 通配符、\ 是转义符，关键词需按字面匹配 */
const escapeIlike = s => String(s).replace(/[\\%_*]/g, '\\$&')

/** URL 百分号解码：畸形编码（%zz / %E0%A4 截断序列）抛 URIError，统一转 null 由调用方回 400 */
function safeDecode(s) {
  try { return decodeURIComponent(s) } catch { return null }
}

// ============ 鉴权工具 ============

/** SHA-256 十六进制（用于 API Key 哈希校验，与后台入库时的哈希算法一致） */
async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('')
}

/** HMAC-SHA256 十六进制（用于 session_token 签名） */
async function hmacSha256Hex(secret, data) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data))
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('')
}

/**
 * 签发 session_token：base64url(payload) + "." + hmac_signature
 * payload = { client_id, iat }（iat 为毫秒时间戳）
 * token 无状态，不存库，24h 后自然失效。
 */
async function signSession(clientId, secret) {
  const payload = JSON.stringify({ client_id: clientId, iat: Date.now() })
  const payloadB64 = btoa(payload).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
  const sig = await hmacSha256Hex(secret, payloadB64)
  return `${payloadB64}.${sig}`
}

/**
 * 校验 session_token：签名 + 过期 + client_id 匹配。
 * 返回 true=通过，false=无效/过期。
 */
async function verifySession(token, secret, expectedClientId) {
  if (!token || typeof token !== 'string') return false
  const parts = token.split('.')
  if (parts.length !== 2) return false
  const [payloadB64, sig] = parts
  const expectedSig = await hmacSha256Hex(secret, payloadB64)
  if (sig !== expectedSig) return false
  try {
    const payload = JSON.parse(atob(payloadB64.replace(/-/g, '+').replace(/_/g, '/')))
    if (!payload || typeof payload.iat !== 'number' || typeof payload.client_id !== 'string') return false
    if (payload.client_id !== expectedClientId) return false
    if (Date.now() - payload.iat > SESSION_TTL_MS) return false
    return true
  } catch {
    return false
  }
}

/**
 * 获取鉴权快照（active API Key hash 列表 + 封禁 IP 列表）。
 * 两个列表合并进同一个 KV 键，使每个 /v1 请求只需 1 次 KV 读（原先鉴权要读 2 次）。
 * 优先读 KV 缓存；未命中则并行回源两个 Supabase RPC（SECURITY DEFINER）并写回。
 * 回源失败时本请求 fail-closed（空列表=全拒），但不写空快照进 KV，避免毒化缓存锁死全部 key 1h。
 * @returns {Promise<{ hashes: Set<string>, ips: Set<string> }>}
 */
async function getAuthSnapshot(env) {
  const kv = env.API_KV
  if (kv) {
    try {
      const cached = await kv.get(AUTH_SNAPSHOT_KV_KEY, { type: 'json' })
      if (cached && Array.isArray(cached.hashes) && Array.isArray(cached.ips)) {
        return { hashes: new Set(cached.hashes), ips: new Set(cached.ips) }
      }
    } catch (e) {
      // KV 读失败（配额 429 / 服务故障）→ 视为未命中，回源 Supabase，避免 API 整体 500
      console.error('[api] kv.get auth_snapshot failed, fallback to supabase', e)
    }
  }
  // KV 未命中 → 并行回源两个 RPC（原先串行两次，改并行后总耗时不增反降）
  const [keyRes, ipRes] = await Promise.all([
    pgRpc(env, 'get_active_api_key_hashes', {}),
    pgRpc(env, 'get_banned_ips', {}),
  ])
  // 回源失败（pgRpc 返 null）：本请求仍 fail-closed（空列表=全拒，安全语义不变），
  // 但绝不把空快照写进 KV——否则一次上游抖动会把全部合法 key 锁死 1h（TTL 兜底）；
  // 不缓存则下一请求立即重试回源，上游恢复即自愈
  if (!keyRes || !ipRes) {
    console.error('[api] auth snapshot origin failed, skip KV write (fail-closed this request)', { keyOk: !!keyRes, ipOk: !!ipRes })
    return { hashes: new Set(), ips: new Set() }
  }
  const hashes = keyRes.data || []
  const ips = ipRes.data || []
  if (kv) {
    // 写回 KV（TTL 兜底 1h）；不阻塞当前请求
    ctxWaitUntilSafe(env, kv.put(AUTH_SNAPSHOT_KV_KEY, JSON.stringify({ hashes, ips }), { expirationTtl: AUTH_SNAPSHOT_TTL }))
  }
  return { hashes: new Set(hashes), ips: new Set(ips) }
}

/** ctx.waitUntil 的安全包装：某些环境（如本地 dev）ctx 可能不可用 */
function ctxWaitUntilSafe(env, promise) {
  if (env.__ctx && typeof env.__ctx.waitUntil === 'function') {
    env.__ctx.waitUntil(promise)
  }
  // 没有 ctx 时 promise 自然执行（不 await 也不阻塞）
}

/**
 * 内部接口：POST /internal/refresh-keys
 * 后台封禁/启用 API Key 后调用，主动删除 KV 中的鉴权快照缓存，
 * 使封禁立即生效（否则要等 1h TTL 兜底）。快照已与封禁 IP 合并，两者会一并重建。
 * 鉴权：Authorization Bearer <Supabase admin JWT>，调 Supabase /auth/v1/user 验证。
 */
async function handleRefreshKeys(env, request) {
  const auth = request.headers.get('Authorization')
  if (!auth || !auth.startsWith('Bearer ')) {
    return jsonError(401, 'missing authorization')
  }
  const token = auth.slice(7)
  // 调 Supabase Auth 验证 JWT
  const authRes = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
    },
  })
  if (!authRes.ok) {
    return jsonError(401, 'invalid or expired session')
  }
  // JWT 有效（Supabase 返回了用户信息），执行清缓存
  const kv = env.API_KV
  if (kv) {
    await kv.delete(AUTH_SNAPSHOT_KV_KEY)
  }
  return new Response(
    JSON.stringify({ code: 200, data: { refreshed: true } }),
    { status: 200, headers: corsHeaders({ 'Content-Type': 'application/json; charset=utf-8' }) },
  )
}

/**
 * 校验管理员 JWT（内部管理端点共用）。
 * 校验方式：调 Supabase Auth /auth/v1/user，能返回用户信息即视为有效 JWT。
 * @returns {{ ok: boolean, message?: string }}
 */
async function verifyAdminJwt(env, request) {
  const auth = request.headers.get('Authorization')
  if (!auth || !auth.startsWith('Bearer ')) {
    return { ok: false, message: 'missing authorization' }
  }
  const token = auth.slice(7)
  const authRes = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!authRes.ok) return { ok: false, message: 'invalid or expired session' }
  return { ok: true }
}

/**
 * 展开特殊格式的 IP 字符串（internal）。
 * IPv6 支持 `::` 压缩写法：`2001:db8::1` → 补零到 8 组。
 * @returns 8 个分组的数组；无法解析返回 null
 */
function expandIpv6(s) {
  const bare = s.split('%')[0].toLowerCase() // 去掉 zone 标识（fe80::1%eth0）
  const halves = bare.split('::')
  if (halves.length > 2) return null
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const missing = 8 - left.length - right.length
  if (missing < 0) return null
  return [...left, ...Array(missing).fill('0'), ...right]
}

/**
 * IP 归一化（封禁统一格式）。
 * 必须与 sql/23-banned-ips.sql 的存储约定一致，否则「存的」和「比的」对不上，封禁失效。
 *   - IPv4：原样返回（如 1.2.3.4）
 *   - IPv6：取前 4 组 + '::/64'（如 2001:db8:0:0::/64）
 *     理由：完整 IPv6 最长 39 字符，超出 Analytics Engine 的 32 字节 blob 上限；
 *           封 /64 段可覆盖同一宽带用户的 IPv6 分配，是 IPv6 封禁的常规粒度。
 * @returns 归一化后的 IP；输入为空或非法 IPv6 返回 ''（不退化截断，避免不同 IP 塌缩导致误封）
 */
function normalizeIpForBan(ip) {
  if (!ip || typeof ip !== 'string') return ''
  const s = ip.trim().replace(/::?\/64$/i, '')
  if (!s) return ''
  if (!s.includes(':')) return s // IPv4 原样
  const groups = expandIpv6(s)
  if (!groups || groups.length !== 8) return ''
  const head = groups.slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':')
  return `${head}::/64`
}

/**
 * 内部接口：POST /internal/refresh-ips
 * 后台封禁/解封 IP 后调用，主动删除 KV 中的鉴权快照缓存，使变更立即生效
 * （否则要等 1h TTL 兜底）。快照已与 API Key 列表合并，两者会一并重建。
 */
async function handleRefreshIps(env, request) {
  const auth = await verifyAdminJwt(env, request)
  if (!auth.ok) return jsonError(401, auth.message)
  const kv = env.API_KV
  if (kv) {
    await kv.delete(AUTH_SNAPSHOT_KV_KEY)
  }
  return new Response(
    JSON.stringify({ code: 200, data: { refreshed: true } }),
    { status: 200, headers: corsHeaders({ 'Content-Type': 'application/json; charset=utf-8' }) },
  )
}

/**
 * 上报一次 API 调用到 Analytics Engine（fire-and-forget，失败绝不影响接口响应）。
 * 数据点结构（AE 硬限制：indexes 只能 1 个且 ≤96 字节，blobs 每项 ≤32 字节）：
 *   index1 = key_hash（64 位 hex，用于高效过滤单个 KEY）
 *   blob1  = 请求路径（如 /v1/search）
 *   blob2  = HTTP 状态码
 *   blob3  = 归一化 IP（IPv4 原样 / IPv6 取 /64 段）
 * 只统计 /v1/* 公开端点；内部管理端点不计入。
 */
function reportUsage(env, request, status, keyHash) {
  if (!env.ANALYTICS) return // 本地 dev 无 ANALYTICS 绑定，直接跳过
  try {
    const { pathname } = new URL(request.url)
    if (!pathname.startsWith('/v1')) return
    env.ANALYTICS.writeDataPoint({
      indexes: [String(keyHash || 'none').slice(0, 96)],
      blobs: [
        pathname.slice(0, 32),
        String(status),
        normalizeIpForBan(request.headers.get('CF-Connecting-IP') || '').slice(0, 32),
      ],
      doubles: [1],
    })
  } catch (e) {
    console.warn('[analytics] write failed:', e)
  }
}

/** 校验用量查询的日期参数：只接受真实存在的 YYYY-MM-DD，非法返回 ''（日期要拼进 SQL，必须在边界拦死） */
function normalizeUsageDate(v) {
  const s = typeof v === 'string' ? v.trim() : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return ''
  const t = Date.parse(`${s}T00:00:00Z`)
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== s) return ''
  return s
}

/** start→end 的 UTC 自然日跨度（含首尾）；非法或倒序返回 0 */
function usageDaySpan(start, end) {
  const s = Date.parse(`${start}T00:00:00Z`)
  const e = Date.parse(`${end}T00:00:00Z`)
  if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) return 0
  return Math.round((e - s) / 86400000) + 1
}

/**
 * 执行 Analytics Engine SQL。
 * 成功返回 { rows }；失败返回 { response }（已构造好的错误响应）。
 * 502 的 message 里附带上游报错片段，方便管理员在页面上直接看到 SQL 哪一句不合法
 * （AE 函数是 ClickHouse 子集，不支持的函数只在运行时才会暴露）。
 */
async function execUsageSql(env, sql) {
  const cfRes = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/analytics_engine/sql`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.CF_API_TOKEN}`,
        'Content-Type': 'text/plain',
      },
      body: sql,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    },
  )
  if (!cfRes.ok) {
    const text = await cfRes.text().catch(() => '')
    console.error('[usage] Analytics Engine SQL API failed:', cfRes.status, text.slice(0, 300))
    return { response: jsonError(502, `analytics query failed: ${text.slice(0, 200) || cfRes.status}`) }
  }
  const payload = await cfRes.json().catch(() => ({ data: [] }))
  return { rows: payload.data || [] }
}

/**
 * 内部接口：POST /internal/usage
 * 管理员查 API 用量，数据源为 Analytics Engine SQL API。
 * 统计口径统一为 UTC 自然日 0-24 点（与 Cloudflare 免费额度按 UTC 零点重置的口径一致），
 * 而非「从当前时刻往前推 N×24 小时」的滚动窗口。
 * 两种模式：
 *   mode='daily'  body: { start, end }            → 逐日 × KEY 的调用量（柱状图）
 *                 返回 { rows: [{ date, key_hash, calls }], start, end }
 *   mode='detail' body: { date, keyHash? }        → 指定 UTC 日的 KEY+IP 明细
 *                 返回 { rows: [{ key_hash, ip, calls, last_seen }], date }
 * 两种模式都可带 keyHash（64 位 hex）只查单个 KEY。
 * 注意：AE 写入有约 1 分钟延迟，免费版只保留 30 天；查询失败返回 502 由后台提示。
 */
async function handleUsage(env, request) {
  const auth = await verifyAdminJwt(env, request)
  if (!auth.ok) return jsonError(401, auth.message)

  if (!env.CF_ACCOUNT_ID || !env.CF_API_TOKEN) {
    return jsonError(500, 'usage analytics not configured: missing CF_ACCOUNT_ID / CF_API_TOKEN')
  }

  let body = {}
  try { body = await request.json() } catch { body = {} }

  const keyHash = typeof body.keyHash === 'string' ? body.keyHash.trim() : ''
  // SQL 注入防护：key_hash 只允许 64 位十六进制，非法直接拒绝（不拼进 SQL）
  if (keyHash && !/^[a-f0-9]{64}$/i.test(keyHash)) {
    return jsonError(400, 'invalid keyHash format')
  }
  const keyFilter = keyHash ? ` AND index1 = '${keyHash}'` : ''

  if (body.mode === 'detail') {
    // 单日明细：同一 UTC 日内的 KEY + IP 聚合，用于定位异常 IP 后直接封禁
    const date = normalizeUsageDate(body.date)
    if (!date) return jsonError(400, 'invalid date format')
    const sql = [
      'SELECT index1 AS key_hash, blob3 AS ip, count() AS calls, max(timestamp) AS last_seen',
      `FROM ${USAGE_DATASET}`,
      `WHERE timestamp >= toDateTime('${date} 00:00:00', 'Etc/UTC') AND timestamp < toDateTime('${date} 00:00:00', 'Etc/UTC') + INTERVAL '1' DAY${keyFilter}`,
      'GROUP BY key_hash, ip',
      'ORDER BY calls DESC',
      'LIMIT 1000',
    ].join(' ')
    const { rows, response } = await execUsageSql(env, sql)
    if (response) return response
    return jsonOk({ rows, mode: 'detail', date, key_hash: keyHash })
  }

  // 逐日 × KEY 分桶：日期边界用 toDateTime 对齐 UTC 零点，保证 0-24 点一个桶。
  // 注意 AE SQL 是 ClickHouse 子集：没有 toDate()，且 GROUP BY 只接受列名（不接受表达式），
  // 所以先 SELECT 出别名 day，再 GROUP BY day。
  const start = normalizeUsageDate(body.start)
  const end = normalizeUsageDate(body.end)
  if (!start || !end) return jsonError(400, 'invalid date format')
  const span = usageDaySpan(start, end)
  if (span < 1 || span > USAGE_MAX_DAYS) {
    return jsonError(400, `date range must be 1-${USAGE_MAX_DAYS} days`)
  }
  const sql = [
    "SELECT formatDateTime(timestamp, '%Y-%m-%d', 'Etc/UTC') AS day, index1 AS key_hash, count() AS calls",
    `FROM ${USAGE_DATASET}`,
    `WHERE timestamp >= toDateTime('${start} 00:00:00', 'Etc/UTC') AND timestamp < toDateTime('${end} 00:00:00', 'Etc/UTC') + INTERVAL '1' DAY${keyFilter}`,
    'GROUP BY day, key_hash',
    'ORDER BY day, calls DESC',
    'LIMIT 10000',
  ].join(' ')
  const { rows, response } = await execUsageSql(env, sql)
  if (response) return response
  // 对外契约仍用 date 字段，前端无需感知 SQL 内部别名
  return jsonOk({
    rows: rows.map(r => ({ date: r.day, key_hash: r.key_hash, calls: r.calls })),
    mode: 'daily',
    start,
    end,
    key_hash: keyHash,
  })
}

/** 上游请求超时（毫秒）：Supabase/文档站 hang 住时及时失败，不挂到平台 wall-clock 上限白占并发 */
const FETCH_TIMEOUT_MS = 8000

/** 文档站 Pages 源站（内容在根路径；/docs 前缀由 VitePress base 产生，代理时剥离） */
const DOCS_UPSTREAM = 'https://lrcshare-v3.pages.dev'

/** 歌曲摘要（列表/搜索返回）：id/歌名/歌手/专辑/风格；封面只在 album.cover（专辑封面，全站唯一封面来源）；
 *  album.artists 为专辑艺术家（TPE2/ALBUMARTIST）。
 *  歌手/专辑艺术家分别经 song_contributors / album_contributors 中间表嵌入 */
const SONG_SUMMARY_SELECT = 'id,title,album_id,genres,song_contributors(role,artist_id),albums(name,year,cover,album_contributors(artist_id))'
/** 歌曲详情（确认目标后获取全部数据，含歌词）。
 *  字段严格对齐音频标签标准（ID3v2 / Vorbis Comment）：
 *  title=TIT2/TITLE, artists=TPE1/ARTIST, album=TALB/ALBUM, year=TDRC/DATE,
 *  track=TRCK/TRACKNUMBER, disc=TPOS/DISCNUMBER, genres=TCON/GENRE,
 *  lyricist=TEXT/LYRICIST, composer=TCOM/COMPOSER, album.cover=APIC,
 *  album.artists=TPE2/ALBUMARTIST, lrc=USLT/LYRICS, comment=COMM。
 *  网站内部字段（video_url/created_at/description）不对外输出；
 *  contributor_id 仅用于在库端拼 comment 署名，不作为独立字段暴露 */
const SONG_DETAIL_SELECT =
  'id,title,aliases,album_id,track,disc,genres,contributor_id,lrc_text,song_contributors(role,artist_id),albums(name,year,cover,album_contributors(artist_id))'
/** 专辑曲目：摘要 + 曲目号/碟号 */
const ALBUM_TRACK_SELECT = 'id,title,album_id,genres,track,disc,song_contributors(role,artist_id)'
/** 专辑对象：同样只输出标签可用字段（name=TALB, year=DATE, cover=APIC, artists=TPE2）；
 *  专辑介绍/收录时间为网站内部数据，不对外 */
const ALBUM_SELECT = 'id,name,cover,year,album_contributors(artist_id)'
const ARTIST_SELECT = 'id,name,aliases,types,avatar,bio,disambiguation'
const DEFAULT_LIMIT = 20
const MAX_LIMIT = 100
const TTL_DETAIL = 3600 // 详情缓存 1h
const TTL_LIST = 600 // 列表/搜索缓存 10min

// ============ 鉴权与 catalog-first（2026-10 升级）============
// 环境变量（wrangler secret 设置）：
//   SESSION_SECRET   HMAC 签名密钥，用于签发/校验 session_token
// KV 绑定（wrangler.toml 的 kv_namespaces）：
//   API_KV           存鉴权快照（active key hash 列表 + 封禁 IP 列表）+ catalog 数据本体
const SESSION_TTL_MS = 24 * 60 * 60 * 1000 // session_token 有效期 24h
const AUTH_SNAPSHOT_KV_KEY = 'auth_snapshot' // KV 中鉴权快照（active key hash 列表 + 封禁 IP 列表）
const AUTH_SNAPSHOT_TTL = 3600 // 鉴权快照 KV 缓存 TTL（1h，兜底用，正常靠主动删即时生效）
const CATALOG_KV_KEY = 'catalog_snapshot' // KV 中 catalog 数据本体的 key
const CATALOG_KV_TTL = 3600 // catalog 数据本体 KV 缓存 TTL（1h）

// ============ IP 黑名单 + 用量统计（2026-11 升级）============
// 环境变量（wrangler secret 设置）：
//   CF_ACCOUNT_ID    Cloudflare 账户 ID
//   CF_API_TOKEN     Cloudflare API Token（权限：Account Analytics Read）
// 绑定（wrangler.toml）：
//   ANALYTICS        Analytics Engine dataset（写入点用；本地 dev 无此绑定时跳过）
const USAGE_DATASET = 'lrcshare_api_usage' // Analytics Engine 数据集名（与 wrangler.toml 一致）
const USAGE_MAX_DAYS = 30 // AE 免费版数据保留上限（天）

/** 中间表嵌入行 → 各角色 id 列表 */
const singerIdsOf = row => ((row && row.song_contributors) || []).filter(r => r.role === 'singer').map(r => r.artist_id)
const albumArtistIdsOf = a => ((a && a.album_contributors) || []).map(r => r.artist_id)

// ============ 工具 ============

function corsHeaders(extra = {}) {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': '*',
    // 预检结果缓存 24h：否则每次跨域调用都要多发一次 OPTIONS，
    // 而 OPTIONS 不携带 X-API-Key，在边缘白名单规则中被豁免放行，可被用来消耗 Worker 配额
    'Access-Control-Max-Age': '86400',
    ...extra,
  }
}

function jsonOk(data, cacheTtl) {
  const headers = corsHeaders({ 'Content-Type': 'application/json; charset=utf-8' })
  if (cacheTtl) headers['Cache-Control'] = `public, max-age=${cacheTtl}`
  return new Response(JSON.stringify({ code: 200, data }), { status: 200, headers })
}

function jsonError(status, message) {
  return new Response(JSON.stringify({ code: status, message }), {
    status,
    headers: corsHeaders({ 'Content-Type': 'application/json; charset=utf-8' }),
  })
}

/** HTML 转义（Host 等请求可控值进 HTML 前必须过这道） */
const escapeHtml = s => String(s).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

/** 未知子域（经 *.lrcshare.com 通配符路由进来的请求）返回的 HTML 404 页 */
function html404(host) {
  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>404 - 子站不存在 | LrcShare</title>
<style>
  body{margin:0;font-family:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;background:#f9fafb;color:#374151;display:flex;min-height:100vh;align-items:center;justify-content:center}
  .card{text-align:center;padding:48px 32px}
  .code{font-size:72px;font-weight:700;color:#ec4899;line-height:1}
  h1{font-size:20px;margin:16px 0 8px;color:#111827}
  p{margin:4px 0;color:#9ca3af;font-size:14px;word-break:break-all}
  a{display:inline-block;margin-top:24px;padding:8px 24px;background:#ec4899;color:#fff;text-decoration:none;border-radius:8px;font-size:14px}
  a:hover{background:#db2777}
</style>
</head>
<body>
  <div class="card">
    <div class="code">404</div>
    <h1>子站不存在</h1>
    <p>${escapeHtml(host)} 不是 LrcShare 的有效地址</p>
    <a href="https://${SITE_DOMAIN}/">返回主站</a>
  </div>
</body>
</html>`
  return new Response(html, {
    status: 404,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  })
}

/** 文档站代理：VitePress base=/docs/ 但 Pages 源站内容在根路径 → 剥掉 /docs 前缀回源。
 *  fetch 默认跟随重定向（follow），Pages 内部跳转不会把浏览器带去 pages.dev */
function proxyDocs(url, request) {
  let path = url.pathname
  if (path === '/docs' || path === '/docs/') path = '/'
  else if (path.startsWith('/docs/')) path = path.slice('/docs'.length)
  return fetch(DOCS_UPSTREAM + path + url.search, {
    method: request.method,
    headers: request.headers,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
}

/** 解析分页参数 */
function parsePage(url) {
  const q = url.searchParams
  let limit = parseInt(q.get('limit') || '', 10)
  let offset = parseInt(q.get('offset') || '', 10)
  if (!Number.isFinite(limit) || limit < 1) limit = DEFAULT_LIMIT
  if (limit > MAX_LIMIT) limit = MAX_LIMIT
  if (!Number.isFinite(offset) || offset < 0) offset = 0
  return { limit, offset }
}

/** PostgREST 查询（列表，带 total 统计） */
async function pgList(env, table, params, { limit, offset }) {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) qs.set(k, v)
  qs.set('limit', String(limit))
  qs.set('offset', String(offset))
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${table}?${qs}`, {
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
      Prefer: 'count=exact',
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!res.ok) return null
  const data = await res.json()
  const range = res.headers.get('content-range') // "0-19/532" 或 "0-19/*"
  const total = range && !range.endsWith('/*') ? Number(range.split('/')[1]) : null
  return { data, total }
}

/** PostgREST 调 RPC（GET 方式，set-returning function）：带 Prefer: count=exact 拿精确总数 */
async function pgRpc(env, fn, params) {
  const qs = new URLSearchParams(params)
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${fn}?${qs}`, {
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
      Prefer: 'count=exact',
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!res.ok) return null
  const data = await res.json()
  const range = res.headers.get('content-range') // "0-19/532" / "*/0" / "0-19/*"
  const total = range && !range.endsWith('/*') ? Number(range.split('/')[1]) : null
  return { data, total }
}

/** 分页拉全表（目录快照用）：PostgREST 单次响应有行数上限，截断会让调用方漏判，
 *  必须翻页取完（total 已知时按 total 收口，未知时按「页未取满」收口） */
async function pgListAll(env, table, params, pageSize = 1000) {
  const rows = []
  let offset = 0
  for (;;) {
    const r = await pgList(env, table, params, { limit: pageSize, offset })
    if (!r) return null
    rows.push(...r.data)
    if (r.data.length < pageSize) break
    if (r.total !== null && rows.length >= r.total) break
    offset += pageSize
    if (offset > 500000) break // 防御性上限，避免异常数据导致死循环
  }
  return rows
}

/** PostgREST 查询单条 */
async function pgOne(env, table, select, filter) {
  const qs = new URLSearchParams({ select, ...filter })
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${table}?${qs}&limit=1`, {
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!res.ok) return null
  const data = await res.json()
  return Array.isArray(data) && data.length > 0 ? data[0] : null
}

/** 批量取艺术家 id → name 映射 */
async function getArtistNameMap(env, ids) {
  const unique = [...new Set(ids)].filter(Boolean)
  if (unique.length === 0) return new Map()
  const qs = new URLSearchParams({ select: 'id,name', id: `in.(${unique.join(',')})` })
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/artists?${qs}`, {
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!res.ok) return new Map()
  const data = await res.json()
  return new Map((data || []).map(a => [a.id, a.name]))
}

/** 批量取贡献者 id → name 映射（账号化口径：走公开 RPC 读 identity.auth_user，
 *  与前端 api.ts 同源；contributors 表 phase5 归档后 REST 直读会 404，故不再直读表。
 *  停用账号仍返回昵称，保住已发布作品署名） */
async function getContributorNameMap(env, ids) {
  const unique = [...new Set(ids)].filter(Boolean)
  if (unique.length === 0) return new Map()
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/get_public_contributor_profiles`, {
    method: 'POST',
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ids: unique }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!res.ok) {
    // 降级不阻塞详情/歌词，但必须留日志：署名静默消失时便于定位 RPC/权限故障
    console.warn('[api] get_public_contributor_profiles failed, contributor names degrade to empty:', res.status)
    return new Map()
  }
  const data = await res.json()
  return new Map((data || []).map(c => [c.id, c.name]))
}

/** 歌曲内嵌的 album 对象装配（含专辑艺术家，TPE2/ALBUMARTIST） */
function buildAlbumObject(row, albumArtistNames) {
  const a = row.albums || {}
  return {
    id: row.album_id || null,
    name: a.name || '',
    year: a.year || null,
    cover: a.cover || null,
    artists: albumArtistIdsOf(a).map(id => ({ id, name: (albumArtistNames && albumArtistNames.get(id)) || '' })).filter(x => x.name),
  }
}

/** 组装对外 song 摘要（列表/搜索用，轻量） */
function mapSongSummary(row, artistNames, albumArtistNames, albumFallback) {
  const album = row.albums ? buildAlbumObject(row, albumArtistNames) : albumFallback || null
  return {
    id: row.id,
    title: row.title,
    artists: singerIdsOf(row).map(id => ({ id, name: artistNames.get(id) || '' })).filter(a => a.name),
    album,
    genres: row.genres || [],
  }
}

/** 摘要集合统一装配：批量查歌手名与专辑艺术家名 */
async function assembleSummaries(env, rows, albumFallback) {
  if (!rows || rows.length === 0) return []
  const artistIds = []
  const albumArtistIds = []
  for (const r of rows) {
    artistIds.push(...singerIdsOf(r))
    if (r.albums) albumArtistIds.push(...albumArtistIdsOf(r.albums))
  }
  const [artistNames, albumArtistNames] = await Promise.all([
    getArtistNameMap(env, artistIds),
    getArtistNameMap(env, albumArtistIds),
  ])
  return rows.map(r => mapSongSummary(r, artistNames, albumArtistNames, albumFallback))
}

/** 搜索结果装配：裸 RPC 查歌曲行（select 不带嵌套资源，函数内部排序保真），
 *  再批量补 song_contributors / albums 关联数据。
 *  背景：PostgREST 对 RPC 的 select 带嵌套资源 + limit 时会生成无 ORDER BY 的
 *  LEFT JOIN 外层查询，join 会打乱函数输出顺序（hash join 按 join 键聚簇，
 *  limit=10 时整页结果曾变为同一专辑的歌曲）。裸查 + 表级补查彻底规避
 *  （表级 select 嵌套是普通表查询，不受此影响）。 */
async function enrichSongRows(env, rows) {
  if (!rows || rows.length === 0) return []
  const songIds = [...new Set(rows.map(r => r.id).filter(Boolean))]
  const albumIds = [...new Set(rows.map(r => r.album_id).filter(Boolean))]
  const inList = ids => `in.(${ids.map(id => `"${id}"`).join(',')})`
  const [contribRes, albumRes] = await Promise.all([
    songIds.length
      ? pgList(env, 'song_contributors', { select: 'song_id,role,artist_id', song_id: inList(songIds) }, { limit: 1000, offset: 0 })
      : { data: [] },
    albumIds.length
      ? pgList(env, 'albums', { select: ALBUM_SELECT, id: inList(albumIds) }, { limit: 1000, offset: 0 })
      : { data: [] },
  ])
  if (!contribRes || !albumRes) return null
  const contribsBySong = new Map()
  for (const c of contribRes.data || []) {
    if (!contribsBySong.has(c.song_id)) contribsBySong.set(c.song_id, [])
    contribsBySong.get(c.song_id).push({ role: c.role, artist_id: c.artist_id })
  }
  const albumById = new Map((albumRes.data || []).map(a => [a.id, a]))
  for (const r of rows) {
    r.song_contributors = contribsBySong.get(r.id) || []
    r.albums = albumById.get(r.album_id) || null
  }
  return rows
}

/** 组装对外 album 对象 */
function mapAlbum(row, artistNames) {
  return {
    id: row.id,
    name: row.name,
    year: row.year || null,
    cover: row.cover || null,
    artists: albumArtistIdsOf(row).map(id => ({ id, name: artistNames.get(id) || '' })).filter(a => a.name),
  }
}

// ============ 端点处理 ============

function apiIndex() {
  return jsonOk({
    name: 'LrcShare API',
    version: 'v1',
    homepage: `https://${SITE_DOMAIN}`,
    docs: `https://api.${SITE_DOMAIN}/docs/`,
    endpoints: {
      search: '/v1/search?keyword=|title=&artist=&type=song|album|artist|lyric (artist 可重复传值=多艺人数组，见文档)',
      catalog: '/v1/catalog',
      songs: '/v1/songs?limit=&offset=',
      song: '/v1/song/:id',
      lyric: '/v1/lyric/:id',
      albums: '/v1/albums?limit=&offset=',
      album: '/v1/album/:id',
      artists: '/v1/artists?limit=&offset=',
      artist: '/v1/artist/:id',
      artistSongs: '/v1/artist/:id/songs',
    },
  })
}

// ---------- 搜索 ----------

async function handleSearch(env, url) {
  const keyword = (url.searchParams.get('keyword') || '').trim()
  const title = (url.searchParams.get('title') || '').trim()
  // artist 支持重复传值（?artist=A&artist=B）→ 数组模式：每个元素视为一个完整艺人名（调用方已拆好），
  // 库端按元素 AND 精确匹配，不做斜杠再拆分；单值仍走 p_artist 字符串模式（服务端可斜杠拆分，模糊兜底）
  const artistValues = url.searchParams.getAll('artist').map(v => v.trim()).filter(Boolean)
  const artist = artistValues.length === 1 ? artistValues[0] : ''
  const artistArr = artistValues.length > 1 ? artistValues : null
  const type = url.searchParams.get('type') || 'song'
  const { limit, offset } = parsePage(url)
  if (!['song', 'album', 'artist', 'lyric'].includes(type)) {
    return jsonError(400, 'invalid type, must be one of: song, album, artist, lyric')
  }

  // 结构化查询：title（歌名/专辑名）× artist（演唱者/专辑艺术家，均含别名），AND 语义。
  // 面向打标工具（关键词来自文件 tag 的 TIT2/TPE1、TALB/TPE2）；别名匹配在库端 RPC 完成
  if (title || artist || artistArr) {
    if (keyword) return jsonError(400, 'keyword and title/artist are mutually exclusive')
    if (type !== 'song' && type !== 'album') {
      return jsonError(400, 'title/artist only supports type=song or type=album')
    }
    // artist 数组模式仅 song 维度支持（专辑结构化 RPC 未升级，避免静默降级成仅首元素）
    if (artistArr && type === 'album') {
      return jsonError(400, 'multiple artist parameters only support type=song')
    }
    return type === 'song'
      ? handleSongSearchStructured(env, title, artist, artistArr, limit, offset)
      : handleAlbumSearchStructured(env, title, artist, limit, offset)
  }

  if (!keyword) return jsonError(400, 'missing required parameter: keyword (or title/artist)')

  if (type === 'song') {
    // 复用库端 search_songs RPC（title + aliases 数组模糊匹配）。
    // select 必须裸列（无嵌套资源）：函数内部排序才不被 PostgREST 的
    // join 外层查询打乱；关联数据由 enrichSongRows 批量补齐
    const result = await pgRpc(env, 'search_songs', { p_q: keyword, select: 'id,title,album_id,genres', limit: String(limit), offset: String(offset) })
    if (!result) return jsonError(502, 'upstream error')
    const rows = await enrichSongRows(env, result.data || [])
    if (!rows) return jsonError(502, 'upstream error')
    const items = await assembleSummaries(env, rows)
    return jsonOk({ keyword, type, total: result.total, items }, TTL_LIST)
  }

  if (type === 'album') {
    const result = await pgList(env, 'albums', { select: ALBUM_SELECT, name: `ilike.*${escapeIlike(keyword)}*`, order: 'name.asc' }, { limit, offset })
    if (!result) return jsonError(502, 'upstream error')
    const artistNames = await getArtistNameMap(env, result.data.flatMap(a => albumArtistIdsOf(a)))
    const items = result.data.map(a => mapAlbum(a, artistNames))
    return jsonOk({ keyword, type, total: result.total, items }, TTL_LIST)
  }

  if (type === 'artist') {
    const result = await pgList(env, 'artists', { select: ARTIST_SELECT, is_show: 'eq.true', name: `ilike.*${escapeIlike(keyword)}*`, order: 'name.asc' }, { limit, offset })
    if (!result) return jsonError(502, 'upstream error')
    const items = result.data.map(a => ({
      id: a.id,
      name: a.name,
      aliases: a.aliases || [],
      types: a.types || [],
      avatar: a.avatar || null,
      bio: a.bio || null,
      disambiguation: a.disambiguation || null,
    }))
    return jsonOk({ keyword, type, total: result.total, items }, TTL_LIST)
  }

  // type === 'lyric'：歌词内容模糊匹配（关键词中的逗号/括号会破坏 PostgREST or 语法，剔除；通配符转义见 escapeIlike）
  const kw = keyword.replace(/[(),]/g, ' ').trim()
  if (!kw) return jsonOk({ keyword, type, total: null, items: [] }, TTL_LIST)
  const kwEsc = escapeIlike(kw)
  const or = `(lrc_text.ilike.*${kwEsc}*,lyrics_text.ilike.*${kwEsc}*)`
  const result = await pgList(
    env,
    'songs',
    { select: SONG_SUMMARY_SELECT, status: 'eq.published', or, order: 'created_at.desc' },
    { limit, offset },
  )
  if (!result) return jsonError(502, 'upstream error')
  const items = await assembleSummaries(env, result.data)
  return jsonOk({ keyword, type, total: result.total, items }, TTL_LIST)
}

// ---------- 结构化搜索（title/artist → 库端 RPC） ----------

async function handleSongSearchStructured(env, title, artist, artistArr, limit, offset) {
  // select 必须裸列（无嵌套资源）：同 keyword 搜索，保函数输出序，关联由 enrichSongRows 补齐
  const params = { select: 'id,title,album_id,genres', limit: String(limit), offset: String(offset) }
  if (title) params.p_title = title
  // artist 数组模式 → p_artist_arr（PostgREST GET 按 PG 数组字面量解析，JSON 数组会 400）：
  // 每元素=调用方拆好的完整艺人名，AND 精确匹配；元素内反斜杠/双引号按 PG 语法转义
  if (artistArr) {
    params.p_artist_arr = '{' + artistArr.map(e => '"' + e.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"').join(',') + '}'
  }
  else if (artist) params.p_artist = artist
  const result = await pgRpc(env, 'search_songs_structured', params)
  if (!result) return jsonError(502, 'upstream error')
  const rows = await enrichSongRows(env, result.data || [])
  if (!rows) return jsonError(502, 'upstream error')
  const items = await assembleSummaries(env, rows)
  return jsonOk({ title, artist: artistArr || artist, type: 'song', total: result.total, items }, TTL_LIST)
}

async function handleAlbumSearchStructured(env, title, artist, limit, offset) {
  const params = { select: ALBUM_SELECT, limit: String(limit), offset: String(offset) }
  if (title) params.p_name = title
  if (artist) params.p_artist = artist
  const result = await pgRpc(env, 'search_albums_structured', params)
  if (!result) return jsonError(502, 'upstream error')
  const artistNames = await getArtistNameMap(env, (result.data || []).flatMap(a => albumArtistIdsOf(a)))
  const items = (result.data || []).map(a => mapAlbum(a, artistNames))
  return jsonOk({ title, artist, type: 'album', total: result.total, items }, TTL_LIST)
}

// ---------- 目录快照（负向预过滤用） ----------

/** 全库可搜索文本快照：已发布歌曲的 title/aliases + 可见艺术家（is_show is not false，与
 *  search_songs v3 一致，覆盖演唱/词/曲/编四路关联）的 name/aliases + 专辑名。
 *  覆盖范围必须 ⊇ /v1/search 的全部匹配范围，才能保证调用方的负向过滤不漏判：
 *  「查询串（整串或任意 title/artist 切分）不在快照文本中 ⇒ 搜索必然 0 结果 ⇒ 可安全跳过请求」 */
/**
 * 目录快照：全库可搜索文本，供调用方本地负向预过滤。
 * 2026-10 升级：
 *   - 数据本体缓存到 KV（1h），避免每次打 Supabase；
 *   - 响应附带 per-client session_token（HMAC 签名，绑定 key_hash）；
 *   - 不走边缘缓存（Cache-Control: no-store），否则 token 会串给所有客户端。
 */
async function handleCatalog(env, clientKeyHash) {
  // 1. 从 KV 读 catalog 数据本体；KV 无值则回源 Supabase 并写回 KV
  const kv = env.API_KV
  let snapshot = null
  if (kv) {
    try {
      snapshot = await kv.get(CATALOG_KV_KEY, { type: 'json' })
    } catch (e) {
      // KV 读失败（配额 429 / 服务故障）→ 视为未命中，回源 Supabase，避免 API 整体 500
      console.error('[api] kv.get catalog_snapshot failed, fallback to supabase', e)
    }
  }
  if (!snapshot) {
    const [songs, artists, albums] = await Promise.all([
      pgListAll(env, 'songs', { select: 'title,aliases', status: 'eq.published', order: 'id.asc' }),
      pgListAll(env, 'artists', { select: 'name,aliases', or: '(is_show.neq.false,is_show.is.null)', order: 'id.asc' }),
      pgListAll(env, 'albums', { select: 'name', order: 'id.asc' }),
    ])
    if (!songs || !artists || !albums) return jsonError(502, 'upstream error')

    const tokens = new Set()
    const add = v => {
      const s = String(v || '').trim().toLowerCase()
      if (s) tokens.add(s)
    }
    for (const s of songs) {
      add(s.title)
      for (const a of s.aliases || []) add(a)
    }
    for (const a of artists) {
      add(a.name)
      for (const al of a.aliases || []) add(al)
    }
    for (const a of albums) add(a.name)

    snapshot = {
      generated_at: new Date().toISOString(),
      songs: songs.length,
      artists: artists.length,
      albums: albums.length,
      text: [...tokens].join('\n'),
    }
    if (kv) {
      // 写回 KV（TTL 1h），不阻塞当前请求
      ctxWaitUntilSafe(env, kv.put(CATALOG_KV_KEY, JSON.stringify(snapshot), { expirationTtl: CATALOG_KV_TTL }))
    }
  }

  // 2. 签发 per-client session_token（绑定 key_hash，24h 有效）
  const sessionToken = await signSession(clientKeyHash, env.SESSION_SECRET)

  // 3. 返回（no-store：禁止边缘缓存，否则 token 会串）
  return new Response(
    JSON.stringify({ code: 200, data: { ...snapshot, session_token: sessionToken } }),
    {
      status: 200,
      headers: corsHeaders({
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      }),
    },
  )
}

// ---------- 歌曲 ----------

async function handleSongs(env, url) {
  const { limit, offset } = parsePage(url)
  const result = await pgList(env, 'songs', { select: SONG_SUMMARY_SELECT, status: 'eq.published', order: 'created_at.desc' }, { limit, offset })
  if (!result) return jsonError(502, 'upstream error')
  const items = await assembleSummaries(env, result.data)
  return jsonOk({ total: result.total, limit, offset, items }, TTL_LIST)
}

// ---------- 歌词行表合成（phase4）+ 歌词版本（phase5） ----------

/** 读一首歌的歌词行表（所有版本，分页拉全；version_id 用于按版本归属分组） */
async function getLyricVersions(env, songId) {
  return pgListAll(env, 'song_lyric_lines', {
    song_id: `eq.${songId}`,
    select: 'version_id,lang,kind,seq,time_ms,end_ms,text',
    order: 'seq.asc',
  })
}

/** 读一首歌的歌词版本元数据（RLS 只放行 published） */
async function getSongLyricVersionMetas(env, songId) {
  return pgListAll(env, 'lyric_versions', {
    song_id: `eq.${songId}`,
    select: 'id,format,source,external_id,ttml_text,langs,status,is_primary,contributor_id,source_credit,created_at',
    order: 'created_at.asc',
  })
}

/** 版本排序（tab 优先级，D2 决策）：管理员置顶 > 格式 TTML > 逐字 > 行级 > 投稿时间 */
const VERSION_FORMAT_ORDER = { ttml: 0, enhanced: 1, lrc: 2 }
function sortLyricVersions(list) {
  return (list || []).slice().sort((a, b) => {
    const p = (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0)
    if (p) return p
    const f = (VERSION_FORMAT_ORDER[a.format] ?? 9) - (VERSION_FORMAT_ORDER[b.format] ?? 9)
    if (f) return f
    return String(a.created_at || '').localeCompare(String(b.created_at || ''))
  })
}

/** 版本署名：用户版 = 贡献者名（无则站名）；ttml-hub 版 = TTML metadata 贡献者（无则来源标注） */
function versionCreditOf(v, contributorNames) {
  if (v.source === 'ttml-hub') return v.source_credit || '本歌词来自于:LunaBeat TTML 歌词站@lrcshare.com'
  const name = v.contributor_id ? contributorNames.get(v.contributor_id) : null
  return name ? `本歌词来自于:${name}@${SITE_DOMAIN}` : `本歌词来自于:${SITE_DOMAIN}`
}

/** 行表按 version_id 分组 → Map<version_id, (lang,kind) versions[]> */
function groupLinesByVersion(rows) {
  const byId = new Map()
  for (const r of rows) {
    let list = byId.get(r.version_id)
    if (!list) { list = []; byId.set(r.version_id, list) }
    list.push(r)
  }
  const out = new Map()
  for (const [vid, list] of byId) out.set(vid, groupVersions(list))
  return out
}

/** 行表 → versions（每个 (lang,kind) 一个版本，rows 按 seq 排） */
function groupVersions(rows) {
  const map = new Map()
  for (const r of rows) {
    const key = `${r.lang}|${r.kind}`
    let v = map.get(key)
    if (!v) { v = { lang: r.lang, kind: r.kind, rows: [] }; map.set(key, v) }
    v.rows.push({ seq: r.seq, time_ms: r.time_ms, end_ms: r.end_ms, text: r.text })
  }
  return [...map.values()]
}

/** primary_lang = original 版本里行数最多的 lang */
function derivePrimaryLang(versions) {
  const counts = {}
  for (const v of versions) {
    if (v.kind !== 'original') continue
    counts[v.lang] = (counts[v.lang] || 0) + v.rows.length
  }
  let best = null
  for (const lang of Object.keys(counts)) {
    if (best === null || counts[lang] > counts[best]) best = lang
  }
  return best
}

/** 毫秒 → mm:ss.xxx（三位毫秒，不舍入，与歌词滚动姬一致） */
function formatLyricTime(ms) {
  if (ms == null) return null
  const mm = Math.floor(ms / 60000)
  const ss = Math.floor((ms % 60000) / 1000)
  const xxx = ms % 1000
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(xxx).padStart(3, '0')}`
}

/** 剥词标签（<偏移毫秒[:词长毫秒]> → 只留文本），line 格式用（双值词长标签一并剥除） */
function stripWordTags(text) {
  return String(text || '').replace(/<\d{1,6}(?::\d{1,6})?>/g, '')
}

/** 词标签相对偏移 → 绝对时间（enhanced 格式用）：<偏移毫秒> → <mm:ss.xxx绝对>；首个词补行时间标签。
 *  词长（:<词长>）在 enhanced LRC 中无表达位，忽略之（偏移绝对化不受影响） */
function composeEnhancedText(text, timeMs, endMs) {
  const s = String(text || '')
  if (!/<\d{1,6}(?::\d{1,6})?>/.test(s)) return s // 无词标签 → 降级为 line（原样）
  const converted = s.replace(/<(\d{1,6})(?::\d{1,6})?>/g, (_, off) => `<${formatLyricTime(timeMs + Number(off))}>`)
  // 首词绝对时间=行首时不重复前置行时间标签（与前端 lyricLines.ts 同逻辑，往返幂等）
  const firstTag = converted.match(/^<(\d{1,3}):(\d{2})[.:](\d{2,3})>/)
  let noDupHead = false
  if (firstTag) {
    const frac = firstTag[3]
    const msPart = frac.length === 2 ? parseInt(frac, 10) * 10 : parseInt(frac, 10)
    const firstMs = parseInt(firstTag[1], 10) * 60000 + parseInt(firstTag[2], 10) * 1000 + msPart
    noDupHead = firstMs === timeMs
  }
  // 尾随标签已是行结束时间时不重复追加（往返幂等，避免 …<end><end> 叠加）
  const endTag = endMs != null ? `<${formatLyricTime(endMs)}>` : ''
  const appendEnd = !!endTag && !converted.endsWith(endTag)
  const headTag = `<${formatLyricTime(timeMs)}>`
  let out = noDupHead ? converted : `${headTag}${converted}`
  if (appendEnd) out += endTag
  // 收缩存量重复（旧数据自愈，与前端 lyricLines.ts 同逻辑）：行首连续相同的行时间标签、行尾连续相同的 end 标签各只留 1 个
  const esc = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  out = out.replace(new RegExp(`^(?:${esc(headTag)})+`), headTag)
  if (endTag) out = out.replace(new RegExp(`(?:${esc(endTag)})+$`), endTag)
  return out
}

/** 词标签相对偏移 → 绝对时间（verbatim 格式用）：每词前补 [mm:ss.xxx绝对]，无独立行首、无行尾（末词结束由播放器兜底）。
 *  词长在 verbatim LRC 中无表达位，忽略之（偏移绝对化不受影响） */
function composeVerbatimText(text, timeMs, endMs) {
  const s = String(text || '')
  if (!/<\d{1,6}(?::\d{1,6})?>/.test(s)) {
    // 无词标签 → 降级为 line（单词 verbatim 与 line 同形）
    return `[${formatLyricTime(timeMs)}]${s}`
  }
  const words = parseWordTags(s)
  let out = words.map(w => `[${formatLyricTime(timeMs + w.offset_ms)}]${w.text}`).join('')
  if (endMs != null) out += `[${formatLyricTime(endMs)}]`
  return out
}

/**
 * BCP47 层级匹配：请求码与版本码精确相等，或请求码是版本码的前缀。
 * 例：请求 zh-Hant 命中 zh-Hant-HK / zh-Hant-TW；请求 zh 命中全部中文子标签；
 * 传基础码的老客户端无需改动即可拿到细分地区版本。
 */
function langMatches(want, have) {
  if (!want || !have) return false
  if (want === have) return true
  return have.toLowerCase().startsWith(want.toLowerCase() + '-')
}

/** 选中版本：original(lyricLang) + 命中 translationLangs 的非 original 版本 */
function selectVersions(versions, lyricLang, translationLangs) {
  const selected = []
  const wantAll = translationLangs.includes('all')
  const originals = versions.filter(v => v.kind === 'original')
  // 原文：精确 lang 优先；无精确时按 BCP47 层级命中一个（如请求 zh-Hant 命中 zh-Hant-HK）。
  // 层级命中只取一个，避免港繁/台繁两套原文同时间戳混排
  if (lyricLang) {
    const exact = originals.filter(v => v.lang === lyricLang)
    if (exact.length) {
      selected.push(...exact)
    } else {
      const fuzzy = originals.find(v => langMatches(lyricLang, v.lang))
      if (fuzzy) selected.push(fuzzy)
    }
  }
  for (const v of versions) {
    if (v.kind === 'original') continue
    // 译文/音译：精确或层级命中均收录（同一请求命中多版本时并列保留）
    if (wantAll || translationLangs.some(w => w === v.lang || langMatches(w, v.lang))) {
      selected.push(v)
    }
  }
  return selected
}

/** 补齐公共行：非 original 版本补齐 original 中该版本没有对应 time_ms 的行（Hello/NONONO 等公共行，翻译版本也完整） */
function fillCommonRows(versions) {
  const original = versions.find(v => v.kind === 'original')
  if (!original) return versions
  for (const v of versions) {
    if (v.kind === 'original') continue
    const vTimeSet = new Set(v.rows.map(r => r.time_ms).filter(t => t != null))
    const fill = original.rows
      .filter(r => r.time_ms != null && !vTimeSet.has(r.time_ms))
      .map(r => ({ seq: r.seq, time_ms: r.time_ms, end_ms: r.end_ms, text: r.text }))
    if (fill.length) {
      v.rows = [...v.rows, ...fill].sort((a, b) => (a.time_ms !== b.time_ms ? a.time_ms - b.time_ms : a.seq - b.seq))
    }
  }
  return versions
}

/**
 * 跨版本容器合并行（词级目标用：lyric_lines 结构化 / ttml / enhanced / verbatim）。
 * 容器质量序：原生 TTML 拆行（词级）> enhanced 行表（词级）> lrc 行表（行级）。
 * 同一 (lang,kind) 高质量容器先占坑，低质量容器只补它独有的译文/罗马音（只补不覆盖，
 * 两套时间轴绝不混排）——避免「用户逐行 LRC（is_primary）+ Hub 词级 TTML 并存」时
 * 词级数据被跳过、行级 LRC 冒充词级（假 TTML）。
 * 元数据行（time_ms==null 的 [ti:]/[ar:] 等）歌级收集后挂到首个 original 版本，
 * 合成 LRC/TTML 时由 dedupeMeta 去重，信息不丢。
 */
function mergeVersionsForWord(versionMetas, linesByVersion) {
  const rank = f => (f === 'ttml' ? 0 : f === 'enhanced' ? 1 : 2)
  const ordered = (versionMetas || [])
    .filter(m => (linesByVersion.get(m.id) || []).length > 0)
    .slice()
    .sort((a, b) => rank(a.format) - rank(b.format))

  const map = new Map()
  const metaRows = []
  for (const meta of ordered) {
    for (const v of linesByVersion.get(meta.id) || []) {
      const key = `${v.lang}|${v.kind}`
      if (!map.has(key)) {
        // source_vid = 占坑容器版本 id（高质量先占坑）：合成署名 / lyric_lines 输出来源据此取值，
        // 保证「歌词内容来自哪个版本，署名就署哪个版本」（只补不覆盖，低质量容器不改变占坑归属）
        map.set(key, { lang: v.lang, kind: v.kind, rows: (v.rows || []).filter(r => r.time_ms != null), source_vid: meta.id })
      }
      for (const r of v.rows || []) {
        if (r.time_ms == null) metaRows.push(r)
      }
    }
  }
  const versions = [...map.values()]
  // 主语言 original（歌词行数最多）排最前：Lyrico 插件端取第一个 original 作为逐字原文，
  // 多语言 TTML（如中英双原文）时必须保证主语言胜出
  const origCount = new Map()
  for (const v of versions) {
    if (v.kind === 'original') origCount.set(v.lang, (origCount.get(v.lang) || 0) + v.rows.length)
  }
  const primaryLang = [...origCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
  if (primaryLang != null) {
    versions.sort((a, b) => {
      const aPri = a.kind === 'original' && a.lang === primaryLang
      const bPri = b.kind === 'original' && b.lang === primaryLang
      return (bPri ? 1 : 0) - (aPri ? 1 : 0)
    })
  }
  // 元数据行挂到主 original（合成 LRC/TTML 时 dedupeMeta 去重，结构化输出原样带出，信息不丢）
  if (metaRows.length && versions.length) {
    const target = versions.find(v => v.kind === 'original') || versions[0]
    target.rows = [...target.rows, ...metaRows]
  }
  return versions
}

/** 元数据行 key（[ti:xxx] → ti） */
function metaKeyOf(line) {
  const m = String(line).match(/^\[([A-Za-z]+):/)
  return m ? m[1].toLowerCase() : ''
}

/** 元数据行去重 + 按 key 序（ti/ar/al/by/其他） */
function dedupeMeta(metaLines) {
  const keyRank = { ti: 0, ar: 1, al: 2, by: 3 }
  const seen = new Set()
  return [...metaLines]
    .sort((a, b) => (keyRank[metaKeyOf(a)] ?? 4) - (keyRank[metaKeyOf(b)] ?? 4))
    .filter(line => {
      const key = metaKeyOf(line)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
}

/**
 * 音译行词间空格规范化（仅 LRC 文本合成层）：
 * TTML sidecar 音译 <span> 之间无空格文本（AMLL 解析 endsWithSpace=false），
 * 直接合成 LRC 剥掉词标签后拉丁音节挤成一串（nungmoucesok…）无法阅读。
 * 此处按词标签分词后词间统一补一个空格（每个词先 rstrip 已有尾空格，避免重复），
 * 词标签结构完整保留（enhanced/verbatim 的逐字时间戳不丢）；无词标签的整行音译仅 trim。
 * 原文（汉字）不调用——汉字无需空格分词，且源 span 间空格已由 endsWithSpace 正确标记。
 */
function normalizeRomanWordSpaces(text) {
  const s = String(text || '')
  if (!/<\d{1,6}(?::\d{1,6})?>/.test(s)) return s.trim()
  const words = parseWordTags(s)
  return words.map((w, i) => {
    const wordText = w.text.replace(/\s+$/g, '')
    // 与 syllablesToText 同规则：首词偏移 0 且无词长时省略标签，其余保留 <偏移:词长>
    const piece = (w.offset_ms === 0 && w.duration_ms <= 0)
      ? wordText
      : `<${w.offset_ms}:${w.duration_ms}>${wordText}`
    return (i === 0 ? '' : ' ') + piece
  }).join('')
}

/** 合成 LRC 文本（line/enhanced/verbatim）：元数据头部 + 选中版本歌词合并 + 稳定排序 + 格式化 */
function composeLrc(versions, format) {
  const lines = []
  const meta = []
  for (const v of versions) {
    for (const r of v.rows) {
      if (r.time_ms == null) {
        meta.push(r.text) // 元数据行（完整 [ti:xxx]）
        continue
      }
      // 音译行词间补空格（拉丁音节分词，仅 LRC 文本；原文汉字不动）
      const rowText = v.kind === 'romanization' ? normalizeRomanWordSpaces(r.text) : r.text
      lines.push({ time_ms: r.time_ms, end_ms: r.end_ms, kind: v.kind, lang: v.lang, text: rowText })
    }
  }
  lines.sort((a, b) => {
    if (a.time_ms !== b.time_ms) return a.time_ms - b.time_ms
    const rank = k => (k === 'original' ? 0 : k === 'translation' ? 1 : 2)
    return rank(a.kind) - rank(b.kind) || a.lang.localeCompare(b.lang)
  })
  // 同戳同文本去重（剥词标签后比较；排序后 original 在最前，公共行/重复堆行以原文为准）
  const seenLine = new Set()
  const deduped = lines.filter(l => {
    const key = `${l.time_ms}|${stripWordTags(l.text).trim()}`
    if (seenLine.has(key)) return false
    seenLine.add(key)
    return true
  })
  const body = deduped.map(l => {
    if (format === 'verbatim') return composeVerbatimText(l.text, l.time_ms, l.end_ms) // 无独立行首，词1时间=行时间
    const text = format === 'enhanced' ? composeEnhancedText(l.text, l.time_ms, l.end_ms) : stripWordTags(l.text)
    return `[${formatLyricTime(l.time_ms)}]${text}`
  }).join('\n')
  const head = dedupeMeta(meta).join('\n')
  return head ? `${head}\n${body}` : body
}

/** 毫秒 → TTML clock-time HH:MM:SS.mmm */
function formatTtmlTime(ms) {
  const hh = Math.floor(ms / 3600000)
  const mm = Math.floor((ms % 3600000) / 60000)
  const ss = Math.floor((ms % 60000) / 1000)
  const xxx = ms % 1000
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(xxx).padStart(3, '0')}`
}

/** XML 转义 */
function escapeXml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]))
}

/** 解析 text 词标签 → [{text, offset_ms, duration_ms}]；无标签则整行一个词。
 *  双值标签 <偏移:词长> 解析词长（演唱时长，用于 TTML span end 精确还原）；
 *  旧格式 <偏移> 词长为 0（消费方按下一词起始派生，行为与原先一致） */
function parseWordTags(text) {
  const s = String(text || '')
  const tokens = s.split(/<(\d{1,6})(?::(\d{1,6}))?>/)
  const words = []
  let offset = 0
  let duration = 0
  // split 带捕获组分隔：tokens[i%3===0] 是文本位（前置标签由其前面的 tokens[i-2]/tokens[i-1] 承载），
  // tokens[i%3===1] 偏移、tokens[i%3===2] 词长——标签作用于其后的下一个文本（首文本无前置标签 = 偏移 0）
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]
    if (i % 3 === 0) {
      if (tok) words.push({ text: tok, offset_ms: offset, duration_ms: duration })
    } else if (i % 3 === 1) {
      offset = Number(tok)
      duration = 0 // 旧格式无词长，默认 0（词长位若参与捕获会在 i%3===2 覆盖）
    } else {
      duration = tok != null ? Number(tok) : 0
    }
  }
  if (words.length === 0) words.push({ text: s, offset_ms: 0, duration_ms: 0 })
  return words
}

/** 合成 TTML（苹果 sidecar 形态，AMLL/Apple 生态可直接解析出原文+译文+音译）：
 *  - 正文 = original 行（<p itunes:key="Ln"> + 词级 <span>；AMLL 对无 key 的 p 整行跳过）；
 *  - 译文/音译 = head iTunesMetadata 侧车（<translations>/<transliterations>，<text for="Ln"> 按 time_ms 与原文行配对）；
 *  - 无 original 时（单译文版本等）全部行进正文兜底；
 *  - end 派生（p=下一行 begin，span=下一词 begin，末位兜底 +3000ms）；
 *  - 署名走超界时间 <p>（无 key → AMLL 不渲染；06:59:19.999 起，播放器永不渲染，工具按字幕行解析收录） */
function composeTtml(versions, credits) {
  const list = versions || []
  const originals = list.filter(v => v.kind === 'original')
  const bodyVers = originals.length ? originals : list
  const sidecarVers = originals.length ? list.filter(v => v.kind !== 'original') : []
  const metaLines = []
  const bodyRows = []
  for (const v of bodyVers) {
    for (const r of v.rows || []) {
      if (r.time_ms == null) { metaLines.push(r.text); continue }
      bodyRows.push(r)
    }
  }
  if (!bodyRows.length) return ''
  bodyRows.sort((a, b) => a.time_ms - b.time_ms)
  // 原文行 key（L1..Ln）与 time_ms → key 映射（sidecar 配对用；同时间戳首行优先）
  const keyByTime = new Map()
  const ps = []
  for (let i = 0; i < bodyRows.length; i++) {
    const line = bodyRows[i]
    const key = `L${i + 1}`
    if (!keyByTime.has(line.time_ms)) keyByTime.set(line.time_ms, key)
    const pBeginMs = line.time_ms
    const pEndMs = line.end_ms != null
      ? line.end_ms
      : (i + 1 < bodyRows.length ? bodyRows[i + 1].time_ms : line.time_ms + 3000)
    const words = parseWordTags(line.text)
    const spans = words.map((w, wi) => {
      const wBeginMs = pBeginMs + w.offset_ms
      // 词结束时间：优先词长（双值标签携带的演唱时长，保真导出）；
      // 无词长（旧格式）按下一词起始派生（间隙覆盖，Apple Music 风格），末词兜底行结束
      const wEndMs = w.duration_ms > 0
        ? wBeginMs + w.duration_ms
        : (wi + 1 < words.length ? pBeginMs + words[wi + 1].offset_ms : pEndMs)
      return `<span begin="${formatTtmlTime(wBeginMs)}" end="${formatTtmlTime(wEndMs)}">${escapeXml(w.text)}</span>`
    }).join('')
    ps.push(`<p begin="${formatTtmlTime(pBeginMs)}" end="${formatTtmlTime(pEndMs)}" itunes:key="${key}">${spans}</p>`)
  }
  // head sidecar：译文 <translations> / 音译 <transliterations>（音译 lang 本就是 BCP47 拉丁化标签原值）
  const transParts = []
  const romanParts = []
  for (const v of sidecarVers) {
    const texts = []
    for (const r of v.rows || []) {
      if (r.time_ms == null) continue
      const key = keyByTime.get(r.time_ms)
      if (!key) continue
      const text = stripWordTags(r.text)
      if (!text.trim()) continue
      texts.push(`<text for="${key}">${escapeXml(text)}</text>`)
    }
    if (!texts.length) continue
    const lang = escapeXml(lrcLangToTtml(v.lang))
    if (v.kind === 'translation') transParts.push(`<translation xml:lang="${lang}">${texts.join('')}</translation>`)
    else romanParts.push(`<transliteration xml:lang="${lang}">${texts.join('')}</transliteration>`)
  }
  const itunesMeta = (transParts.length || romanParts.length)
    ? `<iTunesMetadata xmlns="http://music.apple.com/lyric-ttml-internal">${transParts.length ? `<translations>${transParts.join('')}</translations>` : ''}${romanParts.length ? `<transliterations>${romanParts.join('')}</transliterations>` : ''}</iTunesMetadata>`
    : ''
  const metaText = metaLines.length ? dedupeMeta(metaLines).map(escapeXml).join('\n') : ''
  const meta = (metaText || itunesMeta) ? `<head><metadata>${metaText}${itunesMeta}</metadata></head>` : ''
  // 署名走超界时间 <p>（06:59:19.999 对应 LRC [419:19.999]，播放器永不渲染，但工具按字幕行解析收录）。
  // 多来源（原文/译文来自不同歌词版本，如 LunaBeat TTML + 用户投稿译文）时署名去重并列、每行错开 1s
  const creditList = Array.isArray(credits) ? credits : (credits ? [credits] : [])
  const creditPs = creditList
    .filter(Boolean)
    .map((c, i) => `<p begin="06:59:${String(19 + i).padStart(2, '0')}.999" end="06:59:${String(20 + i).padStart(2, '0')}.999">${escapeXml(c)}</p>`)
    .join('')
  const rootLang = escapeXml(lrcLangToTtml(bodyVers[0].lang))
  return `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" itunes:timing="Word" xml:lang="${rootLang}">${meta}<body><div>${ps.join('')}${creditPs}</div></body></tt>`
}

/** 选中版本 → 去重署名列表（按各版本占坑容器 source_vid 取版本署名）。
 *  跨容器合并时原文/译文可能来自不同歌词版本（如原文 LunaBeat TTML、译文用户投稿），署名并列；
 *  全部取不到时兜底 fallback（默认版本署名），保证署名永不空 */
function creditsOfVersions(versions, versionCredits, fallback) {
  const seen = new Set()
  const out = []
  for (const v of versions || []) {
    const c = v.source_vid ? versionCredits.get(v.source_vid) : null
    if (c && !seen.has(c)) { seen.add(c); out.push(c) }
  }
  if (!out.length && fallback) out.push(fallback)
  return out
}

/** TTML 原文输出时追加超界署名 <p>（仅 API 输出拼接，库内原文不动，agent/样式完整保留；
 *  06:59:19.999 对应 LRC [419:19.999]，播放器永不渲染、工具按字幕行解析收录；
 *  已含署名行则幂等跳过；结构不符时兜底插到 </body> 前/文末） */
function appendTtmlCredit(xml, credit) {
  if (!xml) return null
  if (!credit) return xml
  if (xml.includes('06:59:19.999')) return xml
  const p = `<p begin="06:59:19.999" end="06:59:20.999">${escapeXml(credit)}</p>`
  if (/<\/div>\s*<\/body>\s*<\/tt>\s*$/.test(xml)) return xml.replace(/<\/div>\s*<\/body>\s*<\/tt>\s*$/, `${p}</div></body></tt>`)
  if (/<\/body>\s*<\/tt>\s*$/.test(xml)) return xml.replace(/<\/body>\s*<\/tt>\s*$/, `${p}</body></tt>`)
  return xml + p
}

// ---------- TTML 原文 → 多语言版本（AMLL 官方库解析） ----------

/** 复用的 AMLL 解析器（Worker 无 DOMParser，注入 xmldom） */
const amllParser = new TTMLParser({ domParser: new DOMParser() })

/** 逐字音节 → text（词标签 <偏移毫秒:词长毫秒>；endsWithSpace 补空格）。
 *  词长 = 演唱时长（endTime - startTime），消费方可据此精确还原词结束时间（导出保真）；
 *  无词长（旧数据/endTime 缺失）退化为旧格式 <偏移毫秒>，向后兼容。
 *  注意：有词长时偏移为 0 也写标签（<0:596>），否则首词词长丢失 */
function syllablesToText(words, lineStart) {
  return words.map(w => {
    const wordText = w.endsWithSpace ? w.text + ' ' : w.text
    const off = w.startTime - lineStart
    const dur = typeof w.endTime === 'number' && w.endTime > w.startTime ? w.endTime - w.startTime : 0
    return off === 0 && dur <= 0 ? wordText : `<${off}:${dur}>${wordText}`
  }).join('')
}

/** 逐词提取 Ruby 注音（AMLL Syllable.ruby: RubyTag[]，每项 { text, startTime, endTime }）。
 *  行表 text 只承载基文本与词时间，注音作为行上独立的结构化字段投影（不污染字符级真相源）：
 *  - 仅输出带有效注音的词（稀疏），整行无注音返回 null，老数据行结构与原先一致；
 *  - word_index = AMLL 行内词序下标，与行表词标签 <偏移:词长> 解析出的词序一一对应
 *    （有注音的词由带 begin/end 的 rt 推导，必然携带词时间标签）；
 *  - syllables 与 Lyrico structured 词第 4 元素同构：[[音节起点ms, 音节终点ms, "注音"], ...]，
 *    一个基文本可对应多个音节（多音节注音）；时间缺失用 null 占位（消费方按词时间兜底）；
 *  - 音节文本为空的无效项丢弃；一个词的注音全部无效时不输出该词。
 *  首批仅投影原文轨（日文振假名等注音只出现在原文；译文/音译轨不携带） */
function extractRowRubies(words) {
  if (!Array.isArray(words)) return null
  const rubies = []
  for (let i = 0; i < words.length; i++) {
    const tags = words[i] && words[i].ruby
    if (!Array.isArray(tags) || !tags.length) continue
    const syllables = []
    for (const r of tags) {
      if (!r || !r.text) continue
      syllables.push([
        typeof r.startTime === 'number' ? r.startTime : null,
        typeof r.endTime === 'number' ? r.endTime : null,
        r.text,
      ])
    }
    if (syllables.length) rubies.push({ word_index: i, syllables })
  }
  return rubies.length ? rubies : null
}

/** 排序 + 分配 seq */
function finalizeTtmlRows(rows) {
  rows.sort((a, b) => a.time_ms - b.time_ms)
  return rows.map((r, i) => ({ ...r, seq: i + 1 }))
}

/** TTML 时间属性 → 毫秒（认 h:mm:ss(.fff) / m:ss(.fff) / 纯秒数三种形态），无法解析返回 null */
function parseTtmlTimeToMs(str) {
  if (str == null) return null
  const s = String(str).trim()
  let m = /^(\d{1,3}):(\d{2}):(\d{2}(?:\.\d{1,3})?)$/.exec(s)
  if (m) return Math.round((Number(m[1]) * 3600 + Number(m[2]) * 60 + parseFloat(m[3])) * 1000)
  m = /^(\d{1,3}):(\d{2}(?:\.\d{1,3})?)$/.exec(s)
  if (m) return Math.round((Number(m[1]) * 60 + parseFloat(m[2])) * 1000)
  m = /^(\d+(?:\.\d{1,3})?)$/.exec(s)
  if (m) return Math.round(parseFloat(m[1]) * 1000)
  return null
}

/** TTML 原文 → p 级全量属性与 div 段落信息（xmldom 解析，document order）。
 *  返回 { byBegin: Map<beginMs, entry[]> }，entry = { attrs, divBeginMs, divEndMs }：
 *  - attrs：该 <p> 上除 begin/end 外的全部属性原样透传（ttm:agent / ttm:role / xml:space /
 *    itunes:key / 自定义 key 全收——「投稿什么返回什么」，begin/end 由行 time_ms/end_ms 承载不重复）
 *  - divBeginMs/divEndMs：仅段落首行携带（div 变化后的第一个 p），值为祖先 div 的 begin/end 毫秒数，
 *    段内其余行 div 信息为 null（消费方按段首行分组重建）
 *  同 begin 多个 p 按文档序入队，消费方按 AMLL 行 startTime 匹配 shift 对齐。
 *  解析失败返回 null（属性透传为纯增量，失败不影响行表基础输出） */
function collectTtmlAttrs(xml) {
  try {
    const doc = new DOMParser().parseFromString(String(xml || ''), 'text/xml')
    const body = doc.getElementsByTagName('body')[0]
    if (!body) return null
    const byBegin = new Map()
    let prevDivEl = null
    const walk = (node, divEl) => {
      for (const child of node.childNodes || []) {
        if (!child.nodeType || child.nodeType !== 1) continue // 只处理元素节点
        const local = child.localName || String(child.nodeName || '').split(':').pop()
        if (local === 'p') {
          const beginMs = parseTtmlTimeToMs(child.getAttribute('begin'))
          if (beginMs == null) continue
          const attrs = {}
          for (const attr of Array.from(child.attributes || [])) {
            if (attr.name === 'begin' || attr.name === 'end') continue
            attrs[attr.name] = attr.value
          }
          // 段落变化检测：div 元素引用不同 = 新段落，该 p 为段首行，携带 div 时间窗
          const isDivStart = divEl !== prevDivEl
          prevDivEl = divEl
          const entry = { attrs, divBeginMs: null, divEndMs: null }
          if (isDivStart && divEl) {
            entry.divBeginMs = parseTtmlTimeToMs(divEl.getAttribute('begin'))
            entry.divEndMs = parseTtmlTimeToMs(divEl.getAttribute('end'))
          }
          const queue = byBegin.get(beginMs) || []
          queue.push(entry)
          byBegin.set(beginMs, queue)
        } else {
          const nextDivEl = local === 'div' ? child : divEl
          walk(child, nextDivEl)
        }
      }
    }
    walk(body, null)
    return { byBegin }
  } catch {
    return null
  }
}

/**
 * TTML 原文 → 多语言版本数组（每个 (lang, kind) 一个版本）。
 * AMLL 官方库解析：original = 主歌词行；translation/romanization = 行内翻译/音译（含 sidecar）。
 */
/** TTML xml:lang → 项目语言代码：规则在 shared/lang.mjs（单一来源），本端空值适配为 '' */
function normalizeLang(code) {
  return normalizeTtmlLang(code) || ''
}

/** TTML 拆行（AMLL 纯函数，单 Worker isolate 内跨请求缓存安全性不明，缓存只做请求级：
 *  同一请求内同一版本会拆 2-3 次——拆行切片 / 降级 enhanced+verbatim / 顶层 lrc 兜底） */
function parseTtmlVersionsWorker(xml, cache) {
  const key = String(xml || '')
  if (cache) {
    const hit = cache.get(key)
    if (hit) return hit
  }
  let result
  try {
    result = amllParser.parse(key)
  } catch {
    if (cache) cache.set(key, [])
    return []
  }
  // 防御：异常 TTML 可能让 AMLL 返回缺 lines/metadata 的对象（parse 不抛错但结构残缺），后续访问直接 TypeError
  if (!result || !Array.isArray(result.lines)) {
    if (cache) cache.set(key, [])
    return []
  }
  // AMLL 只读 <tt> 根标签 xml:lang；历史数据语言可能标在 <body>（后台编辑器旧写法，AMLL 读不到）→ 正则兜底读取并归一
  const rootLang = normalizeLang(result.metadata?.language)
    || (() => {
      const m = /<body\b[^>]*?\bxml:lang\s*=\s*["']([^"']+)["']/i.exec(xml)
      return m ? normalizeLang(m[1]) : ''
    })()
    || 'und'

  const versions = []

  // p 级全量属性 + div 段落信息（xmldom 解析，按 AMLL 行 startTime 对齐挂载；
  // 解析失败/对不上为纯增量缺失，不影响行表基础输出）
  const pAttrs = collectTtmlAttrs(key)

  // original
  const originalRows = result.lines
    .filter(l => l.text.trim())
    .map(l => {
      const row = {
        seq: 0,
        time_ms: l.startTime,
        end_ms: l.endTime,
        text: l.words?.length ? syllablesToText(l.words, l.startTime) : l.text,
      }
      // 行级扩展（→ Lyrico structured 扩展协议 Line 第 4 元素数据源）：
      // AMLL 解析出的 ttm:agent（演唱者引用）与祖先 div 的 itunes:songPart（段落标注），
      // 仅存在时携带（老数据/无扩展 TTML 输出结构与原先一致）
      if (l.agentId) row.agent = l.agentId
      if (l.songPart) row.song_part = l.songPart
      // p 级全量属性 + div 时间窗（「投稿什么返回什么」）：
      // attrs = <p> 上除 begin/end 外的全部属性原样（ttm:agent/ttm:role/xml:space/itunes:key/自定义 key）；
      // div_begin/div_end = 段首行携带祖先 div 时间窗（ms），供导出重建 <div> 时还原段落时间
      if (pAttrs) {
        const queue = pAttrs.byBegin.get(l.startTime)
        if (queue && queue.length) {
          const entry = queue.shift()
          const attrKeys = Object.keys(entry.attrs)
          if (attrKeys.length) row.attrs = entry.attrs
          if (entry.divBeginMs != null) row.div_begin = entry.divBeginMs
          if (entry.divEndMs != null) row.div_end = entry.divEndMs
        }
      }
      // 词级 Ruby 注音投影（→ Lyrico structured 词第 4 元素数据源）：
      // 行内带注音的词输出稀疏列表 {word_index, syllables:[[起点ms,终点ms,"注音"],...]}，
      // 无注音的行不携带该字段（老数据结构不变）
      const rubies = extractRowRubies(l.words)
      if (rubies) row.rubies = rubies
      return row
    })
  if (originalRows.length) versions.push({ lang: rootLang, kind: 'original', rows: finalizeTtmlRows(originalRows) })

  // translation / romanization：按语言分组
  const transMap = new Map()
  const romanMap = new Map()
  for (const l of result.lines) {
    for (const t of l.translations || []) {
      const lang = normalizeLang(t.language) || rootLang
      const rows = transMap.get(lang) || []
      rows.push({ seq: 0, time_ms: l.startTime, end_ms: l.endTime, text: t.words?.length ? syllablesToText(t.words, l.startTime) : t.text })
      transMap.set(lang, rows)
    }
    for (const r of l.romanizations || []) {
      const lang = normalizeLang(r.language) || rootLang
      const rows = romanMap.get(lang) || []
      rows.push({ seq: 0, time_ms: l.startTime, end_ms: l.endTime, text: r.words?.length ? syllablesToText(r.words, l.startTime) : r.text })
      romanMap.set(lang, rows)
    }
  }
  for (const [lang, rows] of transMap) versions.push({ lang, kind: 'translation', rows: finalizeTtmlRows(rows) })
  for (const [lang, rows] of romanMap) versions.push({ lang, kind: 'romanization', rows: finalizeTtmlRows(rows) })

  if (cache) cache.set(key, versions)
  return versions
}

/**
 * TTML head 扩展信息（→ Lyrico structured 扩展协议顶层 agents/metadata 数据源）。
 * - agents：head <ttm:agent> 列表（id/type/name，仅存在字段携带），AMLL 解析提取；
 * - metadata：songwriters 按官方结构重建（songwriters 包裹带文本的 songwriter children，AMLL 解析提取）；
 *   amll:meta 全量正则直接从 XML 源提取——不依赖 AMLL rawProperties（已知 key 如 musicName/artists/
 *   album/isrc/ttmlAuthorGithub 会被 AMLL 吸收进结构化字段而丢失、重复出现的 artists 也保不住，
 *   正则提取官方 key 与自定义 key（如微博 ID）一视同仁原样透传，重复 key 原样多条）；
 * - timing：根 <tt> 的 itunes:timing 属性（如 "Word"），词级时间标志，导出还原根属性用。
 * amll:meta 的 namespace 取源 XML 根上 xmlns:amll 声明的 URI（取不到时用 AMLL 库 NS.AMLL 定义值）。
 * 解析失败返回 null（head 扩展为纯增量，失败不影响行表输出）。
 * cache 与 parseTtmlVersionsWorker 共用请求级 Map，key 加 'head:' 前缀区分。
 */
function parseTtmlHeadWorker(xml, cache) {
  const key = String(xml || '')
  if (cache) {
    const hit = cache.get('head:' + key)
    if (hit) return hit
  }
  let head = null
  try {
    const result = amllParser.parse(key)
    const meta = (result && result.metadata) || {}
    head = {}
    const agents = Object.values(meta.agents || {}).map(a => {
      const o = { id: a.id }
      if (a.type) o.type = a.type
      if (a.name) o.name = a.name
      return o
    })
    if (agents.length) head.agents = agents
    const metadata = []
    if (Array.isArray(meta.songwriters) && meta.songwriters.length) {
      metadata.push({ name: 'songwriters', children: meta.songwriters.map(s => ({ name: 'songwriter', text: s })) })
    }
    // amll:meta 全量提取：正则匹配所有 <amll:meta ...> 开标签，逐个取 key/value 属性（单双引号都认）
    const amllNsMatch = /xmlns:amll\s*=\s*["']([^"']+)["']/.exec(key)
    const amllNs = amllNsMatch ? amllNsMatch[1] : 'http://www.example.com/ns/amll'
    const attrOf = (s, name) => {
      const m = new RegExp(`${name}\\s*=\\s*["']([^"']*)["']`).exec(s)
      return m ? m[1] : null
    }
    const amllMetaRe = /<amll:meta\b([^>]*)>/g
    let mm
    while ((mm = amllMetaRe.exec(key)) !== null) {
      const mk = attrOf(mm[1], 'key')
      const mv = attrOf(mm[1], 'value')
      if (mk != null) metadata.push({ name: 'amll:meta', namespace: amllNs, attributes: { key: mk, value: mv != null ? mv : '' } })
    }
    if (metadata.length) head.metadata = metadata
    // 根属性 itunes:timing（如 "Word"）：词级时间标志，导出还原 <tt itunes:timing="..."> 用
    const timingMatch = /<tt\b[^>]*\bitunes:timing\s*=\s*["']([^"']+)["']/.exec(key)
    if (timingMatch) head.timing = timingMatch[1]
    // <body dur="..."> 参考总时长（AMLL 规范：可选、不影响时长计算，仅供参考）：
    // TTML 时间字符串原文透传（如 04:24.660），供下游（Lyrico structured 协议 bodyDur 字段）
    // 写回 <body dur> 用，不做格式转换；缺失时省略（旧下游无感知）
    const bodyDurMatch = /<body\b[^>]*?\bdur\s*=\s*["']([^"']+)["']/i.exec(key)
    if (bodyDurMatch) head.body_dur = bodyDurMatch[1]
    // 根 <tt xml:lang>（如 zh-Hans）：站内码转 BCP47 输出码（zh → zh-Hans；yue → zh-Hant），
    // 供下游（Lyrico structured 协议 language 字段）还原根 xml:lang 用；und（未知）/缺失时省略。
    // AMLL 只读根标签 xml:lang；历史数据语言可能标在 <body> 上 → 与 parseTtmlVersionsWorker 同口径正则兜底
    if (meta.language) {
      const langCode = lrcLangToTtml(normalizeLang(meta.language))
      if (langCode && langCode !== 'und') head.language = langCode
    } else {
      const m = /<body\b[^>]*?\bxml:lang\s*=\s*["']([^"']+)["']/i.exec(key)
      if (m) {
        const langCode = lrcLangToTtml(normalizeLang(m[1]))
        if (langCode && langCode !== 'und') head.language = langCode
      }
    }
  } catch {
    head = null
  }
  if (cache) cache.set('head:' + key, head)
  return head
}

/** 计算歌词字段（lyric_versions/lrc/lyric_lines/lyrics），供 handleSong 与 handleLyric 复用。
 *  输入已查好的 versionMetas 与 contributorNames，避免重复查询。 */
async function buildLyricFields(env, id, url, versionMetas, contributorNames) {
  const q = url ? url.searchParams : new URLSearchParams()
  const lyricLang = (q.get('lyric_lang') || '').trim()
  const translationRaw = (q.get('lyric_translation_lang') || '').trim()
  const translationLangs = translationRaw ? translationRaw.split(',').map(s => s.trim()).filter(Boolean) : []
  const lyricFormatRaw = q.get('lyric_format')
  const lyricFormat = lyricFormatRaw || 'line'
  const wantLines = q.get('lyric_lines') === '1'
  // 显式指定格式 = 只要歌词，不带 lyric_versions
  const explicitFormat = lyricFormatRaw != null
  // 需要合成歌词文本（lrc/lyrics）
  const needCompose = explicitFormat || !!lyricLang || translationLangs.length > 0

  // 读行表 + TTML 拆行（无条件：全开时 lyric_versions 附完整内容、指定格式时合成 lrc 都需要）
  // ttmlCache：请求级缓存，同一版本 TTML 在拆行切片 / 降级 enhanced+verbatim / 顶层兜底处只解析一次
  const ttmlCache = new Map()
  const linesByVersion = new Map()
  {
    const lineRows = await getLyricVersions(env, id)
    for (const [vid, vs] of groupLinesByVersion(lineRows || [])) linesByVersion.set(vid, vs)
    // TTML 版本拆行：参与 lang/kind 切片与格式合成（原 agent/样式仍在 ttml_text 保留）
    for (const v of versionMetas) {
      if (v.format === 'ttml' && v.ttml_text) {
        const vs = parseTtmlVersionsWorker(v.ttml_text, ttmlCache)
        if (vs.length) linesByVersion.set(v.id, vs)
      }
    }
  }

  const versionCredits = new Map()
  for (const v of versionMetas) {
    versionCredits.set(v.id, versionCreditOf(v, contributorNames))
  }
  const defaultComment = versionMetas.length > 0 ? (versionCredits.get(versionMetas[0].id) || null) : null
  const metaById = new Map((versionMetas || []).map(m => [m.id, m]))

  const fields = {}

  // lyric_versions：不带 lyric_format（全开）时返回，每版本给对应格式的文本（lrc 合并文本 / ttml 原文），
  // 并从 ttml 动态降级出 enhanced / verbatim；结构化行（lines）走 lyric_lines=1 开关，默认不附
  if (!explicitFormat) {
    fields.lyricVersions = []

    // 数据库版本：lrc/enhanced 给合并 LRC 文本，ttml 给原文
    for (const v of versionMetas) {
      const credit = versionCredits.get(v.id)
      const out = {
        id: v.id,
        format: v.format,
        source: v.source,
        langs: v.langs || [],
        is_primary: v.is_primary,
        comment: credit,
      }
      if (v.source === 'ttml-hub') out.external_id = v.external_id
      if (v.format === 'ttml') {
        // 输出时追加超界署名 <p>（库内原文保留 agent/样式不动，与 lrc/enhanced 输出拼 [419:19.999] 同模式）
        out.ttml_text = appendTtmlCredit(v.ttml_text || null, credit)
      } else {
        const vs = linesByVersion.get(v.id) || []
        const composed = composeLrc(vs, v.format === 'enhanced' ? 'enhanced' : 'line')
        out.lrc = composed ? `${composed}\n[419:19.999]${credit}` : null
      }
      fields.lyricVersions.push(out)
    }

    // 从 ttml 动态降级 enhanced / verbatim（不落库，仅导出视图）
    for (const v of versionMetas) {
      if (v.format !== 'ttml' || !v.ttml_text) continue
      const ttmlVersions = parseTtmlVersionsWorker(v.ttml_text, ttmlCache)
      const original = ttmlVersions.filter(x => x.kind === 'original')
      if (!original.length) continue
      const credit = versionCredits.get(v.id)
      const langs = [...new Set(original.map(x => x.lang))]
      for (const fmt of ['enhanced', 'verbatim']) {
        const composed = composeLrc(original, fmt)
        if (composed) {
          fields.lyricVersions.push({
            format: fmt,
            source: v.source,
            langs,
            is_primary: false,
            comment: credit,
            lrc: `${composed}\n[419:19.999]${credit}`,
          })
        }
      }
    }
  }

  // 合成歌词：指定格式 / 语言切片 / 结构化行
  if (needCompose || wantLines) {
    // 选源分流：
    // - 词级目标（插件 lyric_lines 结构化 / ttml / enhanced / verbatim）：跨容器质量合并
    //   （原生 TTML 拆行 > enhanced 行表 > 行级 LRC，同 lang|kind 高质量占坑、只补独有译文/罗马音），
    //   保证词级格式拿到真词级数据，行级绝不许升级冒充；
    // - 行级目标（line / 默认 LRC）：维持既有行为，优先用户投稿 lrc/enhanced 容器；纯 ttml 歌回退 ttml 拆行
    const WORD_FORMATS = new Set(['ttml', 'enhanced', 'verbatim'])
    const useWordSource = wantLines || WORD_FORMATS.has(lyricFormat)
    let versions
    if (useWordSource) {
      versions = mergeVersionsForWord(versionMetas, linesByVersion)
    } else {
      const defaultLinesMeta = versionMetas.find(v => v.format !== 'ttml') || versionMetas[0]
      const defaultLinesVid = defaultLinesMeta ? defaultLinesMeta.id : null
      // 行级选源 = 单一容器：版本统一标记来源，合成署名时据此取该容器署名
      versions = defaultLinesVid ? (linesByVersion.get(defaultLinesVid) || []).map(v => ({ ...v, source_vid: defaultLinesVid })) : []
    }
    if (versions.length > 0) {
      const primaryLang = derivePrimaryLang(versions)
      const effLyricLang = lyricLang || primaryLang || ''
      const selected = selectVersions(versions, effLyricLang, translationLangs)

      // lyric_lines 结构化行（指定了 lang 参数则只返回选中，否则返回全部版本；非 original 版本补齐公共行）
      if (wantLines) {
        const filled = fillCommonRows(versions)
        const outVersions = (lyricLang || translationLangs.length ? selectVersions(filled, effLyricLang, translationLangs) : filled)
          .map(v => ({
            lang: v.lang,
            // BCP47 输出码（zh → zh-Hans；zh-Latn-jyutping 等原样）：TTML 写回 xml:lang 用。
            // lang 保持站内码不动（主站 UI 筛选依赖），新增字段供下游（Lyrico structured 协议语言码）消费
            ttml_lang: lrcLangToTtml(v.lang),
            kind: v.kind,
            rows: v.rows,
            // 版本级来源与署名：跨容器合并时按占坑容器计（内容来自哪个 lyric_versions 就署哪个），
            // 调用方（如 Lyrico 插件）据此让 comment 跟随实际写入的歌词来源，而非顶层默认版本署名
            source: (v.source_vid && metaById.has(v.source_vid)) ? metaById.get(v.source_vid).source : null,
            comment: (v.source_vid && versionCredits.get(v.source_vid)) || null,
          }))
        const lyricLinesOut = { primary_lang: primaryLang, versions: outVersions }
        // TTML 源 head 扩展（演唱者 agents / 创作者与自定义元数据 metadata / 词级 timing 标志）挂顶层：
        // 行级扩展已在 rows（agent/song_part/attrs/div 时间窗，拆行时提取），此处补文档级；
        // 取第一个 TTML 容器（与 mergeVersionsForWord 的 ttml 最优先占坑序一致），
        // 仅存在时携带——无扩展或解析失败时输出结构与原先一致
        const ttmlSource = versionMetas.find(v => v.format === 'ttml' && v.ttml_text)
        if (ttmlSource) {
          const head = parseTtmlHeadWorker(ttmlSource.ttml_text, ttmlCache)
          if (head && (head.agents || head.metadata || head.timing || head.language || head.body_dur)) Object.assign(lyricLinesOut, head)
        }
        fields.lyricLines = lyricLinesOut
      }

      // 合成 lrc + lyrics 数组（显式指定格式或语言切片）
      if (needCompose) {
        // 署名跟随实际内容来源：跨容器合并时各版本按占坑容器取署名、去重并列
        // （如原文来自 LunaBeat TTML、译文来自用户投稿 → 两方同署）；取不到兜底默认版本署名
        const mergedCredits = creditsOfVersions(selected, versionCredits, defaultComment)
        if (selected.length === 0) {
          // 匹配不到任何版本 → 空 lrc（显式圈定语义，不 fallback 原始 lrc_text）
          fields.lrc = null
        } else if (lyricFormat === 'ttml') {
          // 资格规则：逐行数据（无词标签）没资格升 ttml → null；逐字/ttml 才合成
          const hasWord = selected.some(v => (v.rows || []).some(r => /<\d{1,6}(?::\d{1,6})?>/.test(String(r.text))))
          fields.lrc = hasWord ? composeTtml(selected, mergedCredits) : null
        } else {
          const composed = composeLrc(selected, lyricFormat)
          if (composed) {
            fields.lrc = `${composed}\n${mergedCredits.map(c => `[419:19.999]${c}`).join('\n')}`
          }
        }
        // lyrics 数组：每个选中版本一份独立完整文本（补齐公共行），各版本挂自己占坑容器的署名；
        // ttml 逐版本资格门控：该版本歌词行无词标签（纯行级数据）→ lrc:null，行级绝不许升级成假 TTML
        if (selected.length > 0) {
          const filled = fillCommonRows(selected)
          fields.lyrics = filled.map(v => {
            const credit = (v.source_vid && versionCredits.get(v.source_vid)) || defaultComment
            let text
            if (lyricFormat === 'ttml') {
              const hasWord = (v.rows || []).some(r => r.time_ms != null && /<\d{1,6}(?::\d{1,6})?>/.test(String(r.text)))
              text = hasWord ? composeTtml([v], [credit]) : null
            } else {
              text = composeLrc([v], lyricFormat)
            }
            const lrc = lyricFormat === 'ttml' ? text : (text ? `${text}\n[419:19.999]${credit}` : null)
            return { lang: v.lang, kind: v.kind, format: lyricFormat, lrc }
          })
        }
      }
    }
  }

  return { fields, versionCredits, defaultComment, linesByVersion, ttmlCache }
}

async function handleSong(env, id, url) {
  // song_contributors 嵌套（FK song_id）：贡献关系唯一数据源（含歌手/词/曲/编）
  const select = SONG_DETAIL_SELECT
  const row = await pgOne(env, 'songs', select, { id: `eq.${id}`, status: 'eq.published' })
  if (!row) return jsonError(404, 'song not found')
  const byRole = { singer: [], lyricist: [], composer: [], arranger: [] }
  for (const r of row.song_contributors || []) {
    if (byRole[r.role]) byRole[r.role].push(r.artist_id)
  }
  const creditIds = {
    lyricist: byRole.lyricist,
    composer: byRole.composer,
    arranger: byRole.arranger,
  }
  const artistIds = [...byRole.singer, ...creditIds.lyricist, ...creditIds.composer, ...creditIds.arranger]

  // 歌词版本元数据（RLS 只放行 published）：顶层摘要 + 默认版本署名
  const versionMetas = sortLyricVersions(await getSongLyricVersionMetas(env, id))
  const contributorIds = [...new Set([
    row.contributor_id,
    ...versionMetas.map(v => v.contributor_id).filter(Boolean),
  ].filter(Boolean))]
  const [artistNames, albumArtistNames, contributorNames] = await Promise.all([
    getArtistNameMap(env, artistIds),
    row.albums ? getArtistNameMap(env, albumArtistIdsOf(row.albums)) : Promise.resolve(new Map()),
    contributorIds.length ? getContributorNameMap(env, contributorIds) : Promise.resolve(new Map()),
  ])
  const idsToNames = ids => ids.map(x => artistNames.get(x)).filter(Boolean)
  const base = {
    ...mapSongDetailBase(row, artistNames, albumArtistNames, contributorNames.get(row.contributor_id) || null),
    lyricist: idsToNames(creditIds.lyricist),
    composer: idsToNames(creditIds.composer),
    arranger: idsToNames(creditIds.arranger),
  }

  const { fields, versionCredits, ttmlCache } = await buildLyricFields(env, id, url, versionMetas, contributorNames)

  // 顶层 comment（默认版本署名）
  if (versionMetas.length > 0) {
    base.comment = versionCredits.get(versionMetas[0].id) || base.comment
  }

  // lyric_versions（不带 lyric_format 时）
  if (fields.lyricVersions) base.lyric_versions = fields.lyricVersions

  // 纯 ttml 歌（无 lrc_text）：顶层 lrc 从 ttml 降级成 line LRC，
  // 保证老客户端 / Lyrico 插件能拿到歌词（否则 lrc 为 null）
  if (!base.lrc && versionMetas.length > 0) {
    const ttmlVer = versionMetas.find(v => v.format === 'ttml' && v.ttml_text)
    if (ttmlVer) {
      const ttmlVersions = parseTtmlVersionsWorker(ttmlVer.ttml_text, ttmlCache)
      const original = ttmlVersions.filter(v => v.kind === 'original')
      if (original.length) {
        const composed = composeLrc(original, 'line')
        // 署名跟随该 TTML 版本自身（内容来自它），不依赖顶层 comment 的排序语义
        const ttmlCredit = versionCredits.get(ttmlVer.id) || base.comment
        if (composed) base.lrc = `${composed}\n[419:19.999]${ttmlCredit}`
      }
    }
  }

  // 合成结果覆盖（带参数时）
  if ('lrc' in fields) base.lrc = fields.lrc
  if (fields.lyricLines) base.lyric_lines = fields.lyricLines
  if (fields.lyrics) base.lyrics = fields.lyrics

  return jsonOk(base, TTL_DETAIL)
}

/** 纯歌词接口：只返回歌词（不带任何歌曲标签字段）。 */
async function handleLyric(env, id, url) {
  // 只确认歌曲存在（RLS 只放行 published），标签字段一律不返回
  const row = await pgOne(env, 'songs', 'id', { id: `eq.${id}`, status: 'eq.published' })
  if (!row) return jsonError(404, 'lyric not found')

  const versionMetas = sortLyricVersions(await getSongLyricVersionMetas(env, id))
  const contributorIds = [...new Set(versionMetas.map(v => v.contributor_id).filter(Boolean))]
  const contributorNames = contributorIds.length ? await getContributorNameMap(env, contributorIds) : new Map()

  const { fields } = await buildLyricFields(env, id, url, versionMetas, contributorNames)

  const data = {}
  if (fields.lyricVersions) data.lyric_versions = fields.lyricVersions
  if ('lrc' in fields) data.lrc = fields.lrc
  if (fields.lyricLines) data.lyric_lines = fields.lyricLines
  if (fields.lyrics) data.lyrics = fields.lyrics

  return jsonOk(data, TTL_DETAIL)
}

/** 详情装配的公共部分（lyricist/composer/arranger 由调用方按角色结果传入覆盖） */
function mapSongDetailBase(row, artistNames, albumArtistNames, contributorName) {
  const credit = contributorName ? `本歌词来自于:${contributorName}@${SITE_DOMAIN}` : `本歌词来自于:${SITE_DOMAIN}`
  const album = row.albums ? buildAlbumObject(row, albumArtistNames) : null
  return {
    id: row.id,
    title: row.title,
    aliases: row.aliases || [],
    artists: singerIdsOf(row).map(id => ({ id, name: artistNames.get(id) || '' })).filter(a => a.name),
    album,
    track: row.track ?? null,
    disc: row.disc ?? null,
    genres: row.genres || [],
    comment: credit,
    // 署名带 419:19.999 超界时间戳：LRC 规范外的时间点，播放器永不渲染滚动，
    // 但第三方工具（如 Lyrico 写 tag）解析时能把它当作普通 LRC 行收录
    lrc: row.lrc_text ? `${row.lrc_text.replace(/\s+$/, '')}\n[419:19.999]${credit}` : null,
  }
}

// ---------- 专辑 ----------

async function handleAlbums(env, url) {
  const { limit, offset } = parsePage(url)
  const result = await pgList(env, 'albums', { select: ALBUM_SELECT, order: 'name.asc' }, { limit, offset })
  if (!result) return jsonError(502, 'upstream error')
  const artistNames = await getArtistNameMap(env, result.data.flatMap(a => albumArtistIdsOf(a)))
  const items = result.data.map(a => mapAlbum(a, artistNames))
  return jsonOk({ total: result.total, limit, offset, items }, TTL_LIST)
}

async function handleAlbum(env, id) {
  const row = await pgOne(env, 'albums', ALBUM_SELECT, { id: `eq.${id}` })
  if (!row) return jsonError(404, 'album not found')
  const artistNames = await getArtistNameMap(env, albumArtistIdsOf(row))
  // 曲目表：含隐藏歌曲（API 全量开放），按碟号/曲目号排序；翻页拉全（原 limit:500 超限会静默丢歌）
  const trackRows = await pgListAll(
    env,
    'songs',
    { select: ALBUM_TRACK_SELECT, album_id: `eq.${id}`, status: 'eq.published', order: 'disc.asc.nullslast,track.asc.nullslast' },
  ) || []
  const trackArtistNames = await getArtistNameMap(env, trackRows.flatMap(r => singerIdsOf(r)))
  const albumObj = mapAlbum(row, artistNames) // 曲目内嵌的 album 直接复用（含 artists）
  return jsonOk(
    {
      ...albumObj,
      songs: trackRows.map(r => ({
        ...mapSongSummary(r, trackArtistNames, artistNames, albumObj),
        track: r.track ?? null,
        disc: r.disc ?? null,
      })),
    },
    TTL_DETAIL,
  )
}

// ---------- 艺术家 ----------

async function handleArtists(env, url) {
  const { limit, offset } = parsePage(url)
  const result = await pgList(env, 'artists', { select: ARTIST_SELECT, is_show: 'eq.true', order: 'name.asc' }, { limit, offset })
  if (!result) return jsonError(502, 'upstream error')
  const items = result.data.map(a => ({
    id: a.id,
    name: a.name,
    aliases: a.aliases || [],
    types: a.types || [],
    avatar: a.avatar || null,
    bio: a.bio || null,
    disambiguation: a.disambiguation || null,
  }))
  return jsonOk({ total: result.total, limit, offset, items }, TTL_LIST)
}

async function handleArtist(env, id) {
  const row = await pgOne(env, 'artists', ARTIST_SELECT, { id: `eq.${id}` })
  if (!row) return jsonError(404, 'artist not found')
  return jsonOk(
    {
      id: row.id,
      name: row.name,
      aliases: row.aliases || [],
      types: row.types || [],
      avatar: row.avatar || null,
      bio: row.bio || null,
      disambiguation: row.disambiguation || null,
    },
    TTL_DETAIL,
  )
}

async function handleArtistSongs(env, id, url) {
  const { limit, offset } = parsePage(url)
  // 库端 RPC（B 段起单源读中间表），出参：id/title/artist_ids/albums(jsonb 含 artist_ids)/roles。
  // 装配前适配成 embed 形状（song_contributors / album_contributors），复用统一摘要装配
  const result = await pgRpc(env, 'get_artist_songs', { p_artist_id: id })
  if (!result) return jsonError(502, 'upstream error')
  const all = (result.data || []).map(r => ({
    ...r,
    song_contributors: (r.artist_ids || []).map(x => ({ role: 'singer', artist_id: x })),
    albums: r.albums
      ? { ...r.albums, album_contributors: (r.albums.artist_ids || []).map(x => ({ artist_id: x })) }
      : undefined,
  }))
  const summaries = await assembleSummaries(env, all)
  const pageRows = all.slice(offset, offset + limit)
  const pageSummaries = summaries.slice(offset, offset + limit)
  const items = pageRows.map((r, i) => ({
    ...pageSummaries[i],
    roles: (r.roles || []).filter(x => ['singer', 'lyricist', 'composer', 'arranger'].includes(x)),
  }))
  return jsonOk({ total: all.length, limit, offset, items }, TTL_LIST)
}

// ============ 入口 ============

export default {
  async fetch(request, env, ctx) {
    // 把 ctx 挂到 env 上，供 ctxWaitUntilSafe 在异步函数中使用
    env.__ctx = ctx
    const url = new URL(request.url)
    const reqHost = url.hostname

    // ===== 用量上报上下文 =====
    // traceKeyHash 在鉴权段写入（未通过鉴权时保持 'none'，仍上报，便于看到被拒请求）；
    // 所有出口统一走 finish()，保证每个请求只上报一次且状态码准确。
    let traceKeyHash = 'none'
    const finish = (response) => {
      reportUsage(env, request, response.status, traceKeyHash)
      return response
    }

    // api 域名下的文档路径（https://api.lrcshare.com/docs/，文档站入口）
    if (reqHost === `api.${SITE_DOMAIN}` && (url.pathname === '/docs' || url.pathname.startsWith('/docs/'))) {
      return finish(proxyDocs(url, request))
    }

    // 未知子域兜底：返回 HTML 404 页；api 域名与 workers.dev 默认域名正常放行
    if (reqHost !== `api.${SITE_DOMAIN}` && !reqHost.endsWith('.workers.dev')) {
      return finish(html404(reqHost))
    }

    const path = url.pathname.replace(/\/+$/, '') // 去尾斜杠

    // ===== 内部管理接口（POST）：后台操作后主动清对应 KV 缓存 / 查用量 =====
    if (path === '/internal/refresh-keys' && request.method === 'POST') {
      return finish(await handleRefreshKeys(env, request))
    }
    if (path === '/internal/refresh-ips' && request.method === 'POST') {
      return finish(await handleRefreshIps(env, request))
    }
    if (path === '/internal/usage' && request.method === 'POST') {
      return finish(await handleUsage(env, request))
    }

    // CORS 预检
    if (request.method === 'OPTIONS') {
      return finish(new Response(null, { status: 204, headers: corsHeaders() }))
    }
    if (request.method !== 'GET') {
      return finish(jsonError(405, 'method not allowed, GET only'))
    }

    if (path !== '/v1' && !path.startsWith('/v1/')) {
      return finish(jsonError(404, 'not found, see /v1/ for available endpoints'))
    }

    // ===== 鉴权 0/1：鉴权快照（封禁 IP + API Key），单次 KV 读同时覆盖两道检查 =====
    // 快照把两个列表合并到同一个 KV 键，每个请求只需 1 次 KV 读（原先 2 次）；
    // 任一列表为空都按「无匹配」处理，语义与合并前一致。
    const auth = await getAuthSnapshot(env)

    // ===== 鉴权 0：IP 黑名单（纯 IP 粒度；被封 IP 直接拒绝，不影响同 KEY 下其他 IP） =====
    // 归一化必须与 sql/23-banned-ips.sql 的存储格式一致（IPv4 原样 / IPv6 取 /64 段）
    const clientIp = normalizeIpForBan(request.headers.get('CF-Connecting-IP') || '')
    if (clientIp && auth.ips.has(clientIp)) {
      return finish(jsonError(403, 'your ip has been blocked'))
    }

    // ===== 鉴权 1：API Key 校验（所有 /v1/* 端点都需要） =====
    if (!env.SESSION_SECRET) {
      return finish(jsonError(500, 'worker not configured: missing SESSION_SECRET'))
    }
    const apiKey = request.headers.get('X-API-Key')
    if (!apiKey) {
      return finish(jsonError(401, 'missing X-API-Key header'))
    }
    const keyHash = await sha256Hex(apiKey)
    traceKeyHash = keyHash // 供上报使用（含后续 403/419 的被拒请求）
    if (!auth.hashes.has(keyHash)) {
      return finish(jsonError(403, 'invalid or banned api key'))
    }

    // ===== 鉴权 2：catalog-first session 校验（/v1 和 /v1/catalog 不需要 session） =====
    if (path !== '/v1' && path !== '/v1/catalog') {
      const sessionToken = request.headers.get('X-LrcShare-Session')
      const ok = await verifySession(sessionToken, env.SESSION_SECRET, keyHash)
      if (!ok) {
        return finish(jsonError(419, 'session expired, call GET /v1/catalog first'))
      }
    }

    // catalog 不走边缘缓存（响应含 per-client session_token，缓存会串）
    const isCatalog = path === '/v1/catalog'
    const cache = caches.default
    const cacheKey = new Request(url.toString(), { method: 'GET' })
    if (!isCatalog) {
      const cached = await cache.match(cacheKey)
      if (cached) {
        const headers = corsHeaders({ 'Content-Type': cached.headers.get('Content-Type') || 'application/json' })
        const cc = cached.headers.get('Cache-Control')
        if (cc) headers['Cache-Control'] = cc
        return finish(new Response(cached.body, { status: cached.status, headers }))
      }
    }

    // 路由
    let res
    try {
      if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
        return finish(jsonError(500, 'worker not configured: missing SUPABASE_URL / SUPABASE_ANON_KEY'))
      }
      if (path === '/v1') {
        res = apiIndex()
      } else if (path === '/v1/search') {
        res = await handleSearch(env, url)
      } else if (path === '/v1/catalog') {
        res = await handleCatalog(env, keyHash)
      } else if (path === '/v1/songs') {
        res = await handleSongs(env, url)
      } else if (path === '/v1/albums') {
        res = await handleAlbums(env, url)
      } else if (path === '/v1/artists') {
        res = await handleArtists(env, url)
      } else {
        const m = path.match(/^\/v1\/song\/([^/]+)$/)
        const ml = path.match(/^\/v1\/lyric\/([^/]+)$/)
        const ma = path.match(/^\/v1\/album\/([^/]+)$/)
        const mar = path.match(/^\/v1\/artist\/([^/]+)$/)
        const mars = path.match(/^\/v1\/artist\/([^/]+)\/songs$/)
        const seg = m || ml || ma || mars || mar
        if (seg) {
          // 畸形百分号编码（/v1/song/%zz 等）解码失败 → 400，而非被 catch 兜成无日志 500
          const id = safeDecode(seg[1])
          if (id === null) {
            res = jsonError(400, 'invalid percent-encoding in id')
          } else if (m) {
            res = await handleSong(env, id, url)
          } else if (ml) {
            res = await handleLyric(env, id, url)
          } else if (ma) {
            res = await handleAlbum(env, id)
          } else if (mars) {
            res = await handleArtistSongs(env, id, url)
          } else {
            res = await handleArtist(env, id)
          }
        } else {
          res = jsonError(404, 'not found, see /v1/ for available endpoints')
        }
      }
    } catch (e) {
      // 全文件唯一入口 catch：上游异常 JSON / AMLL 后处理抛错等统一记日志（此前零 console，线上 500 无法定位）
      console.error('[api]', request.method, url.pathname, e)
      res = jsonError(500, 'internal error')
    }

    // 写入缓存（只缓存成功的 GET 响应；catalog 不缓存）
    if (!isCatalog && res.status === 200 && res.headers.get('Cache-Control')) {
      ctx.waitUntil(cache.put(cacheKey, res.clone()))
    }
    return finish(res)
  },
}
