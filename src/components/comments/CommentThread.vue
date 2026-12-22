<template>
  <section class="comments-section bg-white rounded-2xl shadow-sm p-4 sm:p-6">
    <div class="flex items-center justify-between gap-3 mb-4">
      <h2 class="text-lg sm:text-xl font-bold text-gray-800">评论</h2>
      <span class="text-xs text-gray-400">登录并验证邮箱后可评论</span>
    </div>

    <div v-if="!authReady" class="py-8 text-center text-sm text-gray-400">正在加载评论…</div>

    <template v-else>
      <div v-if="user && user.emailVerified" class="flex gap-3 mb-6">
        <CommentAvatar :name="user.name" :image="user.image" />
        <div class="flex-1 min-w-0">
          <textarea
            v-model="draft"
            rows="3"
            maxlength="2000"
            class="w-full resize-y rounded-xl border border-gray-200 px-3 py-2 text-sm leading-6 outline-none focus:border-pink-400 focus:ring-2 focus:ring-pink-100"
            placeholder="友善交流，说点什么…"
            :disabled="submitting"
          ></textarea>
          <div class="flex items-center justify-between gap-3 mt-2">
            <span class="text-xs text-gray-400">{{ draft.length }}/2000</span>
            <button
              class="px-4 py-2 rounded-lg bg-pink-600 text-white text-sm disabled:opacity-50"
              :disabled="submitting || !draft.trim()"
              @click="submitRoot"
            >{{ submitting ? '发布中…' : '发表评论' }}</button>
          </div>
        </div>
      </div>
      <div v-else class="mb-6 rounded-xl bg-gray-50 px-4 py-3 text-sm text-gray-600 flex flex-wrap items-center justify-between gap-3">
        <span>{{ user ? '请先验证邮箱后再发表评论。' : '登录并验证邮箱后即可发表评论、回复和点赞。' }}</span>
        <RouterLink v-if="user" :to="verifyEmailTarget" class="text-pink-600 font-medium">前往邮箱验证</RouterLink>
        <RouterLink v-else :to="loginTarget" class="text-pink-600 font-medium">去登录</RouterLink>
      </div>

      <p v-if="error" class="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
        {{ error }}
        <button class="ml-2 underline" @click="loadRoots">重试</button>
      </p>

      <div v-if="loading && !roots.length" class="py-10 text-center text-sm text-gray-400">正在读取评论…</div>
      <div v-else-if="!roots.length" class="py-10 text-center text-sm text-gray-400">还没有评论，来抢沙发。</div>

      <div v-else class="space-y-5">
        <article v-for="root in roots" :key="root.id" class="comment-item">
          <div class="flex gap-3">
            <CommentAvatar :name="root.author?.name" :image="root.author?.image" />
            <div class="min-w-0 flex-1">
              <CommentBody
                :comment="root"
                :user-id="user?.id"
                :busy-id="busyId"
                @reply="startReply(root)"
                @like="toggleLike"
                @delete="removeComment"
              />

              <div v-if="replyDrafts[root.id]" class="mt-3 ml-1">
                <textarea
                  v-model="replyDrafts[root.id].content"
                  rows="2"
                  maxlength="2000"
                  class="w-full resize-y rounded-lg border border-gray-200 px-3 py-2 text-sm outline-none focus:border-pink-400"
                  :placeholder="`回复 ${replyDrafts[root.id].name || '对方'}`"
                ></textarea>
                <div class="flex justify-end gap-2 mt-2 text-sm">
                  <button class="px-3 py-1.5 text-gray-500" @click="cancelReply(root.id)">取消</button>
                  <button class="px-3 py-1.5 rounded-lg bg-pink-600 text-white disabled:opacity-50" :disabled="submitting" @click="submitReply(root)">回复</button>
                </div>
              </div>

              <div v-if="root.reply_count || replies[root.id]?.length" class="mt-3 pl-3 border-l-2 border-gray-100 space-y-4">
                <div v-if="!replies[root.id]" class="space-y-3">
                  <button class="text-xs text-pink-600" @click="loadReplies(root)">
                    查看 {{ root.reply_count }} 条回复
                  </button>
                </div>
                <template v-else>
                  <div v-for="reply in replies[root.id]" :key="reply.id" class="flex gap-2.5">
                    <CommentAvatar :name="reply.author?.name" :image="reply.author?.image" />
                    <div class="min-w-0 flex-1">
                      <CommentBody
                        :comment="reply"
                        :user-id="user?.id"
                        compact
                        :busy-id="busyId"
                        @reply="startReply(root, reply)"
                        @like="toggleLike"
                        @delete="removeComment($event, root)"
                      />
                    </div>
                  </div>
                  <button v-if="root.reply_count > replies[root.id].length" class="text-xs text-pink-600" @click="loadReplies(root)">展开更多回复</button>
                </template>
              </div>
            </div>
          </div>
        </article>
      </div>

      <div v-if="hasMore" class="mt-6 text-center">
        <button class="px-4 py-2 rounded-lg bg-gray-50 text-sm text-gray-600 disabled:opacity-50" :disabled="loading" @click="loadMore">
          {{ loading ? '加载中…' : '加载更多评论' }}
        </button>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useUserAuth } from '@/composables/useUserAuth'
import { UserApiError, userFetch } from '@/lib/userApi'
import type { CommentItem } from '@/lib/comments'
import CommentAvatar from './CommentAvatar.vue'
import CommentBody from './CommentBody.vue'

const props = defineProps<{ path?: string }>()
const route = useRoute()
const { user, ready: authReady, init } = useUserAuth()
const threadPath = computed(() => props.path || route.path)
const loginTarget = computed(() => `/login?redirect=${encodeURIComponent(route.fullPath)}`)
// 已登录但未验证邮箱：进入统一验证引导页，验证完成后由 VerifyEmailView 按 redirect 回跳当前歌曲页
const verifyEmailTarget = computed(() => `/verify-email?redirect=${encodeURIComponent(route.fullPath)}`)

const roots = ref<CommentItem[]>([])
const replies = reactive<Record<string, CommentItem[]>>({})
const replyDrafts = reactive<Record<string, { parentId: string; name: string; content: string }>>({})
const draft = ref('')
const loading = ref(false)
const submitting = ref(false)
const error = ref('')
const hasMore = ref(false)
const nextCursor = ref<string | null>(null)
const busyId = ref('')
let loadGeneration = 0

function updateRootCount(rootId: string, delta: number) {
  const root = roots.value.find(item => item.id === rootId)
  if (root) root.reply_count = Math.max(0, root.reply_count + delta)
}

async function loadRoots() {
  const generation = ++loadGeneration
  const pathAtRequest = threadPath.value
  loading.value = true
  error.value = ''
  try {
    const query = new URLSearchParams({ path: pathAtRequest, limit: '20' })
    const result = await userFetch<{ data: { items: CommentItem[]; hasMore: boolean; nextCursor: string | null } }>(`/api/comments?${query}`)
    if (generation !== loadGeneration || pathAtRequest !== threadPath.value) return
    roots.value = result.data.items
    hasMore.value = result.data.hasMore
    nextCursor.value = result.data.nextCursor
    for (const key of Object.keys(replies)) delete replies[key]
    for (const key of Object.keys(replyDrafts)) delete replyDrafts[key]
  } catch (e) {
    if (generation === loadGeneration) error.value = e instanceof Error ? e.message : '评论读取失败'
  } finally {
    if (generation === loadGeneration) loading.value = false
  }
}

async function loadMore() {
  if (!nextCursor.value || loading.value) return
  loading.value = true
  try {
    const query = new URLSearchParams({ path: threadPath.value, limit: '20', cursor: nextCursor.value })
    const result = await userFetch<{ data: { items: CommentItem[]; hasMore: boolean; nextCursor: string | null } }>(`/api/comments?${query}`)
    roots.value.push(...result.data.items)
    hasMore.value = result.data.hasMore
    nextCursor.value = result.data.nextCursor
  } catch (e) {
    error.value = e instanceof Error ? e.message : '评论读取失败'
  } finally {
    loading.value = false
  }
}

async function loadReplies(root: CommentItem) {
  try {
    const query = new URLSearchParams({ path: threadPath.value, rootId: root.id })
    const result = await userFetch<{ data: { items: CommentItem[] } }>(`/api/comments?${query}`)
    replies[root.id] = result.data.items.filter(item => item.id !== root.id)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '回复读取失败'
  }
}

function startReply(root: CommentItem, reply?: CommentItem) {
  if (!user.value?.emailVerified) return
  replyDrafts[root.id] = {
    parentId: reply?.id || root.id,
    name: reply?.author?.name || root.author?.name || '对方',
    content: '',
  }
}
function cancelReply(rootId: string) { delete replyDrafts[rootId] }

async function submitRoot() {
  if (!draft.value.trim() || submitting.value) return
  submitting.value = true
  error.value = ''
  try {
    const result = await userFetch<{ data: { comment: CommentItem } }>('/api/comments', {
      method: 'POST',
      body: JSON.stringify({ action: 'create', path: threadPath.value, content: draft.value }),
    })
    roots.value.unshift(result.data.comment)
    draft.value = ''
  } catch (e) {
    error.value = e instanceof UserApiError ? e.message : '发表失败，正文仍保留在输入框'
  } finally {
    submitting.value = false
  }
}

async function submitReply(root: CommentItem) {
  const state = replyDrafts[root.id]
  if (!state?.content.trim() || submitting.value) return
  submitting.value = true
  error.value = ''
  const content = state.content
  try {
    const result = await userFetch<{ data: { comment: CommentItem } }>('/api/comments', {
      method: 'POST',
      body: JSON.stringify({ action: 'create', path: threadPath.value, content, parentId: state.parentId }),
    })
    if (!replies[root.id]) replies[root.id] = []
    replies[root.id].push(result.data.comment)
    root.reply_count += 1
    delete replyDrafts[root.id]
  } catch (e) {
    error.value = e instanceof UserApiError ? e.message : '回复失败，正文仍保留在输入框'
  } finally {
    submitting.value = false
  }
}

async function toggleLike(comment: CommentItem) {
  if (!user.value?.emailVerified || busyId.value) return
  busyId.value = comment.id
  const previousLiked = comment.liked
  const previousCount = comment.like_count
  comment.liked = !previousLiked
  comment.like_count = Math.max(0, previousCount + (comment.liked ? 1 : -1))
  try {
    const result = await userFetch<{ data: { liked: boolean; like_count: number } }>('/api/comments', {
      method: 'POST',
      body: JSON.stringify({ action: 'like', commentId: comment.id, liked: comment.liked }),
    })
    comment.liked = result.data.liked
    comment.like_count = result.data.like_count
  } catch (e) {
    comment.liked = previousLiked
    comment.like_count = previousCount
    error.value = e instanceof Error ? e.message : '点赞失败'
  } finally {
    busyId.value = ''
  }
}

async function removeComment(comment: CommentItem, root?: CommentItem) {
  if (!comment.can_delete || busyId.value) return
  if (!window.confirm('确定删除这条评论？')) return
  busyId.value = comment.id
  try {
    await userFetch('/api/comments', {
      method: 'POST',
      body: JSON.stringify({ action: 'delete', commentId: comment.id }),
    })
    comment.status = 'deleted'
    comment.content = ''
    comment.can_delete = false
    if (root && comment.parent_id) updateRootCount(root.id, -1)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '删除失败'
  } finally {
    busyId.value = ''
  }
}

watch(threadPath, () => { loadRoots() })
onMounted(async () => {
  await init()
  await loadRoots()
})
</script>
