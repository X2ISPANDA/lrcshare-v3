import { ElMessage } from 'element-plus'
import { supabaseAdmin as supabase } from './supabase'
import type { ApiUsageDailyRow, ApiUsageRow } from './types'

/**
 * 封禁用的 IP 归一化（必须与 Worker 端 normalizeIpForBan、sql/23-banned-ips.sql 的
 * 存储约定完全一致，否则「存的」和「比的」对不上，封禁不生效）。
 *   - IPv4：原样返回（如 1.2.3.4）
 *   - IPv6：取前 4 组 + '::/64'（如 2001:db8:0:0::/64），支持完整/压缩写法
 *   - 非法 IPv6 返回空串（调用方应提示用户，不可落库，否则永远匹配不上）
 */
export function normalizeIpForBan(ip: string): string {
  const s = (ip || '').trim().replace(/::?\/64$/i, '')
  if (!s) return ''
  if (!s.includes(':')) return s // IPv4 原样
  const bare = s.split('%')[0].toLowerCase() // 去掉 zone 标识（fe80::1%eth0）
  const halves = bare.split('::')
  if (halves.length > 2) return ''
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : []
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : []
  const missing = 8 - left.length - right.length
  if (missing < 0) return ''
  const groups = [...left, ...Array(missing).fill('0'), ...right]
  if (groups.length !== 8) return ''
  const head = groups.slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':')
  return `${head}::/64`
}

/**
 * 调 Worker /internal/usage 并取回 rows（daily / detail 两种模式共用）。
 * 鉴权走当前管理员 session 的 access_token；失败统一抛中文错误由页面提示。
 */
async function postUsage(body: Record<string, unknown>): Promise<unknown[]> {
  const base = (import.meta.env.VITE_API_BASE_URL as string | undefined) || 'https://api.lrcshare.com'
  const { data: { session } } = await supabase.auth.getSession()
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (session?.access_token) headers['Authorization'] = `Bearer ${session.access_token}`
  const res = await fetch(`${base}/internal/usage`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.message || '用量查询失败')
  return (json.data && json.data.rows) || []
}

/**
 * 管理后台数据层（Supabase CRUD 封装）
 * 与前台 api.ts 的区别：面向管理端全字段读写，登录后借 auth session 通过 RLS。
 * 相比 v2 的改进：批量删除走 in() 单请求；不再提供全表 8 连拉，由各页面按需加载。
 *
 * 图片灾备（2026-10）：
 * 下方所有写方法统一经过 withImageBackups 拦截——载荷出现外链图片列时，
 * 自动调 Netlify /api/image-backup 转存 OSS 并补写对应 *_backup 列；
 * update 时先按主键核对旧值：图片 URL 未变且已有备份的列跳过转存（备份缺失则补转自愈）；
 * 图片被清空时备份列同步清空。转存失败不阻塞业务保存（备份置空，
 * 灾时回退原外链），界面弹出警告并提示运行 scripts/backup-images.mjs 批量回填补齐。
 * 注意：本文件使用 supabaseAdmin 原始客户端，后台永远读写原始外链，
 * 不受前台 image_source 一键切换影响。
 */

/** 图片灾备白名单：表 → { 主列: OSS 备份列 }，与 sql/19 新增列一一对应 */
const IMAGE_BACKUP_COLUMNS: Record<string, Record<string, string>> = {
  albums: { cover: 'cover_backup' },
  artists: { avatar: 'avatar_backup', bg_image: 'bg_image_backup' },
  songs: { cover: 'cover_backup' },
  articles: { cover: 'cover_backup' },
  friends: { avatar: 'avatar_backup' },
  music_shares: { cover_url: 'cover_url_backup' },
}

function isHttpUrl(v: unknown): v is string {
  return typeof v === 'string' && /^https?:\/\//i.test(v.trim())
}

/** 判断是否已是阿里云 OSS 地址（已是 OSS 则无需再转存，直接互为备份值） */
function isAliyunOssUrl(v: string): boolean {
  try {
    const h = new URL(v).hostname
    return h === 'aliyuncs.com' || h.endsWith('.aliyuncs.com')
  } catch {
    return false
  }
}

/**
 * 调图片转存函数（阿里云 FC · 国内节点，避免 Netlify 美国节点抓 B站失败）。
 * 管理员 JWT 鉴权，与 callMailServer 同一套会话头。
 * 未配置 VITE_IMAGE_BACKUP_URL 时抛错，由调用方记录为灾备失败并提示管理员，
 * 避免静默跳过导致管理员误以为备份成功。
 */
async function backupImageUrl(url: string): Promise<string> {
  const fcUrl = import.meta.env.VITE_IMAGE_BACKUP_URL as string | undefined
  if (!fcUrl) throw new Error('未配置 VITE_IMAGE_BACKUP_URL，图片灾备已跳过')
  const { data: { session } } = await supabase.auth.getSession()
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (session?.access_token) headers['Authorization'] = `Bearer ${session.access_token}`
  const res = await fetch(fcUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ url }),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok || json.code !== 0 || !json.data?.url) {
    throw new Error(json.error || '图片转存服务返回异常')
  }
  return String(json.data.url)
}

/** 单张图片转存失败记录（用于保存成功后汇总提示管理员） */
interface BackupFailure {
  /** 表名.图片列名，如 albums.cover */
  location: string
  /** 失败原因（转存服务返回的 error 文案） */
  reason: string
}

/** 归一化图片列值：null/undefined/空白串一律视为 null，其余 trim */
function normalizeImageValue(v: unknown): string | null {
  if (v === null || v === undefined) return null
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t || null
}

/**
 * 写库前补齐图片备份列（就地修改 record）：
 *   - 载荷未带该图片列 → 不动；
 *   - 调用方显式带了备份列 → 尊重调用方，不覆盖；
 *   - 提供 existing（更新前该行旧值）且图片 URL 未变化：
 *       · 已有备份列 → 整列跳过（不调函数、不重写备份，省掉无谓抓图）；
 *       · 备份列为空 → 照常转存（历史漏备在下次保存时自愈）；
 *   - 图片清空（null/空串）→ 备份同步置 null，避免灾时显示已删除的旧图；
 *   - 非 http(s) 值（data URI 等本站不使用的形态）→ 不动；
 *   - 已是 aliyuncs.com 地址 → 备份列直接指向它；
 *   - 其余外链 → 调转存服务；失败置 null 并告警，不中断保存。
 * @param existing 更新前该行的图片列/备份列旧值（仅 update 传入，insert 为 undefined）
 * @returns 本次载荷中转存失败的图片清单（空数组=全部成功或无需转存）
 */
async function withImageBackups(
  table: string,
  record: Record<string, any>,
  existing?: Record<string, any> | null,
): Promise<BackupFailure[]> {
  const failures: BackupFailure[] = []
  const colMap = IMAGE_BACKUP_COLUMNS[table]
  if (!colMap || !record || typeof record !== 'object') return failures
  for (const [srcCol, backupCol] of Object.entries(colMap)) {
    if (!(srcCol in record) || backupCol in record) continue
    const raw = record[srcCol]

    // 更新场景：URL 与库中旧值一致时无需重复转存
    if (existing && srcCol in existing) {
      const newUrl = normalizeImageValue(raw)
      const oldUrl = normalizeImageValue(existing[srcCol])
      if (newUrl === oldUrl) {
        // 已有备份 → 完全跳过（record 不带 backupCol，更新不会覆盖原备份）；
        // 备份缺失（历史失败/漏备）→ 落到下方逻辑补转，保存即自愈
        if (newUrl !== null && normalizeImageValue(existing[backupCol])) continue
      }
    }

    if (raw === null || raw === undefined || (typeof raw === 'string' && !raw.trim())) {
      record[backupCol] = null
      continue
    }
    if (!isHttpUrl(raw)) continue
    const url = raw.trim()
    if (isAliyunOssUrl(url)) {
      record[backupCol] = url
      continue
    }
    try {
      record[backupCol] = (await backupImageUrl(url)) ?? null
    } catch (e) {
      record[backupCol] = null
      const reason = e instanceof Error ? e.message : '转存服务异常'
      console.warn(`[image-backup] ${table}.${srcCol} 转存失败，本次保存不阻断，可用回填脚本补齐：`, e)
      failures.push({ location: `${table}.${srcCol}`, reason })
    }
  }
  return failures
}

/** 批量写前逐行补齐（各行不同图片互不影响，并发转存），返回全部失败项 */
async function withImageBackupsBatch(table: string, records: Record<string, any>[]): Promise<BackupFailure[]> {
  const results = await Promise.all(records.map(r => withImageBackups(table, r)))
  return results.flat()
}

/**
 * 业务保存已成功后，若有图片灾备失败，弹一条非阻断警告告知管理员补救方式。
 * 多张失败合并为一条提示，避免浮层刷屏；延长停留时间并可手动关闭，方便读清命令。
 */
function notifyBackupFailures(failures: BackupFailure[]): void {
  if (!failures.length) return
  const locations = Array.from(new Set(failures.map(f => f.location))).slice(0, 5).join('、')
  const more = failures.length > 5 ? ` 等 ${failures.length} 处` : ''
  const reason = failures[0]?.reason ? `（原因：${failures[0].reason}）` : ''
  ElMessage.warning({
    message: `内容已保存，但 ${failures.length} 张图片灾备失败${more}：${locations}${reason}。请在项目目录运行 node scripts/backup-images.mjs 补齐备份`,
    duration: 10000,
    showClose: true,
  })
}


export interface GetAllOpts {
  select?: string
  order?: string
  ascending?: boolean
  eq?: Record<string, unknown>
  /** 批量判定用：column → 取值列表（单请求替代循环逐个 eq 查询） */
  in?: Record<string, unknown[]>
}

export interface GetPageOpts extends GetAllOpts {
  /** 页码，1 起 */
  page?: number
  pageSize?: number
}

export const adminApi = {
  async getAll<T = any>(table: string, opts: GetAllOpts = {}): Promise<T[]> {
    let q = supabase.from(table).select(opts.select || '*')
    if (opts.order) q = q.order(opts.order, { ascending: opts.ascending !== false })
    if (opts.eq) for (const [k, v] of Object.entries(opts.eq)) q = q.eq(k, v)
    if (opts.in) for (const [k, v] of Object.entries(opts.in)) q = q.in(k, v)
    const { data, error } = await q
    if (error) throw error
    return (data || []) as T[]
  },

  /** 分页拉取（服务端 range + exact 总数），用于随业务量增长的大表列表 */
  async getPage<T = any>(table: string, opts: GetPageOpts = {}): Promise<{ data: T[]; total: number }> {
    const page = Math.max(1, opts.page ?? 1)
    const pageSize = opts.pageSize ?? 50
    let q = supabase.from(table).select(opts.select || '*', { count: 'exact' })
    if (opts.order) q = q.order(opts.order, { ascending: opts.ascending !== false })
    if (opts.eq) for (const [k, v] of Object.entries(opts.eq)) q = q.eq(k, v)
    if (opts.in) for (const [k, v] of Object.entries(opts.in)) q = q.in(k, v)
    const from = (page - 1) * pageSize
    q = q.range(from, from + pageSize - 1)
    const { data, count, error } = await q
    if (error) throw error
    return { data: (data || []) as T[], total: count ?? 0 }
  },

  /**
   * 库端函数分页（搜索类 RPC）：数据走 fn（SETOF 表类型），总数走 countFn
   * （返回 bigint，默认名为 `${fn}_count`）。排序/翻页由 PostgREST 在函数结果集
   * 外层下推（?order=/limit/offset），与 open-api Worker 调 search_songs 的方式一致。
   */
  async rpcPage<T = any>(
    fn: string,
    params: Record<string, unknown>,
    opts: { page?: number; pageSize?: number; order?: string; ascending?: boolean; countFn?: string } = {},
  ): Promise<{ data: T[]; total: number }> {
    const page = Math.max(1, opts.page ?? 1)
    const pageSize = opts.pageSize ?? 50
    const from = (page - 1) * pageSize
    let q = supabase.rpc(fn, params)
    if (opts.order) q = q.order(opts.order, { ascending: opts.ascending !== false })
    q = q.range(from, from + pageSize - 1)
    const [pageRes, countRes] = await Promise.all([q, supabase.rpc(opts.countFn || `${fn}_count`, params)])
    if (pageRes.error) throw pageRes.error
    if (countRes.error) throw countRes.error
    return { data: (pageRes.data || []) as T[], total: Number(countRes.data ?? 0) }
  },

  async insert<T = any>(table: string, record: Partial<T>): Promise<T | null> {
    const backupFailures = await withImageBackups(table, record as Record<string, any>)
    const { data, error } = await supabase.from(table).insert(record as any).select().single()
    if (error) throw error
    notifyBackupFailures(backupFailures)
    return data
  },

  /** 条件更新：opts.filters 附加等值条件（如 { status: 'pending' } 做状态门控）。
   *  条件命中 0 行时返回 null（不抛错），调用方可据此识别"已被处理过"的重复提交 */
  async update<T = any>(table: string, id: string, record: Partial<T>, opts?: { filters?: Record<string, unknown> }): Promise<T | null> {
    // 图片列旧值核对：载荷带了白名单图片列时，先按主键查该行旧值（单表主键查询），
    // URL 没变且已有备份的列直接跳过转存。查询失败则退回旧行为（照常转存），不阻断保存
    let existing: Record<string, any> | null = null
    const colMap = IMAGE_BACKUP_COLUMNS[table]
    if (colMap) {
      const touchedSrcCols = Object.keys(colMap).filter(c => c in record)
      if (touchedSrcCols.length) {
        const selectCols = Array.from(new Set(touchedSrcCols.flatMap(c => [c, colMap[c]]))).join(',')
        const { data, error } = await supabase
          .from(table)
          .select(selectCols)
          .eq('id', id)
          .maybeSingle()
        if (!error) existing = (data as Record<string, any>) ?? null
      }
    }
    const backupFailures = await withImageBackups(table, record as Record<string, any>, existing)
    let q = supabase.from(table).update(record as any).eq('id', id)
    if (opts?.filters) {
      for (const [k, v] of Object.entries(opts.filters)) q = q.eq(k, v as any)
    }
    const { data, error } = await q.select()
    if (error) throw error
    const row = (data?.[0] as T) ?? null
    // 条件未命中（保存实际未生效）时不提示，避免"未保存却提示补备份"的矛盾
    if (row) notifyBackupFailures(backupFailures)
    return row
  },

  async remove(table: string, id: string): Promise<void> {
    const { error } = await supabase.from(table).delete().eq('id', id)
    if (error) throw error
  },

  /** 批量删除：单请求 in()，替代 v2 的 for 循环逐条删 */
  async removeBatch(table: string, ids: string[]): Promise<void> {
    if (!ids.length) return
    const { error } = await supabase.from(table).delete().in('id', ids)
    if (error) throw error
  },

  /** 按列条件删除（中间表关系同步用） */
  async removeWhere(table: string, column: string, value: unknown): Promise<void> {
    const { error } = await supabase.from(table).delete().eq(column, value)
    if (error) throw error
  },

  /** 批量插入：单请求，替代逐行 insert */
  async insertBatch<T = any>(table: string, records: Partial<T>[]): Promise<void> {
    if (!records.length) return
    const backupFailures = await withImageBackupsBatch(table, records as Record<string, any>[])
    const { error } = await supabase.from(table).insert(records as any)
    if (error) throw error
    notifyBackupFailures(backupFailures)
  },

  /** 通用 upsert（song_secrets 等按业务键冲突的表用） */
  async upsert<T = any>(table: string, record: Partial<T>, onConflict: string): Promise<void> {
    const backupFailures = await withImageBackups(table, record as Record<string, any>)
    const { error } = await supabase.from(table).upsert(record as any, { onConflict })
    if (error) throw error
    notifyBackupFailures(backupFailures)
  },

  /** 批量 upsert：单请求（settings 等多行一次保存用） */
  async upsertBatch<T = any>(table: string, records: Partial<T>[], onConflict: string): Promise<void> {
    if (!records.length) return
    const backupFailures = await withImageBackupsBatch(table, records as Record<string, any>[])
    const { error } = await supabase.from(table).upsert(records as any, { onConflict })
    if (error) throw error
    notifyBackupFailures(backupFailures)
  },

  /**
   * 调用管理员账号服务（/api/admin/accounts → netlify/functions/admin-accounts.mjs）。
   * 账号资料位于 identity schema，浏览器角色没有读写权限，必须经服务端白名单接口。
   * @param body action: list | update | contact-emails | profile-update | profile-clear | legacy-list | invite-create | invite-send-email | invite-revoke
   */
  async callAdminAccounts<T = any>(body: Record<string, unknown>): Promise<T> {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session?.access_token) throw new Error('管理员登录已失效')
    const base = (import.meta.env.VITE_AUTH_BASE as string | undefined) || ''
    const response = await fetch(`${base}/api/admin/accounts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify(body),
    })
    const result = await response.json().catch(() => ({}))
    if (!response.ok || !result.success) throw new Error(result.error || '账号管理请求失败')
    return result.data as T
  },

  /** 读取 mail_logs 表（发信日志），按 created_at desc 排序；数据量小，全拉 + 前端筛选 */
  async getMailLogs(): Promise<any[]> {
    const { data, error } = await supabase
      .from('mail_logs')
      .select('*')
      .order('created_at', { ascending: false })
    if (error) throw error
    return data || []
  },

  /**
   * 调用邮件服务（Netlify Functions，netlify/functions/mailer.mjs）。
   * 端点统一为 /api/mailer，body: { action: 'test'|'approve'|'reject', ... }；
   * SMTP 由服务端从 settings 表读取。未配置 VITE_MAIL_BASE 时静默跳过
   * （与 v2 行为一致：邮件失败不阻塞审核）。
   */
  async callMailServer(path: string, body: Record<string, unknown>): Promise<Record<string, any>> {
    const base = import.meta.env.VITE_MAIL_BASE as string | undefined
    if (!base) return { success: true, skipped: true, reason: '未配置邮件服务' }
    // 管理端动作（test/approve/reject/batch）需携带登录会话供服务端校验；
    // notify 由服务端免鉴权放行。未登录时无 Authorization 头，服务端返回 401 由调用方提示。
    const { data: { session } } = await supabase.auth.getSession()
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (session?.access_token) headers['Authorization'] = `Bearer ${session.access_token}`
    const res = await fetch(base + path, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || 'Mail server error')
    return data
  },

  /** 批量读取当前投稿涉及的 Better Auth 账号展示信息；仅 Supabase 管理员可调用。 */
  async getSubmissionAccounts(ids: string[]): Promise<Record<string, { name: string; email: string; emailVerified: boolean }>> {
    const accountIds = [...new Set(ids.filter(Boolean))]
    if (!accountIds.length) return {}
    const base = (import.meta.env.VITE_AUTH_BASE as string | undefined) || ''
    const { data: { session } } = await supabase.auth.getSession()
    if (!session?.access_token) throw new Error('管理员登录已失效')
    const res = await fetch(`${base}/api/admin/auth-users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ ids: accountIds }),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || !json.success) throw new Error(json.error || '读取投稿账号失败')
    return Object.fromEntries((json.data?.users || []).map((user: any) => [user.id, {
      name: user.name,
      email: user.email,
      emailVerified: !!user.emailVerified,
    }]))
  },

  /**
   * 生成 API Key：返回 { key, hash, prefix }。
   * 明文 key 只在生成时返回一次（前端显示 + 复制），库内只存 SHA-256 hash。
   * 格式：ls_ + 32 位十六进制随机字符。
   */
  async generateApiKey(): Promise<{ key: string; hash: string; prefix: string }> {
    const bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    const hex = Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('')
    const key = `ls_${hex}`
    const hashBuffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
    const hash = Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('')
    return { key, hash, prefix: key.slice(0, 8) }
  },

  /**
   * 通知 Worker 清除 API Key KV 缓存（封禁/启用 Key 后调用，使变更即时生效）。
   * 调 POST /internal/refresh-keys，带管理员 JWT 鉴权。
   */
  async refreshApiKeyCache(): Promise<void> {
    const base = (import.meta.env.VITE_API_BASE_URL as string | undefined) || 'https://api.lrcshare.com'
    const { data: { session } } = await supabase.auth.getSession()
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (session?.access_token) headers['Authorization'] = `Bearer ${session.access_token}`
    const res = await fetch(`${base}/internal/refresh-keys`, {
      method: 'POST',
      headers,
    })
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      throw new Error(data.message || '刷新缓存失败')
    }
  },

  /**
   * 查逐日 API 用量（Cloudflare Analytics Engine，按 UTC 自然日 × KEY 分组）。
   * 调 POST /internal/usage（mode=daily），带管理员 JWT 鉴权。
   * 注意：AE 写入有约 1 分钟延迟，免费版数据只保留 30 天。
   * @param start 起始 UTC 日 YYYY-MM-DD（含）
   * @param end 结束 UTC 日 YYYY-MM-DD（含，与 start 跨度上限 30 天）
   * @param keyHash 可选，只查某个 KEY（64 位 hex，走 AE index 最快）
   */
  async queryApiUsageDaily(start: string, end: string, keyHash?: string): Promise<ApiUsageDailyRow[]> {
    const rows = await postUsage({ mode: 'daily', start, end, keyHash: keyHash || undefined })
    return rows as ApiUsageDailyRow[]
  },

  /**
   * 查单个 UTC 自然日的 API 用量明细（按 KEY + IP 分组）。
   * 调 POST /internal/usage（mode=detail），带管理员 JWT 鉴权。
   * @param date UTC 日 YYYY-MM-DD，统计范围为该日 00:00:00–24:00:00
   * @param keyHash 可选，只查某个 KEY（64 位 hex，走 AE index 最快）
   */
  async queryApiUsageDetail(date: string, keyHash?: string): Promise<ApiUsageRow[]> {
    const rows = await postUsage({ mode: 'detail', date, keyHash: keyHash || undefined })
    return rows as ApiUsageRow[]
  },

  /**
   * 通知 Worker 清除封禁 IP 的 KV 缓存（封禁/解封后调用，使变更即时生效）。
   * 调 POST /internal/refresh-ips，带管理员 JWT 鉴权。
   */
  async refreshIpCache(): Promise<void> {
    const base = (import.meta.env.VITE_API_BASE_URL as string | undefined) || 'https://api.lrcshare.com'
    const { data: { session } } = await supabase.auth.getSession()
    const headers: Record<string, string> = {}
    if (session?.access_token) headers['Authorization'] = `Bearer ${session.access_token}`
    const res = await fetch(`${base}/internal/refresh-ips`, {
      method: 'POST',
      headers,
    })
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      throw new Error(data.message || '刷新缓存失败')
    }
  },
}
