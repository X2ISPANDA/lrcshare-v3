-- ============================================================================
-- 42 · 归档 public.contributors 与迁移映射表（先改名，30 天后才 DROP）
-- ----------------------------------------------------------------------------
-- 前置（必须已全部完成）：
--   * 39 账号侧 sort / avatar_backup 已回填；
--   * 40 公开只读函数已上线且前端已切读（贡献者名单 / 主页 / 歌曲卡 / 分享卡 / 歌词版本 / SSG）；
--   * 41 四表外键已摘除，audit_contributor_orphans() 全 0；
--   * 后台贡献者页与合并入口已下线，审核写入改走 admin-accounts。
--
-- 本脚本只做三件事：清理依赖旧表的函数/触发器 → 旧表改名归档 → 映射表改名归档。
-- 不删数据、不删作品归属；30 天观察期后可人工执行最后的 DROP TABLE。
-- ============================================================================

BEGIN;

-- 1. 旧表上的删除触发器（账号不再物理删除，语义已由停用流程承接）
DROP TRIGGER IF EXISTS contributors_delete_music_shares ON public.contributors;
DROP FUNCTION IF EXISTS public.tg_delete_music_shares_on_contributor_del();

-- 2. 依赖旧表的写函数：合并功能已下线（用户 2026-12-22 裁定），旧读取 RPC 由 40 号脚本替代
DROP FUNCTION IF EXISTS public.admin_merge_contributors(text, text, jsonb);
DROP FUNCTION IF EXISTS public.get_top_contributors(integer);

-- 3. 归档旧表（幂等：已改名则跳过）
DO $$
BEGIN
  IF to_regclass('public.contributors') IS NOT NULL
     AND to_regclass('public.contributors_retired_20261222') IS NULL THEN
    ALTER TABLE public.contributors RENAME TO contributors_retired_20261222;
  END IF;
END $$;

-- 4. 归档一次性迁移映射表（幂等）
DO $$
BEGIN
  IF to_regclass('identity.contributor_account_map') IS NOT NULL
     AND to_regclass('identity.contributor_account_map_archived_20261222') IS NULL THEN
    ALTER TABLE identity.contributor_account_map RENAME TO contributor_account_map_archived_20261222;
  END IF;
END $$;

COMMIT;

-- ============================================================================
-- 只读校验
-- ============================================================================

-- 1. 旧表与映射表已改名（应看到 2 行 *_20261222）
SELECT schemaname, tablename
  FROM pg_tables
 WHERE tablename IN ('contributors_retired_20261222', 'contributor_account_map_archived_20261222')
 ORDER BY 1, 2;

-- 2. 公开 schema 下不再有名为 contributors 的表
SELECT to_regclass('public.contributors') AS old_table_should_be_null;

-- 3. 依赖旧表的函数已清理（应返回 0 行）
SELECT p.proname
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.proname IN ('admin_merge_contributors', 'get_top_contributors', 'tg_delete_music_shares_on_contributor_del');

-- 4. 新只读函数仍可用（应为 43 行）
SELECT count(*) AS directory_rows FROM public.get_public_contributors(NULL);

-- 5. 四表孤儿审计仍为 0
SELECT * FROM public.audit_contributor_orphans();
