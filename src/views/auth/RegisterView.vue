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
        <form class="space-y-4" novalidate @submit.prevent="onSubmit">
          <div>
            <label class="block text-sm font-medium mb-1">昵称</label>
            <input
              v-model="name"
              required
              maxlength="20"
              autocomplete="nickname"
              class="w-full px-3 py-2 border rounded-lg"
              :class="{ 'border-red-400': nameError }"
              @blur="validateName"
              @input="nameError = ''"
            />
            <p class="text-xs text-gray-400 mt-1">{{ NICKNAME_HINT }}</p>
            <p v-if="nameError" class="text-xs text-red-600 mt-1">{{ nameError }}</p>
          </div>
          <div>
            <label class="block text-sm font-medium mb-1">邮箱</label>
            <input
              v-model="email"
              type="email"
              required
              maxlength="254"
              autocomplete="email"
              class="w-full px-3 py-2 border rounded-lg"
              :class="{ 'border-red-400': emailError }"
              @blur="validateEmail"
              @input="emailError = ''"
            />
            <p v-if="emailError" class="text-xs text-red-600 mt-1">{{ emailError }}</p>
            <p class="text-xs text-gray-400 mt-1">推荐使用 QQ 邮箱注册：数字 QQ 邮箱可自动匹配你的 QQ 头像，无需上传。</p>
          </div>
          <div>
            <label class="block text-sm font-medium mb-1">密码（至少 8 位，含字母和数字）</label>
            <PasswordInput v-model="password" :minlength="8" show-strength placeholder="至少 8 位，需同时包含字母和数字" />
          </div>
          <div>
            <label class="block text-sm font-medium mb-1">确认密码</label>
            <PasswordInput v-model="confirmPassword" :minlength="8" placeholder="再次输入密码" />
          </div>
          <div>
            <div ref="turnstileEl"></div>
            <p v-if="turnstileState === 'loading'" class="text-xs text-gray-400 mt-1">人机验证加载中…</p>
            <div v-if="turnstileState === 'failed'" class="mt-1 flex items-center gap-2 text-sm text-red-600">
              <span>{{ turnstileFailMessage }}</span>
              <button type="button" class="shrink-0 text-pink-600 font-medium hover:underline" @click="retryTurnstile">重试</button>
            </div>
          </div>
          <p v-if="error" class="text-sm text-red-600">{{ error }}</p>
          <button :disabled="loading" class="w-full py-2.5 rounded-lg bg-pink-600 text-white font-medium disabled:opacity-60">
            {{ loading ? '注册中…' : '注册' }}
          </button>
        </form>
        <div class="mt-5 rounded-xl border border-pink-100 bg-pink-50 px-4 py-3 text-sm leading-6 text-gray-600">
          <p class="mb-1 font-medium text-pink-700">历史贡献者？</p>
          <p>
            如果您是历史贡献者且曾在本站留下邮箱，请查收收件箱（含垃圾箱）中的 LrcShare 激活邮件，点击邮件中的链接设置密码即可激活账号。
            未留下邮箱或找不到激活邮件，请邮件联系站长
            <a href="mailto:lrcshare@qq.com" class="font-medium text-pink-600 hover:underline">lrcshare@qq.com</a>
            获取激活链接。
          </p>
        </div>
        <p class="text-sm text-gray-500 mt-5 text-center">
          已有账号？<RouterLink :to="loginLink" class="text-pink-600 font-medium">登录</RouterLink>
        </p>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { authClient, authErrorMessage } from '@/lib/authClient'
import { safeRedirect } from '@/lib/redirect'
import PasswordInput from '@/components/auth/PasswordInput.vue'
import { newPasswordError } from '@/lib/passwordPolicy'
import { nicknameError, NICKNAME_HINT } from '@/lib/nicknamePolicy'

interface TurnstileApi {
  render: (container: HTMLElement, params: {
    sitekey: string
    callback?: (token: string) => void
    'error-callback'?: () => void
    'expired-callback'?: () => void
    'timeout-callback'?: () => void
  }) => string
  reset: (widgetId?: string) => void
  remove: (widgetId?: string) => void
}
declare global {
  interface Window { turnstile?: TurnstileApi }
}

const TURNSTILE_SITE_KEY = (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) || ''
const TURNSTILE_SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
const TURNSTILE_LOAD_TIMEOUT_MS = 15000

const route = useRoute()
const name = ref('')
const email = ref('')
const password = ref('')
const confirmPassword = ref('')
const loading = ref(false)
const resending = ref(false)
const registered = ref(false)
const error = ref('')
const message = ref('')
const nameError = ref('')
const emailError = ref('')
const redirect = computed(() => safeRedirect(route.query.redirect))
const loginLink = computed(() => `/login?redirect=${encodeURIComponent(redirect.value)}`)

// ============ Turnstile 人机验证（严格模式：未通过不得注册，不做降级放行） ============
const turnstileEl = ref<HTMLElement | null>(null)
const turnstileToken = ref('')
const turnstileState = ref<'loading' | 'ready' | 'failed'>('loading')
const turnstileFailMessage = ref('人机验证加载失败，请重试。')
let widgetId: string | null = null
let loadTimer: ReturnType<typeof setTimeout> | null = null

function clearLoadTimer() {
  if (loadTimer) {
    clearTimeout(loadTimer)
    loadTimer = null
  }
}

function renderTurnstile() {
  if (!turnstileEl.value || !window.turnstile) return
  widgetId = window.turnstile.render(turnstileEl.value, {
    sitekey: TURNSTILE_SITE_KEY,
    callback: (token) => {
      turnstileToken.value = token
      turnstileState.value = 'ready'
    },
    'error-callback': () => {
      turnstileToken.value = ''
      turnstileState.value = 'failed'
      turnstileFailMessage.value = '人机验证未通过，请重试。'
    },
    'expired-callback': () => {
      turnstileToken.value = ''
      turnstileState.value = 'loading'
      if (widgetId) window.turnstile?.reset(widgetId)
    },
    'timeout-callback': () => {
      turnstileToken.value = ''
      turnstileState.value = 'loading'
      if (widgetId) window.turnstile?.reset(widgetId)
    },
  })
}

function loadTurnstile() {
  turnstileState.value = 'loading'
  turnstileToken.value = ''
  if (!TURNSTILE_SITE_KEY) {
    turnstileState.value = 'failed'
    turnstileFailMessage.value = '人机验证未配置，暂时无法注册，请联系站长。'
    return
  }
  if (window.turnstile) {
    renderTurnstile()
    return
  }
  const script = document.createElement('script')
  script.src = TURNSTILE_SCRIPT_URL
  script.async = true
  script.defer = true
  script.onload = () => {
    clearLoadTimer()
    renderTurnstile()
  }
  script.onerror = () => {
    clearLoadTimer()
    script.remove()
    turnstileState.value = 'failed'
    turnstileFailMessage.value = '人机验证加载失败，请重试。'
  }
  clearLoadTimer()
  loadTimer = setTimeout(() => {
    if (!window.turnstile) {
      script.remove()
      turnstileState.value = 'failed'
      turnstileFailMessage.value = '人机验证加载超时，请重试。'
    }
  }, TURNSTILE_LOAD_TIMEOUT_MS)
  document.head.appendChild(script)
}

function retryTurnstile() {
  if (widgetId && window.turnstile) {
    window.turnstile.remove(widgetId)
    widgetId = null
  }
  if (turnstileEl.value) turnstileEl.value.innerHTML = ''
  loadTurnstile()
}

/** Turnstile token 一次性：提交失败后重置组件，避免重试时复用已消费 token。 */
function resetTurnstile() {
  turnstileToken.value = ''
  if (widgetId && window.turnstile) window.turnstile.reset(widgetId)
}

function isEmailValid(value: string) {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

function validateName() {
  nameError.value = nicknameError(name.value)
}

function validateEmail() {
  emailError.value = isEmailValid(email.value.trim()) ? '' : '请输入有效的邮箱地址'
}

async function onSubmit() {
  error.value = ''
  validateName()
  validateEmail()
  if (nameError.value || emailError.value) return
  const policyError = newPasswordError(password.value)
  if (policyError) {
    error.value = policyError
    return
  }
  if (password.value !== confirmPassword.value) {
    error.value = '两次输入的密码不一致'
    return
  }
  if (!turnstileToken.value) {
    error.value = '请先完成人机验证'
    return
  }
  loading.value = true
  try {
    const result = await authClient.signUp.email({
      name: name.value.trim(),
      email: email.value.trim(),
      password: password.value,
      callbackURL: `${window.location.origin}${redirect.value}`,
    }, {
      headers: { 'x-captcha-response': turnstileToken.value },
    })
    if (result.error) throw result.error
    registered.value = true
  } catch (e) {
    const msg = authErrorMessage(e, '注册失败，请稍后重试')
    if ((e as { code?: string })?.code === 'NICKNAME_TAKEN') {
      nameError.value = msg
    } else {
      error.value = msg
    }
    resetTurnstile()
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

onMounted(loadTurnstile)

onBeforeUnmount(() => {
  clearLoadTimer()
  if (widgetId && window.turnstile) {
    window.turnstile.remove(widgetId)
    widgetId = null
  }
})
</script>
