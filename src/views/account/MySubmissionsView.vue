<template>
  <div class="max-w-5xl mx-auto">
    <div class="flex items-center justify-between gap-4 mb-6">
      <div>
        <h1 class="text-2xl font-bold">我的投稿</h1>
        <p class="text-sm text-gray-500 mt-1">这里展示当前账号名下的一切内容：已发布的歌曲、补充版本、歌曲分享，以及待审核 / 未通过 / 已撤回的投稿。</p>
      </div>
      <RouterLink to="/account/submit" class="px-4 py-2 rounded-lg bg-pink-600 text-white text-sm whitespace-nowrap">继续投稿</RouterLink>
    </div>

    <div class="flex gap-2 mb-5 text-sm">
      <button v-for="tab in tabs" :key="tab.value" class="px-3 py-1.5 rounded-full" :class="status === tab.value ? 'bg-pink-600 text-white' : 'bg-white text-gray-600'" @click="changeStatus(tab.value)">
        {{ tab.label }}<span v-if="tabCount(tab) !== null" class="ml-1 opacity-80">{{ tabCount(tab) }}</span>
      </button>
    </div>

    <div v-if="partial" class="mb-4 rounded-lg bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-800 flex items-center justify-between gap-3">
      <span>部分数据加载失败，列表可能不完整。</span>
      <button class="underline whitespace-nowrap" @click="load">重试</button>
    </div>

    <div v-if="loading" class="bg-white rounded-xl p-10 text-center text-gray-400">加载中…</div>
    <div v-else-if="error" class="bg-white rounded-xl p-8 text-center">
      <p class="text-red-600 mb-4">{{ error }}</p>
      <button class="px-4 py-2 border rounded-lg" @click="load">重试</button>
    </div>
    <div v-else-if="!items.length" class="bg-white rounded-xl p-12 text-center text-gray-500">
      当前筛选下还没有内容。
    </div>

    <div v-else class="space-y-3">
      <article v-for="item in items" :key="`${item.kind}-${item.id}`" class="bg-white rounded-xl p-5 shadow-sm">
        <div class="flex items-start justify-between gap-4">
          <div class="min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-xs px-2 py-0.5 rounded bg-gray-100 text-gray-600">{{ kindLabel(item) }}</span>
              <h2 class="font-medium truncate">{{ item.title }}</h2>
            </div>
            <p v-if="item.artist" class="text-sm text-gray-500 mt-1">{{ item.artist }}</p>
            <p v-if="item.kind === 'song_version' && item.format" class="text-xs text-gray-400 mt-1">{{ formatLabel(item.format) }} 版本</p>
            <p class="text-xs text-gray-400 mt-2">{{ item.status === 'approved' ? '发布于' : '提交于' }} {{ formatTime(item.created_at) }}</p>
            <p v-if="item.reviewed_at && item.status !== 'pending' && item.status !== 'approved'" class="text-xs text-gray-400 mt-1">审核于 {{ formatTime(item.reviewed_at) }}</p>
          </div>
          <span class="text-xs px-2.5 py-1 rounded-full whitespace-nowrap" :class="statusClass(item.status)">{{ statusLabel(item.status) }}</span>
        </div>
        <div v-if="item.status === 'rejected' && item.reject_reason" class="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700 whitespace-pre-wrap break-words">
          拒绝原因：{{ item.reject_reason }}
        </div>
      </article>
    </div>

    <div v-if="page > 1 || hasMore" class="flex justify-center gap-3 mt-6 text-sm">
      <button :disabled="page <= 1 || loading" class="px-4 py-2 bg-white rounded-lg disabled:opacity-50" @click="goPage(page - 1)">上一页</button>
      <span class="px-2 py-2 text-gray-500">第 {{ page }} 页</span>
      <button :disabled="!hasMore || loading" class="px-4 py-2 bg-white rounded-lg disabled:opacity-50" @click="goPage(page + 1)">下一页</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useUserAuth } from '@/composables/useUserAuth'
import { userFetch, UserApiError } from '@/lib/userApi'

interface MySubmission {
  id: string
  kind: string
  title: string
  artist: string | null
  status: string
  reject_reason: string | null
  created_at: string
  reviewed_at: string | null
  song_id?: string | null
  format?: string | null
}

const router = useRouter()
const { user, init } = useUserAuth()
const items = ref<MySubmission[]>([])
const loading = ref(true)
const error = ref('')
const page = ref(1)
const hasMore = ref(false)
const status = ref('')
const counts = ref<Record<string, number | null> | null>(null)
const partial = ref(false)
const tabs = [
  { value: '', label: '全部', countKey: 'total' },
  { value: 'pending', label: '待审核', countKey: 'pending' },
  { value: 'approved', label: '已发布', countKey: 'approved' },
  { value: 'rejected', label: '未通过', countKey: 'rejected' },
]

function tabCount(tab: { countKey: string }): number | null {
  const value = counts.value?.[tab.countKey]
  return typeof value === 'number' ? value : null
}
/** 类型徽标：已发布产物按作品类型显示；在审/被拒/撤回投稿按投稿类型显示 */
function kindLabel(item: MySubmission) {
  if (item.status === 'approved') {
    return ({ song: '歌曲', song_version: '补充版本', music_share: '歌曲分享' } as Record<string, string>)[item.kind] || '内容'
  }
  return ({ song: '歌词投稿', song_version: '补充版本', profile: '资料更新', music_share: '歌曲分享' } as Record<string, string>)[item.kind] || '投稿'
}
function statusLabel(value: string) {
  return ({ pending: '待审核', approved: '已发布', rejected: '未通过', withdrawn: '已撤回' } as Record<string, string>)[value] || value
}
function statusClass(value: string) {
  if (value === 'approved') return 'bg-green-50 text-green-700'
  if (value === 'rejected') return 'bg-red-50 text-red-700'
  if (value === 'withdrawn') return 'bg-gray-100 text-gray-500'
  return 'bg-amber-50 text-amber-700'
}
function formatLabel(value: string) {
  return ({ ttml: 'TTML', enhanced: '逐字 LRC', lrc: 'LRC' } as Record<string, string>)[value] || value
}
function formatTime(value: string) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN')
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const query = new URLSearchParams({ page: String(page.value), pageSize: '20' })
    if (status.value) query.set('status', status.value)
    const result = await userFetch<{ data: { items: MySubmission[]; hasMore: boolean; counts?: Record<string, number | null>; partial?: boolean } }>(`/api/account/submissions?${query}`)
    items.value = result.data.items
    hasMore.value = result.data.hasMore
    counts.value = result.data.counts ?? null
    partial.value = !!result.data.partial
  } catch (e) {
    if (e instanceof UserApiError && e.status === 401) {
      await router.replace(`/login?redirect=${encodeURIComponent('/account/submissions')}`)
      return
    }
    error.value = e instanceof Error ? e.message : '读取失败'
  } finally {
    loading.value = false
  }
}

function changeStatus(value: string) {
  status.value = value
  page.value = 1
  load()
}
function goPage(value: number) {
  page.value = value
  load()
}
onMounted(async () => {
  await init()
  if (!user.value) {
    await router.replace('/login?redirect=%2Faccount%2Fsubmissions')
    return
  }
  await load()
})
</script>