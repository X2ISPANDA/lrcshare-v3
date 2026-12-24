<script setup lang="ts">
/**
 * 投稿人身份卡片（歌词投稿 / 歌曲分享投稿共用）
 *
 * 账号体系口径：两个投稿页都在 /account 下且路由守卫强制「已登录 + 邮箱已验证」，
 * 投稿身份直接取自当前账号，不再提供贡献者搜索 / 新建昵称 / 手填邮箱 / 简介 /
 * 联系方式 / 公开勾选；资料修改统一引导到「公开资料」页（/account/profile）。
 *
 * 旧「仅提交资料更新」审核流已随账号化下线（账号可自助改资料，无需再走审核）；
 * 后台 SubmissionsView 的 profile 审核分支仅保留用于处理历史 pending 行。
 *
 * 本组件只做展示：账号昵称 / 头像 / 邮箱 + 资料页入口；
 * 提交 payload 的昵称与通知邮箱由父页面直接从 useUserAuth 读取。
 */
import { onMounted } from 'vue'
import { useUserAuth } from '@/composables/useUserAuth'
import CommentAvatar from '@/components/comments/CommentAvatar.vue'

const { user, init } = useUserAuth()

// 路由守卫已初始化会话；这里兜底刷新一次（init 内部有缓存，不会重复请求）
onMounted(() => { init() })
</script>

<template>
  <div class="rounded-xl border border-pink-100 bg-pink-50/40 p-4">
    <div class="flex items-center gap-3">
      <CommentAvatar :name="user?.name" :image="user?.image" />
      <div class="min-w-0 flex-1">
        <div class="text-sm font-semibold text-gray-800 truncate">{{ user?.name || '账号加载中…' }}</div>
        <div v-if="user?.email" class="text-xs text-gray-400 truncate">{{ user.email }}</div>
      </div>
      <RouterLink
        to="/account/profile"
        class="shrink-0 text-sm text-pink-600 hover:text-pink-700 hover:underline"
      >修改资料</RouterLink>
    </div>
    <p class="text-xs text-gray-500 mt-3 leading-relaxed">
      投稿身份取自当前登录账号，无需再填写昵称 / 邮箱 / 联系方式，审核结果通知将发送到账号邮箱。
      如需修改昵称、头像、简介、联系方式与公开设置，请前往
      <RouterLink to="/account/profile" class="text-pink-600 hover:underline">公开资料</RouterLink>
      页保存，即时生效，无需审核。
    </p>
  </div>
</template>
