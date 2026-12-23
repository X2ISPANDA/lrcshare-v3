// @ts-check
/**
 * Supabase 全量灾备导出
 *   → 逐表 SELECT * → 按外键 Phase 顺序打包 → gzip 压缩 → 推 OSS db-backup/
 *
 * 用法：
 *   手动：node scripts/db-dump.mjs
 *   GitHub Actions：workflow 自动调，注入 secrets 里的环境变量
 *
 * 环境变量：
 *   VITE_SUPABASE_URL         Supabase 项目 URL
 *   SUPABASE_SERVICE_ROLE_KEY service_role 密钥（需要，因为要读 RLS 保护的表）
 *   OSS_REGION / OSS_BUCKET / OSS_ACCESS_KEY_ID / OSS_ACCESS_KEY_SECRET
 *   OSS_DB_BACKUP_PREFIX      可选，默认 db-backup
 *   IDENTITY_DATABASE_URL     可选，identity 账号库 pg 连接串；配置后账号库同包导出，
 *                             未配置时明确跳过并告警（public 备份继续）
 *
 * 输出：
 *   OSS key: {prefix}/YYYYMMDD-HHMMSS.json.gz
 *   本地落盘：./backup/latest.json.gz（可选，方便手动验证）
 */
import 'dotenv/config'
import { createClient } from '@supabase/supabase-js'
import { gzipSync } from 'fflate'
import { putObject } from '../netlify/functions/_lib/oss.mjs'

// 优先加载 .env.backup.local（dump/pull/restore 专用的密钥文件，已在 .gitignore 里）
// 注：dotenv 不会覆盖已存在的 process.env（GitHub Actions 已注入的 secrets 不会被覆盖）
import fs from 'node:fs'
import path from 'node:path'
const dotenv = (await import('dotenv')).default
const backupEnv = path.resolve('.env.backup.local')
if (fs.existsSync(backupEnv)) {
  dotenv.config({ path: backupEnv, override: false })
}

// ── 外键依赖顺序（Phase）：restore 时必须按这个顺序 INSERT ──
// Phase 1 — 根表，无外键依赖
// 注：public.contributors 已于 sql/42 归档改名（账号体系取代），不再导出；
//     账号数据在 identity schema，经 IDENTITY_DATABASE_URL 同包导出（见下方 identity 段）。
const PHASE_1 = [
  'settings',
  'artists',
  'albums',
  'sponsors',
  'articles',
  'friend_categories',
  'mail_logs',
  'api_keys',
  'banned_ips',
]
// Phase 2 — 依赖根表
const PHASE_2 = [
  'album_contributors',   // album_id→albums.id（contributor_id 指向 identity.auth_user，跨 schema 无 FK）
  'songs',                 // album_id→albums.id（contributor_id 指向 identity.auth_user，跨 schema 无 FK）
  'song_secrets',          // song_id→songs.id
]
// Phase 3 — 依赖 songs
const PHASE_3 = [
  'song_contributors',     // song_id→songs.id, artist_id→artists.id
  'lyric_versions',        // song_id→songs.id（contributor_id 指向 identity.auth_user，跨 schema 无 FK）
  'song_lyric_doubts',     // song_id→songs.id
]
// Phase 4 — 依赖 lyric_versions
const PHASE_4 = [
  'song_lyric_lines',      // lyric_version_id→lyric_versions.id
]
// Phase 5 — 独立业务表（contributor_id 指向 identity.auth_user，跨 schema 无 FK，不强依赖）
const PHASE_5 = [
  'submissions',           // contributor_id 指向 identity.auth_user（无 FK）
  'music_shares',          // contributor_id 指向 identity.auth_user（无 FK）
  'friends',               // category_id→friend_categories.id
  'comments',              // author_account_id 指向 identity.auth_user（跨 schema 无 FK）
]
// Phase 6 — 依赖 comments
const PHASE_6 = [
  'comment_likes',         // comment_id→comments.id
]

const ALL_TABLES = [...PHASE_1, ...PHASE_2, ...PHASE_3, ...PHASE_4, ...PHASE_5, ...PHASE_6]

const OSS_PREFIX = process.env.OSS_DB_BACKUP_PREFIX || 'db-backup'
const DRY_RUN = process.argv.includes('--dry-run')
const SAVE_LOCAL = !process.argv.includes('--no-local')
const NO_OSS = process.argv.includes('--no-oss')
// 支持 --output=PATH 和 --output PATH 两种写法
const OUTPUT_IDX = process.argv.findIndex(a => a === '--output' || a.startsWith('--output='))
let OUTPUT_PATH = null
if (OUTPUT_IDX !== -1) {
  const arg = process.argv[OUTPUT_IDX]
  OUTPUT_PATH = arg.startsWith('--output=')
    ? arg.slice(9)
    : process.argv[OUTPUT_IDX + 1]
  OUTPUT_PATH = OUTPUT_PATH ? path.resolve(OUTPUT_PATH) : null
}

function checkEnv() {
  const missing = []
  if (!process.env.VITE_SUPABASE_URL) missing.push('VITE_SUPABASE_URL')
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) missing.push('SUPABASE_SERVICE_ROLE_KEY')
  if (!NO_OSS) {
    if (!process.env.OSS_REGION) missing.push('OSS_REGION')
    if (!process.env.OSS_BUCKET) missing.push('OSS_BUCKET')
    if (!process.env.OSS_ACCESS_KEY_ID) missing.push('OSS_ACCESS_KEY_ID')
    if (!process.env.OSS_ACCESS_KEY_SECRET) missing.push('OSS_ACCESS_KEY_SECRET')
  }
  if (missing.length) {
    console.error(`❌ 缺少环境变量：${missing.join(', ')}`)
    if (!NO_OSS && missing.some(m => m.startsWith('OSS_'))) {
      console.error('   请在 GitHub Secrets 中配置 OSS_* 变量，或使用 --no-oss 跳过 OSS 上传')
    }
    process.exit(1)
  }
}

// 分页请求容错：每页最多请求 4 次（首次 + 3 次重试），单次请求 60 秒超时。
// 重试只覆盖临时网络/网关故障；明确的数据库、权限和参数错误不重试。
const PAGE_SIZE = 1000
const PAGE_TIMEOUT_MS = 60_000
const PAGE_MAX_RETRIES = 3
const PAGE_RETRY_DELAYS_MS = [1000, 2000, 4000]
const RETRYABLE_NETWORK_PATTERN = /terminated|fetch failed|network\s*(?:error|failure)|socket hang up|other side closed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|EPIPE|UND_ERR_(?:SOCKET|CONNECT_TIMEOUT|HEADERS_TIMEOUT|BODY_TIMEOUT)|ABORT_ERR|AbortError|timeout|timed out/i

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

// Supabase 普通查询通常不会 throw，而是把 TypeError/PostgrestError 放进 error。
// 网络异常的关键原因还可能藏在 cause 链或 details 中，因此判断和日志都要逐层读取。
function getErrorChain(error) {
  const chain = []
  const visited = new Set()
  let current = error
  while (current && typeof current === 'object' && !visited.has(current) && chain.length < 5) {
    visited.add(current)
    chain.push(current)
    current = current.cause
  }
  return chain
}

function isRetryablePageError(error, status) {
  if (status === 408 || status === 425 || status === 429 || status >= 500) return true
  // 已收到明确 HTTP 4xx 响应时，通常是权限、SQL 或参数问题，重试不会改变结果。
  if (status > 0) return false
  const errorText = getErrorChain(error)
    .map(item => `${item.name || ''} ${item.message || ''} ${item.code || ''} ${item.details || ''}`)
    .join(' ')
  return RETRYABLE_NETWORK_PATTERN.test(errorText)
}

function formatDumpError(error) {
  const chain = getErrorChain(error)
  if (!chain.length) return String(error)

  const lines = []
  chain.forEach((item, index) => {
    const label = index === 0 ? '错误' : `原因 ${index}`
    lines.push(`${label}：${item.name || 'Error'}: ${item.message || String(item)}`)
    if (item.code) lines.push(`  code: ${item.code}`)
    if (item.httpStatus || item.status) lines.push(`  status: ${item.httpStatus || item.status}`)
    // PostgREST 的 details/hint 常包含 PostgreSQL 的原始报错和修复建议，不能只打印 message。
    if (item.details) lines.push(`  details: ${item.details}`)
    if (item.hint) lines.push(`  hint: ${item.hint}`)
    if (item.stack) lines.push(item.stack)
  })
  return lines.join('\n')
}

class TablePageError extends Error {
  constructor(table, from, status, cause) {
    const page = Math.floor(from / PAGE_SIZE) + 1
    super(`${table} 第 ${page} 页（from=${from}，to=${from + PAGE_SIZE - 1}）请求失败`, { cause })
    this.name = 'TablePageError'
    this.table = table
    this.from = from
    this.httpStatus = status
  }
}

async function requestPage(supabase, table, from, onRetry) {
  for (let attempt = 0; ; attempt++) {
    let result
    try {
      result = await supabase
        .from(table)
        .select('*', { count: 'exact' })
        .range(from, from + PAGE_SIZE - 1)
        // 关闭依赖内部重试，避免与脚本外层重试叠加；统一由这里控制总次数和等待时间。
        .retry(false)
        // 超时覆盖 fetch 以及响应体读取，避免连接挂起时整个备份无限等待。
        .abortSignal(AbortSignal.timeout(PAGE_TIMEOUT_MS))
    } catch (error) {
      // 兜底处理直接 reject 的实现；普通情况下 supabase-js 会返回 { error }。
      result = { data: null, error, count: null, status: 0 }
    }

    const { data, error, count, status = 0 } = result || {}
    if (!error) return { data, count }

    if (attempt >= PAGE_MAX_RETRIES || !isRetryablePageError(error, status)) {
      throw new TablePageError(table, from, status, error)
    }

    const delay = PAGE_RETRY_DELAYS_MS[attempt] ?? PAGE_RETRY_DELAYS_MS.at(-1)
    onRetry?.({ attempt: attempt + 1, delay, error })
    await sleep(delay)
  }
}

async function dumpTable(supabase, table, progressPrefix = '') {
  // 分页 select：Supabase REST 默认每页 1000，大表自动翻页。
  // 只有整页成功后才追加数据，重试不会把同一页的部分结果重复写入 rows。
  const rows = []
  let from = 0
  let hasMore = true
  while (hasMore) {
    const { data, count } = await requestPage(supabase, table, from, ({ attempt, delay, error }) => {
      const page = Math.floor(from / PAGE_SIZE) + 1
      process.stdout.write('\n')
      console.warn(`      ⚠️ ${table} 第 ${page} 页临时故障，第 ${attempt}/${PAGE_MAX_RETRIES} 次重试（${delay}ms 后）：${error?.message || error}`)
      // 重试提示会换行，重新输出当前表的进度前缀，保持最终完成日志可读。
      if (progressPrefix) process.stdout.write(progressPrefix)
    })
    rows.push(...(data || []))
    hasMore = rows.length < count
    from += PAGE_SIZE
  }
  return rows
}

async function main() {
  console.log('📦 LrcShare 数据库灾备导出')
  console.log(`   时间：${new Date().toISOString()}`)

  checkEnv()
  const supabase = createClient(
    process.env.VITE_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
  )

  console.log(`\n📊 共 ${ALL_TABLES.length} 张表，按 Phase 顺序导出：`)
  const dumpData = {
    exported_at: new Date().toISOString(),
    schema_version: 1,
    tables: {},
    schema: null, // 由 export_schema() RPC 填充，作为 OSS 侧冗余
  }

  let totalRows = 0
  for (let i = 0; i < ALL_TABLES.length; i++) {
    const table = ALL_TABLES[i]
    const progressPrefix = `   [${i + 1}/${ALL_TABLES.length}] ${table} ... `
    process.stdout.write(progressPrefix)
    try {
      const rows = await dumpTable(supabase, table, progressPrefix)
      dumpData.tables[table] = rows
      totalRows += rows.length
      console.log(`${rows.length} 行 ✅`)
    } catch (error) {
      process.stdout.write('\n')
      console.error(`  ❌ ${table} 导出失败，终止本次备份：`)
      console.error(formatDumpError(error))
      // 不用 process.exit 立即终止，避免管道中的完整错误日志尚未写完就被截断。
      process.exitCode = 1
      return
    }
  }

  // ── identity 账号库导出（pg 直连；未配置时明确跳过，public 备份继续）──
  const identityUrl = process.env.IDENTITY_DATABASE_URL
  if (!identityUrl) {
    console.warn('\n⚠️ 未配置 IDENTITY_DATABASE_URL，跳过 identity 账号库导出（public 备份继续）')
  } else {
    console.log('\n🔐 导出 identity 账号库...')
    const { Client } = await import('pg')
    const idClient = new Client({ connectionString: identityUrl, ssl: { rejectUnauthorized: false } })
    try {
      await idClient.connect()
      const { rows: tableRows } = await idClient.query(
        `SELECT table_name FROM information_schema.tables
          WHERE table_schema = 'identity' AND table_type = 'BASE TABLE' ORDER BY table_name`)
      if (!tableRows.length) {
        console.log('   identity schema 无表（迁移前状态），跳过')
      } else {
        const { rows: fkRows } = await idClient.query(
          `SELECT conrelid::regclass::text AS child, confrelid::regclass::text AS parent
             FROM pg_constraint WHERE contype = 'f' AND connamespace = 'identity'::regnamespace`)
        // 拓扑排序：被依赖者先导出（auth_user 等根表在前），恢复按同序 INSERT
        const names = tableRows.map(t => t.table_name)
        const deps = new Map(names.map(n => [n, new Set()]))
        for (const f of fkRows) {
          const child = f.child.replace(/^identity\./, '')
          const parent = f.parent.replace(/^identity\./, '')
          if (deps.has(child) && deps.has(parent)) deps.get(child).add(parent)
        }
        const order = []
        const remaining = new Set(names)
        while (remaining.size) {
          const ready = [...remaining].filter(n => [...deps.get(n)].every(d => !remaining.has(d)))
          if (!ready.length) throw new Error('identity 外键存在环，无法排序: ' + [...remaining].join(','))
          for (const n of ready.sort()) { order.push(n); remaining.delete(n) }
        }
        dumpData.identity = { order, tables: {} }
        for (const name of order) {
          const { rows } = await idClient.query(`SELECT * FROM identity."${name.replace(/"/g, '""')}"`)
          dumpData.identity.tables[name] = rows
          console.log(`   [identity] ${name} ... ${rows.length} 行 ✅`)
        }
      }
    } catch (err) {
      console.error('  ❌ identity 导出失败，终止本次备份：', err.message)
      process.exitCode = 1
      return
    } finally {
      await idClient.end().catch(() => {})
    }
  }

  // ── Schema 导出（DDL / RLS / RPC / 触发器）──────────────
  console.log(`\n📐 导出 schema（DDL / RLS / RPC / 触发器）...`)
  try {
    const { data: schemaSql, error: rpcError } = await supabase.rpc('export_schema')
    if (rpcError) {
      console.error(`  ❌ export_schema RPC 失败：${rpcError.message}`)
      console.error(`     请先在 Supabase SQL Editor 运行 db/export_schema.sql 建函数`)
      process.exit(1)
    }
    let schemaSqlFull = schemaSql || ''
    // identity 存在时追加其 DDL/授权，保证 --schema 重建闭环
    if (dumpData.identity) {
      const { data: identitySql, error: identityRpcError } = await supabase.rpc('export_identity_schema')
      if (identityRpcError) {
        console.error(`  ❌ export_identity_schema RPC 失败：${identityRpcError.message}`)
        console.error('     请先在 Supabase SQL Editor 运行 db/export_identity_schema.sql 建函数')
        process.exit(1)
      }
      schemaSqlFull += '\n' + (identitySql || '')
    }
    dumpData.schema = schemaSqlFull
    // 落盘到 db/schema.sql，git 跟踪，方便人工 review
    const schemaDir = path.resolve('./db')
    fs.mkdirSync(schemaDir, { recursive: true })
    const schemaPath = path.join(schemaDir, 'schema.sql')
    fs.writeFileSync(schemaPath, schemaSqlFull, 'utf8')
    const schemaKB = (Buffer.byteLength(schemaSqlFull, 'utf8') / 1024).toFixed(1)
    console.log(`   ✅ ${schemaPath}（${schemaKB} KB）`)
  } catch (err) {
    console.error(`  ❌ schema 导出异常：${err.message}`)
    process.exit(1)
  }

  const json = JSON.stringify(dumpData)
  const gzipped = gzipSync(Buffer.from(json, 'utf8'))
  const unzippedKB = (Buffer.byteLength(json) / 1024).toFixed(1)
  const gzippedKB = (gzipped.byteLength / 1024).toFixed(1)
  const ratio = ((1 - gzipped.byteLength / Buffer.byteLength(json)) * 100).toFixed(0)
  console.log(`\n📈 导出完成：共 ${totalRows} 行，JSON ${unzippedKB} KB → gzip ${gzippedKB} KB（压缩率 ${ratio}%）`)

  // --output：保存到指定路径（供 pipeline 串联，不自动传 OSS）
  if (OUTPUT_PATH) {
    fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true })
    fs.writeFileSync(OUTPUT_PATH, gzipped)
    console.log(`   💾 输出到：${OUTPUT_PATH}`)
  }

  if (DRY_RUN) {
    console.log('   （--dry-run 模式，不上传 OSS）')
    if (SAVE_LOCAL && !OUTPUT_PATH) {
      await saveLocal(gzipped)
    }
    return
  }

  // 推 OSS（--no-oss 时跳过）
  if (!NO_OSS) {
    const dateTag = new Date().toISOString().slice(0, 19).replace(/[-T:]/g, '')
    const ossKey = `${OSS_PREFIX}/${dateTag}.json.gz`
    console.log(`\n☁️  上传 OSS → ${ossKey}`)
    try {
      const url = await putObject(ossKey, gzipped, 'application/gzip')
      console.log(`   ✅ ${url}`)
    } catch (err) {
      console.error(`   ❌ OSS 上传失败：${err.message}`)
      process.exit(1)
    }
  } else {
    console.log('   （--no-oss，跳过 OSS 上传）')
  }

  if (SAVE_LOCAL && !OUTPUT_PATH) {
    await saveLocal(gzipped)
  }

  console.log('\n🎉 灾备完成！')
}

async function saveLocal(buf) {
  const fs = await import('node:fs')
  const path = await import('node:path')
  const dir = path.resolve('./backup')
  fs.mkdirSync(dir, { recursive: true })
  const localPath = path.join(dir, 'latest.json.gz')
  fs.writeFileSync(localPath, buf)
  console.log(`   💾 本地副本：${localPath}`)
}

main().catch(err => {
  console.error('❌ 灾备导出异常：', err)
  process.exit(1)
})
