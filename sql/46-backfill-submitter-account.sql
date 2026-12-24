-- ============================================================================
-- 46 · 历史投稿归属回填：contributor_id → submitter_account_id
-- ----------------------------------------------------------------------------
-- 背景：账号体系上线（2026-12-23）前的历史投稿 submitter_account_id 全为 NULL，
-- 「我的投稿」（/api/account/submissions）按账号 id 过滤，导致历史作品谁都查不到。
--
-- 依据：sql/35 迁移规则「账号 ID 直接沿用 contributors.id」，因此历史投稿中
-- contributor_id 能对上 identity.auth_user.id 的行，投稿人就是该账号本人。
--
-- 口径（保守，不猜测）：
--   * 只回填 submitter_account_id IS NULL 且 contributor_id 命中现有账号 id 的行；
--   * contributor_id 对不上任何账号的行（匿名投稿 / 未迁移贡献者）保持 NULL；
--   * 已有 submitter_account_id 的行（账号体系上线后的新投稿）一律不动。
--
-- 幂等：重复执行命中 0 行。不改 schema、不改权限、不删数据。
-- ============================================================================

BEGIN;

UPDATE public.submissions s
   SET submitter_account_id = s.contributor_id
 WHERE s.submitter_account_id IS NULL
   AND s.contributor_id IS NOT NULL
   AND EXISTS (SELECT 1 FROM identity.auth_user u WHERE u.id = s.contributor_id);

UPDATE public.music_shares m
   SET submitter_account_id = m.contributor_id
 WHERE m.submitter_account_id IS NULL
   AND m.contributor_id IS NOT NULL
   AND EXISTS (SELECT 1 FROM identity.auth_user u WHERE u.id = m.contributor_id);

COMMIT;

-- 读回校验（执行后人工核对，不在事务内）：
--   SELECT count(*) FROM public.submissions WHERE submitter_account_id IS NULL;
--   SELECT count(*) FROM public.music_shares WHERE submitter_account_id IS NULL;
--   SELECT submitter_account_id, count(*) FROM public.submissions
--    WHERE submitter_account_id IS NOT NULL GROUP BY 1 ORDER BY 2 DESC;
--   -- 模拟「我的投稿」查询（以站长 ct_owner 为例）：
--   SELECT id, status, user_name, created_at FROM public.submissions
--    WHERE submitter_account_id = 'ct_owner' ORDER BY created_at DESC LIMIT 10;
