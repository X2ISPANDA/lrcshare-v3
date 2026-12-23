import { createAuthClient } from 'better-auth/vue'
import { twoFactorClient } from 'better-auth/client/plugins'

/**
 * 普通投稿者账号（Better Auth），与管理员 Supabase Auth 完全分离。
 * 同域部署时 VITE_AUTH_BASE 留空；跨域本地调试才填写函数 Origin。
 */
const baseURL = (import.meta.env.VITE_AUTH_BASE as string | undefined) || undefined

export const authClient = createAuthClient({
  ...(baseURL ? { baseURL } : {}),
  basePath: '/api/auth',
  plugins: [twoFactorClient()],
  fetchOptions: {
    credentials: 'include',
  },
})

export interface AuthUser {
  id: string
  email: string
  name: string
  image?: string | null
  emailVerified: boolean
  twoFactorEnabled?: boolean
}

export function authErrorMessage(error: unknown, fallback = '操作失败，请稍后重试'): string {
  const message = (error as { message?: string } | null)?.message
  if (!message) return fallback
  const map: Record<string, string> = {
    'Invalid email or password': '邮箱或密码错误',
    'User already exists. Use another email.': '该邮箱已注册，请直接登录',
    'Email not verified': '请先验证邮箱',
    'Password too short': '密码至少需要 8 位',
    'Password too long': '密码过长',
    'Invalid token': '链接无效或已过期，请重新申请',
    'Token expired': '链接已过期，请重新申请',
    'Too many requests. Please try again later.': '操作过于频繁，请稍后再试',
    'Captcha verification failed': '人机验证未通过，请重试',
    'Missing CAPTCHA response': '请先完成人机验证',
  }
  return map[message] || message
}
