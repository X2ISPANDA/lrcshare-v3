-- ============================================================================
-- 32 · Better Auth 1.7.30 · Supabase identity schema
-- ----------------------------------------------------------------------------
-- 目标：把普通用户认证表放进当前环境的 Supabase 业务库，与 public 隔离。
--   * identity 独立于 Supabase 自带 auth schema，也独立于会被备份恢复重建的 public；
--   * 表名、字段与 sql/29-better-auth-neon.sql、31-auth-email-short-links.sql 对齐；
--   * 本脚本只创建结构并收回浏览器角色权限，不复制 Neon 用户、会话或邮件数据；
--   * 不修改现有 contributors、投稿、歌曲、评论及 RLS。
--
-- 用法：在对应环境的 Supabase SQL Editor 整段执行。
-- 幂等：CREATE SCHEMA/TABLE/INDEX IF NOT EXISTS；RLS、REVOKE 可重复执行。
-- 注意：执行本脚本不等于切换认证流量。切换前仍需设置 AUTH_DATABASE_URL
--       为当前 Supabase 的 Postgres 连接串，并设置 AUTH_DB_SCHEMA=identity。
-- ============================================================================

BEGIN;

CREATE SCHEMA IF NOT EXISTS identity;

-- Supabase PostgREST 不应把 identity 暴露为可直接查询的 API schema。
-- 即使项目把 identity 加入了暴露 schema，以下 REVOKE 和 RLS 仍拒绝浏览器角色。
REVOKE ALL ON SCHEMA identity FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA identity TO service_role;

-- ----------------------------------------------------------------------------
-- Better Auth 核心表（字段与 Neon 版保持一致，camelCase 必须双引号）
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS identity.auth_user (
  id            text PRIMARY KEY,
  name          text NOT NULL,
  email         text NOT NULL,
  "emailVerified" boolean NOT NULL DEFAULT false,
  image         text,
  "createdAt"   timestamptz NOT NULL DEFAULT now(),
  "updatedAt"   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT auth_user_email_key UNIQUE (email)
);

CREATE TABLE IF NOT EXISTS identity.auth_session (
  id            text PRIMARY KEY,
  "expiresAt"   timestamptz NOT NULL,
  token         text NOT NULL UNIQUE,
  "createdAt"   timestamptz NOT NULL DEFAULT now(),
  "updatedAt"   timestamptz NOT NULL DEFAULT now(),
  "ipAddress"   text,
  "userAgent"   text,
  "userId"      text NOT NULL REFERENCES identity.auth_user(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS auth_session_user_id_idx ON identity.auth_session ("userId");
CREATE INDEX IF NOT EXISTS auth_session_expires_at_idx ON identity.auth_session ("expiresAt");

CREATE TABLE IF NOT EXISTS identity.auth_account (
  id                    text PRIMARY KEY,
  "accountId"           text NOT NULL,
  "providerId"          text NOT NULL,
  "userId"              text NOT NULL REFERENCES identity.auth_user(id) ON DELETE CASCADE,
  "accessToken"         text,
  "refreshToken"        text,
  "idToken"             text,
  "accessTokenExpiresAt" timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  scope                 text,
  password              text,
  "createdAt"           timestamptz NOT NULL DEFAULT now(),
  "updatedAt"           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT auth_account_provider_account_key UNIQUE ("providerId", "accountId")
);
CREATE INDEX IF NOT EXISTS auth_account_user_id_idx ON identity.auth_account ("userId");

CREATE TABLE IF NOT EXISTS identity.auth_verification (
  id           text PRIMARY KEY,
  identifier   text NOT NULL,
  value        text NOT NULL,
  "expiresAt"  timestamptz NOT NULL,
  "createdAt"  timestamptz NOT NULL DEFAULT now(),
  "updatedAt"  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_verification_identifier_idx
  ON identity.auth_verification (identifier);

CREATE TABLE IF NOT EXISTS identity.auth_rate_limit (
  id           text PRIMARY KEY,
  key          text NOT NULL UNIQUE,
  count        integer NOT NULL DEFAULT 0,
  "lastRequest" double precision NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS identity.auth_email_send_log (
  id          bigserial PRIMARY KEY,
  email_hash  char(64) NOT NULL,
  purpose     text NOT NULL CHECK (purpose IN ('verify-email', 'reset-password')),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_email_send_log_recent_idx
  ON identity.auth_email_send_log (email_hash, purpose, created_at DESC);

-- 31 号脚本的验证/重置密码短票据；token 原文与短码均不落明文。
CREATE TABLE IF NOT EXISTS identity.auth_email_verification_link (
  id               bigserial PRIMARY KEY,
  code_hash        char(64) NOT NULL UNIQUE,
  token_ciphertext text NOT NULL,
  user_id          text NOT NULL REFERENCES identity.auth_user(id) ON DELETE CASCADE,
  purpose          text NOT NULL DEFAULT 'verify-email'
                   CHECK (purpose IN ('verify-email', 'reset-password')),
  expires_at       timestamptz NOT NULL,
  used_at          timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS auth_email_verification_link_user_idx
  ON identity.auth_email_verification_link (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS auth_email_verification_link_expires_idx
  ON identity.auth_email_verification_link (expires_at);

-- ----------------------------------------------------------------------------
-- 权限：普通用户认证只由 Netlify 服务端通过 postgres/service role 连接访问。
-- 不向 anon/authenticated 授予任何表权限；RLS 作为纵深防御。
-- ----------------------------------------------------------------------------

DO $$
DECLARE
  table_row record;
BEGIN
  FOR table_row IN
    SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'identity'
       AND c.relkind = 'r'
  LOOP
    EXECUTE format('ALTER TABLE identity.%I ENABLE ROW LEVEL SECURITY', table_row.relname);
    EXECUTE format('REVOKE ALL ON TABLE identity.%I FROM PUBLIC, anon, authenticated', table_row.relname);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE identity.%I TO service_role', table_row.relname);
  END LOOP;

  -- bigserial 邮件日志/短票据需要序列权限。
  EXECUTE 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA identity TO service_role';
END $$;

COMMIT;

-- ============================================================================
-- 提交后只读验证（无副作用）：
-- 预期 7 张表；anon/authenticated 对 identity 无 schema USAGE。
-- ============================================================================

SELECT table_name
  FROM information_schema.tables
 WHERE table_schema = 'identity'
   AND table_type = 'BASE TABLE'
 ORDER BY table_name;

SELECT n.nspname AS schema_name,
       has_schema_privilege('anon', n.oid, 'USAGE') AS anon_usage,
       has_schema_privilege('authenticated', n.oid, 'USAGE') AS authenticated_usage,
       has_schema_privilege('service_role', n.oid, 'USAGE') AS service_role_usage
  FROM pg_namespace n
 WHERE n.nspname = 'identity';
