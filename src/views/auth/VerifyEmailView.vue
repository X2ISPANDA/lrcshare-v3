<template>
  <div class="max-w-md mx-auto px-4 py-16 text-center">
    <div class="bg-white rounded-2xl shadow-sm p-8">
      <h1 class="text-2xl font-bold mb-4">邮箱验证</h1>

      <!-- 无 token 且未登录：引导先登录 -->
      <template v-if="state === 'need-login'">
        <p class="text-gray-600 mb-5">请先登录，再完成邮箱验证。</p>
        <RouterLink :to="loginLink" class="inline-block px-5 py-2.5 rounded-lg bg-pink-600 text-white">前往登录</RouterLink>
      </template>

      <!-- 无 token、已登录但未验证：账号中心守卫的统一验证引导落地页 -->
      <template v-else-if="state === 'pending'">
        <p class="text-gray-600 leading-7 mb-2">
          你的账号尚未完成邮箱验证，注册还未完成。验证邮件已发送至
          <span class="font-medium text-gray-800">{{ pendingEmail }}</span>
          ，请打开邮件点击验证链接。
        </p>
        <p class="text-sm text-gray-400 leading-6 mb-5">
          验证链接 24 小时内有效；完成验证后才能进入用户中心和投稿。若邮箱地址填写有误，请使用正确邮箱重新注册。
        </p>
        <button
          type="button"
          class="w-full py-2.5 rounded-lg border border-pink-300 text-pink-700 font-medium hover:bg-pink-50 disabled:opacity-60"
          :disabled="resending"
          @click="resend"
        >
          {{ resending ? '发送中…' : '重新发送验证邮件' }}
        </button>
        <p v-if="feedback" class="text-sm mt-3" :class="feedbackOk ? 'text-green-600' : 'text-red-600'">{{ feedback }}</p>
        <button
          type="button"
          class="mt-4 w-full py-2.5 rounded-lg bg-pink-600 text-white font-medium hover:bg-pink-700 disabled:opacity-60"
          :disabled="checking"
          @click="checkVerified"
        >
          {{ checking ? '检查中…' : '我已完成验证' }}
        </button>
        <p class="text-sm text-gray-500 mt-5">
          邮箱填错了？
          <RouterLink to="/register" class="text-pink-600 font-medium hover:underline">使用正确邮箱重新注册</RouterLink>
        </p>
      </template>

      <!-- 带 token 的验证回调：原有验证流程保持不变 -->
      <template v-else>
        <p v-if="state === 'loading'" class="text-gray-500">正在验证，请稍候…</p>
        <p v-else-if="state === 'success'" class="text-green-600 mb-5">邮箱验证成功。</p>
        <p v-else class="text-red-600 mb-5">{{ error || '验证链接无效或已过期。' }}</p>
        <RouterLink :to="nextPath" class="inline-block px-5 py-2.5 rounded-lg bg-pink-600 text-white">
          {{ state === 'success' ? '进入用户中心' : '返回登录' }}
        </RouterLink>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { authClient, authErrorMessage } from '@/lib/authClient'
import { useUserAuth } from '@/composables/useUserAuth'
import { resendVerification } from '@/lib/userApi'
import { safeRedirect } from '@/lib/redirect'

const route = useRoute()
const router = useRouter()
const { user, init, refresh } = useUserAuth()
const state = ref<'loading' | 'success' | 'error' | 'pending' | 'need-login'>('loading')
const error = ref('')
const resending = ref(false)
const checking = ref(false)
const pendingEmail = ref('')
const feedback = ref('')
const feedbackOk = ref(false)

// 验证完成后的返回目标；避免把 /verify-email、/v、/r 等验证类路径作为回跳目标形成循环。
const nextPath = computed(() => {
  const target = safeRedirect(route.query.callbackURL || route.query.redirect)
  if (target.startsWith('/verify-email') || target.startsWith('/v/') || target.startsWith('/r/')) {
    return '/account/submissions'
  }
  return target
})
const loginLink = computed(() => ({ name: 'login' as const, query: { redirect: nextPath.value } }))

onMounted(async () => {
  const token = typeof route.query.token === 'string' ? route.query.token : ''
  if (token) {
    try {
      const result = await authClient.verifyEmail({ query: { token } })
      if (result.error) throw result.error
      await refresh()
      state.value = 'success'
    } catch (e) {
      state.value = 'error'
      error.value = authErrorMessage(e, '验证失败，链接可能已过期')
    }
    return
  }

  // 无 token：作为未验证账号的统一验证引导页（守卫把未验证的 /account/** 重定向到这里）。
  await init()
  if (!user.value) {
    state.value = 'need-login'
    return
  }
  if (user.value.emailVerified) {
    await router.replace(nextPath.value)
    return
  }
  pendingEmail.value = user.value.email
  state.value = 'pending'
})

async function resend() {
  if (!user.value?.email || resending.value) return
  resending.value = true
  feedback.value = ''
  try {
    await resendVerification(user.value.email)
    feedbackOk.value = true
    feedback.value = '验证邮件已重新发送，请在 24 小时内完成验证。'
  } catch (e) {
    feedbackOk.value = false
    feedback.value = authErrorMessage(e, '发送失败，请稍后重试')
  } finally {
    resending.value = false
  }
}

async function checkVerified() {
  if (checking.value) return
  checking.value = true
  feedback.value = ''
  try {
    await refresh()
    if (user.value?.emailVerified) {
      await router.replace(nextPath.value)
      return
    }
    feedbackOk.value = false
    feedback.value = '仍未检测到验证状态。请确认已点击邮件中的验证链接，或重新发送验证邮件。'
  } finally {
    checking.value = false
  }
}
</script>
