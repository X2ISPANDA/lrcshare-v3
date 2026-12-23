/**
 * 新密码统一策略：8–128 位，且同时包含字母和数字。
 * 只约束「设置新密码」路径（注册/邀请激活/重置/改密），老密码登录不受影响。
 * 前端对应实现：src/lib/passwordPolicy.ts（规则需保持一致）。
 */
export const PASSWORD_POLICY_MESSAGE = '密码需为 8–128 位，且同时包含字母和数字'

/** 符合策略返回 null；否则返回带 status/code 的错误对象，由调用方抛出或转 JSON。 */
export function passwordPolicyError(value) {
  const password = String(value || '')
  if (password.length < 8 || password.length > 128 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    const error = new Error(PASSWORD_POLICY_MESSAGE)
    error.status = 400
    error.code = 'PASSWORD_POLICY'
    return error
  }
  return null
}
