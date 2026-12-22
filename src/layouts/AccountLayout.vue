<template>
  <div class="max-w-6xl mx-auto px-4 py-6 md:py-8">
    <div class="mb-6 md:mb-8">
      <h1 class="text-2xl font-bold text-gray-800">用户中心</h1>
      <p class="text-sm text-gray-500 mt-1">管理你的账号内容、投稿记录与分享。</p>
    </div>

    <div class="md:grid md:grid-cols-[224px_minmax(0,1fr)] md:items-start md:gap-6">
      <aside class="mb-4 md:mb-0 md:sticky md:top-20">
        <div class="rounded-2xl border border-gray-100 bg-white p-2 shadow-sm md:p-3">
          <div class="mb-2 hidden border-b border-gray-100 px-3 pb-3 pt-2 md:block">
            <p class="text-sm font-semibold text-gray-800">账号菜单</p>
            <p v-if="user?.email" class="mt-0.5 truncate text-xs text-gray-400" :title="user.email">
              {{ user.email }}
            </p>
          </div>

          <nav
            class="account-nav flex gap-1 overflow-x-auto pb-1 md:flex-col md:overflow-visible md:pb-0"
            aria-label="用户中心导航"
          >
            <RouterLink
              v-for="tab in tabs"
              :key="tab.to"
              :to="tab.to"
              class="flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-3 py-2 text-sm transition-colors md:w-full"
              :class="isActive(tab)
                ? 'bg-pink-50 font-medium text-pink-600'
                : 'text-gray-600 hover:bg-pink-50/70 hover:text-pink-600'"
            >
              <component :is="tab.icon" class="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{{ tab.label }}</span>
            </RouterLink>
          </nav>
        </div>
      </aside>

      <section class="min-w-0">
        <el-alert
          v-if="user && !user.emailVerified"
          type="warning"
          :closable="false"
          show-icon
          class="mb-5"
        >
          <template #title>
            邮箱尚未验证，部分账号功能需要先完成验证。
            <button class="text-pink-700 font-medium ml-2 disabled:opacity-60" :disabled="resending" @click="resend">
              {{ resending ? '发送中…' : '重新发送验证邮件' }}
            </button>
          </template>
        </el-alert>

        <router-view v-slot="{ Component }">
          <KeepAlive :include="['SubmitView', 'MusicShareSubmitView']">
            <component :is="Component" />
          </KeepAlive>
        </router-view>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage } from 'element-plus'
import { Document, EditPen, Headset, Lock, User } from '@element-plus/icons-vue'
import { useHead } from '@unhead/vue'
import { useUserAuth } from '@/composables/useUserAuth'
import { resendVerification } from '@/lib/userApi'

useHead({ title: '用户中心 - LrcShare' })

const route = useRoute()
const { user } = useUserAuth()
const resending = ref(false)
const tabs = [
  { label: '我的投稿', to: '/account/submissions', active: ['my-submissions'], icon: Document },
  { label: '公开资料', to: '/account/profile', active: ['account-profile'], icon: User },
  { label: '投稿歌词', to: '/account/submit', active: ['account-submit-lyric'], icon: EditPen },
  { label: '歌曲分享', to: '/account/music-share/submit', active: ['account-submit-music'], icon: Headset },
  { label: '账号安全', to: '/account/profile#security', active: ['account-profile'], hash: '#security', icon: Lock },
]
function isActive(tab: { active: string[]; hash?: string }) {
  if (tab.hash === '#security') {
    return route.name === 'account-profile' && route.hash === '#security'
  }
  // 在资料页点击「账号安全」后，普通「公开资料」不与锚点菜单同时高亮。
  if (route.name === 'account-profile' && route.hash === '#security') return false
  return typeof route.name === 'string' && tab.active.includes(route.name)
}

async function resend() {
  if (!user.value?.email) return
  resending.value = true
  try {
    await resendVerification(user.value.email)
    ElMessage.success('验证邮件已重新发送，请查收。')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '发送失败，请稍后重试')
  } finally {
    resending.value = false
  }
}
</script>

<style scoped>
/* 移动端保留横向滑动，但隐藏滚动条，避免菜单下方出现粗壮滚动条影响轻量风格。 */
.account-nav {
  scrollbar-width: none;
}

.account-nav::-webkit-scrollbar {
  display: none;
}
</style>
