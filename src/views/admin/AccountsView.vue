<template>
  <div>
    <div class="mb-4">
      <h2 class="text-xl font-bold">账号 / 作者管理</h2>
      <p class="text-xs text-gray-400 mt-1">
        有公开作品的账号会自动进入作者目录；历史贡献者可通过一次性邀请链接激活账号并接管作品归属。
      </p>
    </div>

    <el-tabs v-model="activeTab" @tab-change="onTabChange">
      <el-tab-pane label="账号管理" name="accounts">
        <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
          <p class="text-sm text-gray-500">维护已存在的登录账号、作者目录、标签和历史贡献者绑定。</p>
          <div class="flex gap-2">
            <el-input v-model="query" placeholder="昵称 / 账号 ID / 历史贡献者 ID" clearable style="width: 280px" @keyup.enter="load" />
            <el-button @click="load">查询</el-button>
          </div>
        </div>

        <div class="bg-white rounded-xl border border-gray-100 shadow-sm">
          <AdminTable :data="items" :loading="loading" row-key="id">
            <el-table-column label="账号" min-width="200">
              <template #default="{ row }">
                <div class="font-medium">{{ row.name }}</div>
                <div class="text-xs text-gray-400 break-all">{{ row.id }}</div>
                <div class="text-xs text-gray-400">{{ row.status }} · {{ row.emailVerified ? '邮箱已验证' : '邮箱未验证' }}</div>
              </template>
            </el-table-column>
            <el-table-column label="贡献标签" min-width="240">
              <template #default="{ row }">
                <div class="flex flex-wrap gap-1 mb-1">
                  <el-tag v-for="tag in row.tags || []" :key="tag" size="small">{{ tag }}</el-tag>
                </div>
                <el-button size="small" @click="editTags(row as AdminAccount)">编辑标签</el-button>
              </template>
            </el-table-column>
            <el-table-column label="作者目录" width="100">
              <template #default="{ row }">
                <el-switch :model-value="row.show_in_contributors" @change="value => update(row as AdminAccount, { show_in_contributors: value })" />
              </template>
            </el-table-column>
            <el-table-column label="站长" width="80">
              <template #default="{ row }">
                <el-switch :model-value="row.is_owner" @change="value => update(row as AdminAccount, { is_owner: value })" />
              </template>
            </el-table-column>
            <el-table-column label="历史贡献者 ID" min-width="210">
              <template #default="{ row }">
                <el-input
                  :model-value="row.contributor_legacy_id || ''"
                  size="small"
                  placeholder="未绑定"
                  @change="value => update(row as AdminAccount, { contributor_legacy_id: value || null })"
                />
              </template>
            </el-table-column>

            <template #card="{ row }">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <div class="font-medium text-gray-800 truncate">{{ row.name }}</div>
                  <div class="text-xs text-gray-400 break-all">{{ row.id }}</div>
                  <div class="text-xs text-gray-400">{{ row.status }} · {{ row.emailVerified ? '邮箱已验证' : '邮箱未验证' }}</div>
                </div>
              </div>
              <div v-if="row.tags?.length" class="mt-2 flex flex-wrap gap-1">
                <el-tag v-for="tag in row.tags" :key="tag" size="small">{{ tag }}</el-tag>
              </div>
              <div class="mt-2 space-y-1 text-sm text-gray-600">
                <div class="flex items-center gap-2">
                  作者目录
                  <el-switch :model-value="row.show_in_contributors" @change="value => update(row as AdminAccount, { show_in_contributors: value })" />
                </div>
                <div class="flex items-center gap-2">
                  站长
                  <el-switch :model-value="row.is_owner" @change="value => update(row as AdminAccount, { is_owner: value })" />
                </div>
              </div>
              <div class="mt-2">
                <el-input
                  :model-value="row.contributor_legacy_id || ''"
                  size="small"
                  placeholder="历史贡献者 ID（未绑定）"
                  @change="value => update(row as AdminAccount, { contributor_legacy_id: value || null })"
                />
              </div>
              <div class="mt-2 text-right">
                <el-button size="small" @click="editTags(row as AdminAccount)">编辑标签</el-button>
              </div>
            </template>
          </AdminTable>
        </div>
      </el-tab-pane>

      <el-tab-pane label="历史贡献者邀请" name="legacy" lazy>
        <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
          <el-alert
            class="flex-1 min-w-[280px]"
            type="info"
            :closable="false"
            title="邀请链接有效期 30 天，一次性使用；邮件邀请只需设置密码即可激活，私发链接需填写并验证真实邮箱、设置密码。"
          />
          <div class="flex gap-2">
            <el-input v-model="legacyQuery" placeholder="贡献者名称 / ID" clearable style="width: 240px" @keyup.enter="loadLegacy" />
            <el-button :loading="legacyLoading" @click="loadLegacy">查询</el-button>
            <el-button
              type="success"
              :loading="sendingAll"
              :disabled="!eligibleForActivation.length"
              @click="sendAllActivationEmails"
            >
              {{ sendingAll ? `发送中 ${batchProgress}` : `一键发送激活邮件${eligibleForActivation.length ? `（${eligibleForActivation.length}）` : ''}` }}
            </el-button>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-3 mb-3">
          <el-radio-group v-model="legacyFilter" size="small">
            <el-radio-button value="pending">未邀请 ({{ legacyCounts.pending }})</el-radio-button>
            <el-radio-button value="invited">已邀请 · 待激活 ({{ legacyCounts.invited }})</el-radio-button>
            <el-radio-button value="all">全部 ({{ legacyCounts.all }})</el-radio-button>
          </el-radio-group>
          <span class="text-xs text-gray-400">已激活账号不在本列表，请到「账号」tab 管理。</span>
        </div>

        <div class="bg-white rounded-xl border border-gray-100 shadow-sm">
          <AdminTable :data="legacyDisplay" :loading="legacyLoading" row-key="id">
            <el-table-column label="历史贡献者" min-width="220">
              <template #default="{ row }">
                <div class="flex items-center gap-3">
                  <el-avatar :src="row.avatar || undefined" :size="38">{{ row.name?.slice(0, 1) }}</el-avatar>
                  <div class="min-w-0">
                    <div class="font-medium truncate">
                      {{ row.name }}
                      <el-tag v-if="row.is_owner" size="small" type="danger" class="ml-1">站长</el-tag>
                    </div>
                    <div class="text-xs text-gray-400 break-all">{{ row.id }}</div>
                    <div class="text-xs text-gray-400">{{ row.has_legacy_email ? '旧资料含邮箱' : '旧资料无邮箱，可私发邀请' }}</div>
                  </div>
                </div>
              </template>
            </el-table-column>
            <el-table-column label="账号 / 邀请状态" min-width="210">
              <template #default="{ row }">
                <el-tag :type="inviteStatus(row as LegacyContributor).type" size="small">
                  {{ inviteStatus(row as LegacyContributor).label }}
                </el-tag>
                <div v-if="row.account_id" class="text-xs text-gray-400 break-all mt-1">{{ row.account_id }}</div>
                <div v-if="row.invite_expires_at && row.invite_active" class="text-xs text-gray-400 mt-1">
                  有效期至 {{ formatDate(row.invite_expires_at) }}
                </div>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="320">
              <template #default="{ row }">
                <el-button
                  v-if="row.has_legacy_email && row.account_status === 'invited'"
                  type="success"
                  size="small"
                  :loading="sendingEmailId === row.id"
                  @click="sendActivationEmail(row as LegacyContributor)"
                >
                  {{ row.invite_active ? '重发激活邮件' : '发送激活邮件' }}
                </el-button>
                <el-button
                  v-if="row.account_status === 'invited'"
                  type="primary"
                  size="small"
                  :loading="generatingId === row.id"
                  @click="createInvite(row as LegacyContributor)"
                >
                  {{ row.invite_active ? '重新生成' : '生成邀请链接' }}
                </el-button>
                <el-button
                  v-if="row.invite_active"
                  size="small"
                  type="warning"
                  :loading="revokingId === row.id"
                  @click="revokeInvite(row as LegacyContributor)"
                >
                  作废
                </el-button>
              </template>
            </el-table-column>

            <template #card="{ row }">
              <div class="flex items-start gap-3">
                <el-avatar :src="row.avatar || undefined" :size="38">{{ row.name?.slice(0, 1) }}</el-avatar>
                <div class="min-w-0 flex-1">
                  <div class="font-medium truncate">
                    {{ row.name }}
                    <el-tag v-if="row.is_owner" size="small" type="danger" class="ml-1">站长</el-tag>
                  </div>
                  <div class="text-xs text-gray-400 break-all">{{ row.id }}</div>
                  <div class="text-xs text-gray-400">{{ row.has_legacy_email ? '旧资料含邮箱' : '旧资料无邮箱，可私发邀请' }}</div>
                </div>
              </div>
              <div class="mt-2 flex flex-wrap items-center gap-2">
                <el-tag :type="inviteStatus(row as LegacyContributor).type" size="small">
                  {{ inviteStatus(row as LegacyContributor).label }}
                </el-tag>
                <span v-if="row.invite_expires_at && row.invite_active" class="text-xs text-gray-400">
                  有效期至 {{ formatDate(row.invite_expires_at) }}
                </span>
              </div>
              <div v-if="row.account_id" class="mt-1 text-xs text-gray-400 break-all">{{ row.account_id }}</div>
              <div class="mt-2 flex flex-wrap justify-end gap-2">
                <el-button
                  v-if="row.has_legacy_email && row.account_status === 'invited'"
                  type="success"
                  size="small"
                  :loading="sendingEmailId === row.id"
                  @click="sendActivationEmail(row as LegacyContributor)"
                >
                  {{ row.invite_active ? '重发激活邮件' : '发送激活邮件' }}
                </el-button>
                <el-button
                  v-if="row.account_status === 'invited'"
                  type="primary"
                  size="small"
                  :loading="generatingId === row.id"
                  @click="createInvite(row as LegacyContributor)"
                >
                  {{ row.invite_active ? '重新生成' : '生成邀请链接' }}
                </el-button>
                <el-button
                  v-if="row.invite_active"
                  size="small"
                  type="warning"
                  :loading="revokingId === row.id"
                  @click="revokeInvite(row as LegacyContributor)"
                >
                  作废
                </el-button>
              </div>
            </template>
          </AdminTable>
        </div>
      </el-tab-pane>
    </el-tabs>

    <el-dialog v-model="tagDialog" title="编辑贡献标签" width="480px">
      <el-select v-model="editingTags" multiple filterable allow-create default-first-option style="width: 100%" placeholder="输入后回车，如 歌词翻译 / LOGO / 建议">
        <el-option v-for="tag in tagSuggestions" :key="tag" :label="tag" :value="tag" />
      </el-select>
      <template #footer>
        <el-button @click="tagDialog = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="saveTags">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="inviteDialog" title="贡献者邀请链接" width="620px">
      <el-alert
        type="warning"
        :closable="false"
        title="完整链接只显示这一次。请通过 QQ、微信等可信渠道私发给本人，不要公开到网站或群聊。"
        class="mb-4"
      />
      <el-input v-model="inviteUrl" readonly type="textarea" :rows="3" />
      <p class="text-xs text-gray-400 mt-2">有效期至 {{ formatDate(inviteExpires) }}；重新生成会自动作废旧链接。</p>
      <template #footer>
        <el-button @click="inviteDialog = false">关闭</el-button>
        <el-button type="primary" @click="copyInvite">复制链接</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { adminApi } from '@/lib/adminApi'
import AdminTable from '@/components/admin/AdminTable.vue'

interface AdminAccount {
  id: string
  name: string
  tags: string[]
  is_owner: boolean
  show_in_contributors: boolean
  contributor_legacy_id: string | null
  status: string
  emailVerified: boolean
}

interface LegacyContributor {
  id: string
  name: string
  avatar?: string | null
  is_owner: boolean
  created_at?: string | null
  has_legacy_email: boolean
  account_id: string | null
  account_status: string | null
  email_verified: boolean | null
  invite_id: string | null
  invite_expires_at: string | null
  invite_used_at: string | null
  invite_revoked_at: string | null
  invite_active: boolean
}

const activeTab = ref<'accounts' | 'legacy'>('accounts')
const items = ref<AdminAccount[]>([])
const query = ref('')
const loading = ref(false)
const saving = ref(false)
const tagDialog = ref(false)
const editingId = ref('')
const editingTags = ref<string[]>([])
const tagSuggestions = ['歌词提交', '歌词翻译', '校对', 'LOGO', '文案', '代码', '建议', '歌曲分享']

const legacyItems = ref<LegacyContributor[]>([])
const legacyQuery = ref('')
const legacyLoading = ref(false)
const legacyLoaded = ref(false)
const generatingId = ref('')
const revokingId = ref('')
const sendingEmailId = ref('')
const inviteDialog = ref(false)
const inviteUrl = ref('')
const inviteExpires = ref('')
const sendingAll = ref(false)
const batchProgress = ref('')
/** 邀请状态分组：未邀请=待激活且无有效邀请（含已过期/已作废，需重发）；已邀请=存在有效邀请（已发邮件或已生成链接） */
function isLegacyPending(row: LegacyContributor) {
  return row.account_status === 'invited' && !row.invite_active
}
function isLegacyInvited(row: LegacyContributor) {
  return row.account_status === 'invited' && row.invite_active
}
const legacyFilter = ref<'pending' | 'invited' | 'all'>('pending')
const legacyCounts = computed(() => ({
  pending: legacyItems.value.filter(isLegacyPending).length,
  invited: legacyItems.value.filter(isLegacyInvited).length,
  all: legacyItems.value.length,
}))
const legacyDisplay = computed(() => {
  if (legacyFilter.value === 'pending') return legacyItems.value.filter(isLegacyPending)
  if (legacyFilter.value === 'invited') return legacyItems.value.filter(isLegacyInvited)
  // 全部：未邀请在前、已邀请待激活次之、其余（停用等）最后；稳定排序保留组内服务端顺序（站长优先/注册时间）
  const rank = (r: LegacyContributor) => (isLegacyPending(r) ? 0 : isLegacyInvited(r) ? 1 : 2)
  return [...legacyItems.value].sort((a, b) => rank(a) - rank(b))
})
/** 一键发送目标：未邀请（无有效邀请）且留有真实邮箱；已邀请/已激活/停用一律不计入 */
const eligibleForActivation = computed(() =>
  legacyItems.value.filter(r => r.has_legacy_email && isLegacyPending(r)),
)

async function request(body: Record<string, unknown>) {
  return adminApi.callAdminAccounts(body)
}

async function load() {
  loading.value = true
  try {
    const data = await request({ action: 'list', query: query.value.trim(), limit: 100 })
    items.value = data.items
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '读取账号失败')
  } finally {
    loading.value = false
  }
}

async function loadLegacy() {
  legacyLoading.value = true
  try {
    const data = await request({ action: 'legacy-list', query: legacyQuery.value.trim(), limit: 200 })
    legacyItems.value = data.items
    legacyLoaded.value = true
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '读取历史贡献者失败')
  } finally {
    legacyLoading.value = false
  }
}

function onTabChange(name: string | number) {
  if (name === 'legacy' && !legacyLoaded.value) void loadLegacy()
}

function formatDate(value?: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('zh-CN', { hour12: false })
}

function inviteStatus(row: LegacyContributor): { label: string; type: 'success' | 'warning' | 'info' | 'danger' | 'primary' } {
  if (row.account_status === 'disabled') return { label: '已停用', type: 'info' }
  if (row.invite_active) return { label: '邀请有效 · 待激活', type: 'warning' }
  if (row.invite_used_at || row.account_status === 'active') return { label: '已激活', type: 'success' }
  if (row.invite_revoked_at) return { label: '邀请已作废', type: 'info' }
  if (row.invite_expires_at && new Date(row.invite_expires_at).getTime() <= Date.now()) {
    return { label: '邀请已过期', type: 'danger' }
  }
  if (row.account_id) return { label: '待生成有效邀请', type: 'info' }
  return { label: '未创建邀请账号', type: 'info' }
}

async function createInvite(row: LegacyContributor) {
  if (row.invite_active) {
    try {
      await ElMessageBox.confirm(
        '该贡献者已有有效邀请。重新生成会立即作废旧链接，是否继续？',
        '重新生成邀请',
        { confirmButtonText: '重新生成', cancelButtonText: '取消', type: 'warning' },
      )
    } catch {
      return
    }
  }

  generatingId.value = row.id
  try {
    const data = await request({ action: 'invite-create', account_id: row.account_id || row.id })
    inviteUrl.value = data.inviteUrl
    inviteExpires.value = data.expiresAt
    inviteDialog.value = true
    await loadLegacy()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '生成邀请失败')
  } finally {
    generatingId.value = ''
  }
}

async function sendActivationEmail(row: LegacyContributor) {
  if (row.invite_active) {
    try {
      await ElMessageBox.confirm(
        '该贡献者已有有效邀请。发送激活邮件会重新生成邀请并立即作废旧链接，是否继续？',
        '发送激活邮件',
        { confirmButtonText: '发送', cancelButtonText: '取消', type: 'warning' },
      )
    } catch {
      return
    }
  }

  sendingEmailId.value = row.id
  try {
    const data = await request({ action: 'invite-send-email', account_id: row.account_id || row.id })
    ElMessage.success(`激活邮件已发送至 ${data.to}`)
    await loadLegacy()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '发送激活邮件失败')
  } finally {
    sendingEmailId.value = ''
  }
}

async function sendAllActivationEmails() {
  const targets = eligibleForActivation.value
  if (!targets.length) {
    ElMessage.info('没有未邀请且留有邮箱的贡献者')
    return
  }
  try {
    await ElMessageBox.confirm(
      `将向 ${targets.length} 位未邀请且留有邮箱的贡献者逐个发送激活邮件（每封间隔约 1.5 秒）。发送会生成新邀请；60 秒内已发过的会被限流自动跳过。是否继续？`,
      '一键发送激活邮件',
      { confirmButtonText: '开始发送', cancelButtonText: '取消', type: 'warning' },
    )
  } catch {
    return
  }

  sendingAll.value = true
  let sent = 0
  let skipped = 0
  let failed = 0
  const failedNames: string[] = []
  try {
    for (let i = 0; i < targets.length; i++) {
      const row = targets[i]
      batchProgress.value = `${i + 1} / ${targets.length}`
      try {
        await request({ action: 'invite-send-email', account_id: row.account_id || row.id })
        sent++
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        if (msg.includes('过于频繁')) {
          skipped++
        } else {
          failed++
          failedNames.push(row.name)
        }
      }
      // 末封后不再等待；其余每封间隔 1.5 秒，避开 SMTP 发信频率限制
      if (i < targets.length - 1) await new Promise(resolve => setTimeout(resolve, 1500))
    }
    const parts = [`成功 ${sent}`]
    if (skipped) parts.push(`限流跳过 ${skipped}`)
    if (failed) parts.push(`失败 ${failed}`)
    ElMessage.success(`批量发送完成：${parts.join('，')}`)
    if (failedNames.length) ElMessage.warning(`发送失败：${failedNames.join('、')}`)
    await loadLegacy()
  } finally {
    sendingAll.value = false
    batchProgress.value = ''
  }
}

async function revokeInvite(row: LegacyContributor) {
  try {
    await ElMessageBox.confirm(`确认作废 ${row.name} 的有效邀请链接？作废后对方将无法继续激活。`, '作废邀请', {
      confirmButtonText: '作废',
      cancelButtonText: '取消',
      type: 'warning',
    })
  } catch {
    return
  }

  revokingId.value = row.id
  try {
    await request({ action: 'invite-revoke', account_id: row.account_id || row.id })
    ElMessage.success('邀请已作废')
    await loadLegacy()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '作废失败')
  } finally {
    revokingId.value = ''
  }
}

async function copyInvite() {
  try {
    await navigator.clipboard.writeText(inviteUrl.value)
    ElMessage.success('邀请链接已复制')
  } catch {
    ElMessage.warning('浏览器不允许自动复制，请手动选择文本复制')
  }
}

async function update(row: AdminAccount, patch: Record<string, unknown>) {
  try {
    const data = await request({ action: 'update', id: row.id, ...patch })
    Object.assign(row, data)
    ElMessage.success('已更新')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '更新失败')
    await load()
  }
}

function editTags(row: AdminAccount) {
  editingId.value = row.id
  editingTags.value = [...(row.tags || [])]
  tagDialog.value = true
}
async function saveTags() {
  saving.value = true
  try {
    await update(items.value.find(row => row.id === editingId.value)!, { tags: editingTags.value })
    tagDialog.value = false
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>
