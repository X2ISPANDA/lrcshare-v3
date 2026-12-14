-- ============================================================================
-- 26 · 投稿状态锁定：匿名投稿仅能插入 status='pending'（修复 16-01）
-- 执行环境：Supabase SQL Editor（PostgreSQL）
-- 用法：整段一次性执行（单事务，失败整体回滚）。
--
-- 背景：submissions 的「投稿：任何人可提交」策略原为 WITH CHECK (true)，
--   匿名用户可绕过前端（api.ts submitSubmissionV2 硬编码 status='pending'）
--   直接 POST 一条 status='approved' 的投稿，伪造「已通过」状态，
--   污染后台审核列表、误导站长。对比 music_shares 已用
--   WITH CHECK (status='pending') 强制锁定，submissions 漏了这层。
--
-- 效果：
--   - 匿名投稿（FOR INSERT TO public）只能写入 status='pending'；
--   - approved / rejected / withdrawn 由后台审核 UPDATE 写入，
--     走「投稿：管理员可更新」策略，不受本 INSERT 策略约束。
--
-- 幂等：先 DROP 同名策略再 CREATE，可重复执行。
-- 前端零改动：api.ts submitSubmissionV2 已硬编码 status='pending'，满足新约束。
-- ============================================================================

BEGIN;

DROP POLICY IF EXISTS "投稿：任何人可提交" ON public.submissions;

CREATE POLICY "投稿：任何人可提交" ON public.submissions
  AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (status = 'pending');

COMMIT;
