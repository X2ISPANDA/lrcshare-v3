-- ============================================================================
-- 40 · 公开只读贡献者函数（从 identity.auth_user 读，替代 public.contributors）
-- ----------------------------------------------------------------------------
-- 背景：浏览器角色 anon / authenticated 对 identity schema 没有 USAGE（32 号脚本），
--   PostgREST 也无法把 identity 作为嵌入表查询。因此贡献者名单、贡献者主页、
--   歌曲/分享/歌词版本的作者名，统一改为 public schema 下的只读 SECURITY DEFINER 函数。
--
-- 返回列与现有前端 Contributor 类型保持一致，前端组件不需要跟着改数据结构：
--   id, name, avatar, avatar_backup, bio, public_bio, contact_value, public_contact,
--   is_owner, created_at, sort, tags, song_count
--
-- 口径：
--   * 目录收录：status <> 'disabled' 且（show_in_contributors 或 有已发布歌曲 / 已通过分享）；
--   * 脱敏：public_contact = false 时 contact_value 一律返回 NULL（与旧 get_top_contributors 一致）；
--   * 下拉框函数不过滤 show_in_contributors，遵守「用户名下拉框全量不过滤」红线；
--   * 任何函数都不返回邮箱。
--   * 本脚本不删表、不改外键、不改数据。
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. 作者目录 / 名单（替代 public.get_top_contributors）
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
   WHERE u.status <> 'disabled'
     AND (u.show_in_contributors OR COALESCE(sc.cnt, 0) > 0 OR COALESCE(sh.cnt, 0) > 0)
   ORDER BY CASE WHEN u.sort > 0 THEN 0 ELSE 1 END,
            CASE WHEN u.sort > 0 THEN u.sort END NULLS LAST,
            COALESCE(sc.cnt, 0) DESC,
            u."createdAt" ASC
   LIMIT limit_count
$function$;

-- ----------------------------------------------------------------------------
-- 2. 单个贡献者主页（替代 api.getContributor 对 public.contributors 的直查）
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
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT g.id, g.name, g.avatar, g.avatar_backup, g.bio, g.public_bio,
         g.contact_value, g.public_contact, g.is_owner, g.created_at,
         g.sort, g.tags, g.song_count
    FROM public.get_public_contributors(NULL) g
   WHERE g.id = p_id
$function$;

-- ----------------------------------------------------------------------------
-- 3. 批量补作者名（歌曲卡 / 歌曲分享卡 / 歌词版本作者）
--    替代原来的 contributors(id,name,avatar,avatar_backup) 嵌入式查询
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
   WHERE u.status <> 'disabled'
     AND u.id = ANY(COALESCE(ids, '{}'::text[]))
$function$;

-- ----------------------------------------------------------------------------
-- 4. 用户名下拉框（歌词投稿 / 补版本 / 歌曲分享 / 评论 / 文章作者）
--    红线：全量不过滤 show_in_contributors，仅排除停用账号
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_public_contributor_options();

CREATE OR REPLACE FUNCTION public.get_public_contributor_options()
RETURNS TABLE(id text, name text, avatar text, avatar_backup text, tags text[], is_owner boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'identity'
AS $function$
  SELECT u.id, u.name, u.image AS avatar, u.avatar_backup, u.tags, u.is_owner
    FROM identity.auth_user u
   WHERE u.status <> 'disabled'
   ORDER BY CASE WHEN u.is_owner THEN 0 ELSE 1 END,
            u."createdAt" ASC
$function$;

-- ----------------------------------------------------------------------------
-- 5. 权限收口：先全收，再只给匿名/登录角色执行权（参照 27 号脚本口径）
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.get_public_contributors(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_public_contributor(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_public_contributor_profiles(text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_public_contributor_options() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_public_contributors(integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_contributor(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_contributor_profiles(text[]) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_contributor_options() TO anon, authenticated;

COMMIT;

-- ============================================================================
-- 只读校验
-- 注：以下校验段仅适用于迁移当时（引用 public.contributors / get_top_contributors）；
--     sql/42 归档旧表后这些引用会报错，后续口径修正见 sql/43。
-- ============================================================================

-- 1. 函数清单与权限
SELECT p.proname,
       pg_get_function_identity_arguments(p.oid) AS args,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
       has_function_privilege('anon', p.oid, 'EXECUTE') IS FALSE AS anon_blocked_expected_false
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.proname IN (
     'get_public_contributors',
     'get_public_contributor',
     'get_public_contributor_profiles',
     'get_public_contributor_options'
   )
 ORDER BY p.proname;

-- 2. 新旧目录逐行差异（应返回 0 行）
--    旧函数返回全部 43 位贡献者；新函数额外允许「有公开作品但未开目录开关」的账号，
--    若出现额外行会在下面的第 3 条查询里单独列出。
WITH old_rows AS (
  SELECT * FROM public.get_top_contributors(NULL)
),
new_rows AS (
  SELECT * FROM public.get_public_contributors(NULL)
)
SELECT COALESCE(o.id, n.id) AS id,
       o.name AS old_name, n.name AS new_name,
       o.avatar AS old_avatar, n.avatar AS new_avatar,
       o.avatar_backup AS old_backup, n.avatar_backup AS new_backup,
       o.bio AS old_bio, n.bio AS new_bio,
       o.public_bio AS old_public_bio, n.public_bio AS new_public_bio,
       o.contact_value AS old_contact, n.contact_value AS new_contact,
       o.public_contact AS old_public_contact, n.public_contact AS new_public_contact,
       o.is_owner AS old_owner, n.is_owner AS new_owner,
       o.created_at AS old_created_at, n.created_at AS new_created_at,
       o.sort AS old_sort, n.sort AS new_sort,
       o.tags AS old_tags, n.tags AS new_tags,
       o.song_count AS old_count, n.song_count AS new_count
  FROM old_rows o
  FULL JOIN new_rows n ON n.id = o.id
 WHERE o.id IS NULL
    OR n.id IS NULL
    OR o.name IS DISTINCT FROM n.name
    OR o.avatar IS DISTINCT FROM n.avatar
    OR o.avatar_backup IS DISTINCT FROM n.avatar_backup
    OR COALESCE(o.bio, '') IS DISTINCT FROM COALESCE(n.bio, '')
    OR o.public_bio IS DISTINCT FROM n.public_bio
    OR o.contact_value IS DISTINCT FROM n.contact_value
    OR o.public_contact IS DISTINCT FROM n.public_contact
    OR o.is_owner IS DISTINCT FROM n.is_owner
    OR o.created_at IS DISTINCT FROM n.created_at
    OR o.sort IS DISTINCT FROM n.sort
    OR o.tags IS DISTINCT FROM n.tags
    OR o.song_count IS DISTINCT FROM n.song_count
 ORDER BY 1;

-- 3. 新目录比旧名单多出来的账号（预期只有「有作品但未开 show_in_contributors」的真实账号）
WITH new_rows AS (
  SELECT * FROM public.get_public_contributors(NULL)
)
SELECT n.id, n.name, n.song_count, n.public_contact
  FROM new_rows n
  LEFT JOIN public.contributors c ON c.id = n.id
 WHERE c.id IS NULL
 ORDER BY n.id;

-- 4. 单条读取与批量补名抽查
SELECT * FROM public.get_public_contributor(
  (SELECT id FROM public.contributors ORDER BY sort DESC, created_at ASC LIMIT 1)
);
SELECT count(*) AS profile_rows
  FROM public.get_public_contributor_profiles(
    (SELECT array_agg(id) FROM public.contributors)
  );
SELECT count(*) AS option_rows FROM public.get_public_contributor_options();
