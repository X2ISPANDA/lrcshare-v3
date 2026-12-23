import { authClient } from './authClient'

const AUTH_BASE = ((import.meta.env.VITE_AUTH_BASE as string | undefined) || '').replace(/\/+$/, '')

export class UserApiError extends Error {
  status: number
  code?: string

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'UserApiError'
    this.status = status
    this.code = code
  }
}

export async function userFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const response = await fetch(`${AUTH_BASE}${path}`, {
    ...init,
    headers,
    credentials: 'include',
    cache: 'no-store',
  })
  let body: any = null
  try { body = await response.json() } catch { /* 非 JSON 错误页 */ }
  if (!response.ok || body?.success === false) {
    throw new UserApiError(
      body?.error || `请求失败（HTTP ${response.status}）`,
      response.status,
      body?.code,
    )
  }
  return body as T
}

export async function submitThroughUserApi(kind: 'lyric' | 'music_share', payload: unknown) {
  return userFetch<{ success: true; id: string }>('/api/submissions/create', {
    method: 'POST',
    body: JSON.stringify({ kind, payload }),
  })
}

export function loginHref(redirect?: string) {
  const target = redirect && redirect.startsWith('/') && !redirect.startsWith('//')
    ? redirect
    : '/account/submissions'
  return `/login?redirect=${encodeURIComponent(target)}`
}

export async function resendVerification(email: string) {
  const result = await authClient.sendVerificationEmail({
    email,
    callbackURL: `${window.location.origin}/account/submissions`,
  })
  if (result.error) throw result.error
  return result.data
}

export interface InviteInspectData {
  name: string
  avatar: string
  expiresAt: string
  email: string
  emailRequired: boolean
  emailVerificationRequired: boolean
}

export interface InviteSendCodeData {
  sent: boolean
  expiresAt: string
  resendAfterSeconds: number
}

export interface InviteActivateData {
  activated: boolean
  email: string
  name: string
}

export function inspectInvite(token: string) {
  return userFetch<{ success: true; data: InviteInspectData }>('/api/invite/accept', {
    method: 'POST',
    body: JSON.stringify({ action: 'inspect', token }),
  })
}

export function sendInviteEmailCode(token: string, email: string) {
  return userFetch<{ success: true; data: InviteSendCodeData }>('/api/invite/accept', {
    method: 'POST',
    body: JSON.stringify({ action: 'send-code', token, email }),
  })
}

export function activateInvite(payload: {
  token: string
  name: string
  email: string
  code: string
  password: string
}) {
  return userFetch<{ success: true; data: InviteActivateData }>('/api/invite/accept', {
    method: 'POST',
    body: JSON.stringify({ action: 'activate', ...payload }),
  })
}
