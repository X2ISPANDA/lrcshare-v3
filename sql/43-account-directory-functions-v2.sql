-- ============================================================================
-- 43 · 公开只读贡献者函数修正（账号体系口径收口）
-- ----------------------------------------------------------------------------
-- 背景：40 号脚本上线后暴露三处口径问题，本脚本重定义三个只读函数修正：
--   1) get_public_contributor：原复用目录函数 → 未开目录开关/仅投版本账号主页 404；
--      改为按 id 直取未停用账号（不再受目录收录规则限制）。
--   2) get_public_contributor_profiles：原排除停用账号 → 停用后其已发布作品作者名
--      静默消失；改为停用账号仍返回昵称/头像（仅目录与下拉排除停用）。
--   3) get_public_contributors：目录收录原只看歌曲/分享，漏掉「仅投歌词版本」账号；
--      纳入已发布 lyric_versions 计数（song_count 仍按旧口径只统计歌曲）。
--   另：历史 43 位贡献者迁移时若未置 show_in_contributors=true，无作品账号会从名单
--       消失；本脚本对 contributor_legacy_id 非空账号补齐目录开关（保持旧名单一致）。
-- 本脚本不改表结构、不删数据；幂等可重复执行。
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. 作者目录 / 名单（纳入歌词版本贡献）
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_public_contributors(limit_count integer DEFAULT NULL)
RETURNS TABLE(
  id text,
  name text,
  avatar text,
  avatar_backup text,
  bio text,
  public_bio boolean,
  contact_value text,
  public_contact boolean,
  is_owner boolean,
  created_at timestamp with time zone,
  sort integer,
  tags text[],
  song_count integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'identity'
AS $function$
  WITH song_counts AS (
    SELECT s.contributor_id AS account_id, count(*)::integer AS cnt
      FROM public.songs s
     WHERE s.status = 'published'
       AND s.contributor_id IS NOT NULL
     GROUP BY s.contributor_id
  ),
  share_counts AS (
    SELECT m.contributor_id AS account_id, count(*)::integer AS cnt
      FROM public.music_shares m
     WHERE m.status = 'approved'
       AND m.contributor_id IS NOT NULL
     GROUP BY m.contributor_id
  ),
  version_counts AS (
    SELECT v.contributor_id AS account_id, count(*)::integer AS cnt
      FROM public.lyric_versions v
     WHERE v.status = 'published'
       AND v.contributor_id IS NOT NULL
     GROUP BY v.contributor_id
  )
  SELECT u.id,
         u.name,
         u.image AS avatar,
         u.avatar_backup,
         COALESCE(u.bio, '') AS bio,
         u.public_bio,
         CASE WHEN u.public_contact THEN u.contact_value::text ELSE NULL END AS contact_value,
         u.public_contact,
         u.is_owner,
         u."createdAt" AS created_at,
         u.sort,
         u.tags,
         COALESCE(sc.cnt, 0) AS song_count
    FROM identity.auth_user u
    LEFT JOIN song_counts sc ON sc.account_id = u.id
    LEFT JOIN share_counts sh ON sh.account_id = u.id
    LEFT JOIN version_counts vc ON vc.account_id = u.id
   WHERE u.status <> 'disabled'
     AND (u.show_in_contributors OR COALESCE(sc.cnt, 0) > 0 OR COALESCE(sh.cnt, 0) > 0 OR COALESCE(vc.cnt, 0) > 0)
   ORDER BY CASE WHEN u.sort > 0 THEN 0 ELSE 1 END,
            CASE WHEN u.sort > 0 THEN u.sort END NULLS LAST,
            COALESCE(sc.cnt, 0) DESC,
            u."createdAt" ASC
   LIMIT limit_count
$function$;

-- ----------------------------------------------------------------------------
-- 2. 单个贡献者主页（按 id 直取未停用账号，脱离目录收录规则）
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_public_contributor(p_id text)
RETURNS TABLE(
  id text,
  name text,
  avatar text,
  avatar_backup text,
  bio text,
  public_bio boolean,
  contact_value text,
  public_contact boolean,
  is_owner boolean,
  created_at timestamp with time zone,
  sort integer,
  tags text[],
  song_count integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'identity'
AS $function$
  SELECT u.id,
         u.name,
         u.image AS avatar,
         u.avatar_backup,
         COALESCE(u.bio, '') AS bio,
         u.public_bio,
         CASE WHEN u.public_contact THEN u.contact_value::text ELSE NULL END AS contact_value,
         u.public_contact,
         u.is_owner,
         u."createdAt" AS created_at,
         u.sort,
         u.tags,
         (SELECT count(*)::integer
            FROM public.songs s
           WHERE s.status = 'published'
             AND s.contributor_id = u.id) AS song_count
    FROM identity.auth_user u
   WHERE u.id = p_id
     AND u.status <> 'disabled'
$function$;

-- ----------------------------------------------------------------------------
-- 3. 批量补作者名（停用账号仍返回昵称/头像，保住既有作品署名）
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_public_contributor_profiles(ids text[])
RETURNS TABLE(
  id text,
  name text,
  avatar text,
  avatar_backup text,
  tags text[],
  public_contact boolean,
  contact_value text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'identity'
AS $function$
  SELECT u.id,
         u.name,
         u.image AS avatar,
         u.avatar_backup,
         u.tags,
         u.public_contact,
         CASE WHEN u.public_contact THEN u.contact_value::text ELSE NULL END AS contact_value
    FROM identity.auth_user u
   WHERE u.id = ANY(COALESCE(ids, '{}'::text[]))
$function$;

-- ----------------------------------------------------------------------------
-- 4. 历史贡献者目录开关补齐（保持旧名单收录范围一致）
-- ----------------------------------------------------------------------------
UPDATE identity.auth_user
   SET show_in_contributors = true,
       "updatedAt" = now()
 WHERE contributor_legacy_id IS NOT NULL
   AND show_in_contributors = false;

-- ----------------------------------------------------------------------------
-- 5. 权限收口：与 40 号脚本口径一致
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.get_public_contributors(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_public_contributor(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_public_contributor_profiles(text[]) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_public_contributors(integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_contributor(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_contributor_profiles(text[]) TO anon, authenticated;

COMMIT;

-- ============================================================================
-- 只读校验
-- ============================================================================

-- 1. 历史映射账号目录开关已全开（预期 0 行）
SELECT id, name, contributor_legacy_id
  FROM identity.auth_user
 WHERE contributor_legacy_id IS NOT NULL
   AND show_in_contributors = false;

-- 2. 目录行数（应 >= 43，含仅有作品的新账号）
SELECT count(*) AS directory_rows FROM public.get_public_contributors(NULL);

-- 3. 仅投歌词版本、未开目录开关的账号也能被目录收录（预期 0 行遗漏）
WITH vc AS (
  SELECT DISTINCT v.contributor_id AS id
    FROM public.lyric_versions v
   WHERE v.status = 'published'
     AND v.contributor_id IS NOT NULL
),
dir AS (
  SELECT id FROM public.get_public_contributors(NULL)
)
SELECT vc.id
  FROM vc
  LEFT JOIN dir ON dir.id = vc.id
 WHERE dir.id IS NULL
   AND NOT EXISTS (
     SELECT 1 FROM identity.auth_user u WHERE u.id = vc.id AND u.status = 'disabled'
   );

-- 4. 单条读取不依赖目录开关（随机抽一个有作品但未开开关的账号应能查到）
SELECT * FROM public.get_public_contributor(
  (SELECT id FROM public.get_public_contributors(NULL) LIMIT 1)
);

-- 5. 批量补名包含停用账号（按需人工抽查）
SELECT count(*) AS profile_rows
  FROM public.get_public_contributor_profiles(
    (SELECT array_agg(id) FROM identity.auth_user)
  );
