<template>
  <div class="max-w-md mx-auto px-4 py-12">
    <div class="bg-white rounded-2xl shadow-sm p-7">
      <template v-if="registered">
        <h1 class="text-2xl font-bold mb-3">请验证邮箱</h1>
        <p class="text-gray-600 leading-7">验证邮件已发送至 <b>{{ email }}</b>。请打开邮件中的链接完成邮箱验证，之后可在用户中心管理账号内容。</p>
        <button :disabled="resending" class="mt-5 w-full py-2.5 rounded-lg border border-pink-300 text-pink-700 disabled:opacity-60" @click="resend">
          {{ resending ? '发送中…' : '重新发送验证邮件' }}
        </button>
        <p v-if="message" class="text-sm text-green-600 mt-3">{{ message }}</p>
        <p v-if="error" class="text-sm text-red-600 mt-3">{{ error }}</p>
        <RouterLink :to="loginLink" class="block text-center mt-5 text-pink-600">前往登录</RouterLink>
      </template>
      <template v-else>
        <h1 class="text-2xl font-bold mb-2">注册账号</h1>
        <p class="text-sm text-gray-500 mb-6">创建你的 LrcShare 账号，注册后需验证邮箱。</p>
        <form class="space-y-4" @submit.prevent="onSubmit">
          <div>
            <label class="block text-sm font-medium mb-1">昵称</label>
            <input v-model="name" required maxlength="50" autocomplete="nickname" class="w-full px-3 py-2 border rounded-lg" />
          </div>
          <div>
            <label class="block text-sm font-medium mb-1">邮箱</label>
            <input v-model="email" type="email" required autocomplete="email" class="w-full px-3 py-2 border rounded-lg" />
          </div>
          <div>
            <label class="block text-sm font-medium mb-1">密码（至少 8 位）</label>
            <input v-model="password" type="password" required minlength="8" maxlength="128" autocomplete="new-password" class="w-full px-3 py-2 border rounded-lg" />
          </div>
          <p v-if="error" class="text-sm text-red-600">{{ error }}</p>
          <button :disabled="loading" class="w-full py-2.5 rounded-lg bg-pink-600 text-white font-medium disabled:opacity-60">
            {{ loading ? '注册中…' : '注册' }}
          </button>
        </form>
        <p class="text-sm text-gray-500 mt-5 text-center">
          已有账号？<RouterLink :to="loginLink" class="text-pink-600 font-medium">登录</RouterLink>
        </p>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { authClient, authErrorMessage } from '@/lib/authClient'
import { safeRedirect } from '@/lib/redirect'

const route = useRoute()
const name = ref('')
const email = ref('')
const password = ref('')
const loading = ref(false)
const resending = ref(false)
const registered = ref(false)
const error = ref('')
const message = ref('')
const redirect = computed(() => safeRedirect(route.query.redirect))
const loginLink = computed(() => `/login?redirect=${encodeURIComponent(redirect.value)}`)

async function onSubmit() {
  error.value = ''
  loading.value = true
  try {
    const result = await authClient.signUp.email({
      name: name.value.trim(),
      email: email.value.trim(),
      password: password.value,
      callbackURL: `${window.location.origin}${redirect.value}`,
    })
    if (result.error) throw result.error
    registered.value = true
  } catch (e) {
    error.value = authErrorMessage(e, '注册失败，请稍后重试')
  } finally {
    loading.value = false
  }
}

async function resend() {
  error.value = ''
  message.value = ''
  resending.value = true
  try {
    const result = await authClient.sendVerificationEmail({
      email: email.value.trim(),
      callbackURL: `${window.location.origin}${redirect.value}`,
    })
    if (result.error) throw result.error
    message.value = '验证邮件已重新发送，请查收。'
  } catch (e) {
    error.value = authErrorMessage(e, '发送失败，请稍后再试')
  } finally {
    resending.value = false
  }
}
</script>
