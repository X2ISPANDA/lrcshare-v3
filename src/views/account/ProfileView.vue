<template>
  <div class="max-w-3xl">
    <el-alert
      v-if="inviteJustActivated"
      type="success"
      show-icon
      closable
      class="mb-5"
      title="贡献者账号已激活，当前已自动登录"
      description="邀请链接为一次性链接，激活后已失效。请完善公开资料，也可以在下方「账号安全」中修改密码。"
      @close="inviteJustActivated = false"
    />
    <div class="bg-white rounded-xl p-5 sm:p-6 shadow-sm">
      <h2 class="text-lg font-semibold mb-1">公开资料</h2>
      <p class="text-sm text-gray-500 mb-6">昵称和头像用于歌曲署名、评论与作者页。QQ 头像由 QQ 提供，不上传图片到图床。</p>

      <div class="flex items-center gap-4 mb-6">
        <CommentAvatar :name="form.name" :image="avatarPreview" />
        <div class="text-sm text-gray-500">
          <div>{{ form.qq_number ? '优先使用 QQ 头像' : '未填写 QQ 号时显示昵称首字头像' }}</div>
          <div class="text-xs text-gray-400 mt-1">QQ 邮箱为数字邮箱时可自动识别；Foxmail 别名需手动填写 QQ 号。</div>
        </div>
      </div>

      <el-form label-position="top" :disabled="loading || saving">
        <el-form-item label="昵称" required>
          <el-input v-model="form.name" maxlength="20" show-word-limit @blur="validateProfileName" @input="nameError = ''" />
          <p class="text-xs text-gray-400 mt-1 mb-0">{{ NICKNAME_HINT }}</p>
          <p v-if="nameError" class="text-xs text-red-600 mt-1 mb-0">{{ nameError }}</p>
        </el-form-item>
        <el-form-item label="QQ 号（选填）">
          <el-input v-model="form.qq_number" maxlength="12" placeholder="5–12 位数字；留空使用默认头像" inputmode="numeric" />
        </el-form-item>
        <el-form-item label="个人简介">
          <el-input v-model="form.bio" type="textarea" :rows="4" maxlength="5000" show-word-limit placeholder="想写什么都可以：兴趣爱好、喜欢的音乐、参与过的歌词作品，或随便介绍一下自己" />
          <el-checkbox v-model="form.public_bio" class="mt-2">在公开作者页显示简介</el-checkbox>
        </el-form-item>

        <div class="mb-1">
          <span class="text-sm font-medium text-gray-700">联系方式</span>
          <p class="text-xs text-gray-400 mt-1 mb-0">全部选填，直接填写即可；GitHub、B站、博客等主页类需填完整 https:// 链接，QQ、微信、电话等可填号码或文本。</p>
        </div>
        <div class="contact-grid">
          <el-form-item v-for="type in CONTACT_TYPES" :key="type" :label="contactLabel(type)">
            <el-input v-model="contactValues[type]" :placeholder="contactPlaceholder(type)" maxlength="500" clearable />
          </el-form-item>
        </div>
        <el-checkbox v-model="form.public_contact" class="profile-checkbox">在公开作者页显示联系方式（不勾选则仅自己和管理员可见）</el-checkbox>
        <div class="mt-4 pt-4 border-t border-gray-100">
          <el-checkbox v-model="form.notify_comment_reply">有人回复我的评论时发送邮件通知</el-checkbox>
        </div>

        <div class="flex justify-end gap-3 mt-7">
          <el-button @click="load">重置</el-button>
          <el-button type="primary" :loading="saving" @click="save">保存资料</el-button>
        </div>
      </el-form>
    </div>

    <div id="security" class="scroll-mt-20 bg-white rounded-xl p-5 sm:p-6 shadow-sm mt-6">
      <h2 class="text-lg font-semibold mb-1">账号安全</h2>
      <p class="text-sm text-gray-500 mb-6">登录邮箱与密码用于账号登录和投稿身份校验。更换登录邮箱需向新邮箱发送确认链接；也可以在下方自愿开启两步验证（2FA）。</p>

      <el-form label-position="top" :disabled="passwordSaving" @submit.prevent="submitPassword">
        <el-form-item label="登录邮箱">
          <el-input :model-value="accountEmail" readonly placeholder="资料加载中…">
            <template #append>
              <span :class="accountEmailVerified ? 'text-green-600' : 'text-amber-600'">
                {{ accountEmailVerified ? '已验证' : '未验证' }}
              </span>
            </template>
          </el-input>
        </el-form-item>
        <div v-if="accountEmailVerified" class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 -mt-2 mb-5">
          <span class="text-xs text-gray-400">换绑确认邮件将发送至新邮箱，点击链接后生效；换绑后当前登录状态不受影响。</span>
          <el-button type="primary" plain :disabled="passwordSaving" @click="openEmailDialog">换绑邮箱</el-button>
        </div>
        <el-form-item label="当前密码" required>
          <el-input v-model="passwordForm.currentPassword" type="password" show-password maxlength="128" autocomplete="current-password" placeholder="请输入当前正在使用的密码" />
        </el-form-item>
        <el-form-item label="新密码" required>
          <el-input v-model="passwordForm.newPassword" type="password" show-password maxlength="128" autocomplete="new-password" placeholder="至少 8 位，需含字母和数字，最长 128 位" />
        </el-form-item>
        <el-form-item label="确认新密码" required>
          <el-input v-model="passwordForm.confirmPassword" type="password" show-password maxlength="128" autocomplete="new-password" placeholder="再次输入新密码" @keyup.enter="submitPassword" />
        </el-form-item>
        <el-form-item>
          <el-checkbox v-model="passwordForm.revokeOtherSessions" class="profile-checkbox">修改后退出其他设备上的登录状态（当前设备保持登录）</el-checkbox>
        </el-form-item>
        <el-alert v-if="passwordError" :title="passwordError" type="error" show-icon :closable="false" class="mb-4" />
        <div class="flex justify-end gap-3">
          <el-button :disabled="passwordSaving" @click="resetPasswordForm">清空</el-button>
          <el-button type="primary" :loading="passwordSaving" @click="submitPassword">确认修改</el-button>
        </div>
      </el-form>

      <TwoFactorSection :enabled="twoFactorEnabled" @enabled-change="onTwoFactorEnabledChange" />
    </div>

    <el-dialog
      v-model="emailDialogVisible"
      title="换绑登录邮箱"
      width="min(460px, 92vw)"
      :close-on-click-modal="false"
      @closed="resetEmailForm"
    >
      <div class="space-y-4">
        <p class="text-sm text-gray-500 m-0">
          当前邮箱：<span class="font-medium text-gray-800">{{ accountEmail }}</span>
        </p>
        <el-alert
          type="info"
          show-icon
          :closable="false"
          title="确认邮件将发送至新邮箱，点击邮件中的确认链接后换绑生效；链接 24 小时内有效。"
        />
        <el-form label-position="top" @submit.prevent="submitEmailChange">
          <el-form-item label="新邮箱" required>
            <el-input
              v-model="emailForm.newEmail"
              type="email"
              maxlength="254"
              autocomplete="email"
              placeholder="请输入要绑定的新邮箱地址"
            />
          </el-form-item>
          <el-form-item label="确认新邮箱" required>
            <el-input
              v-model="emailForm.confirmEmail"
              type="email"
              maxlength="254"
              autocomplete="email"
              placeholder="请再次输入新邮箱地址"
              @keyup.enter="submitEmailChange"
            />
          </el-form-item>
          <el-alert v-if="emailError" :title="emailError" type="error" show-icon :closable="false" class="mb-2" />
        </el-form>
      </div>
      <template #footer>
        <el-button :disabled="emailSaving" @click="emailDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="emailSaving" @click="submitEmailChange">发送确认邮件</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import CommentAvatar from '@/components/comments/CommentAvatar.vue'
import TwoFactorSection from '@/components/account/TwoFactorSection.vue'
import { useUserAuth } from '@/composables/useUserAuth'
import { authClient, authErrorMessage } from '@/lib/authClient'
import { CONTACT_TYPES, contactLabel, contactPlaceholder, contactValueError } from '@/lib/constants'
import { userFetch } from '@/lib/userApi'
import { newPasswordError } from '@/lib/passwordPolicy'
import { nicknameError, NICKNAME_HINT } from '@/lib/nicknamePolicy'

interface ProfileResponse {
  id: string
  name: string
  image: string | null
  email: string
  email_verified: boolean
  bio: string
  public_bio: boolean
  contact_value: Record<string, string>
  public_contact: boolean
  notify_comment_reply: boolean
  qq_number: string
}

const route = useRoute()
const router = useRouter()
const { user, updateUser, refresh } = useUserAuth()
const twoFactorEnabled = computed(() => !!user.value?.twoFactorEnabled)
const loading = ref(false)
const saving = ref(false)
const form = reactive({ name: '', bio: '', public_bio: true, public_contact: false, notify_comment_reply: true, qq_number: '' })
/** 资料页固定展示 CONTACT_TYPES 全部键，不再逐行动态增删。 */
const contactValues = reactive<Record<string, string>>(
  Object.fromEntries(CONTACT_TYPES.map(type => [type, ''])),
)
/**
 * 后端 CONTACT_KEYS 白名单还接受 email（投稿链路会写 contact_value.email 作为联系邮箱），
 * 但账号邮箱在「账号安全」卡片独立展示，不放进联系方式网格；保存时把该历史键原样带回，
 * 避免 PUT 全量覆盖 contact_value 时丢失。其余不在白名单内的旧键无法通过后端校验，不再回传。
 */
const PASSTHROUGH_CONTACT_KEYS = ['email'] as const
const passthroughContacts = ref<Record<string, string>>({})
const accountEmail = ref('')
const accountEmailVerified = ref(false)
const inviteJustActivated = ref(false)
const serverImage = ref<string | null>(null)
const nameError = ref('')

// 邀请激活成功跳转携带 ?invited=1：展示一次性提示，并立刻清掉地址栏参数，避免刷新重复出现。
if (route.query.invited === '1') {
  inviteJustActivated.value = true
  const query = { ...route.query }
  delete query.invited
  router.replace({ path: route.path, query })
}
const avatarPreview = computed(() => {
  if (/^\d{5,12}$/.test(form.qq_number)) return `https://q1.qlogo.cn/g?b=qq&nk=${form.qq_number}&s=100`
  return serverImage.value
})

function apply(data: ProfileResponse) {
  Object.assign(form, {
    name: data.name || '',
    bio: data.bio || '',
    public_bio: data.public_bio !== false,
    public_contact: !!data.public_contact,
    notify_comment_reply: data.notify_comment_reply !== false,
    qq_number: data.qq_number || '',
  })
  const storedContacts = data.contact_value || {}
  for (const type of CONTACT_TYPES) {
    contactValues[type] = typeof storedContacts[type] === 'string' ? storedContacts[type] : ''
  }
  const extra: Record<string, string> = {}
  for (const key of PASSTHROUGH_CONTACT_KEYS) {
    if (typeof storedContacts[key] === 'string') extra[key] = storedContacts[key] as string
  }
  passthroughContacts.value = extra
  accountEmail.value = data.email || ''
  accountEmailVerified.value = !!data.email_verified
  serverImage.value = data.image
}

async function load() {
  loading.value = true
  try {
    const result = await userFetch<{ data: ProfileResponse }>('/api/account/profile')
    apply(result.data)
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '读取资料失败')
  } finally {
    loading.value = false
  }
}

function validateProfileName() {
  nameError.value = nicknameError(form.name)
}

async function save() {
  const name = form.name.trim()
  const namePolicyError = nicknameError(form.name)
  if (namePolicyError) {
    nameError.value = namePolicyError
    return ElMessage.warning(namePolicyError)
  }
  if (form.qq_number && !/^\d{5,12}$/.test(form.qq_number)) return ElMessage.warning('QQ 号需为 5–12 位数字')
  const contactValue: Record<string, string> = {}
  for (const type of CONTACT_TYPES) {
    const value = contactValues[type].trim()
    if (!value) continue
    const error = contactValueError(type, value)
    if (error) return ElMessage.warning(error)
    contactValue[type] = value
  }
  // 原样保留资料页不展示的历史合法键（如 email），避免全量覆盖时丢失。
  Object.assign(contactValue, passthroughContacts.value)
  saving.value = true
  try {
    const result = await userFetch<{ data: ProfileResponse }>('/api/account/profile', {
      method: 'PUT',
      body: JSON.stringify({ ...form, name, contact_value: contactValue }),
    })
    apply(result.data)
    updateUser({ name: result.data.name, image: result.data.image })
    ElMessage.success('资料已保存')
  } catch (e) {
    if ((e as { code?: string })?.code === 'NICKNAME_TAKEN') {
      nameError.value = e instanceof Error ? e.message : '该昵称已被使用，请换一个'
      ElMessage.warning(nameError.value)
    } else {
      ElMessage.error(e instanceof Error ? e.message : '保存失败')
    }
  } finally {
    saving.value = false
  }
}

const passwordSaving = ref(false)
const passwordError = ref('')
const passwordForm = reactive({
  currentPassword: '',
  newPassword: '',
  confirmPassword: '',
  revokeOtherSessions: true,
})

function resetPasswordForm() {
  passwordForm.currentPassword = ''
  passwordForm.newPassword = ''
  passwordForm.confirmPassword = ''
  passwordForm.revokeOtherSessions = true
  passwordError.value = ''
}

function passwordErrorMessage(e: unknown): string {
  const code = (e as { code?: string } | null)?.code
  if (code === 'INVALID_PASSWORD') return '当前密码不正确，请重新输入。'
  if (code === 'CREDENTIAL_ACCOUNT_NOT_FOUND') {
    return '当前账号未设置密码，无法校验旧密码；如忘记密码，请退出后通过「忘记密码」邮件重置。'
  }
  if (code === 'PASSWORD_TOO_SHORT') return '新密码至少需要 8 位。'
  if (code === 'PASSWORD_TOO_LONG') return '新密码不能超过 128 位。'
  return authErrorMessage(e, '密码修改失败，请稍后重试')
}

async function submitPassword() {
  passwordError.value = ''
  const currentPassword = passwordForm.currentPassword
  const newPassword = passwordForm.newPassword
  if (!currentPassword) {
    passwordError.value = '请输入当前密码。'
    return
  }
  const policyError = newPasswordError(newPassword)
  if (policyError) {
    passwordError.value = policyError
    return
  }
  if (newPassword !== passwordForm.confirmPassword) {
    passwordError.value = '两次输入的新密码不一致。'
    return
  }
  passwordSaving.value = true
  try {
    // Better Auth 核心接口：服务端校验当前密码哈希，成功后按 revokeOtherSessions 决定是否吊销其他会话。
    const result = await authClient.changePassword({
      currentPassword,
      newPassword,
      revokeOtherSessions: passwordForm.revokeOtherSessions,
    })
    if (result.error) throw result.error
    resetPasswordForm()
    ElMessage.success('密码已修改')
  } catch (e) {
    passwordError.value = passwordErrorMessage(e)
  } finally {
    passwordSaving.value = false
  }
}

async function onTwoFactorEnabledChange(enabled: boolean) {
  updateUser({ twoFactorEnabled: enabled })
  await refresh()
}

// ============ 邮箱换绑 ============
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const emailDialogVisible = ref(false)
const emailSaving = ref(false)
const emailError = ref('')
const emailForm = reactive({ newEmail: '', confirmEmail: '' })

function openEmailDialog() {
  resetEmailForm()
  emailDialogVisible.value = true
}

function resetEmailForm() {
  emailForm.newEmail = ''
  emailForm.confirmEmail = ''
  emailError.value = ''
}

async function submitEmailChange() {
  if (emailSaving.value) return
  emailError.value = ''
  const newEmail = emailForm.newEmail.trim().toLowerCase()
  const confirmEmail = emailForm.confirmEmail.trim().toLowerCase()
  if (!newEmail || newEmail.length > 254 || !EMAIL_REGEX.test(newEmail)) {
    emailError.value = '请输入有效的新邮箱地址。'
    return
  }
  if (newEmail !== confirmEmail) {
    emailError.value = '两次输入的新邮箱不一致。'
    return
  }
  if (accountEmail.value && newEmail === accountEmail.value.trim().toLowerCase()) {
    emailError.value = '新邮箱与当前登录邮箱相同。'
    return
  }
  emailSaving.value = true
  try {
    // 服务端依次校验会话/邮箱已验证、同源、格式、同邮箱、占用与频控，再调用 Better Auth 发信。
    await userFetch<{ success: boolean }>('/api/account/email/change', {
      method: 'POST',
      body: JSON.stringify({ newEmail }),
    })
    emailDialogVisible.value = false
    ElMessage.success('确认邮件已发送至新邮箱，请在 24 小时内点击邮件中的链接完成换绑。')
  } catch (e) {
    emailError.value = e instanceof Error ? e.message : '邮箱换绑请求失败，请稍后重试'
  } finally {
    emailSaving.value = false
  }
}

onMounted(load)
</script>

<style scoped>
/* 长说明在窄屏下换行，避免 Element Plus 默认 nowrap + 右外边距撑破资料卡片。 */
.profile-checkbox {
  max-width: 100%;
  height: auto;
  min-height: 32px;
  margin-right: 0;
  align-items: flex-start;
  white-space: normal;
}

.profile-checkbox :deep(.el-checkbox__input) {
  flex: 0 0 auto;
  margin-top: 3px;
}

.profile-checkbox :deep(.el-checkbox__label) {
  min-width: 0;
  padding-left: 8px;
  line-height: 1.5;
  white-space: normal;
  overflow-wrap: anywhere;
}

/* 固定全量联系方式：宽屏两列，窄屏单列，避免 13 个字段把页面拉得过长。 */
.contact-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 16px;
}

.contact-grid :deep(.el-form-item) {
  margin-bottom: 12px;
}

@media (max-width: 640px) {
  .contact-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
