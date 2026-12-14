-- ============================================================================
-- 27 · SECURITY DEFINER 写函数执行权限收口（修复 08-01）
-- 执行环境：Supabase SQL Editor（PostgreSQL）
-- 用法：整段一次性执行（单事务，失败整体回滚）。
--
-- 背景：DB 实证（information_schema.role_routine_grants）确认以下三个
--   SECURITY DEFINER 歌词写函数对 anon 授予了 EXECUTE：
--     - save_lyric_lines          全量替换歌词行表
--     - resolve_lyric_doubt       改歌词行 / 标记存疑
--     - rebuild_song_lyric_lines  删重建整表歌词行
--   这些函数以所有者身份执行、绕过 RLS，anon 可借此绕过 22 号 RLS 收紧，
--   匿名篡改任意歌曲的歌词行数据。
--   （admin_merge_contributors 查询无 anon，已正确收口，不动。）
--
-- 效果：三个写函数仅 authenticated 可执行；anon / PUBLIC 全部收回。
-- 幂等：REVOKE / GRANT 可重复执行。
-- ============================================================================

BEGIN;

REVOKE EXECUTE ON FUNCTION public.save_lyric_lines(text, text, jsonb, text[]) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.save_lyric_lines(text, text, jsonb, text[]) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.resolve_lyric_doubt(bigint, text, text, text, text, text, text, integer, integer, text) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.resolve_lyric_doubt(bigint, text, text, text, text, text, text, integer, integer, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.rebuild_song_lyric_lines(text, text) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.rebuild_song_lyric_lines(text, text) TO authenticated;

COMMIT;
