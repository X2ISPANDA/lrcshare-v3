-- ============================================================================
-- 30 · v4 恢复环境授权补全（仅用于从逻辑备份重建的 Supabase）
-- ----------------------------------------------------------------------------
-- 背景：export_schema() 导出表、函数、RLS，但不导出 GRANT/REVOKE。
--   DROP SCHEMA public 后，anon/authenticated/service_role 失去 schema USAGE，
--   所有表也没有 API 权限。本脚本按项目既有安全模型补齐最小权限。
--
-- 适用：v4 测试库；不是生产迁移，不要直接在主库执行。
-- 幂等：GRANT/REVOKE 可重复执行。
-- ============================================================================

BEGIN;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- 服务端 service role：绕过 RLS 完成审核、邮件、备份和管理操作。
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;

-- 登录管理员：表级 DML 打开，实际能操作哪些行由 is_admin() RLS 决定。
-- 普通 Supabase authenticated 用户即使存在，也不能绕过 is_admin()。
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated;

-- 匿名只读：表级 SELECT 打开，具体可见行仍由 RLS 限制。
GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon;

-- 匿名投稿：仅授予现有前端使用的列，不能写 status、审核字段或新归属字段。
REVOKE INSERT ON public.submissions FROM anon;
GRANT INSERT (
  id, user_name, contact_value, submitter_public_contact, contributor_id,
  submitter_request_update, submitter_request_clear, submitter_bio,
  song_data, status, created_at, batch_id, batch_size
) ON public.submissions TO anon;

REVOKE INSERT ON public.music_shares FROM anon;
GRANT INSERT (
  id, platform, media_type, platform_id, source_url, title, artist,
  cover_url, tracks, reason, is_own_work, contributor_id,
  submitter_name, submitter_contact, submitter_public_contact, user_email,
  submitter_request_update, submitter_request_clear, submitter_bio, created_at
) ON public.music_shares TO anon;

-- 敏感表：anon 虽有表级 SELECT，但 RLS 仅允许管理员；再收回作为纵深防御。
REVOKE ALL ON public.api_keys FROM anon;
REVOKE ALL ON public.banned_ips FROM anon;
REVOKE ALL ON public.song_secrets FROM anon;
REVOKE SELECT ON public.mail_logs FROM anon;
REVOKE SELECT ON public.submissions FROM anon;

-- 管理/高风险函数：仅管理员会话或服务端需要，anon 不应直接执行。
REVOKE EXECUTE ON FUNCTION public.admin_merge_contributors(text, text, jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.save_lyric_lines(text, text, jsonb, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_lyric_lines(text, text, jsonb, text[]) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.resolve_lyric_doubt(bigint, text, text, text, text, text, text, integer, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_lyric_doubt(bigint, text, text, text, text, text, text, integer, integer, text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.rebuild_song_lyric_lines(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rebuild_song_lyric_lines(text, text) TO authenticated;

COMMIT;
