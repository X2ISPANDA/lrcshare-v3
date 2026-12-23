<template>
  <div class="max-w-md mx-auto px-4 py-12">
    <div class="bg-white rounded-2xl shadow-sm p-7">
      <h1 class="text-2xl font-bold mb-2">找回密码</h1>
      <p class="text-sm text-gray-500 mb-6">如果该邮箱已注册，你会收到重置密码邮件。为防止滥用，重复发送需要等待一段时间。</p>
      <form class="space-y-4" @submit.prevent="onSubmit">
        <input v-model="email" type="email" required autocomplete="email" placeholder="注册邮箱" class="w-full px-3 py-2 border rounded-lg" />
        <p v-if="error" class="text-sm text-red-600">{{ error }}</p>
        <p v-if="message" class="text-sm text-green-600">{{ message }}</p>
        <button :disabled="loading" class="w-full py-2.5 rounded-lg bg-pink-600 text-white font-medium disabled:opacity-60">
          {{ loading ? '提交中…' : '发送重置邮件' }}
        </button>
      </form>
      <RouterLink to="/login" class="block text-center mt-5 text-pink-600">返回登录</RouterLink>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { authClient, authErrorMessage } from '@/lib/authClient'

const email = ref('')
const loading = ref(false)
const error = ref('')
const message = ref('')

async function onSubmit() {
  loading.value = true
  error.value = ''
  message.value = ''
  try {
    const result = await authClient.requestPasswordReset({
      email: email.value.trim(),
      redirectTo: `${window.location.origin}/reset-password`,
    })
    if (result.error) throw result.error
    message.value = '请求已受理，请检查邮箱中的重置链接。'
  } catch (e) {
    error.value = authErrorMessage(e, '发送失败，请稍后重试')
  } finally {
    loading.value = false
  }
}
</script>
