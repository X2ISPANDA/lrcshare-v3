<template>
  <div class="max-w-md mx-auto px-4 py-12">
    <div class="bg-white rounded-2xl shadow-sm p-7">
      <h1 class="text-2xl font-bold mb-2">登录 LrcShare</h1>
      <p class="text-sm text-gray-500 mb-6">
        {{ route.query.reset === '1' ? '密码已更新，请使用新密码登录。' : mode === 'twoFactor' ? '请完成两步验证。' : '登录你的 LrcShare 账号。' }}
      </p>

      <form v-if="mode === 'password'" class="space-y-4" @submit.prevent="onSubmit">
        <div>
          <label class="block text-sm font-medium mb-1">邮箱</label>
          <input v-model="email" type="email" required autocomplete="email" class="w-full px-3 py-2 border rounded-lg" />
        </div>
        <div>
          <div class="flex justify-between text-sm mb-1">
            <label class="font-medium">密码</label>
            <RouterLink to="/forgot-password" class="text-pink-600">忘记密码？</RouterLink>
          </div>
          <PasswordInput v-model="password" autocomplete="current-password" />
        </div>
        <p v-if="error" class="text-sm text-red-600">{{ error }}</p>
        <button :disabled="loading" class="w-full py-2.5 rounded-lg bg-pink-600 text-white font-medium disabled:opacity-60">
          {{ loading ? '登录中…' : '登录' }}
        </button>
      </form>

      <div v-if="mode === 'password'" class="mt-5 rounded-xl border border-pink-100 bg-pink-50 px-4 py-3 text-sm leading-6 text-gray-600">
        <p class="mb-1 font-medium text-pink-700">历史贡献者？</p>
        <p>
          如果您是历史贡献者且曾在本站留下邮箱，请查收收件箱（含垃圾箱）中的 LrcShare 激活邮件，点击邮件中的链接设置密码即可激活账号。
          未留下邮箱或找不到激活邮件，请邮件联系站长
          <a href="mailto:lrcshare@qq.com" class="font-medium text-pink-600 hover:underline">lrcshare@qq.com</a>
          获取激活链接。
        </p>
      </div>

      <form v-else class="space-y-4" @submit.prevent="onVerifyTwoFactor">
        <div class="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-600">
          账号 <span class="font-medium text-gray-800">{{ email }}</span> 已开启两步验证。
        </div>

        <div class="flex gap-2 rounded-lg bg-gray-100 p-1 text-sm">
          <button
            type="button"
            class="flex-1 rounded-md px-3 py-1.5 transition"
            :class="twoFactorMethod === 'totp' ? 'bg-white font-medium text-pink-600 shadow-sm' : 'text-gray-500'"
            @click="switchTwoFactorMethod('totp')"
          >
            认证器动态码
          </button>
          <button
            type="button"
            class="flex-1 rounded-md px-3 py-1.5 transition"
            :class="twoFactorMethod === 'backup' ? 'bg-white font-medium text-pink-600 shadow-sm' : 'text-gray-500'"
            @click="switchTwoFactorMethod('backup')"
          >
            备用恢复码
          </button>
        </div>

        <div v-if="twoFactorMethod === 'totp'">
          <label class="block text-sm font-medium mb-1">6 位动态码</label>
          <input
            v-model="totpCode"
            type="text"
            inputmode="numeric"
            maxlength="6"
            required
            autocomplete="one-time-code"
            placeholder="输入认证器 App 显示的数字"
            class="w-full px-3 py-2 border rounded-lg tracking-[0.3em]"
            @input="normalizeTotpCode"
          />
        </div>

        <div v-else>
          <label class="block text-sm font-medium mb-1">备用恢复码</label>
          <input
            v-model="backupCode"
            type="text"
            required
            autocomplete="one-time-code"
            placeholder="例如 ABCDE-12345"
            class="w-full px-3 py-2 border rounded-lg"
          />
          <p class="mt-1 text-xs text-gray-400">使用一个备用码登录后，该码会立即失效。</p>
        </div>

        <label class="flex items-start gap-2 text-sm text-gray-600">
          <input v-model="trustDevice" type="checkbox" class="mt-0.5" />
          <span>信任此设备 30 天；仅在本人私人设备上勾选。</span>
        </label>

        <p v-if="error" class="text-sm text-red-600">{{ error }}</p>
        <button :disabled="loading || !canSubmitTwoFactor" class="w-full py-2.5 rounded-lg bg-pink-600 text-white font-medium disabled:opacity-60">
          {{ loading ? '验证中…' : '验证并登录' }}
        </button>
        <button type="button" :disabled="loading" class="w-full py-2 text-sm text-gray-500 hover:text-gray-700 disabled:opacity-60" @click="backToPassword">
          返回邮箱密码登录
        </button>
      </form>

      <p v-if="mode === 'password'" class="text-sm text-gray-500 mt-5 text-center">
        还没有账号？<RouterLink :to="registerLink" class="text-pink-600 font-medium">注册</RouterLink>
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { authClient, authErrorMessage } from '@/lib/authClient'
import { useUserAuth } from '@/composables/useUserAuth'
import { safeRedirect } from '@/lib/redirect'
import PasswordInput from '@/components/auth/PasswordInput.vue'

interface SignInTwoFactorData {
  twoFactorRedirect?: boolean
  twoFactorMethods?: string[]
}

const route = useRoute()
const router = useRouter()
const { refresh } = useUserAuth()
const email = ref('')
const password = ref('')
const loading = ref(false)
const error = ref('')
const redirect = computed(() => safeRedirect(route.query.redirect))
const registerLink = computed(() => `/register?redirect=${encodeURIComponent(redirect.value)}`)

const mode = ref<'password' | 'twoFactor'>('password')
const twoFactorMethod = ref<'totp' | 'backup'>('totp')
const totpCode = ref('')
const backupCode = ref('')
const trustDevice = ref(false)

const canSubmitTwoFactor = computed(() => {
  if (twoFactorMethod.value === 'totp') return /^\d{6}$/.test(totpCode.value)
  return backupCode.value.trim().length > 0
})

const TWO_FACTOR_ERROR_MAP: Record<string, string> = {
  INVALID_CODE: '动态码不正确，请确认认证器时间后重试。',
  INVALID_BACKUP_CODE: '备用码无效或已经使用过。',
  INVALID_TWO_FACTOR_COOKIE: '二次验证状态已过期，请重新输入邮箱和密码登录。',
  TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE: '尝试次数过多，请稍后再试。',
  ACCOUNT_TEMPORARILY_LOCKED: '验证失败次数过多，账号已临时锁定，请稍后再试。',
}

function loginErrorMessage(e: unknown, fallback: string) {
  const code = (e as { code?: string } | null)?.code
  if (code && TWO_FACTOR_ERROR_MAP[code]) return TWO_FACTOR_ERROR_MAP[code]
  return authErrorMessage(e, fallback)
}

function normalizeTotpCode(event: Event) {
  const target = event.target as HTMLInputElement | null
  totpCode.value = (target?.value || '').replace(/\D/g, '').slice(0, 6)
}

function switchTwoFactorMethod(method: 'totp' | 'backup') {
  twoFactorMethod.value = method
  error.value = ''
}

function backToPassword() {
  mode.value = 'password'
  twoFactorMethod.value = 'totp'
  totpCode.value = ''
  backupCode.value = ''
  trustDevice.value = false
  error.value = ''
}

async function finishLogin() {
  await refresh()
  await router.replace(redirect.value)
}

async function onSubmit() {
  error.value = ''
  loading.value = true
  try {
    const result = await authClient.signIn.email({ email: email.value.trim(), password: password.value })
    if (result.error) throw result.error

    const data = result.data as SignInTwoFactorData | undefined
    if (data?.twoFactorRedirect) {
      mode.value = 'twoFactor'
      twoFactorMethod.value = 'totp'
      totpCode.value = ''
      backupCode.value = ''
      error.value = ''
      return
    }

    await finishLogin()
  } catch (e) {
    error.value = loginErrorMessage(e, '登录失败，请检查邮箱和密码')
  } finally {
    loading.value = false
  }
}

async function onVerifyTwoFactor() {
  if (loading.value || !canSubmitTwoFactor.value) return
  error.value = ''
  loading.value = true
  try {
    const result = twoFactorMethod.value === 'totp'
      ? await authClient.twoFactor.verifyTotp({ code: totpCode.value, trustDevice: trustDevice.value })
      : await authClient.twoFactor.verifyBackupCode({ code: backupCode.value.trim(), trustDevice: trustDevice.value })
    if (result.error) throw result.error
    await finishLogin()
  } catch (e) {
    error.value = loginErrorMessage(e, '两步验证失败，请稍后重试')
  } finally {
    loading.value = false
  }
}
</script>
