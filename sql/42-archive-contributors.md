# 42 · 归档 contributors 与迁移映射表（先改名，30 天后才 DROP）

> 状态：**已上线**（v4 测试库先执行；生产于 2026-12-24 账号迁移收尾执行）

## 一句话现状

账号体系取代旧贡献者资料表后，本迁移清理依赖旧表的函数/触发器，把 `public.contributors` 与 `identity.contributor_account_map` **改名归档**（不删数据、不删作品归属），保留 30 天观察期后再人工 DROP。

## 一、前置（必须已全部完成）

- 39 账号侧 sort / avatar_backup 已回填；
- 40/43 公开只读函数已上线且前端已切读（名单/主页/歌曲卡/分享卡/歌词版本/SSG）；
- 41 四表外键已摘除，`audit_contributor_orphans()` 全 0；
- 后台贡献者页与合并入口已下线，审核写入改走 admin-accounts。

## 二、脚本做了什么（幂等）

1. `DROP TRIGGER contributors_delete_music_shares` + `DROP FUNCTION tg_delete_music_shares_on_contributor_del()`（账号不再物理删除，语义由停用流程承接）。
2. `DROP FUNCTION admin_merge_contributors(text,text,jsonb)`（合并功能已下线，用户 2026-12-22 裁定）、`get_top_contributors(integer)`（旧读取 RPC 由 40/43 替代）。
3. `contributors` → `contributors_retired_20261222`（已改名则跳过）。
4. `identity.contributor_account_map` → `contributor_account_map_archived_20261222`（已改名则跳过）。

## 三、生产读回校验（2026-12-24）

两表已改名 `*_20261222`；`public.contributors` 不存在；三个旧函数已清理（0 行）；`get_public_contributors(NULL)` 仍 43 行；孤儿审计全 0；归档表 43 行数据完好。

## 四、回滚与观察期

30 天内如需回滚：`ALTER TABLE contributors_retired_20261222 RENAME TO contributors`、映射表反向改名、代码回滚。观察期满人工 `DROP TABLE`。灾备脚本 `db-dump.mjs` 已不再导出 contributors（账号数据经 identity 同包导出）。

## 五、相关文件

- 迁移脚本：[`sql/42-archive-contributors.sql`](./42-archive-contributors.sql)
- 上游：[`sql/41-contributor-id-foreign-keys.md`](./41-contributor-id-foreign-keys.md)
- 退役方案：`.trae/documents/contributors-account-retirement-plan.md`