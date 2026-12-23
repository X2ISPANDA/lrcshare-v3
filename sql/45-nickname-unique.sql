-- ============================================================================
-- 45 · 昵称全量唯一（大小写不敏感 + 去首尾空格）
-- ----------------------------------------------------------------------------
-- 位置：identity schema（auth_user.name）。
-- 背景：昵称虽非登录用户名，但作为贡献者公开展示署名，重名会造成归属混淆。
-- 规则：lower(btrim(name)) 全量唯一，覆盖 active 与 invited 等全部账号状态。
-- 前置：执行前必须已消除存量重名。本环境已删除无任何作品引用的注册测试号，
--       保留 ct_owner 站长账号及其全部作品署名引用（零改动）。
-- 应用层：注册 / 邀请激活 / 本人资料保存三路径写入前先查重（NICKNAME_TAKEN），
--         本索引作为并发兜底（唯一冲突 23505 → 同一文案）。
-- 幂等：CREATE UNIQUE INDEX IF NOT EXISTS，可重复执行。
-- ============================================================================

BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS auth_user_name_unique
  ON identity.auth_user (lower(btrim(name)));

COMMENT ON INDEX identity.auth_user_name_unique IS
  '昵称全量唯一：lower(btrim(name))，大小写不敏感并忽略首尾空格，覆盖全部账号状态。';

COMMIT;

-- ----------------------------------------------------------------------------
-- 只读校验：索引存在且为唯一索引
-- ----------------------------------------------------------------------------
SELECT indexname, indexdef
  FROM pg_indexes
 WHERE schemaname = 'identity'
   AND tablename = 'auth_user'
   AND indexname = 'auth_user_name_unique';

-- ----------------------------------------------------------------------------
-- 只读校验：当前无重名（预期 0 行）
-- ----------------------------------------------------------------------------
SELECT lower(btrim(name)) AS key, count(*) AS n
  FROM identity.auth_user
 GROUP BY lower(btrim(name))
HAVING count(*) > 1;
