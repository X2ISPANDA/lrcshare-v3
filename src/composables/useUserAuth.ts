import { computed, ref } from 'vue'
import { authClient, type AuthUser } from '@/lib/authClient'

const user = ref<AuthUser | null>(null)
const ready = ref(false)
let initPromise: Promise<void> | null = null

/** 仅在浏览器 onMounted 后调用，SSG 构建期不请求私有会话。 */
async function init(force = false) {
  if (initPromise && !force) return initPromise
  initPromise = (async () => {
    try {
      const { data } = await authClient.getSession()
      user.value = (data?.user as AuthUser | undefined) || null
    } catch {
      user.value = null
    } finally {
      ready.value = true
    }
  })()
  return initPromise
}

async function refresh() {
  return init(true)
}

async function logout() {
  await authClient.signOut()
  user.value = null
}

export function useUserAuth() {
  function updateUser(patch: Partial<AuthUser>) {
    if (user.value) user.value = { ...user.value, ...patch }
  }

  return {
    user,
    ready,
    updateUser,
    isLoggedIn: computed(() => !!user.value),
    isEmailVerified: computed(() => !!user.value?.emailVerified),
    init,
    refresh,
    logout,
  }
}
