-- ============================================================================
-- 31 · Better Auth 验证邮件短票据（仅 v4 Neon 认证库）
-- ----------------------------------------------------------------------------
-- 不明文保存短码或 Better Auth 原始 token：
--   code_hash       = SHA-256(短码)，用于索引与查找；
--   token_ciphertext= AES-256-GCM(原始验证 token)，兑换时解密。
-- 原始 token 仍由 Better Auth 校验，不绕过其签名、过期和邮箱绑定。
-- 幂等：CREATE TABLE/INDEX IF NOT EXISTS；不修改已有账号、会话或邮件日志。
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS auth_email_verification_link (
  id               bigserial PRIMARY KEY,
  code_hash        char(64) NOT NULL UNIQUE,
  token_ciphertext text NOT NULL,
  user_id          text NOT NULL REFERENCES auth_user(id) ON DELETE CASCADE,
  purpose          text NOT NULL DEFAULT 'verify-email'
                   CHECK (purpose IN ('verify-email', 'reset-password')),
  expires_at       timestamptz NOT NULL,
  used_at          timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);

-- 兼容已执行过早期 31 号脚本的 v4 库；新库由上方 CREATE 直接包含该列。
ALTER TABLE auth_email_verification_link
  ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT 'verify-email';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'auth_email_verification_link'::regclass
       AND conname = 'auth_email_verification_link_purpose_check'
  ) THEN
    ALTER TABLE auth_email_verification_link
      ADD CONSTRAINT auth_email_verification_link_purpose_check
      CHECK (purpose IN ('verify-email', 'reset-password'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS auth_email_verification_link_user_idx
  ON auth_email_verification_link (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS auth_email_verification_link_expires_idx
  ON auth_email_verification_link (expires_at);

REVOKE ALL ON auth_email_verification_link FROM PUBLIC;

COMMIT;
