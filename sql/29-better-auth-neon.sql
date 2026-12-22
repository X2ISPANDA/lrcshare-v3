-- ============================================================================
-- Better Auth 1.7.30 · Neon Postgres 认证表
-- 执行位置：v4 独立 Neon 数据库（不是 Supabase public schema）
-- 说明：
--   * 表名与 netlify/functions/_lib/auth.mjs 的 modelName 对应；
--   * 字段使用 Better Auth 默认 camelCase，SQL 中必须双引号；
--   * 不在函数启动时自动执行本脚本；
--   * 幂等：CREATE TABLE/INDEX IF NOT EXISTS，不修改已有密码或会话。
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS auth_user (
  id            text PRIMARY KEY,
  name          text NOT NULL,
  email         text NOT NULL,
  "emailVerified" boolean NOT NULL DEFAULT false,
  image         text,
  "createdAt"   timestamptz NOT NULL DEFAULT now(),
  "updatedAt"   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT auth_user_email_key UNIQUE (email)
);

CREATE TABLE IF NOT EXISTS auth_session (
  id            text PRIMARY KEY,
  "expiresAt"   timestamptz NOT NULL,
  token         text NOT NULL UNIQUE,
  "createdAt"   timestamptz NOT NULL DEFAULT now(),
  "updatedAt"   timestamptz NOT NULL DEFAULT now(),
  "ipAddress"   text,
  "userAgent"   text,
  "userId"      text NOT NULL REFERENCES auth_user(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS auth_session_user_id_idx ON auth_session ("userId");
CREATE INDEX IF NOT EXISTS auth_session_expires_at_idx ON auth_session ("expiresAt");

CREATE TABLE IF NOT EXISTS auth_account (
  id                    text PRIMARY KEY,
  "accountId"           text NOT NULL,
  "providerId"          text NOT NULL,
  "userId"              text NOT NULL REFERENCES auth_user(id) ON DELETE CASCADE,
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
CREATE INDEX IF NOT EXISTS auth_account_user_id_idx ON auth_account ("userId");

CREATE TABLE IF NOT EXISTS auth_verification (
  id           text PRIMARY KEY,
  identifier   text NOT NULL,
  value        text NOT NULL,
  "expiresAt"  timestamptz NOT NULL,
  "createdAt"  timestamptz NOT NULL DEFAULT now(),
  "updatedAt"  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_verification_identifier_idx ON auth_verification (identifier);

CREATE TABLE IF NOT EXISTS auth_rate_limit (
  id           text PRIMARY KEY,
  key          text NOT NULL UNIQUE,
  count        integer NOT NULL DEFAULT 0,
  "lastRequest" double precision NOT NULL DEFAULT 0
);

-- 兼容早期把 key 作为主键的手工表：改为 id 主键、key 唯一。
ALTER TABLE auth_rate_limit ADD COLUMN IF NOT EXISTS id text;
UPDATE auth_rate_limit SET id = gen_random_uuid()::text WHERE id IS NULL;
ALTER TABLE auth_rate_limit ALTER COLUMN id SET NOT NULL;
DO $$
DECLARE
  pk_name text;
  pk_columns text;
BEGIN
  SELECT c.conname, string_agg(a.attname, ',' ORDER BY k.ord)
    INTO pk_name, pk_columns
    FROM pg_constraint c
    CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
   WHERE c.conrelid = 'auth_rate_limit'::regclass AND c.contype = 'p'
   GROUP BY c.conname;

  IF pk_name IS NOT NULL AND pk_columns <> 'id' THEN
    EXECUTE format('ALTER TABLE auth_rate_limit DROP CONSTRAINT %I', pk_name);
  END IF;

  IF pk_name IS NULL OR pk_columns <> 'id' THEN
    ALTER TABLE auth_rate_limit ADD CONSTRAINT auth_rate_limit_pkey PRIMARY KEY (id);
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS auth_rate_limit_key_uidx ON auth_rate_limit (key);

-- 认证邮件发送频率：只保存不可逆的邮箱哈希，不保存明文收件人。
CREATE TABLE IF NOT EXISTS auth_email_send_log (
  id          bigserial PRIMARY KEY,
  email_hash  char(64) NOT NULL,
  purpose     text NOT NULL CHECK (purpose IN ('verify-email', 'reset-password')),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_email_send_log_recent_idx
  ON auth_email_send_log (email_hash, purpose, created_at DESC);

-- Neon 没有 Supabase 的 anon/authenticated 角色；仍撤销 PUBLIC 表权限作为纵深防御。
REVOKE ALL ON auth_user, auth_session, auth_account, auth_verification,
  auth_rate_limit, auth_email_send_log FROM PUBLIC;

COMMIT;
