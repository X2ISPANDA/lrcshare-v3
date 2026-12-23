/**
 * Better Auth 的 Postgres 连接。
 *
 * 仅在 Netlify Functions / 本地 Node 服务端使用，禁止导入前端代码。
 * 支持 Neon（默认 public）与 Supabase 业务库（AUTH_DB_SCHEMA=identity）。
 * 使用 Pooler 连接串；函数实例内复用同一个 Pool，避免每次请求重新建连。
 */
import { Pool } from 'pg'

/** @type {Pool | null} */
let pool = null

export function getAuthDatabaseUrl() {
  const url = process.env.AUTH_DATABASE_URL
  if (!url) throw new Error('缺少 AUTH_DATABASE_URL')
  return url
}

/** Better Auth 及项目自定义认证表所在 schema；标识符只允许简单 Postgres 名称。 */
export function getAuthDbSchema() {
  const schema = (process.env.AUTH_DB_SCHEMA || 'public').trim()
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(schema)) {
    throw new Error('AUTH_DB_SCHEMA 必须是单个合法的 Postgres schema 名称')
  }
  return schema
}

export function getAuthPool() {
  if (pool) return pool
  const connectionString = getAuthDatabaseUrl()
  const schema = getAuthDbSchema()
  pool = new Pool({
    connectionString,
    max: Number.parseInt(process.env.AUTH_DB_POOL_MAX || '3', 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 8_000,
    ssl: { rejectUnauthorized: false },
    application_name: 'lrcshare-v4-better-auth',
    // 当前 pg-pool 会在新物理连接建立后等待该异步钩子，再把连接交给查询。
    // 不能用启动包 options=search_path：Neon Pooler 会拒绝该参数。
    onConnect: async client => {
      await client.query(`SET search_path TO ${schema}`)
    },
  })
  pool.on('error', err => {
    // 不打印连接串；池级错误由下一次查询向上抛出。
    console.error('[auth-db] idle client error:', err?.message || 'unknown')
  })
  return pool
}
