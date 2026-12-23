/**
 * 昵称统一策略：2–20 个字符（按码点计），仅允许中文汉字、英文大小写字母、
 * 数字、下划线 _、连字符 - 和空格；禁止 emoji、控制字符、零宽字符及 <>/@#$ 等
 * 特殊符号（白名单自然排除）。
 * 只约束「写入昵称」路径（注册/邀请激活/本人资料保存）；管理员账号管理不写昵称。
 * 昵称全量唯一（大小写不敏感 + 去首尾空格），由 sql/45 的唯一索引兜底，
 * 写入前先查重命中返回 NICKNAME_TAKEN。
 * 前端对应实现：src/lib/nicknamePolicy.ts（规则需保持一致）。
 */
import { getAuthPool } from './auth-db.mjs'

export const NICKNAME_LENGTH_MESSAGE = '昵称需为 2–20 个字符'
export const NICKNAME_CHARSET_MESSAGE = '昵称仅支持中英文、数字、下划线、连字符和空格，不支持表情或特殊符号'
export const NICKNAME_TAKEN_MESSAGE = '该昵称已被使用，请换一个'
/** sql/45 建立的昵称唯一索引名；用于把并发唯一冲突（23505）精确归因为昵称占用。 */
export const NICKNAME_UNIQUE_INDEX = 'auth_user_name_unique'

const NICKNAME_CHARSET = /^[\u4e00-\u9fa5A-Za-z0-9_\- ]+$/

/** 符合策略返回 null；否则返回带 status/code 的错误对象，由调用方抛出或转 JSON。 */
export function nicknamePolicyError(value) {
  const name = String(value || '').trim()
  const length = [...name].length
  if (length < 2 || length > 20) {
    const error = new Error(NICKNAME_LENGTH_MESSAGE)
    error.status = 400
    error.code = 'NICKNAME_LENGTH'
    return error
  }
  if (!NICKNAME_CHARSET.test(name)) {
    const error = new Error(NICKNAME_CHARSET_MESSAGE)
    error.status = 400
    error.code = 'NICKNAME_CHARSET'
    return error
  }
  return null
}

/** 昵称占用错误（409 / NICKNAME_TAKEN），由调用方抛出或转 JSON / APIError。 */
export function nicknameTakenError() {
  const error = new Error(NICKNAME_TAKEN_MESSAGE)
  error.status = 409
  error.code = 'NICKNAME_TAKEN'
  return error
}

/** 是否为昵称唯一索引的并发冲突（23505）；其它唯一冲突（如邮箱）不归因于此。 */
export function isNicknameUniqueViolation(error) {
  return error?.code === '23505' && error?.constraint === NICKNAME_UNIQUE_INDEX
}

/**
 * 写入前查重：lower(btrim(name)) 全量唯一，与 sql/45 索引表达式一致。
 * excludeId 用于改名/激活时排除自身账号；注册不传（无排除）。
 * 命中占用抛出 nicknameTakenError()；并发漏判由唯一索引兜底。
 */
export async function assertNicknameAvailable(name, excludeId = null) {
  const normalized = String(name || '').trim()
  const result = await getAuthPool().query(
    `SELECT id
       FROM auth_user
      WHERE lower(btrim(name)) = lower(btrim($1))
        AND ($2::text IS NULL OR id <> $2)
      LIMIT 1`,
    [normalized, excludeId],
  )
  if (result.rowCount > 0) throw nicknameTakenError()
}
