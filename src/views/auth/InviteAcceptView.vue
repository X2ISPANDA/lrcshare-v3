<template>
  <div class="max-w-lg mx-auto px-4 py-10 md:py-14">
    <div class="bg-white rounded-2xl shadow-sm p-6 md:p-8">
      <div v-if="checking" class="py-16 text-center text-gray-500">
        <div class="inline-block w-8 h-8 border-3 border-pink-200 border-t-pink-600 rounded-full animate-spin"></div>
        <p class="mt-4 text-sm">正在检查邀请链接…</p>
      </div>

      <div v-else-if="invalidToken" class="text-center py-10">
        <h1 class="text-2xl font-bold mb-3">邀请链接不可用</h1>
        <p class="text-sm text-gray-500 leading-7 mb-6">{{ invalidToken }}</p>
        <RouterLink to="/" class="inline-flex px-5 py-2.5 rounded-lg bg-pink-600 text-white font-medium">
          返回首页
        </RouterLink>
      </div>

      <template v-else>
        <div class="flex items-center gap-4 mb-6">
          <img
            v-if="invite?.avatar"
            :src="invite.avatar"
            :alt="form.name || '贡献者头像'"
            class="w-14 h-14 rounded-full object-cover bg-pink-50"
          />
          <div>
            <h1 class="text-2xl font-bold">激活贡献者账号</h1>
            <p class="text-sm text-gray-500 mt-1">
              {{ invite?.name ? `你好，${invite.name}。` : '你好。' }}
              {{ emailLocked ? '请设置登录密码完成激活。' : '请填写真实邮箱并设置登录密码。' }}
            </p>
          </div>
        </div>

        <div v-if="activated" class="rounded-xl border border-green-200 bg-green-50 p-5 text-center">
          <p class="text-green-800 font-semibold">账号已激活</p>
          <p class="text-sm text-green-700 mt-2 leading-6">
            {{ autoLoginError || '正在自动登录并进入个人资料页…' }}
          </p>
          <RouterLink to="/login" class="inline-flex mt-4 px-5 py-2.5 rounded-lg bg-pink-600 text-white font-medium">
            前往登录
          </RouterLink>
        </div>

        <form v-else class="space-y-4" novalidate @submit.prevent="onActivate">
          <div>
            <label class="block text-sm font-medium mb-1">昵称 / 用户名</label>
            <input
              v-model="form.name"
              type="text"
              required
              maxlength="20"
              autocomplete="nickname"
              class="w-full px-3 py-2 border rounded-lg"
              :class="{ 'border-red-400': nameError }"
              placeholder="公开展示的贡献者名称"
              @blur="validateName"
              @input="nameError = ''"
            />
            <p class="text-xs text-gray-400 mt-1">{{ NICKNAME_HINT }}</p>
            <p v-if="nameError" class="text-xs text-red-600 mt-1">{{ nameError }}</p>
          </div>

          <div>
            <label class="block text-sm font-medium mb-1">真实邮箱</label>
            <input
              v-model="form.email"
              type="email"
              required
              maxlength="254"
              autocomplete="email"
              inputmode="email"
              :readonly="emailLocked"
              class="w-full px-3 py-2 border rounded-lg"
              :class="{ 'bg-gray-50 text-gray-500': emailLocked }"
              placeholder="用于接收验证码、登录和密码找回"
            />
            <p class="text-xs text-gray-400 mt-1">
              {{ emailLocked ? '该邮箱已随邀请邮件确认，无需再次验证。' : '未完成邮箱验证前，邀请账号不能激活或登录。' }}
            </p>
          </div>

          <div v-if="!emailLocked">
            <label class="block text-sm font-medium mb-1">邮箱验证码</label>
            <div class="flex gap-2">
              <input
                v-model="form.code"
                type="text"
                required
                inputmode="numeric"
                autocomplete="one-time-code"
                maxlength="6"
                class="flex-1 min-w-0 px-3 py-2 border rounded-lg tracking-[0.35em] font-mono"
                placeholder="6 位验证码"
              />
              <button
                type="button"
                :disabled="sendingCode || countdown > 0"
                class="shrink-0 px-4 py-2 rounded-lg border border-pink-200 text-pink-700 text-sm font-medium disabled:opacity-50 hover:bg-pink-50"
                @click="onSendCode"
              >
                {{ codeButtonText }}
              </button>
            </div>
          </div>

          <div>
            <label class="block text-sm font-medium mb-1">设置密码</label>
            <PasswordInput v-model="form.password" :minlength="8" show-strength placeholder="至少 8 位，含字母和数字" />
          </div>

          <div>
            <label class="block text-sm font-medium mb-1">确认密码</label>
            <PasswordInput v-model="confirmPassword" :minlength="8" placeholder="再次输入密码" />
          </div>

          <p v-if="error" class="text-sm text-red-600 leading-6">{{ error }}</p>

          <button
            type="submit"
            :disabled="activating || sendingCode"
            class="w-full py-2.5 rounded-lg bg-pink-600 text-white font-medium disabled:opacity-60"
          >
            {{ activating ? '正在激活…' : (emailLocked ? '设置密码并激活账号' : '验证邮箱并激活账号') }}
          </button>

          <p class="text-xs text-gray-400 leading-6 text-center">
            邀请链接 30 天内有效，成功激活后立即失效；如链接过期，请联系站长重新生成。
          </p>
        </form>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  activateInvite,
  inspectInvite,
  sendInviteEmailCode,
  UserApiError,
  type InviteInspectData,
} from '@/lib/userApi'
import { authClient, authErrorMessage } from '@/lib/authClient'
import { useUserAuth } from '@/composables/useUserAuth'
import PasswordInput from '@/components/auth/PasswordInput.vue'
import { newPasswordError } from '@/lib/passwordPolicy'
import { nicknameError, NICKNAME_HINT } from '@/lib/nicknamePolicy'

const route = useRoute()
const router = useRouter()
const { refresh } = useUserAuth()

const checking = ref(true)
const invalidToken = ref('')
const invite = ref<InviteInspectData | null>(null)
const emailLocked = computed(() => !!invite.value && invite.value.emailVerificationRequired === false)
const error = ref('')
const nameError = ref('')
const sendingCode = ref(false)
const activating = ref(false)
const countdown = ref(0)
const activated = ref(false)
const autoLoginError = ref('')
const confirmPassword = ref('')
let countdownTimer: ReturnType<typeof setInterval> | null = null

const form = reactive({
  token: '',
  name: '',
  email: '',
  code: '',
  password: '',
})

const codeButtonText = computed(() => {
  if (sendingCode.value) return '发送中…'
  if (countdown.value > 0) return `${countdown.value}s 后重发`
  return form.code ? '重新发送验证码' : '发送验证码'
})

function clearCountdown() {
  if (countdownTimer) {
    clearInterval(countdownTimer)
    countdownTimer = null
  }
}

function startCountdown(seconds: number) {
  clearCountdown()
  countdown.value = Math.max(0, seconds)
  countdownTimer = setInterval(() => {
    countdown.value -= 1
    if (countdown.value <= 0) clearCountdown()
  }, 1000)
}

function normalizeToken(value: unknown) {
  return Array.isArray(value) ? String(value[0] || '') : String(value || '')
}

function isEmailValid(value: string) {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
}

async function onSendCode() {
  if (emailLocked.value) return
  error.value = ''
  const email = form.email.trim().toLowerCase()
  if (!isEmailValid(email)) {
    error.value = '请先填写有效的邮箱地址'
    return
  }
  sendingCode.value = true
  try {
    const result = await sendInviteEmailCode(form.token, email)
    form.email = email
    startCountdown(result.data.resendAfterSeconds || 60)
  } catch (e) {
    error.value = e instanceof UserApiError ? e.message : '验证码发送失败，请稍后重试'
    if (e instanceof UserApiError && e.code === 'EMAIL_CODE_RATE_LIMITED') startCountdown(60)
  } finally {
    sendingCode.value = false
  }
}

function validateName() {
  nameError.value = nicknameError(form.name)
}

function validateForm() {
  const namePolicyError = nicknameError(form.name)
  if (namePolicyError) return namePolicyError
  if (!isEmailValid(form.email)) return '请填写有效的邮箱地址'
  if (!emailLocked.value && !/^\d{6}$/.test(form.code.trim())) return '请输入 6 位邮箱验证码'
  const policyError = newPasswordError(form.password)
  if (policyError) return policyError
  if (form.password !== confirmPassword.value) return '两次输入的密码不一致'
  return ''
}

async function onActivate() {
  error.value = ''
  const validationError = validateForm()
  if (validationError) {
    error.value = validationError
    return
  }

  activating.value = true
  try {
    const email = form.email.trim().toLowerCase()
    await activateInvite({
      token: form.token,
      name: form.name.trim(),
      email,
      code: form.code.trim(),
      password: form.password,
    })
    activated.value = true
    try {
      const signIn = await authClient.signIn.email({ email, password: form.password })
      if (signIn.error) throw signIn.error
      await refresh()
      await router.replace('/account/profile?invited=1')
    } catch (e) {
      autoLoginError.value = `激活成功，但自动登录失败：${authErrorMessage(e, '请使用刚设置的邮箱和密码手动登录。')}`
    }
  } catch (e) {
    if (e instanceof UserApiError && e.code === 'NICKNAME_TAKEN') {
      nameError.value = e.message
    } else {
      error.value = e instanceof UserApiError ? e.message : '激活失败，请检查邀请信息和验证码'
    }
  } finally {
    activating.value = false
  }
}

onMounted(async () => {
  form.token = normalizeToken(route.query.token)
  if (!form.token) {
    checking.value = false
    invalidToken.value = '链接缺少邀请令牌。请联系站长重新生成完整邀请链接。'
    return
  }
  try {
    const result = await inspectInvite(form.token)
    invite.value = result.data
    form.name = result.data.name || ''
    form.email = result.data.email || ''
  } catch (e) {
    invalidToken.value = e instanceof UserApiError ? e.message : '邀请链接检查失败，请稍后重试。'
  } finally {
    checking.value = false
  }
})

onBeforeUnmount(clearCountdown)
</script>

<style scoped>
.border-3 {
  border-width: 3px;
}
</style>
