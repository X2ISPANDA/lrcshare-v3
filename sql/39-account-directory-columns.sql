-- ============================================================================
-- 39 · 账号侧目录列补齐（sort / avatar_backup）
-- ----------------------------------------------------------------------------
-- 背景：贡献者页、贡献者名单、SSG 路径将改为读 identity.auth_user。
--   旧 public.contributors 的 sort（置顶排序）与 avatar_backup（图片灾备）在
--   identity.auth_user 上没有对应列，本脚本先补齐并回填，不改外键、不改读取方。
--
-- 口径：
--   * 只回填 43 个已映射账号（contributor_legacy_id 非空且能在旧表找到）；
--   * 不迁移 location（用户 2026-12-22 裁定：前台从未展示，直接丢弃）；
--   * 幂等：ADD COLUMN IF NOT EXISTS + 回填可重复执行。
-- ============================================================================

BEGIN;

ALTER TABLE identity.auth_user
  ADD COLUMN IF NOT EXISTS sort integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS avatar_backup text;

COMMENT ON COLUMN identity.auth_user.sort IS
  '作者目录置顶排序（对应迁移前 public.contributors.sort；>0 优先并按值升序）';
COMMENT ON COLUMN identity.auth_user.avatar_backup IS
  '头像 OSS 备份地址（对应迁移前 public.contributors.avatar_backup；image_source=aliyun 时替代 image）';

UPDATE identity.auth_user u
   SET sort = COALESCE(c.sort, 0),
       avatar_backup = c.avatar_backup,
       "updatedAt" = now()
  FROM public.contributors c
 WHERE u.contributor_legacy_id = c.id;

COMMIT;

-- ============================================================================
-- 只读校验
-- ============================================================================

-- 1. 列已存在
SELECT column_name, data_type, is_nullable, column_default
  FROM information_schema.columns
 WHERE table_schema = 'identity'
   AND table_name = 'auth_user'
   AND column_name IN ('sort', 'avatar_backup')
 ORDER BY column_name;

-- 2. 已映射账号逐字段差异（应返回 0 行）
SELECT u.id,
       u.sort AS new_sort, c.sort AS old_sort,
       u.avatar_backup AS new_backup, c.avatar_backup AS old_backup,
       u."createdAt" AS new_created_at, c.created_at AS old_created_at
  FROM identity.auth_user u
  JOIN public.contributors c ON c.id = u.contributor_legacy_id
 WHERE u.sort IS DISTINCT FROM COALESCE(c.sort, 0)
    OR u.avatar_backup IS DISTINCT FROM c.avatar_backup
    OR u."createdAt" IS DISTINCT FROM c.created_at;

-- 3. 汇总：映射数、有置顶排序数、有备份头像数
SELECT count(*) AS mapped_accounts,
       count(*) FILTER (WHERE u.sort > 0) AS pinned,
       count(*) FILTER (WHERE u.avatar_backup IS NOT NULL) AS with_backup
  FROM identity.auth_user u
  JOIN public.contributors c ON c.id = u.contributor_legacy_id;
