<template>
  <div class="min-w-0">
    <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span class="text-sm font-medium text-gray-800">{{ comment.author?.name || '已注销用户' }}</span>
      <span v-if="comment.reply_to" class="text-xs text-gray-400">
        回复 <span class="text-gray-500">@{{ comment.reply_to.name }}</span>
      </span>
      <time class="text-xs text-gray-400" :datetime="comment.created_at">{{ formatTime(comment.created_at) }}</time>
    </div>

    <div v-if="comment.status === 'deleted'" class="mt-1.5 text-sm text-gray-400 italic">
      该评论已删除
    </div>
    <p v-else class="mt-1.5 text-sm leading-6 text-gray-700 whitespace-pre-wrap break-words">{{ comment.content }}</p>

    <div v-if="comment.status !== 'deleted'" class="mt-1.5 flex items-center gap-4 text-xs text-gray-400">
      <button
        class="inline-flex items-center gap-1 hover:text-pink-600 disabled:opacity-50"
        :class="{ 'text-pink-600': comment.liked }"
        :disabled="!!busyId"
        @click="$emit('like', comment)"
      >
        <span aria-hidden="true">{{ comment.liked ? '♥' : '♡' }}</span>
        <span>{{ comment.like_count || 0 }}</span>
      </button>
      <button class="hover:text-pink-600" @click="$emit('reply', comment)">回复</button>
      <button v-if="comment.can_delete" class="hover:text-red-600" :disabled="!!busyId" @click="$emit('delete', comment)">删除</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { CommentItem } from '@/lib/comments'

defineProps<{
  comment: CommentItem
  userId?: string
  compact?: boolean
  busyId?: string
}>()

defineEmits<{
  (e: 'reply', comment: CommentItem): void
  (e: 'like', comment: CommentItem): void
  (e: 'delete', comment: CommentItem): void
}>()

function formatTime(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const now = Date.now()
  const diff = now - date.getTime()
  if (diff >= 0 && diff < 60_000) return '刚刚'
  if (diff >= 0 && diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff >= 0 && diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  return date.toLocaleDateString('zh-CN')
}
</script>
