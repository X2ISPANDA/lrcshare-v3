-- ============================================================================
-- 44 · 邮件直达邀请免验证码（sent_to_email）
-- ----------------------------------------------------------------------------
-- 位置：identity schema（与 37 号邀请表同库）。
-- 背景：邀请链接由后台直接发送到贡献者本人邮箱时，点击链接本身即证明邮箱
-- 所有权，激活页不再要求填写邮箱和验证码；手动私发的邀请保持原流程。
-- 本脚本只加一列，不改数据、不动 public schema：
--   * sent_to_email 为空 = 手动私发邀请（需邮箱 + 验证码）；
--   * sent_to_email 非空 = 邮件直达邀请（邮箱预填只读，仅设密码）。
-- ============================================================================

BEGIN;

ALTER TABLE identity.auth_invite_token
  ADD COLUMN IF NOT EXISTS sent_to_email text;

COMMENT ON COLUMN identity.auth_invite_token.sent_to_email IS
  '邮件直达邀请的收件邮箱；非空时激活免验证码，邮箱以本列为准。手动私发邀请为 NULL。';

COMMIT;

-- ----------------------------------------------------------------------------
-- 只读校验：列已存在且可空
-- ----------------------------------------------------------------------------
SELECT column_name, data_type, is_nullable
  FROM information_schema.columns
 WHERE table_schema = 'identity'
   AND table_name = 'auth_invite_token'
   AND column_name = 'sent_to_email';
