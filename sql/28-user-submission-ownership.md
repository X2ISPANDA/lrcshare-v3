# 28 · 登录账号与投稿归属 + 收回匿名投稿写入

> 状态：**已上线**（v4 测试库先执行；生产于 2026-12-24 账号迁移收尾执行）

## 一句话现状

投稿从「匿名直写」升级为「登录账号投稿」。本迁移给 `submissions` / `music_shares` 增加 `submitter_account_id`（投稿人 Better Auth 用户 ID）与配套索引，并**收回 anon 角色对这两张表的 INSERT 权限（含列级）**，公开投稿统一改走服务端云函数鉴权写入。

## 一、归属列与索引

- `submissions.submitter_account_id` / `music_shares.submitter_account_id`：text，可空。`NULL`=历史/未关联投稿，**不等同于 contributor_id**（后者是作品署名作者，前者是投稿操作人）。
- 部分索引 `(submitter_account_id, created_at DESC) WHERE submitter_account_id IS NOT NULL`：供「我的投稿」按账号 + 时间倒序查询。
- 个人投稿查询走服务端 service role，不向 anon/authenticated 开放整表 SELECT；后台 `is_admin()` 策略与 authenticated 权限不变。

## 二、收回匿名 INSERT（含列级）

`music_shares` 用的是**列级 INSERT GRANT**，只 REVOKE 表级不够。脚本按 `information_schema.role_column_grants` 中真实存在的逐列授权逐项 `REVOKE INSERT (col) ... FROM anon`，再补表级 `REVOKE INSERT ON ... FROM anon`。幂等可重复执行。

**前置硬约束**：必须先部署并验证 `/api/submissions/create`（歌词）与 `submitThroughUserApi('music_share')`（分享）两条服务端写入链路，再执行 REVOKE，否则旧版前端匿名投稿会被中断。生产收尾执行前已核实两条链路均走服务端 service role（`src/lib/userApi.ts`、`src/lib/api.ts submitMusicShare`），anon SELECT 保留，前台读取不受影响。

## 三、回滚口径

仅在新服务故障且明确需要恢复旧流程时，按脚本末尾注释的真实列清单 `GRANT INSERT (...) TO anon`；`status` 受 26 号 RLS 强制 pending，`music_shares` 回滚列清单以 12/13/16/17 号迁移为准，不能用 ALL 扩大权限。

## 四、相关文件

- 迁移脚本：[`sql/28-user-submission-ownership.sql`](./28-user-submission-ownership.sql)
- 服务端写入：`netlify/functions/submission-create.mjs`、`src/lib/userApi.ts`、`src/lib/api.ts`
- 下游：[`sql/41-contributor-id-foreign-keys.md`](./41-contributor-id-foreign-keys.md)、[`sql/42-archive-contributors.md`](./42-archive-contributors.md)