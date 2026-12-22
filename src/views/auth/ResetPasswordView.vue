<template>
  <div class="max-w-md mx-auto px-4 py-12">
    <div class="bg-white rounded-2xl shadow-sm p-7">
      <h1 class="text-2xl font-bold mb-6">设置新密码</h1>
      <form v-if="!done" class="space-y-4" @submit.prevent="onSubmit">
        <input v-model="password" type="password" required minlength="8" maxlength="128" autocomplete="new-password" placeholder="新密码（至少 8 位）" class="w-full px-3 py-2 border rounded-lg" />
        <input v-model="confirm" type="password" required minlength="8" maxlength="128" autocomplete="new-password" placeholder="再次输入新密码" class="w-full px-3 py-2 border rounded-lg" />
        <p v-if="error" class="text-sm text-red-600">{{ error }}</p>
        <button :disabled="loading || !canSubmit" class="w-full py-2.5 rounded-lg bg-pink-600 text-white font-medium disabled:opacity-60">
          {{ loading ? '保存中…' : '保存新密码' }}
        </button>
      </form>
      <div v-else>
        <p class="text-green-600 mb-5">密码已更新，请使用新密码登录。</p>
        <RouterLink :to="loginLink" class="block text-center py-2.5 rounded-lg bg-pink-600 text-white">前往登录</RouterLink>
      </div>
      <p v-if="!token && !code" class="text-sm text-red-600">重置链接缺少有效票据，请重新申请找回密码。</p>
      <RouterLink v-if="!done" to="/forgot-password" class="block text-center mt-5 text-sm text-pink-600">重新申请重置邮件</RouterLink>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { authClient, authErrorMessage } from '@/lib/authClient'
import { useUserAuth } from '@/composables/useUserAuth'
import { userFetch } from '@/lib/userApi'

const route = useRoute()
const { logout } = useUserAuth()
const token = ref(typeof route.query.token === 'string' ? route.query.token : '')
const code = computed(() => typeof route.params.code === 'string' ? route.params.code : '')
const loginLink = computed(() => {
  const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : ''
  const query = new URLSearchParams({ reset: '1' })
  if (redirect.startsWith('/') && !redirect.startsWith('//') && !redirect.includes('\\')) query.set('redirect', redirect)
  return `/login?${query.toString()}`
})
const canSubmit = computed(() => Boolean(token.value || code.value) && !route.query.error)
const password = ref('')
const confirm = ref('')
const loading = ref(false)
const done = ref(false)
const error = ref(
  route.query.error
    ? '重置链接无效或已过期，请重新申请。'
    : '',
)

function resetErrorMessage(e: unknown) {
  const code = (e as { code?: string } | null)?.code
  if (code === 'INVALID_TOKEN') return '重置链接无效、已使用或已过期，请重新申请。'
  if (code === 'TOKEN_EXPIRED') return '重置链接已过期，请重新申请。'
  if (code === 'PASSWORD_TOO_SHORT') return '密码至少需要 8 位。'
  if (code === 'PASSWORD_TOO_LONG') return '密码不能超过 128 位。'
  return authErrorMessage(e, '重置链接无效或已过期')
}

async function onSubmit() {
  error.value = ''
  if (!canSubmit.value) {
    error.value = '重置链接缺少有效票据，请重新申请找回密码。'
    return
  }
  if (password.value.length < 8 || password.value.length > 128) {
    error.value = '密码长度需为 8–128 位。'
    return
  }
  if (password.value !== confirm.value) {
    error.value = '两次输入的密码不一致。'
    return
  }

  loading.value = true
  try {
    if (code.value) {
      await userFetch('/api/auth/reset-password-short', {
        method: 'POST',
        body: JSON.stringify({ code: code.value, newPassword: password.value }),
      })
    } else {
      const result = await authClient.resetPassword({ newPassword: password.value, token: token.value })
      if (result.error) throw result.error
    }
    // 服务端已删除全部会话；同步清空前端缓存，避免继续显示旧账号状态。
    await logout().catch(() => {})
    done.value = true
  } catch (e) {
    error.value = resetErrorMessage(e)
  } finally {
    loading.value = false
  }
}
</script>
