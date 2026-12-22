-- ============================================================================
-- 41 · 摘除四张公开表到 public.contributors 的外键（改由服务端校验 + 审计函数兜底）
-- ----------------------------------------------------------------------------
-- 用户裁定（2026-12-22）：不建跨 schema 外键。
--   原因：热备恢复流程会 DROP SCHEMA public CASCADE 后重放 schema.sql，
--   不带 identity schema（scripts/db-restore.mjs:304-334）；若 public 表外键指向
--   identity.auth_user，恢复时必然找不到被引用行而失败。
--
-- 本脚本只删约束，列与数据全部保留：
--   * contributor_id 的值语义已经是账号 ID（43 位历史贡献者 id 与账号 id 完全一致）；
--   * 写入校验改由服务端接口负责（admin-accounts 白名单 + 审核流程）；
--   * 新增只读审计函数 audit_contributor_orphans() 供后台与巡检发现孤儿引用。
-- ============================================================================

BEGIN;

-- 前置校验：四表不能存在指向不存在账号的孤儿引用
DO $$
DECLARE
  orphan_total bigint;
BEGIN
  SELECT count(*) INTO orphan_total
    FROM (
      SELECT s.contributor_id FROM public.songs s
       WHERE s.contributor_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM identity.auth_user u WHERE u.id = s.contributor_id)
      UNION ALL
      SELECT v.contributor_id FROM public.lyric_versions v
       WHERE v.contributor_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM identity.auth_user u WHERE u.id = v.contributor_id)
      UNION ALL
      SELECT b.contributor_id FROM public.submissions b
       WHERE b.contributor_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM identity.auth_user u WHERE u.id = b.contributor_id)
      UNION ALL
      SELECT m.contributor_id FROM public.music_shares m
       WHERE m.contributor_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM identity.auth_user u WHERE u.id = m.contributor_id)
    ) o;

  IF orphan_total > 0 THEN
    RAISE EXCEPTION '存在 % 条指向不存在账号的 contributor_id，请先修正再摘除外键', orphan_total;
  END IF;
END $$;

ALTER TABLE public.songs           DROP CONSTRAINT IF EXISTS songs_contributor_id_fkey;
ALTER TABLE public.lyric_versions  DROP CONSTRAINT IF EXISTS lyric_versions_contributor_id_fkey;
ALTER TABLE public.submissions     DROP CONSTRAINT IF EXISTS submissions_contributor_id_fkey;
ALTER TABLE public.music_shares    DROP CONSTRAINT IF EXISTS music_shares_contributor_id_fkey;

-- 孤儿审计：返回四表各自的孤儿引用数；全 0 表示归属一致
CREATE OR REPLACE FUNCTION public.audit_contributor_orphans()
RETURNS TABLE(table_name text, orphan_count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'identity'
AS $function$
  SELECT 'songs'::text, count(*)
    FROM public.songs s
   WHERE s.contributor_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM identity.auth_user u WHERE u.id = s.contributor_id)
  UNION ALL
  SELECT 'lyric_versions'::text, count(*)
    FROM public.lyric_versions v
   WHERE v.contributor_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM identity.auth_user u WHERE u.id = v.contributor_id)
  UNION ALL
  SELECT 'submissions'::text, count(*)
    FROM public.submissions b
   WHERE b.contributor_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM identity.auth_user u WHERE u.id = b.contributor_id)
  UNION ALL
  SELECT 'music_shares'::text, count(*)
    FROM public.music_shares m
   WHERE m.contributor_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM identity.auth_user u WHERE u.id = m.contributor_id)
$function$;

REVOKE ALL ON FUNCTION public.audit_contributor_orphans() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.audit_contributor_orphans() TO authenticated;

COMMIT;

-- ============================================================================
-- 只读校验
-- ============================================================================

-- 1. 四表已无指向 contributors 的外键（应返回 0 行）
SELECT conrelid::regclass AS table_name, conname, pg_get_constraintdef(oid) AS definition
  FROM pg_constraint
 WHERE contype = 'f'
   AND confrelid = 'public.contributors'::regclass
 ORDER BY 1;

-- 2. contributor_id 列仍在（应返回 4 行）
SELECT table_name, column_name, data_type
  FROM information_schema.columns
 WHERE table_schema = 'public'
   AND table_name IN ('songs', 'lyric_versions', 'submissions', 'music_shares')
   AND column_name = 'contributor_id'
 ORDER BY table_name;

-- 3. music_shares 的 approved → contributor_id NOT NULL 约束仍保留
SELECT conname, pg_get_constraintdef(oid) AS definition
  FROM pg_constraint
 WHERE conrelid = 'public.music_shares'::regclass
   AND conname = 'music_shares_approved_owner_chk';

-- 4. 孤儿审计（应全部为 0）
SELECT * FROM public.audit_contributor_orphans();

-- 5. 归属覆盖统计：有作者/无作者的作品量
SELECT count(*) AS songs_total,
       count(*) FILTER (WHERE contributor_id IS NOT NULL) AS songs_with_author,
       count(*) FILTER (WHERE contributor_id IS NULL) AS songs_without_author
  FROM public.songs
 WHERE status = 'published';
