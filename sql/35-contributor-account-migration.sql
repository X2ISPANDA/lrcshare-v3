-- ============================================================================
-- 35 · 历史 contributors → identity.auth_user 预建映射（v4 试迁移）
-- ----------------------------------------------------------------------------
-- 本文件采用“先建审阅映射表，再执行插入”的两阶段结构。
-- 默认只创建 identity.contributor_account_map 并填充映射，不修改 auth_user，
-- 不改作品归属，不删除 public.contributors，也不发送邮件。
--
-- 账号 ID 规则：
--   直接沿用 contributors.id，便于作品归属和旧主页平滑过渡；
--   若该 ID 已被现有账号占用，则标记 conflict_existing_id，不自动覆盖。
-- 邮箱规则：
--   * 有唯一联系邮箱：生成保留地址前的原值到 candidate_email；
--   * 无邮箱：使用 <contributor.id>@legacy.invalid 占位，不能收信；
--   * 同邮箱对应多个贡献者：标记 conflict_duplicate_email，需人工决定。
-- 激活规则：
--   * 全部 status='invited'、emailVerified=false、无密码 auth_account；
--   * invited 只是资料状态，不代表可登录；后续邀请/管理员绑定另行实现。
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS identity.contributor_account_map (
  contributor_id text PRIMARY KEY,
  candidate_email text NOT NULL,
  email_available boolean NOT NULL DEFAULT false,
  conflict_existing_id boolean NOT NULL DEFAULT false,
  conflict_duplicate_email boolean NOT NULL DEFAULT false,
  matched_auth_user_id text,
  review_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz
);

TRUNCATE identity.contributor_account_map;

WITH source AS (
  SELECT c.*,
         lower(btrim(nullif(c.contact_value->>'email', ''))) AS email
    FROM public.contributors c
),
email_counts AS (
  SELECT email, count(*) AS contributor_count
    FROM source
   WHERE email IS NOT NULL
   GROUP BY email
)
INSERT INTO identity.contributor_account_map (
  contributor_id,
  candidate_email,
  email_available,
  conflict_existing_id,
  conflict_duplicate_email,
  matched_auth_user_id,
  review_note
)
SELECT s.id,
       COALESCE(s.email, s.id || '@legacy.invalid'),
       s.email IS NOT NULL,
       EXISTS (SELECT 1 FROM identity.auth_user u WHERE u.id = s.id),
       COALESCE(ec.contributor_count, 0) > 1,
       existing.id,
       CASE
         WHEN EXISTS (SELECT 1 FROM identity.auth_user u WHERE u.id = s.id)
           THEN 'ID 已存在，禁止覆盖'
         WHEN COALESCE(ec.contributor_count, 0) > 1
           THEN '同一邮箱对应多个贡献者，需人工确认是否同一人'
         WHEN existing.id IS NOT NULL
           THEN '邮箱已被现有账号使用：倾向绑定该账号，不新建'
         WHEN s.email IS NULL
           THEN '无邮箱占位账号：可公开作者页，不能收信/登录，等待管理员补邮箱'
         ELSE '可预建待激活账号，邀请发送前需再次核对'
       END
  FROM source s
  LEFT JOIN email_counts ec ON ec.email = s.email
  LEFT JOIN identity.auth_user existing
    ON s.email IS NOT NULL AND lower(existing.email) = s.email
 ORDER BY s.created_at ASC NULLS LAST, s.id;

COMMIT;

-- ============================================================================
-- 只读审阅：冲突与汇总。执行第二段 INSERT 前必须由用户确认处理口径。
-- ============================================================================

SELECT
  count(*) AS total,
  count(*) FILTER (WHERE email_available) AS with_email,
  count(*) FILTER (WHERE NOT email_available) AS without_email,
  count(*) FILTER (WHERE conflict_existing_id) AS id_conflicts,
  count(*) FILTER (WHERE conflict_duplicate_email) AS duplicate_email_rows,
  count(*) FILTER (WHERE matched_auth_user_id IS NOT NULL) AS existing_email_matches
FROM identity.contributor_account_map;

SELECT contributor_id,
       email_available,
       conflict_existing_id,
       conflict_duplicate_email,
       matched_auth_user_id,
       review_note
  FROM identity.contributor_account_map
 WHERE conflict_existing_id
    OR conflict_duplicate_email
    OR matched_auth_user_id IS NOT NULL
 ORDER BY contributor_id;

-- ============================================================================
-- 可选执行段：只有审阅后明确批准才取消注释。
-- 插入 auth_user，但不创建 auth_account 密码凭证、不创建会话。
-- 已存在 ID、重复邮箱、已有同邮箱账号的行全部跳过，避免覆盖或重复账号。
-- ============================================================================
-- INSERT INTO identity.auth_user (
--   id, name, email, "emailVerified", image, bio, public_bio,
--   contact_value, public_contact, tags, is_owner, show_in_contributors,
--   contributor_legacy_id, status, "createdAt", "updatedAt", activated_at
-- )
-- SELECT m.contributor_id, c.name, m.candidate_email, false, c.avatar,
--        COALESCE(c.bio, ''), COALESCE(c.public_bio, true),
--        COALESCE(c.contact_value, '{}'::jsonb), COALESCE(c.public_contact, false),
--        COALESCE(c.tags, '{}'), COALESCE(c.is_owner, false), true,
--        c.id, 'invited', COALESCE(c.created_at, now()), now(), NULL
--   FROM identity.contributor_account_map m
--   JOIN public.contributors c ON c.id = m.contributor_id
--  WHERE NOT m.conflict_existing_id
--    AND NOT m.conflict_duplicate_email
--    AND m.matched_auth_user_id IS NULL
-- ON CONFLICT (id) DO NOTHING;
