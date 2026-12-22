<template>
  <section class="mt-6 border-t border-gray-100 pt-6">
    <div class="flex flex-wrap items-start justify-between gap-3 mb-4">
      <div>
        <h3 class="text-base font-semibold text-gray-800">两步验证（2FA）</h3>
        <p class="text-sm text-gray-500 mt-1 mb-0">
          使用 Google Authenticator、1Password、Bitwarden 等支持 TOTP 的认证器 App 生成 6 位动态码，并保存一次性备用恢复码。
        </p>
      </div>
      <el-tag :type="enabled ? 'success' : 'info'" effect="light">
        {{ enabled ? '已开启' : '未开启' }}
      </el-tag>
    </div>

    <div class="flex flex-wrap gap-3">
      <el-button v-if="!enabled" type="primary" :loading="setupLoading" @click="openSetupDialog">
        开启两步验证
      </el-button>
      <template v-else>
        <el-button :loading="backupOpening" @click="openBackupDialog">重新生成备用码</el-button>
        <el-button type="danger" plain :loading="disableOpening" @click="openDisableDialog">
          关闭两步验证
        </el-button>
      </template>
    </div>

    <!-- 绑定 TOTP：先验证当前密码，再展示二维码和备用码，最后用动态码确认。 -->
    <el-dialog
      v-model="setupVisible"
      title="开启两步验证"
      width="min(560px, 92vw)"
      :close-on-click-modal="false"
      @closed="resetSetupDialog"
    >
      <div v-if="setupStep === 'password'" class="space-y-4">
        <el-alert
          type="info"
          show-icon
          :closable="false"
          title="开启前需要再次输入当前密码，以确认是账号本人操作。"
        />
        <el-form label-position="top" @submit.prevent="startSetup">
          <el-form-item label="当前密码" required>
            <el-input
              v-model="setupPassword"
              type="password"
              show-password
              maxlength="128"
              autocomplete="current-password"
              placeholder="请输入当前正在使用的密码"
              @keyup.enter="startSetup"
            />
          </el-form-item>
          <el-alert v-if="setupError" :title="setupError" type="error" show-icon :closable="false" />
        </el-form>
      </div>

      <div v-else class="space-y-4">
        <el-alert
          type="warning"
          show-icon
          :closable="false"
          title="请先保存 10 个备用码。手机丢失或认证器不可用时，只能使用备用码恢复登录。"
        />

        <div class="grid gap-4 sm:grid-cols-[184px_1fr]">
          <div class="flex h-[184px] w-[184px] items-center justify-center rounded-xl border border-gray-200 bg-white p-2">
            <img v-if="qrDataUrl" :src="qrDataUrl" alt="两步验证二维码" class="h-full w-full object-contain" />
            <span v-else class="px-2 text-center text-xs text-gray-400">二维码生成中；若失败可使用右侧手动密钥</span>
          </div>
          <div class="min-w-0 text-sm text-gray-600">
            <p class="mt-0 mb-2">1. 打开认证器 App，扫描左侧二维码；或手动输入以下密钥：</p>
            <div class="flex flex-wrap items-center gap-2">
              <code class="min-w-0 break-all rounded bg-gray-50 px-2 py-1 text-xs">{{ manualSecret || '正在生成密钥…' }}</code>
              <el-button size="small" :disabled="!manualSecret" @click="copyTextValue(manualSecret, '手动密钥已复制')">
                复制密钥
              </el-button>
            </div>
            <p class="mb-0 mt-3">2. 认证器会每 30 秒生成一个 6 位动态码。</p>
          </div>
        </div>

        <div>
          <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span class="text-sm font-medium text-gray-700">一次性备用恢复码（仅本次完整展示）</span>
            <el-button size="small" :disabled="!backupCodes.length" @click="copyBackupCodes">复制全部备用码</el-button>
          </div>
          <div class="grid grid-cols-1 gap-2 rounded-xl bg-gray-50 p-3 sm:grid-cols-2">
            <code v-for="code in backupCodes" :key="code" class="text-xs tracking-wide text-gray-700">{{ code }}</code>
          </div>
        </div>

        <el-checkbox v-model="backupSaved" class="two-factor-checkbox">
          我已把备用码保存到安全位置，并了解丢失后可能无法登录账号
        </el-checkbox>

        <el-form label-position="top" @submit.prevent="confirmSetup">
          <el-form-item label="认证器动态码" required>
            <el-input
              v-model="confirmCode"
              maxlength="6"
              inputmode="numeric"
              autocomplete="one-time-code"
              placeholder="输入认证器显示的 6 位数字"
              @input="normalizeConfirmCode"
              @keyup.enter="confirmSetup"
            />
          </el-form-item>
          <el-alert v-if="setupError" :title="setupError" type="error" show-icon :closable="false" />
        </el-form>
      </div>

      <template #footer>
        <template v-if="setupStep === 'password'">
          <el-button :disabled="setupLoading" @click="setupVisible = false">取消</el-button>
          <el-button type="primary" :loading="setupLoading" @click="startSetup">下一步</el-button>
        </template>
        <template v-else>
          <el-button :disabled="verifyLoading" @click="setupVisible = false">取消</el-button>
          <el-button
            type="primary"
            :loading="verifyLoading"
            :disabled="!backupSaved || confirmCode.trim().length !== 6"
            @click="confirmSetup"
          >
            确认并开启
          </el-button>
        </template>
      </template>
    </el-dialog>

    <!-- 已开启后重新生成备用码：旧备用码立即失效。 -->
    <el-dialog
      v-model="backupDialogVisible"
      title="重新生成备用码"
      width="min(560px, 92vw)"
      :close-on-click-modal="false"
      @closed="resetBackupDialog"
    >
      <div v-if="!generatedBackupCodes.length" class="space-y-4">
        <el-alert
          type="warning"
          show-icon
          :closable="false"
          title="重新生成后，旧备用码会立即失效。请确认当前密码，并妥善保存新备用码。"
        />
        <el-form label-position="top" @submit.prevent="generateNewBackupCodes">
          <el-form-item label="当前密码" required>
            <el-input
              v-model="backupPassword"
              type="password"
              show-password
              maxlength="128"
              autocomplete="current-password"
              placeholder="请输入当前正在使用的密码"
              @keyup.enter="generateNewBackupCodes"
            />
          </el-form-item>
          <el-alert v-if="backupError" :title="backupError" type="error" show-icon :closable="false" />
        </el-form>
      </div>

      <div v-else class="space-y-4">
        <el-alert
          type="success"
          show-icon
          :closable="false"
          title="新备用码已生成，旧备用码已失效。本次离开弹窗后将无法再次查看完整备用码。"
        />
        <div class="grid grid-cols-1 gap-2 rounded-xl bg-gray-50 p-3 sm:grid-cols-2">
          <code v-for="code in generatedBackupCodes" :key="code" class="text-xs tracking-wide text-gray-700">{{ code }}</code>
        </div>
        <el-button :disabled="!generatedBackupCodes.length" @click="copyGeneratedBackupCodes">复制全部备用码</el-button>
      </div>

      <template #footer>
        <template v-if="!generatedBackupCodes.length">
          <el-button :disabled="backupLoading" @click="backupDialogVisible = false">取消</el-button>
          <el-button type="primary" :loading="backupLoading" @click="generateNewBackupCodes">生成新备用码</el-button>
        </template>
        <el-button v-else type="primary" @click="backupDialogVisible = false">我已保存</el-button>
      </template>
    </el-dialog>

    <!-- 关闭 2FA：需要当前密码；关闭后 TOTP 与备用码均失效。 -->
    <el-dialog
      v-model="disableDialogVisible"
      title="关闭两步验证"
      width="min(460px, 92vw)"
      :close-on-click-modal="false"
      @closed="resetDisableDialog"
    >
      <div class="space-y-4">
        <el-alert
          type="error"
          show-icon
          :closable="false"
          title="关闭后登录将只使用邮箱和密码，已绑定的认证器与备用码会立即失效。"
        />
        <el-form label-position="top" @submit.prevent="disableTwoFactor">
          <el-form-item label="当前密码" required>
            <el-input
              v-model="disablePassword"
              type="password"
              show-password
              maxlength="128"
              autocomplete="current-password"
              placeholder="请输入当前正在使用的密码"
              @keyup.enter="disableTwoFactor"
            />
          </el-form-item>
          <el-alert v-if="disableError" :title="disableError" type="error" show-icon :closable="false" />
        </el-form>
      </div>
      <template #footer>
        <el-button :disabled="disableLoading" @click="disableDialogVisible = false">取消</el-button>
        <el-button type="danger" :loading="disableLoading" @click="disableTwoFactor">确认关闭</el-button>
      </template>
    </el-dialog>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import QRCode from 'qrcode'
import { ElMessage } from 'element-plus'
import { authClient, authErrorMessage } from '@/lib/authClient'
import { copyText } from '@/lib/clipboard'

defineProps<{ enabled: boolean }>()
const emit = defineEmits<{
  (event: 'enabled-change', enabled: boolean): void
}>()

const SETUP_ERROR_MAP: Record<string, string> = {
  INVALID_PASSWORD: '当前密码不正确，请重新输入。',
  TOTP_ALREADY_ENABLED: '两步验证已开启，请刷新页面确认状态。',
  TOTP_NOT_ENABLED: '当前账号尚未完成两步验证绑定。',
  TWO_FACTOR_NOT_ENABLED: '当前账号未开启两步验证。',
  INVALID_CODE: '动态码不正确，请确认认证器时间后重试。',
  INVALID_BACKUP_CODE: '备用码无效或已经使用过。',
  TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE: '尝试次数过多，请稍后再试。',
  ACCOUNT_TEMPORARILY_LOCKED: '验证失败次数过多，两步验证已临时锁定，请稍后再试。',
}

function twoFactorError(error: unknown, fallback: string): string {
  const code = (error as { code?: string } | null)?.code
  if (code && SETUP_ERROR_MAP[code]) return SETUP_ERROR_MAP[code]
  return authErrorMessage(error, fallback)
}

async function copyTextValue(text: string, successMessage: string) {
  if (!text) return
  const ok = await copyText(text)
  if (ok) ElMessage.success(successMessage)
  else ElMessage.error('复制失败，请手动选择文本复制')
}

// ============ 开启绑定 ============
const setupVisible = ref(false)
const setupStep = ref<'password' | 'confirm'>('password')
const setupPassword = ref('')
const setupError = ref('')
const setupLoading = ref(false)
const enableLoading = ref(false)
const verifyLoading = ref(false)
const qrDataUrl = ref('')
const manualSecret = ref('')
const backupCodes = ref<string[]>([])
const backupSaved = ref(false)
const confirmCode = ref('')

function openSetupDialog() {
  resetSetupDialog()
  setupVisible.value = true
}

function resetSetupDialog() {
  setupStep.value = 'password'
  setupPassword.value = ''
  setupError.value = ''
  setupLoading.value = false
  enableLoading.value = false
  verifyLoading.value = false
  qrDataUrl.value = ''
  manualSecret.value = ''
  backupCodes.value = []
  backupSaved.value = false
  confirmCode.value = ''
}

function normalizeConfirmCode(value: string) {
  confirmCode.value = value.replace(/\D/g, '').slice(0, 6)
}

async function startSetup() {
  if (setupLoading.value || enableLoading.value) return
  setupError.value = ''
  if (!setupPassword.value) {
    setupError.value = '请输入当前密码。'
    return
  }

  enableLoading.value = true
  setupLoading.value = true
  try {
    const result = await authClient.twoFactor.enable({
      password: setupPassword.value,
      method: 'totp',
      issuer: 'LrcShare',
    })
    if (result.error) throw result.error

    const data = result.data
    if (!data || !('totpURI' in data) || !('backupCodes' in data)) {
      throw new Error('两步验证初始化结果不完整，请稍后重试。')
    }
    const totpURI = data.totpURI || ''
    const codes = data.backupCodes || []
    if (!totpURI || codes.length === 0) {
      throw new Error('两步验证初始化结果不完整，请稍后重试。')
    }

    backupCodes.value = codes
    try {
      manualSecret.value = new URL(totpURI).searchParams.get('secret') || ''
    } catch {
      manualSecret.value = ''
    }

    try {
      qrDataUrl.value = await QRCode.toDataURL(totpURI, { width: 224, margin: 1 })
    } catch (qrError) {
      console.error('[2FA] generate QR code failed:', qrError)
      qrDataUrl.value = ''
    }

    setupStep.value = 'confirm'
  } catch (error) {
    setupError.value = twoFactorError(error, '开启两步验证失败，请稍后重试。')
  } finally {
    enableLoading.value = false
    setupLoading.value = false
  }
}

async function copyBackupCodes() {
  await copyTextValue(backupCodes.value.join('\n'), '备用码已复制')
}

async function confirmSetup() {
  if (verifyLoading.value) return
  setupError.value = ''
  const code = confirmCode.value.trim()
  if (!backupSaved.value) {
    setupError.value = '请先确认已保存备用恢复码。'
    return
  }
  if (code.length !== 6 || !/^\d{6}$/.test(code)) {
    setupError.value = '请输入认证器显示的 6 位数字动态码。'
    return
  }

  verifyLoading.value = true
  try {
    const result = await authClient.twoFactor.verifyTotp({ code })
    if (result.error) throw result.error

    setupVisible.value = false
    emit('enabled-change', true)
    ElMessage.success('两步验证已开启')
  } catch (error) {
    setupError.value = twoFactorError(error, '动态码验证失败，请稍后重试。')
  } finally {
    verifyLoading.value = false
  }
}

// ============ 重新生成备用码 ============
const backupDialogVisible = ref(false)
const backupPassword = ref('')
const backupError = ref('')
const backupLoading = ref(false)
const backupOpening = ref(false)
const generatedBackupCodes = ref<string[]>([])

function openBackupDialog() {
  resetBackupDialog()
  backupDialogVisible.value = true
}

function resetBackupDialog() {
  backupPassword.value = ''
  backupError.value = ''
  backupLoading.value = false
  backupOpening.value = false
  generatedBackupCodes.value = []
}

async function generateNewBackupCodes() {
  if (backupLoading.value || backupOpening.value) return
  backupError.value = ''
  if (!backupPassword.value) {
    backupError.value = '请输入当前密码。'
    return
  }

  backupLoading.value = true
  backupOpening.value = true
  try {
    const result = await authClient.twoFactor.generateBackupCodes({ password: backupPassword.value })
    if (result.error) throw result.error
    const codes = result.data?.backupCodes || []
    if (codes.length === 0) throw new Error('未返回新的备用码，请稍后重试。')
    generatedBackupCodes.value = codes
    backupPassword.value = ''
    ElMessage.success('新备用码已生成，旧备用码已失效')
  } catch (error) {
    backupError.value = twoFactorError(error, '重新生成备用码失败，请稍后重试。')
  } finally {
    backupLoading.value = false
    backupOpening.value = false
  }
}

async function copyGeneratedBackupCodes() {
  await copyTextValue(generatedBackupCodes.value.join('\n'), '新备用码已复制')
}

// ============ 关闭 2FA ============
const disableDialogVisible = ref(false)
const disablePassword = ref('')
const disableError = ref('')
const disableLoading = ref(false)
const disableOpening = ref(false)

function openDisableDialog() {
  resetDisableDialog()
  disableDialogVisible.value = true
}

function resetDisableDialog() {
  disablePassword.value = ''
  disableError.value = ''
  disableLoading.value = false
  disableOpening.value = false
}

async function disableTwoFactor() {
  if (disableLoading.value || disableOpening.value) return
  disableError.value = ''
  if (!disablePassword.value) {
    disableError.value = '请输入当前密码。'
    return
  }

  disableLoading.value = true
  disableOpening.value = true
  try {
    const result = await authClient.twoFactor.disable({ password: disablePassword.value })
    if (result.error) throw result.error

    disableDialogVisible.value = false
    emit('enabled-change', false)
    ElMessage.success('两步验证已关闭')
  } catch (error) {
    disableError.value = twoFactorError(error, '关闭两步验证失败，请稍后重试。')
  } finally {
    disableLoading.value = false
    disableOpening.value = false
  }
}

</script>

<style scoped>
.two-factor-checkbox {
  max-width: 100%;
  height: auto;
  align-items: flex-start;
  white-space: normal;
}

.two-factor-checkbox :deep(.el-checkbox__input) {
  flex: 0 0 auto;
  margin-top: 3px;
}

.two-factor-checkbox :deep(.el-checkbox__label) {
  min-width: 0;
  padding-left: 8px;
  line-height: 1.5;
  white-space: normal;
  overflow-wrap: anywhere;
}
</style>
