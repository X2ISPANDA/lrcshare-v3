# 41 · 摘除四张公开表到 contributors 的外键（服务端校验 + 审计兜底）

> 状态：**已上线**（v4 测试库先执行；生产于 2026-12-24 账号迁移收尾执行，孤儿前置全 0）

## 一句话现状

贡献者资料表退役后，四张作品表的 `contributor_id` 语义已是账号 ID。本迁移**摘除** `songs / lyric_versions / submissions / music_shares` 指向 `public.contributors` 的外键（列与数据全部保留），改由服务端校验 + 新增只读审计函数 `audit_contributor_orphans()` 兜底。

## 一、为什么不建跨 schema 外键（用户裁定 2026-12-22）

热备恢复流程 `scripts/db-restore.mjs` 会 `DROP SCHEMA public CASCADE` 后重放 `schema.sql`，**不带 identity schema**。若 public 表外键指向 `identity.auth_user`，恢复时必然找不到被引用行而失败。故不建跨 schema 外键，归属一致性改由服务端 + 审计函数保证。

## 二、脚本做了什么

- **前置校验**：DO 块统计四表指向不存在账号的孤儿引用，`>0` 直接 `RAISE EXCEPTION` 中止（生产执行前实测全 0）。
- `ALTER TABLE ... DROP CONSTRAINT IF EXISTS <表>_contributor_id_fkey`（四表）。
- 新增 `public.audit_contributor_orphans()`：`SECURITY DEFINER` + `SET search_path`，返回四表各自孤儿数；`REVOKE PUBLIC/anon/authenticated` 后仅 `GRANT EXECUTE TO authenticated`。
- **保留** `music_shares_approved_owner_chk` CHECK（approved 必须有 contributor_id）。

## 三、生产读回校验（2026-12-24）

四表指向 contributors 的外键=0；`contributor_id` 列仍在（4 行 text）；`music_shares_approved_owner_chk` 仍在；孤儿审计全 0；已发布歌曲 779 首（766 有作者 / 13 无作者）。

## 四、相关文件

- 迁移脚本：[`sql/41-contributor-id-foreign-keys.sql`](./41-contributor-id-foreign-keys.sql)
- 上游：[`sql/40-public-contributor-functions.sql`](./40-public-contributor-functions.sql)、[`sql/43-account-directory-functions-v2.sql`](./43-account-directory-functions-v2.sql)
- 下游：[`sql/42-archive-contributors.md`](./42-archive-contributors.md)
- 恢复流程：`scripts/db-restore.mjs`