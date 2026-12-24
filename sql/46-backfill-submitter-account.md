# 46 · 历史投稿归属回填（contributor_id → submitter_account_id）

> 状态：**已上线**（生产 2026-12-24 执行，读回校验通过）

## 一句话现状

账号体系上线前的历史投稿 `submitter_account_id` 全为 NULL，「我的投稿」按账号 id 过滤导致历史作品谁都查不到。本迁移把 `contributor_id` 能对上 `identity.auth_user.id` 的历史投稿行回填 `submitter_account_id = contributor_id`，让历史作品回到本人账号名下。

## 一、为什么可以这样回填

- sql/35 迁移规则：**账号 ID 直接沿用 `contributors.id`**（便于作品归属和旧主页平滑过渡）。因此 `submissions.contributor_id` / `music_shares.contributor_id` 命中 `identity.auth_user.id` 时，该账号就是旧贡献者本人。
- 发布链早已按同一口径兜底：`SubmissionsView.vue publishSubmission` 第 5 步 `contributorId = sub.contributor_id || sub.submitter_account_id || null`；`MusicSharesView.vue` 审核默认归属同序。回填只是把「投稿操作人」列补齐，与作品署名口径一致。

## 二、口径（保守，不猜测）

- 只更新 `submitter_account_id IS NULL` 且 `contributor_id` 命中现有账号 id 的行；
- `contributor_id` 对不上任何账号的行（匿名投稿 / 未迁移贡献者 / 邮箱冲突改绑他号的旧 id）保持 NULL，不做猜测性回填；
- 账号体系上线后已有 `submitter_account_id` 的新投稿一律不动；
- 不改 schema、不改权限、不删数据；幂等，重复执行命中 0 行。

## 三、影响面

- 读方：`/api/account/submissions`（我的投稿，按 `submitter_account_id` 过滤）回填后历史行可见；后台审核列表的账号展示、发布链归属兜底不受负面影响（原本就按 `contributor_id` 优先）。
- 写方：`submission-create.mjs` 继续按会话 id 写新行，与本迁移无交集。
- 运维：`db-dump.mjs` / `db-restore.mjs` 整表导出/恢复这两张表，列值属数据不属于 schema，无需改脚本；`db/schema.sql` 基线不含数据，无需重导。

## 四、执行与读回校验（2026-12-24 生产）

- 预检：`submissions` 144 行全 NULL，其中 116 行 `contributor_id` 命中账号（11 个账号）；`music_shares` 2 行全 NULL，2 行可回填。
- 执行后：`submissions` NULL 144 → 28（回填 116，与预检一致）；`music_shares` NULL 2 → 0（回填 2）。按账号分组计数与预检逐行一致；再查可回填数 = 0（幂等）。
- 剩余 28 行全部为匿名投稿（`contributor_id IS NULL`），无「有贡献者但未匹配账号」的遗漏行，按口径保持 NULL。
- 站长 `ct_owner`：历史歌词投稿 0 行（其历史投稿未挂本人贡献者 id，属数据事实）；歌曲分享 1 行回填后可在「我的投稿」查到。

## 五、相关文件

- 迁移脚本：[`sql/46-backfill-submitter-account.sql`](./46-backfill-submitter-account.sql)
- 上游：[`sql/28-user-submission-ownership.md`](./28-user-submission-ownership.md)、[`sql/35-contributor-account-migration.sql`](./35-contributor-account-migration.sql)
- 读方：`netlify/functions/account-submissions.mjs`、`src/views/account/MySubmissionsView.vue`
