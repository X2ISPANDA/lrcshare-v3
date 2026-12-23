/** 只允许站内绝对路径，防止登录回跳被用于外部钓鱼。 */
export function safeRedirect(value: unknown, fallback = '/account/submissions'): string {
  const raw = typeof value === 'string' ? value : ''
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return fallback
  try {
    const url = new URL(raw, 'https://lrcshare.local')
    if (url.origin !== 'https://lrcshare.local') return fallback
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return fallback
  }
}
