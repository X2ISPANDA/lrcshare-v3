-- ============================================================================
-- 37 · 历史贡献者邀请激活（一次性邀请链接 + 邮箱验证码）
-- ----------------------------------------------------------------------------
-- 位置：identity schema（与 32/34 号认证账号结构一致）。
-- 本脚本只新增邀请令牌、邀请邮箱验证码和邮件日志用途约束：
--   * 不批量预建 auth_user；
--   * 不修改 public.contributors、作品归属或投稿数据；
--   * 邀请令牌和 6 位邮箱验证码均只保存 SHA-256 哈希；
--   * 明文邀请链接只在管理员生成时由函数返回一次；
--   * 邀请令牌 30 天有效；验证码 10 分钟有效、最多校验 5 次。
--
-- 激活语义：
--   预建 invited 账号可以使用内部占位邮箱（例如 <legacy-id>@legacy.invalid），
--   但不能登录。受邀人必须在 /invite 页面填写自己的真实邮箱，完成验证码
--   校验并设置密码后，账号才会变为 active、emailVerified=true。
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. 管理员生成的一次性邀请令牌
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS identity.auth_invite_token (
  id          text PRIMARY KEY,
  token_hash  char(64) NOT NULL UNIQUE,
  user_id     text NOT NULL REFERENCES identity.auth_user(id) ON DELETE CASCADE,
  created_by  text,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT auth_invite_token_lifetime_chk CHECK (expires_at > created_at),
  CONSTRAINT auth_invite_token_state_chk CHECK (
    used_at IS NULL OR revoked_at IS NULL
  )
);

COMMENT ON TABLE identity.auth_invite_token IS
  '历史贡献者首次激活邀请；明文令牌只在管理员生成时展示一次，库内仅存 SHA-256 哈希。';
COMMENT ON COLUMN identity.auth_invite_token.created_by IS
  '生成邀请的 Supabase 管理员用户 ID；管理员体系与 identity.auth_user 分离，因此不建外键。';

-- 同一账号最多一个未使用且未作废的有效邀请；重新生成前服务端会先作废旧邀请。
CREATE UNIQUE INDEX IF NOT EXISTS auth_invite_token_one_active_uidx
  ON identity.auth_invite_token (user_id)
  WHERE used_at IS NULL AND revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS auth_invite_token_user_idx
  ON identity.auth_invite_token (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS auth_invite_token_expires_idx
  ON identity.auth_invite_token (expires_at);

-- ----------------------------------------------------------------------------
-- 2. 邀请激活时的邮箱验证码（哈希存储，不使用 Better Auth 邮件链接 token）
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS identity.auth_invite_email_code (
  id            bigserial PRIMARY KEY,
  invite_id     text NOT NULL REFERENCES identity.auth_invite_token(id) ON DELETE CASCADE,
  user_id       text NOT NULL REFERENCES identity.auth_user(id) ON DELETE CASCADE,
  email         text NOT NULL,
  code_hash     char(64) NOT NULL,
  attempts      integer NOT NULL DEFAULT 0,
  expires_at    timestamptz NOT NULL,
  consumed_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_sent_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT auth_invite_email_code_attempts_chk CHECK (attempts >= 0 AND attempts <= 5),
  CONSTRAINT auth_invite_email_code_lifetime_chk CHECK (expires_at > created_at)
);

COMMENT ON TABLE identity.auth_invite_email_code IS
  '邀请激活流程中的 6 位邮箱验证码；只存 SHA-256 哈希，校验成功后标记 consumed_at。';

CREATE INDEX IF NOT EXISTS auth_invite_email_code_invite_idx
  ON identity.auth_invite_email_code (invite_id, created_at DESC);

CREATE INDEX IF NOT EXISTS auth_invite_email_code_user_idx
  ON identity.auth_invite_email_code (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS auth_invite_email_code_expires_idx
  ON identity.auth_invite_email_code (expires_at);

-- ----------------------------------------------------------------------------
-- 3. 邮件发送日志增加邀请验证码用途
--    32 号脚本最初只允许 verify-email / reset-password；邀请验证码复用同一
--    套 SMTP 频控日志，因此需要扩展 CHECK，而不是在应用层绕过频控。
-- ----------------------------------------------------------------------------

DO $$
DECLARE
  constraint_row record;
BEGIN
  FOR constraint_row IN
    SELECT c.oid, c.conname
      FROM pg_constraint c
     WHERE c.conrelid = 'identity.auth_email_send_log'::regclass
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ILIKE '%purpose%'
       AND pg_get_constraintdef(c.oid) ILIKE '%verify-email%'
       AND pg_get_constraintdef(c.oid) ILIKE '%reset-password%'
  LOOP
    EXECUTE format('ALTER TABLE identity.auth_email_send_log DROP CONSTRAINT %I', constraint_row.conname);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'identity.auth_email_send_log'::regclass
       AND conname = 'auth_email_send_log_purpose_check'
  ) THEN
    ALTER TABLE identity.auth_email_send_log
      ADD CONSTRAINT auth_email_send_log_purpose_check
      CHECK (purpose IN ('verify-email', 'reset-password', 'invite-otp'));
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. 权限：邀请令牌和验证码只能由 Netlify 服务端经 service_role 访问。
-- ----------------------------------------------------------------------------

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'auth_invite_token',
    'auth_invite_email_code'
  ]
  LOOP
    EXECUTE format('ALTER TABLE identity.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL ON TABLE identity.%I FROM PUBLIC, anon, authenticated', table_name);
    EXECUTE format(
      'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE identity.%I TO service_role',
      table_name
    );
  END LOOP;

  EXECUTE 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA identity TO service_role';
END $$;

COMMIT;

-- ============================================================================
-- 提交后只读验证：应出现两张新表，邮件日志用途包含 invite-otp。
-- ============================================================================

SELECT table_name
  FROM information_schema.tables
 WHERE table_schema = 'identity'
   AND table_name IN ('auth_invite_token', 'auth_invite_email_code')
 ORDER BY table_name;

SELECT conname, pg_get_constraintdef(oid) AS definition
  FROM pg_constraint
 WHERE conrelid = 'identity.auth_email_send_log'::regclass
   AND conname = 'auth_email_send_log_purpose_check';
