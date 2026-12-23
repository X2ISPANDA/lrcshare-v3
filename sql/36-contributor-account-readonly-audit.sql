-- ============================================================================
-- 36 · 旧 contributors → auth_user 账号归属只读审计
-- ----------------------------------------------------------------------------
-- 适用：已执行 32~35 的 v4 库；主库执行前需按实际认证 schema 调整 identity。
-- 性质：纯只读。不创建表、不插入/更新/删除、不预建账号、不回填作品。
--
-- 用途：
--   1. 盘点旧贡献者与 auth_user 的显式绑定、邮箱候选和冲突；
--   2. 盘点 songs / lyric_versions 的旧归属及可恢复的发布引用；
--   3. 分开审计 submissions / music_shares.submitter_account_id，避免把
--      “历史公开署名”误当成“实际登录提交者”，错误出现在用户“我的投稿”；
--   4. 找出 35 号映射表中已失效的旧 ID，供主库合并后的旧链接别名核对。
--
-- 回填口径：
--   * backfill_eligible=true 仅表示存在唯一、显式的
--     auth_user.contributor_legacy_id 绑定，仍需迁移前复核；
--   * 同邮箱、同 ID、35 号表 matched_auth_user_id 都只是候选，不自动认领；
--   * reviewed_at 目前只是人工审阅时间，本脚本不把它解释成“批准回填”；
--   * 外部歌词源（例如 ttml-hub）的 NULL 归属应保留，不能强制挂到账号；
--   * published_refs 是历史发布证据，不等于当前实际提交账号。
-- ============================================================================

BEGIN READ ONLY;

-- ============================================================================
-- 1. 映射总览
-- ============================================================================

WITH source AS (
  SELECT c.id,
         lower(btrim(nullif(c.contact_value->>'email', ''))) AS email
    FROM public.contributors c
), candidate AS (
  SELECT s.id,
         s.email,
         m.matched_auth_user_id,
         m.reviewed_at,
         (SELECT count(*)::int
            FROM identity.auth_user u
           WHERE u.contributor_legacy_id = s.id) AS explicit_count,
         (SELECT min(u.id)
            FROM identity.auth_user u
           WHERE u.contributor_legacy_id = s.id) AS explicit_account_id,
         (SELECT count(*)::int
            FROM identity.auth_user u
           WHERE s.email IS NOT NULL AND lower(u.email) = s.email) AS email_account_count,
         (SELECT min(u.id)
            FROM identity.auth_user u
           WHERE s.email IS NOT NULL AND lower(u.email) = s.email) AS email_account_id,
         (SELECT count(*)::int
            FROM public.contributors c2
           WHERE s.email IS NOT NULL
             AND lower(btrim(nullif(c2.contact_value->>'email', ''))) = s.email) AS shared_contributor_count,
         EXISTS (SELECT 1 FROM identity.auth_user u WHERE u.id = s.id) AS same_id_exists
    FROM source s
    LEFT JOIN identity.contributor_account_map m ON m.contributor_id = s.id
), classified AS (
  SELECT *,
         CASE
           WHEN explicit_count > 1 THEN 'conflict_multiple_explicit_bindings'
           WHEN explicit_count = 1 THEN 'explicit_legacy_binding'
           WHEN matched_auth_user_id IS NOT NULL AND NOT EXISTS (
             SELECT 1 FROM identity.auth_user u WHERE u.id = matched_auth_user_id
           ) THEN 'conflict_invalid_map_match'
           WHEN email_account_count > 1 THEN 'conflict_multiple_accounts_same_email'
           WHEN shared_contributor_count > 1 THEN 'shared_email_requires_merge_review'
           WHEN email_account_count = 1 THEN 'unique_email_candidate_unreviewed'
           WHEN matched_auth_user_id IS NOT NULL THEN 'map_match_candidate_unreviewed'
           WHEN same_id_exists THEN 'same_id_candidate_requires_review'
           WHEN email IS NULL THEN 'no_email_no_account_candidate'
           ELSE 'email_without_account_invite_required'
         END AS mapping_status
    FROM candidate
)
SELECT count(*) AS contributors_total,
       count(*) FILTER (WHERE email IS NOT NULL) AS with_email,
       count(*) FILTER (WHERE email IS NULL) AS without_email,
       count(*) FILTER (WHERE mapping_status = 'explicit_legacy_binding') AS explicit_bound,
       count(*) FILTER (WHERE mapping_status LIKE 'conflict_%') AS conflicts,
       count(*) FILTER (WHERE mapping_status = 'shared_email_requires_merge_review') AS shared_email_rows,
       count(*) FILTER (WHERE mapping_status = 'unique_email_candidate_unreviewed') AS unique_email_candidates,
       count(*) FILTER (WHERE mapping_status = 'map_match_candidate_unreviewed') AS map_candidates,
       count(*) FILTER (WHERE mapping_status = 'same_id_candidate_requires_review') AS same_id_candidates,
       count(*) FILTER (WHERE mapping_status = 'no_email_no_account_candidate') AS no_email_unmatched,
       count(*) FILTER (WHERE mapping_status = 'email_without_account_invite_required') AS email_without_account,
       count(*) FILTER (WHERE reviewed_at IS NOT NULL) AS reviewed_rows
  FROM classified;

-- ============================================================================
-- 2. 每个旧贡献者的映射候选与冲突
--    邮箱只输出域名和少量前缀，避免审计结果扩散完整联系信息。
-- ============================================================================

WITH source AS (
  SELECT c.id,
         c.name,
         c.created_at,
         lower(btrim(nullif(c.contact_value->>'email', ''))) AS email
    FROM public.contributors c
), candidate AS (
  SELECT s.*,
         m.matched_auth_user_id,
         m.review_note,
         m.reviewed_at,
         (SELECT count(*)::int
            FROM identity.auth_user u
           WHERE u.contributor_legacy_id = s.id) AS explicit_count,
         (SELECT min(u.id)
            FROM identity.auth_user u
           WHERE u.contributor_legacy_id = s.id) AS explicit_account_id,
         (SELECT count(*)::int
            FROM identity.auth_user u
           WHERE s.email IS NOT NULL AND lower(u.email) = s.email) AS email_account_count,
         (SELECT min(u.id)
            FROM identity.auth_user u
           WHERE s.email IS NOT NULL AND lower(u.email) = s.email) AS email_account_id,
         (SELECT count(*)::int
            FROM public.contributors c2
           WHERE s.email IS NOT NULL
             AND lower(btrim(nullif(c2.contact_value->>'email', ''))) = s.email) AS shared_contributor_count,
         EXISTS (SELECT 1 FROM identity.auth_user u WHERE u.id = s.id) AS same_id_exists
    FROM source s
    LEFT JOIN identity.contributor_account_map m ON m.contributor_id = s.id
), classified AS (
  SELECT *,
         CASE
           WHEN explicit_count > 1 THEN 'conflict_multiple_explicit_bindings'
           WHEN explicit_count = 1 THEN 'explicit_legacy_binding'
           WHEN matched_auth_user_id IS NOT NULL AND NOT EXISTS (
             SELECT 1 FROM identity.auth_user u WHERE u.id = matched_auth_user_id
           ) THEN 'conflict_invalid_map_match'
           WHEN email_account_count > 1 THEN 'conflict_multiple_accounts_same_email'
           WHEN shared_contributor_count > 1 THEN 'shared_email_requires_merge_review'
           WHEN email_account_count = 1 THEN 'unique_email_candidate_unreviewed'
           WHEN matched_auth_user_id IS NOT NULL THEN 'map_match_candidate_unreviewed'
           WHEN same_id_exists THEN 'same_id_candidate_requires_review'
           WHEN email IS NULL THEN 'no_email_no_account_candidate'
           ELSE 'email_without_account_invite_required'
         END AS mapping_status,
         CASE
           WHEN explicit_count = 1 THEN explicit_account_id
           WHEN email_account_count = 1 THEN email_account_id
           WHEN matched_auth_user_id IS NOT NULL THEN matched_auth_user_id
           WHEN same_id_exists THEN id
           ELSE NULL
         END AS candidate_account_id
    FROM candidate
)
SELECT id AS contributor_id,
       name AS contributor_name,
       CASE
         WHEN email IS NULL THEN NULL
         ELSE left(split_part(email, '@', 1), 3) || '***@' || split_part(email, '@', 2)
       END AS email_masked,
       mapping_status,
       candidate_account_id,
       (mapping_status = 'explicit_legacy_binding') AS backfill_eligible,
       explicit_count,
       email_account_count,
       shared_contributor_count,
       matched_auth_user_id,
       reviewed_at,
       left(review_note, 300) AS review_note,
       created_at
  FROM classified
 ORDER BY CASE
            WHEN mapping_status LIKE 'conflict_%' THEN 1
            WHEN mapping_status = 'shared_email_requires_merge_review' THEN 2
            WHEN candidate_account_id IS NOT NULL THEN 3
            ELSE 4
          END,
          created_at NULLS LAST,
          id;

-- ============================================================================
-- 3. 歌曲与歌词版本：旧 ID、候选账号和孤儿引用总览
--    这里只统计当前列；songs/lyric_versions 的新账号列尚未由本脚本添加。
-- ============================================================================

WITH source AS (
  SELECT c.id,
         lower(btrim(nullif(c.contact_value->>'email', ''))) AS email
    FROM public.contributors c
), candidate AS (
  SELECT s.id,
         m.matched_auth_user_id,
         (SELECT count(*)::int
            FROM identity.auth_user u
           WHERE u.contributor_legacy_id = s.id) AS explicit_count,
         (SELECT min(u.id)
            FROM identity.auth_user u
           WHERE u.contributor_legacy_id = s.id) AS explicit_account_id,
         (SELECT count(*)::int
            FROM identity.auth_user u
           WHERE s.email IS NOT NULL AND lower(u.email) = s.email) AS email_account_count,
         (SELECT min(u.id)
            FROM identity.auth_user u
           WHERE s.email IS NOT NULL AND lower(u.email) = s.email) AS email_account_id,
         (SELECT count(*)::int
            FROM public.contributors c2
           WHERE s.email IS NOT NULL
             AND lower(btrim(nullif(c2.contact_value->>'email', ''))) = s.email) AS shared_contributor_count,
         EXISTS (SELECT 1 FROM identity.auth_user u WHERE u.id = s.id) AS same_id_exists
    FROM source s
    LEFT JOIN identity.contributor_account_map m ON m.contributor_id = s.id
), resolved AS (
  SELECT id,
         CASE
           WHEN explicit_count = 1 THEN explicit_account_id
           WHEN email_account_count = 1 AND shared_contributor_count = 1 THEN email_account_id
           WHEN matched_auth_user_id IS NOT NULL THEN matched_auth_user_id
           WHEN same_id_exists THEN id
           ELSE NULL
         END AS candidate_account_id,
         (explicit_count = 1) AS backfill_eligible
    FROM candidate
)
SELECT 'songs' AS table_name,
       count(*)::bigint AS total_rows,
       count(t.contributor_id)::bigint AS old_id_present,
       count(*) FILTER (WHERE t.contributor_id IS NULL)::bigint AS old_id_null,
       count(*) FILTER (WHERE t.contributor_id IS NOT NULL AND c.id IS NULL)::bigint AS orphan_old_id,
       count(r.candidate_account_id)::bigint AS account_candidate_rows,
       count(*) FILTER (WHERE r.backfill_eligible)::bigint AS explicit_eligible_rows
  FROM public.songs t
  LEFT JOIN public.contributors c ON c.id = t.contributor_id
  LEFT JOIN resolved r ON r.id = t.contributor_id
UNION ALL
SELECT 'lyric_versions',
       count(*)::bigint,
       count(t.contributor_id)::bigint,
       count(*) FILTER (WHERE t.contributor_id IS NULL)::bigint,
       count(*) FILTER (WHERE t.contributor_id IS NOT NULL AND c.id IS NULL)::bigint,
       count(r.candidate_account_id)::bigint,
       count(*) FILTER (WHERE r.backfill_eligible)::bigint
  FROM public.lyric_versions t
  LEFT JOIN public.contributors c ON c.id = t.contributor_id
  LEFT JOIN resolved r ON r.id = t.contributor_id;

-- ============================================================================
-- 4. 无 contributor_id 的歌曲：尝试从 published_refs.song_id 恢复证据
--    若 submission_refs=0，则当前数据无法从投稿记录确定投稿人。
-- ============================================================================

WITH song_refs AS (
  SELECT sub.published_refs->>'song_id' AS song_id,
         count(*)::int AS submission_refs,
         count(DISTINCT sub.published_refs->>'contributor_id')
           FILTER (WHERE nullif(sub.published_refs->>'contributor_id', '') IS NOT NULL)::int AS distinct_ref_contributors,
         max(sub.published_refs->>'contributor_id')
           FILTER (WHERE nullif(sub.published_refs->>'contributor_id', '') IS NOT NULL) AS ref_contributor_id,
         array_agg(DISTINCT sub.published_refs->>'contributor_id')
           FILTER (WHERE nullif(sub.published_refs->>'contributor_id', '') IS NOT NULL) AS ref_contributor_ids
    FROM public.submissions sub
   WHERE jsonb_typeof(sub.published_refs) = 'object'
     AND nullif(sub.published_refs->>'song_id', '') IS NOT NULL
   GROUP BY 1
)
SELECT s.id AS song_id,
       s.title,
       s.origin,
       s.status,
       s.is_hidden,
       s.created_at,
       coalesce(r.submission_refs, 0) AS submission_refs,
       coalesce(r.distinct_ref_contributors, 0) AS distinct_ref_contributors,
       r.ref_contributor_ids,
       CASE
         WHEN r.distinct_ref_contributors = 1 THEN 'published_ref_candidate_review_required'
         WHEN r.distinct_ref_contributors > 1 THEN 'conflicting_published_refs'
         ELSE 'unresolved_null_song_contributor_keep_null_until_decided'
       END AS recovery_status
  FROM public.songs s
  LEFT JOIN song_refs r ON r.song_id = s.id
 WHERE s.contributor_id IS NULL
 ORDER BY s.created_at NULLS LAST, s.id;

-- ============================================================================
-- 5. 无 contributor_id 的歌词版本：区分外部源、发布引用和歌曲归属兜底
--    song_owner_fallback 只供人工核对，不能据此批量回填版本作者：
--    一首歌的其他版本可能由不同用户提交。
-- ============================================================================

WITH version_ref_rows AS (
  SELECT ve.value AS version_id,
         sub.id AS submission_id,
         sub.published_refs->>'contributor_id' AS contributor_id
    FROM public.submissions sub
    CROSS JOIN LATERAL jsonb_array_elements_text(
      CASE
        WHEN jsonb_typeof(sub.published_refs->'lyric_version_ids') = 'array'
          THEN sub.published_refs->'lyric_version_ids'
        ELSE '[]'::jsonb
      END
    ) ve(value)
   WHERE jsonb_typeof(sub.published_refs) = 'object'
), version_refs AS (
  SELECT version_id,
         count(DISTINCT submission_id)::int AS submission_refs,
         count(DISTINCT contributor_id)
           FILTER (WHERE nullif(contributor_id, '') IS NOT NULL)::int AS distinct_ref_contributors,
         array_agg(DISTINCT contributor_id)
           FILTER (WHERE nullif(contributor_id, '') IS NOT NULL) AS ref_contributor_ids
    FROM version_ref_rows
   GROUP BY version_id
)
SELECT v.id AS version_id,
       v.song_id,
       s.title AS song_title,
       v.source,
       v.format,
       v.status,
       v.is_primary,
       s.contributor_id AS song_contributor_id,
       coalesce(r.submission_refs, 0) AS submission_refs,
       coalesce(r.distinct_ref_contributors, 0) AS distinct_ref_contributors,
       r.ref_contributor_ids,
       CASE
         WHEN v.source = 'ttml-hub' THEN 'external_lyric_source_keep_null'
         WHEN r.distinct_ref_contributors = 1 THEN 'published_ref_candidate_review_required'
         WHEN r.distinct_ref_contributors > 1 THEN 'conflicting_published_refs'
         WHEN s.contributor_id IS NOT NULL THEN 'song_owner_fallback_review_only'
         ELSE 'unresolved_null_version_contributor'
       END AS recovery_status
  FROM public.lyric_versions v
  LEFT JOIN public.songs s ON s.id = v.song_id
  LEFT JOIN version_refs r ON r.version_id = v.id
 WHERE v.contributor_id IS NULL
 ORDER BY v.source, v.song_id, v.id;

-- ============================================================================
-- 6. submissions / music_shares 的实际提交账号审计
--    这些行的 submitter_account_id 用于“我的投稿”，不能用旧 contributor_id
--    或 published_refs.contributor_id 自动覆盖。
-- ============================================================================

SELECT 'submissions' AS table_name,
       count(*)::bigint AS total_rows,
       count(t.submitter_account_id)::bigint AS account_id_present,
       count(*) FILTER (WHERE t.submitter_account_id IS NOT NULL AND u.id IS NOT NULL)::bigint AS valid_account_id,
       count(*) FILTER (WHERE t.submitter_account_id IS NOT NULL AND u.id IS NULL)::bigint AS dangling_account_id,
       count(t.contributor_id)::bigint AS old_contributor_present,
       count(t.published_refs->>'contributor_id')::bigint AS published_ref_contributor_present
  FROM public.submissions t
  LEFT JOIN identity.auth_user u ON u.id = t.submitter_account_id
UNION ALL
SELECT 'music_shares',
       count(*)::bigint,
       count(t.submitter_account_id)::bigint,
       count(*) FILTER (WHERE t.submitter_account_id IS NOT NULL AND u.id IS NOT NULL)::bigint,
       count(*) FILTER (WHERE t.submitter_account_id IS NOT NULL AND u.id IS NULL)::bigint,
       count(t.contributor_id)::bigint,
       NULL::bigint
  FROM public.music_shares t
  LEFT JOIN identity.auth_user u ON u.id = t.submitter_account_id;

-- 悬空账号 ID 明细（v4 的已删除测试账号也会出现在这里）。
SELECT 'submissions' AS table_name,
       t.id::text AS row_id,
       t.status,
       t.submitter_account_id,
       t.created_at
  FROM public.submissions t
  LEFT JOIN identity.auth_user u ON u.id = t.submitter_account_id
 WHERE t.submitter_account_id IS NOT NULL AND u.id IS NULL
UNION ALL
SELECT 'music_shares',
       t.id::text,
       t.status,
       t.submitter_account_id,
       t.created_at
  FROM public.music_shares t
  LEFT JOIN identity.auth_user u ON u.id = t.submitter_account_id
 WHERE t.submitter_account_id IS NOT NULL AND u.id IS NULL
 ORDER BY created_at
 LIMIT 200;

-- ============================================================================
-- 7. 映射表与显式绑定完整性
--    stale_map_row 常见于主库已合并、v4 尚未同步的旧 ID。
--    若 review_note 没有记录“合并到哪个保留 ID”，无法仅靠旧映射生成 301。
-- ============================================================================

SELECT 'missing_map_row' AS issue_type,
       c.id AS contributor_id,
       c.name AS contributor_name,
       NULL::text AS matched_auth_user_id,
       NULL::timestamptz AS reviewed_at,
       NULL::text AS review_note
  FROM public.contributors c
  LEFT JOIN identity.contributor_account_map m ON m.contributor_id = c.id
 WHERE m.contributor_id IS NULL
UNION ALL
SELECT 'stale_map_row',
       m.contributor_id,
       NULL,
       m.matched_auth_user_id,
       m.reviewed_at,
       m.review_note
  FROM identity.contributor_account_map m
  LEFT JOIN public.contributors c ON c.id = m.contributor_id
 WHERE c.id IS NULL
UNION ALL
SELECT 'invalid_map_auth_user',
       m.contributor_id,
       NULL,
       m.matched_auth_user_id,
       m.reviewed_at,
       m.review_note
  FROM identity.contributor_account_map m
 WHERE m.matched_auth_user_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM identity.auth_user u WHERE u.id = m.matched_auth_user_id)
UNION ALL
SELECT 'auth_legacy_id_without_contributor',
       u.contributor_legacy_id,
       u.name,
       u.id,
       NULL,
       NULL
  FROM identity.auth_user u
  LEFT JOIN public.contributors c ON c.id = u.contributor_legacy_id
 WHERE u.contributor_legacy_id IS NOT NULL
   AND c.id IS NULL
ORDER BY issue_type, contributor_id;

-- 同一旧 ID 被多个账号显式绑定时，任何回填都必须暂停。
SELECT u.contributor_legacy_id AS contributor_id,
       count(*)::int AS account_count,
       array_agg(u.id ORDER BY u.id) AS auth_user_ids
  FROM identity.auth_user u
 WHERE u.contributor_legacy_id IS NOT NULL
 GROUP BY u.contributor_legacy_id
HAVING count(*) > 1
 ORDER BY contributor_id;

COMMIT;

-- ============================================================================
-- 审计结论只有在以下信息齐全后才能进入迁移 SQL：
--   * 每个保留 contributor_id 的目标 auth_user.id；
--   * 主库已删除/合并的旧 ID → 保留 ID（用于旧链接 301 和映射别名）；
--   * 13 首无法追溯的历史歌曲是否保持 NULL；
--   * 外部歌词源保持 NULL 的白名单；
--   * 历史 submissions/music_shares 是否允许保持 submitter_account_id=NULL。
-- ============================================================================
