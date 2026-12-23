-- ============================================================================
-- 28 · 登录账号与投稿归属（v4 测试库先执行）
-- 账号来自独立 Neon Better Auth；submitter_account_id 仅保存用户 ID，
-- 不创建跨数据库外键，也不自动关联历史匿名投稿。
--
-- 重要：必须先部署并验证 /api/submissions/create，再执行本脚本末尾的
-- REVOKE anon INSERT，否则旧版前端的匿名投稿会被中断。
-- 幂等：列和索引使用 IF NOT EXISTS；REVOKE 可重复执行。
-- ============================================================================

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'submissions'
      AND column_name = 'submitter_account_id'
  ) THEN
    ALTER TABLE public.submissions ADD COLUMN submitter_account_id text;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'music_shares'
      AND column_name = 'submitter_account_id'
  ) THEN
    ALTER TABLE public.music_shares ADD COLUMN submitter_account_id text;
  END IF;
END $$;

COMMENT ON COLUMN public.submissions.submitter_account_id IS
  'Better Auth 用户 ID（Neon）；NULL=历史/未关联投稿，不等同于 contributor_id';
COMMENT ON COLUMN public.music_shares.submitter_account_id IS
  'Better Auth 用户 ID（Neon）；NULL=历史/未关联投稿，不等同于 contributor_id';

CREATE INDEX IF NOT EXISTS idx_submissions_submitter_account_created
  ON public.submissions (submitter_account_id, created_at DESC)
  WHERE submitter_account_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_music_shares_submitter_account_created
  ON public.music_shares (submitter_account_id, created_at DESC)
  WHERE submitter_account_id IS NOT NULL;

-- 个人投稿查询走服务端 service role，不向 anon/authenticated 开放整表 SELECT。
-- 现有后台 is_admin() 策略和 authenticated 权限保持不变。
-- 注意：music_shares 使用的是「列级 INSERT GRANT」，只 REVOKE 表级权限不够，
-- 必须按 information_schema 中真实存在的逐列授权逐项收回。
DO $$
DECLARE
  grant_row record;
BEGIN
  FOR grant_row IN
    SELECT table_name, column_name
      FROM information_schema.role_column_grants
     WHERE table_schema = 'public'
       AND grantee = 'anon'
       AND privilege_type = 'INSERT'
       AND table_name IN ('submissions', 'music_shares')
  LOOP
    EXECUTE format(
      'REVOKE INSERT (%I) ON public.%I FROM anon',
      grant_row.column_name,
      grant_row.table_name
    );
  END LOOP;
END $$;

REVOKE INSERT ON public.submissions FROM anon;
REVOKE INSERT ON public.music_shares FROM anon;

COMMIT;

-- 回滚匿名投稿（仅在新服务故障且明确需要恢复旧流程时执行）：
-- GRANT INSERT (id, user_name, song_data, status, contributor_id,
--   submitter_public_contact, submitter_request_update, submitter_request_clear,
--   contact_value, submitter_bio, created_at, batch_id, batch_size)
--   ON public.submissions TO anon;
-- 注意：status 虽曾在旧 GRANT 中，但 26 号 RLS 已强制 pending；恢复前应核对线上真实列级授权。
-- music_shares 的回滚 GRANT 必须以 12/13/16/17 号迁移的真实列清单为准，不能用 ALL 扩大权限。
