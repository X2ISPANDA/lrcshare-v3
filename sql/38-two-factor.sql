-- ============================================================================
-- 38 · Better Auth 1.7.30 two-factor 插件 · TOTP / 备用恢复码
-- ----------------------------------------------------------------------------
-- 目标：为 identity.auth_user 增加 2FA 开关，并保存 Better Auth twoFactor
--       插件所需的 TOTP secret、加密备用码、验证状态和登录失败锁定状态。
--
-- 范围：仅新增结构，不写入任何用户数据，不启用任何现有账号的 2FA。
-- 幂等：ADD COLUMN / CREATE TABLE / INDEX IF NOT EXISTS；RLS、REVOKE 可重复执行。
-- 用法：在目标 Supabase Postgres 的 SQL Editor 整段执行。
-- ============================================================================

BEGIN;

ALTER TABLE identity.auth_user
  ADD COLUMN IF NOT EXISTS "twoFactorEnabled" boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS identity.auth_two_factor (
  id                        text PRIMARY KEY,
  secret                    text NOT NULL,
  "backupCodes"             text NOT NULL,
  "userId"                  text NOT NULL REFERENCES identity.auth_user(id) ON DELETE CASCADE,
  verified                  boolean NOT NULL DEFAULT true,
  "failedVerificationCount" integer NOT NULL DEFAULT 0,
  "lockedUntil"             timestamptz,
  CONSTRAINT auth_two_factor_user_id_key UNIQUE ("userId")
);

-- userId 唯一约束会自动创建唯一索引，不再额外创建同列普通索引。
-- secret 保留插件查询所需的普通索引。
CREATE INDEX IF NOT EXISTS auth_two_factor_secret_idx
  ON identity.auth_two_factor (secret);

ALTER TABLE identity.auth_two_factor ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE identity.auth_two_factor FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE identity.auth_two_factor TO service_role;

COMMIT;

-- ============================================================================
-- 提交后只读验证（无副作用）：
-- 预期 auth_user 出现 twoFactorEnabled 列；identity 下出现 auth_two_factor 表；
-- anon/authenticated 对新表无权限，service_role 有 DML 权限。
-- ============================================================================

SELECT table_schema,
       table_name
  FROM information_schema.tables
 WHERE table_schema = 'identity'
   AND table_name = 'auth_two_factor';

SELECT table_name,
       column_name,
       data_type,
       is_nullable,
       column_default
  FROM information_schema.columns
 WHERE table_schema = 'identity'
   AND table_name = 'auth_user'
   AND column_name = 'twoFactorEnabled';

SELECT grantee,
       privilege_type
  FROM information_schema.role_table_grants
 WHERE table_schema = 'identity'
   AND table_name = 'auth_two_factor'
 ORDER BY grantee, privilege_type;
