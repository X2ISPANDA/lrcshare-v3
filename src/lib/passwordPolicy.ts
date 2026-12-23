/**
 * 新密码统一策略（与后端 netlify/functions/_lib/password-policy.mjs 保持一致）：
 * 8–128 位，且同时包含字母和数字。只约束「设置新密码」路径，登录旧密码不受影响。
 */
export const PASSWORD_POLICY_MESSAGE = '密码需为 8–128 位，且同时包含字母和数字'

export function newPasswordError(value: string): string {
  if (value.length < 8 || value.length > 128 || !/[A-Za-z]/.test(value) || !/\d/.test(value)) {
    return PASSWORD_POLICY_MESSAGE
  }
  return ''
}

export type PasswordStrengthLevel = 'weak' | 'medium' | 'strong'

/** 强度提示：长度 + 字符种类（小写/大写/数字/符号）。仅展示引导，不替代策略校验。 */
export function passwordStrength(value: string): { level: PasswordStrengthLevel; label: string } {
  const types = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter(re => re.test(value)).length
  if (value.length < 8 || types < 2) return { level: 'weak', label: '弱' }
  if (value.length >= 12 && types >= 3) return { level: 'strong', label: '强' }
  return { level: 'medium', label: '中' }
}
