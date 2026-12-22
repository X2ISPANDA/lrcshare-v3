<template>
  <div class="max-w-md mx-auto px-4 py-16 text-center">
    <div class="bg-white rounded-2xl shadow-sm p-8">
      <h1 class="text-2xl font-bold mb-4">{{ changeKind === 'email-change' ? '邮箱换绑' : '邮箱验证' }}</h1>
      <p v-if="state === 'loading'" class="text-gray-500">正在验证，请稍候…</p>
      <p v-else-if="state === 'success'" class="text-green-600 mb-5">
        {{ changeKind === 'email-change' ? `邮箱换绑成功，登录邮箱已更新为 ${changedEmail}，今后请使用新邮箱登录。` : '邮箱验证成功。' }}
      </p>
      <p v-else class="text-red-600 mb-5">{{ error || '验证链接无效或已过期。' }}</p>
      <RouterLink :to="state === 'success' ? nextPath : '/login'" class="inline-block px-5 py-2.5 rounded-lg bg-pink-600 text-white">
        {{ state === 'success' ? (changeKind === 'email-change' ? '前往账号安全' : '进入用户中心') : '返回登录' }}
      </RouterLink>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useUserAuth } from '@/composables/useUserAuth'
import { safeRedirect } from '@/lib/redirect'

const route = useRoute()
const { refresh } = useUserAuth()
const state = ref<'loading' | 'success' | 'error'>('loading')
const error = ref('')
const nextPath = ref('/account/submissions')
// 换绑确认成功时 Better Auth 返回更新后的 user（含新邮箱）；普通验证成功 user 为 null。
const changeKind = ref<'' | 'email-change'>('')
const changedEmail = ref('')

function verificationErrorMessage(code: unknown, message: unknown) {
  if (code === 'EMAIL_LINK_RATE_LIMITED') return '尝试次数过多，请稍后再打开邮件链接。'
  if (code === 'INVALID_EMAIL_LINK' || code === 'INVALID_TOKEN') return '验证链接无效、已使用或已过期，请重新发送验证邮件。'
  if (code === 'TOKEN_EXPIRED') return '验证链接已过期，请重新发送验证邮件。'
  if (typeof message === 'string' && message.trim()) return message
  return '验证失败，请重新发送验证邮件后再试。'
}

onMounted(async () => {
  nextPath.value = safeRedirect(route.query.redirect)
  const code = typeof route.params.code === 'string' ? route.params.code : ''
  if (!code) {
    state.value = 'error'
    error.value = '链接缺少验证票据。'
    return
  }

  try {
    const base = (import.meta.env.VITE_AUTH_BASE as string | undefined) || ''
    const response = await fetch(`${base}/api/email-link/verify`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    })
    const result = await response.json().catch(() => ({}))
    if (!response.ok) {
      throw new Error(verificationErrorMessage(result.code, result.error || result.message))
    }
    if (result?.user?.email) {
      changeKind.value = 'email-change'
      changedEmail.value = String(result.user.email)
      nextPath.value = '/account/profile#security'
    }
    await refresh()
    state.value = 'success'
  } catch (e) {
    state.value = 'error'
    error.value = e instanceof Error ? e.message : '验证失败，请稍后重试。'
  }
})
</script>
