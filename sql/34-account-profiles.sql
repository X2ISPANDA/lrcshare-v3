-- ============================================================================
-- 34 · 账号公开资料、QQ 头像与历史作者迁移字段
-- ----------------------------------------------------------------------------
-- 位置：当前环境 Supabase 的 identity schema（Better Auth 唯一账号表）。
-- 本脚本只扩展 auth_user，不改 public.contributors、作品外键或投稿流程。
-- 普通用户只能通过 /api/account/profile 修改自己的展示资料；
-- 目录开关、站长标识、激活/邀请状态只能由管理员服务端维护。
-- ============================================================================

BEGIN;

ALTER TABLE identity.auth_user
  ADD COLUMN IF NOT EXISTS bio text,
  ADD COLUMN IF NOT EXISTS public_bio boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS contact_value jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS public_contact boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS qq_number text,
  ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS is_owner boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS show_in_contributors boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS notify_comment_reply boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS contributor_legacy_id text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'invited', 'disabled')),
  ADD COLUMN IF NOT EXISTS invite_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS activated_at timestamptz;

-- 一个历史贡献者最多映射一个账号；普通账号该列为 NULL。
CREATE UNIQUE INDEX IF NOT EXISTS auth_user_contributor_legacy_uidx
  ON identity.auth_user (contributor_legacy_id)
  WHERE contributor_legacy_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS auth_user_directory_idx
  ON identity.auth_user (show_in_contributors, "createdAt")
  WHERE show_in_contributors = true;

-- 联系方式只允许 JSON 对象；QQ 号仅允许 5–12 位数字或 NULL。
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'identity.auth_user'::regclass
       AND conname = 'auth_user_contact_value_object_chk'
  ) THEN
    ALTER TABLE identity.auth_user
      ADD CONSTRAINT auth_user_contact_value_object_chk
      CHECK (jsonb_typeof(contact_value) = 'object');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'identity.auth_user'::regclass
       AND conname = 'auth_user_qq_number_chk'
  ) THEN
    ALTER TABLE identity.auth_user
      ADD CONSTRAINT auth_user_qq_number_chk
      CHECK (qq_number IS NULL OR qq_number ~ '^[0-9]{5,12}$');
  END IF;
END $$;

COMMENT ON COLUMN identity.auth_user.contributor_legacy_id IS
  '迁移前 public.contributors.id；仅用于一次性映射与旧主页跳转，不是重复身份表';
COMMENT ON COLUMN identity.auth_user.show_in_contributors IS
  '管理员控制是否进入作者目录；有公开作品的账号另由作品查询自动进入';
COMMENT ON COLUMN identity.auth_user.status IS
  'active=可登录；invited=预建待激活；disabled=停用。无密码记录的 invited 账号不能登录';

-- 浏览器角色仍无 identity schema 权限；资料只经服务端白名单接口返回。
REVOKE ALL ON identity.auth_user FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON identity.auth_user TO service_role;

COMMIT;

SELECT column_name
  FROM information_schema.columns
 WHERE table_schema = 'identity' AND table_name = 'auth_user'
   AND column_name IN (
     'bio', 'public_bio', 'contact_value', 'public_contact', 'qq_number',
     'tags', 'is_owner', 'show_in_contributors', 'contributor_legacy_id',
     'status', 'invite_sent_at', 'activated_at'
   )
 ORDER BY column_name;
