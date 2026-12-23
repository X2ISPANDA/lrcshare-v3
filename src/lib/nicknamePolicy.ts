/**
 * 昵称统一策略（与后端 netlify/functions/_lib/nickname-policy.mjs 保持一致）：
 * 2–20 个字符（按码点计），仅允许中文汉字、英文大小写字母、数字、下划线 _、
 * 连字符 - 和空格；禁止 emoji 及特殊符号。只约束「写入昵称」路径。
 */
export const NICKNAME_LENGTH_MESSAGE = '昵称需为 2–20 个字符'
export const NICKNAME_CHARSET_MESSAGE = '昵称仅支持中英文、数字、下划线、连字符和空格，不支持表情或特殊符号'
export const NICKNAME_TAKEN_MESSAGE = '该昵称已被使用，请换一个'
export const NICKNAME_HINT = '2–20 个字符，支持中英文、数字、下划线、连字符和空格，不支持表情或特殊符号'

const NICKNAME_CHARSET = /^[\u4e00-\u9fa5A-Za-z0-9_\- ]+$/

/** 符合策略返回空字符串；否则返回对应中文错误文案。 */
export function nicknameError(value: string): string {
  const name = value.trim()
  const length = [...name].length
  if (length < 2 || length > 20) return NICKNAME_LENGTH_MESSAGE
  if (!NICKNAME_CHARSET.test(name)) return NICKNAME_CHARSET_MESSAGE
  return ''
}
