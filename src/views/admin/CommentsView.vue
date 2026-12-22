<template>
  <div>
    <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
      <div>
        <h2 class="text-xl font-bold">评论管理</h2>
        <p class="text-xs text-gray-400 mt-1">普通评论直接公开；可隐藏、恢复或彻底删除。删除主评论会保留楼层占位。</p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <el-select v-model="status" placeholder="全部状态" style="width: 120px" @change="reload">
          <el-option label="全部状态" value="" />
          <el-option label="正常" value="visible" />
          <el-option label="已隐藏" value="hidden" />
          <el-option label="已删除" value="deleted" />
        </el-select>
        <el-date-picker
          v-model="range"
          type="daterange"
          value-format="YYYY-MM-DD"
          start-placeholder="开始日期"
          end-placeholder="结束日期"
          style="width: 240px"
        />
        <el-input v-model="path" placeholder="页面路径，如 /song/xxx" clearable style="width: 200px" @keyup.enter="reload" />
        <el-input v-model="keyword" placeholder="评论内容关键词" clearable style="width: 160px" @keyup.enter="reload" />
        <el-button @click="reload">查询</el-button>
        <el-button @click="resetFilters">重置</el-button>
      </div>
    </div>

    <div class="bg-white rounded-xl border border-gray-100 shadow-sm">
      <div class="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
        <span class="text-sm text-gray-500">共 {{ items.length }} 条评论</span>
        <div v-if="selected.length" class="flex flex-wrap gap-2">
          <el-button size="small" plain @click="batchModerate('hide')">批量隐藏 ({{ selected.length }})</el-button>
          <el-button size="small" type="primary" plain @click="batchModerate('restore')">批量恢复</el-button>
          <el-button size="small" type="danger" plain @click="batchModerate('purge')">批量彻底删除</el-button>
          <el-button size="small" plain @click="clearSelection">取消选择</el-button>
        </div>
      </div>

      <AdminTable ref="tableRef" :data="pagedList" :loading="loading" row-key="id" @selection-change="onSelectionChange">
        <el-table-column type="selection" width="45" />
        <el-table-column label="时间" width="170">
          <template #default="{ row }">{{ formatTime(row.created_at) }}</template>
        </el-table-column>
        <el-table-column label="页面" min-width="180" show-overflow-tooltip>
          <template #default="{ row }">
            <RouterLink :to="row.thread_path" target="_blank" class="text-blue-600 hover:underline">{{ row.thread_path }}</RouterLink>
          </template>
        </el-table-column>
        <el-table-column label="作者" width="160">
          <template #default="{ row }">
            <div>{{ row.author?.name || '已注销用户' }}</div>
            <div class="text-xs text-gray-400 break-all">{{ row.author_account_id }}</div>
          </template>
        </el-table-column>
        <el-table-column label="内容" min-width="300">
          <template #default="{ row }">
            <div v-if="row.reply_to" class="text-xs text-gray-400 mb-1">回复 @{{ row.reply_to.name }}</div>
            <div class="whitespace-pre-wrap break-words" :class="row.status === 'deleted' ? 'text-gray-400 italic' : ''">
              {{ row.status === 'deleted' ? '该评论已删除（正文已清空）' : row.content }}
            </div>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag :type="statusType(row.status)">{{ statusLabel(row.status) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="互动" width="110">
          <template #default="{ row }">{{ row.like_count }} 赞 / {{ row.reply_count }} 回复</template>
        </el-table-column>
        <el-table-column label="操作" width="190" align="center">
          <template #default="{ row }">
            <el-button v-if="row.status === 'visible'" size="small" @click="moderate(row as CommentItem, 'hide')">隐藏</el-button>
            <el-button v-if="row.status === 'hidden'" size="small" type="primary" @click="moderate(row as CommentItem, 'restore')">恢复</el-button>
            <el-button size="small" type="danger" @click="moderate(row as CommentItem, 'purge')">彻底删除</el-button>
          </template>
        </el-table-column>

        <template #card="{ row }">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="font-medium text-gray-800 truncate">{{ row.author?.name || '已注销用户' }}</div>
              <div class="text-xs text-gray-400 truncate mt-0.5">{{ formatTime(row.created_at) }} · {{ row.thread_path }}</div>
            </div>
            <el-tag :type="statusType(row.status)" size="small">{{ statusLabel(row.status) }}</el-tag>
          </div>
          <div class="mt-2 text-sm text-gray-700 whitespace-pre-wrap break-words" :class="row.status === 'deleted' ? 'text-gray-400 italic' : ''">
            {{ row.status === 'deleted' ? '该评论已删除（正文已清空）' : row.content }}
          </div>
          <div class="mt-2 flex items-center justify-between text-xs text-gray-400">
            <span>{{ row.like_count }} 赞 / {{ row.reply_count }} 回复</span>
            <div class="flex gap-2">
              <el-button v-if="row.status === 'visible'" size="small" @click="moderate(row as CommentItem, 'hide')">隐藏</el-button>
              <el-button v-if="row.status === 'hidden'" size="small" type="primary" @click="moderate(row as CommentItem, 'restore')">恢复</el-button>
              <el-button size="small" type="danger" @click="moderate(row as CommentItem, 'purge')">彻底删除</el-button>
            </div>
          </div>
        </template>
      </AdminTable>

      <div class="flex justify-end px-5 py-3">
        <el-pagination
          v-model:current-page="page"
          v-model:page-size="pageSize"
          :page-sizes="[10, 20, 50]"
          :total="items.length"
          layout="total, sizes, prev, pager, next"
          :pager-count="5"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { supabaseAdmin } from '@/lib/supabase'
import type { CommentItem } from '@/lib/comments'
import AdminTable from '@/components/admin/AdminTable.vue'

const items = ref<CommentItem[]>([])
const loading = ref(false)
const status = ref('')
const path = ref('')
const keyword = ref('')
const range = ref<[string, string] | null>(null)
const page = ref(1)
const pageSize = ref(20)
const selected = ref<CommentItem[]>([])
const tableRef = ref()

const pagedList = computed(() => items.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))

async function adminRequest(body: Record<string, unknown>) {
  const { data: { session } } = await supabaseAdmin.auth.getSession()
  if (!session?.access_token) throw new Error('管理员登录已失效')
  const base = (import.meta.env.VITE_AUTH_BASE as string | undefined) || ''
  const response = await fetch(`${base}/api/admin/comments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify(body),
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok || !result.success) throw new Error(result.error || '评论管理请求失败')
  return result
}

/** 日期选择器给的是本地日历日，转换成准确的 UTC 起止时刻再交给服务端。 */
function dayRange() {
  const [from, to] = range.value || []
  return {
    fromIso: from ? new Date(`${from}T00:00:00`).toISOString() : undefined,
    toIso: to ? new Date(`${to}T23:59:59.999`).toISOString() : undefined,
  }
}

async function load() {
  loading.value = true
  try {
    const { fromIso, toIso } = dayRange()
    const result = await adminRequest({
      action: 'list',
      status: status.value,
      path: path.value.trim() || undefined,
      keyword: keyword.value.trim() || undefined,
      from: fromIso,
      to: toIso,
      limit: 500,
    })
    items.value = result.data.items
    // 筛选或删除后当前页可能越界，回退到最后一页
    const maxPage = Math.max(1, Math.ceil(items.value.length / pageSize.value))
    if (page.value > maxPage) page.value = maxPage
    clearSelection()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '读取评论失败')
  } finally {
    loading.value = false
  }
}

function reload() {
  page.value = 1
  load()
}

function resetFilters() {
  status.value = ''
  path.value = ''
  keyword.value = ''
  range.value = null
  reload()
}

function clearSelection() {
  tableRef.value?.clearSelection()
  selected.value = []
}

function onSelectionChange(rows: unknown) {
  selected.value = (rows as CommentItem[]) || []
}

const ACTION_VERB: Record<'hide' | 'restore' | 'purge', string> = { hide: '隐藏', restore: '恢复', purge: '彻底删除' }

async function moderate(row: CommentItem, action: 'hide' | 'restore' | 'purge') {
  const verb = ACTION_VERB[action]
  if (action === 'purge') {
    try {
      await ElMessageBox.confirm('彻底删除后不可恢复；若删除主评论，其回复可能随数据库外键级联清理。确定继续？', '危险操作', {
        type: 'warning', confirmButtonText: '确认删除', cancelButtonText: '取消',
      })
    } catch { return }
  }
  try {
    await adminRequest({ action, commentId: row.id })
    ElMessage.success(`已${verb}`)
    await load()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '操作失败')
  }
}

async function batchModerate(action: 'hide' | 'restore' | 'purge') {
  const candidates = selected.value.filter(row =>
    action === 'hide' ? row.status === 'visible' : action === 'restore' ? row.status === 'hidden' : true
  )
  if (!candidates.length) {
    ElMessage.warning('所选评论中没有可执行该操作的状态')
    return
  }
  const verb = ACTION_VERB[action]
  if (action === 'purge') {
    try {
      await ElMessageBox.confirm(`将彻底删除 ${candidates.length} 条评论且不可恢复；删除主评论会连带清理其回复。确定继续？`, '危险操作', {
        type: 'warning', confirmButtonText: '确认删除', cancelButtonText: '取消',
      })
    } catch { return }
  }
  try {
    const result = await adminRequest({ action, commentIds: candidates.map(row => row.id) })
    const succeeded = result.data?.succeeded ?? candidates.length
    const failed = result.data?.failed || []
    if (failed.length) {
      ElMessage.warning(`已${verb} ${succeeded} 条，${failed.length} 条失败：${failed[0].error}`)
    } else {
      ElMessage.success(`已${verb} ${succeeded} 条`)
    }
    await load()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '批量操作失败')
  }
}

function statusLabel(value: string) {
  return { visible: '正常', hidden: '已隐藏', deleted: '已删除' }[value] || value
}
function statusType(value: string) {
  return value === 'visible' ? 'success' : value === 'hidden' ? 'warning' : 'info'
}
function formatTime(value: string) {
  return value ? new Date(value).toLocaleString('zh-CN') : '—'
}

onMounted(load)
</script>
