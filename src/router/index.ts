import type { RouteRecordRaw, Router } from 'vue-router'
import DefaultLayout from '@/layouts/DefaultLayout.vue'

/**
 * 前台路由（SSG 预渲染）
 * 动态路由（/song/:id 等）的实体页由 vite.config.ts 的 ssgOptions.includedRoutes
 * 在构建时从数据库拉取全部 id 逐一生成真实 HTML。
 */
export default <RouteRecordRaw[]>[
  {
    path: '/',
    component: DefaultLayout,
    children: [
      { path: '', name: 'home', component: () => import('@/views/HomeView.vue') },
      { path: 'song/:id', name: 'song', component: () => import('@/views/SongView.vue') },
      { path: 'artists', name: 'artists', component: () => import('@/views/ArtistsView.vue') },
      { path: 'artist/:id', name: 'artist', component: () => import('@/views/ArtistView.vue') },
      { path: 'albums', name: 'albums', component: () => import('@/views/AlbumsView.vue') },
      { path: 'songs', name: 'songs', component: () => import('@/views/SongsView.vue') },
      { path: 'album/:id', name: 'album', component: () => import('@/views/AlbumView.vue') },
      { path: 'contributors', name: 'contributors', component: () => import('@/views/ContributorsView.vue') },
      { path: 'contributor/:id', name: 'contributor', component: () => import('@/views/ContributorView.vue') },
      { path: 'posts', name: 'posts', component: () => import('@/views/PostsView.vue') },
      { path: 'post/:slug', name: 'post', component: () => import('@/views/PostView.vue') },
      { path: 'changelog', name: 'changelog', component: () => import('@/views/ChangelogView.vue') },
      { path: 'docs', name: 'docs', component: () => import('@/views/DocsView.vue') },
      { path: 'docs/:slug', name: 'doc', component: () => import('@/views/DocView.vue') },
      { path: 'links', name: 'links', component: () => import('@/views/LinksView.vue') },
      { path: 'about', name: 'about', component: () => import('@/views/AboutView.vue') },
      { path: 'support', name: 'support', component: () => import('@/views/SupportView.vue') },
      // 旧公开投稿地址保留跳转；实际表单位于登录后的用户中心。
      { path: 'submit', name: 'submit-legacy', redirect: '/account/submit' },
      { path: 'music-shares', name: 'music-shares', component: () => import('@/views/MusicSharesView.vue') },
      { path: 'music-share/submit', name: 'music-share-submit-legacy', redirect: '/account/music-share/submit' },
      { path: 'login', name: 'login', component: () => import('@/views/auth/LoginView.vue') },
      { path: 'register', name: 'register', component: () => import('@/views/auth/RegisterView.vue') },
      { path: 'forgot-password', name: 'forgot-password', component: () => import('@/views/auth/ForgotPasswordView.vue') },
      { path: 'reset-password', name: 'reset-password', component: () => import('@/views/auth/ResetPasswordView.vue') },
      { path: 'r/:code', name: 'reset-password-short', component: () => import('@/views/auth/ResetPasswordView.vue') },
      { path: 'verify-email', name: 'verify-email', component: () => import('@/views/auth/VerifyEmailView.vue') },
      { path: 'v/:code', name: 'verify-email-short', component: () => import('@/views/auth/VerifyShortLinkView.vue') },
      { path: 'invite', name: 'invite-accept', component: () => import('@/views/auth/InviteAcceptView.vue') },
      {
        path: 'account',
        component: () => import('@/layouts/AccountLayout.vue'),
        // 口径：未完成邮箱验证的账号视为注册未完成，整个用户中心（含资料/我的投稿）
        // 均不开放；未验证访问统一由守卫重定向到 /verify-email 验证引导页。
        meta: { requiresUserAuth: true, requiresVerifiedUser: true },
        children: [
          { path: '', redirect: '/account/submissions' },
          { path: 'submissions', name: 'my-submissions', component: () => import('@/views/account/MySubmissionsView.vue') },
          { path: 'profile', name: 'account-profile', component: () => import('@/views/account/ProfileView.vue') },
          { path: 'submit', name: 'account-submit-lyric', component: () => import('@/views/SubmitView.vue'), meta: { requiresVerifiedUser: true } },
          { path: 'music-share/submit', name: 'account-submit-music', component: () => import('@/views/MusicShareSubmitView.vue'), meta: { requiresVerifiedUser: true } },
        ],
      },
      // 404 兜底：/404 为静态路径（构建时预渲染出真实 404.html 供 GitHub Pages 使用），
      // catch-all 负责其它未知路径的客户端匹配
      { path: '404', name: 'not-found-page', component: () => import('@/views/NotFoundView.vue') },
      { path: ':pathMatch(.*)*', name: 'not-found', component: () => import('@/views/NotFoundView.vue') },
    ],
  },
  // ===== 管理后台（纯 SPA，不参与 SSG，构建时由 includedRoutes 排除） =====
  {
    path: '/admin/login',
    name: 'admin-login',
    component: () => import('@/views/admin/AdminLoginView.vue'),
  },
  {
    path: '/admin',
    component: () => import('@/layouts/AdminLayout.vue'),
    children: [
      { path: '', redirect: { name: 'admin-dashboard' } },
      { path: 'dashboard', name: 'admin-dashboard', component: () => import('@/views/admin/DashboardView.vue') },
      { path: 'submissions', name: 'admin-submissions', component: () => import('@/views/admin/SubmissionsView.vue') },
      { path: 'music-shares', name: 'admin-music-shares', component: () => import('@/views/admin/MusicSharesView.vue') },
      { path: 'songs', name: 'admin-songs', component: () => import('@/views/admin/SongsView.vue') },
      { path: 'lyric-doubts', name: 'admin-lyric-doubts', component: () => import('@/views/admin/DoubtsView.vue') },
      { path: 'artists', name: 'admin-artists', component: () => import('@/views/admin/ArtistsView.vue') },
      { path: 'albums', name: 'admin-albums', component: () => import('@/views/admin/AlbumsView.vue') },
      { path: 'sponsors', name: 'admin-sponsors', component: () => import('@/views/admin/SponsorsView.vue') },
      { path: 'articles', name: 'admin-articles', component: () => import('@/views/admin/ArticlesView.vue') },
      { path: 'contributors', name: 'admin-contributors', component: () => import('@/views/admin/ContributorsView.vue') },
      { path: 'comments', name: 'admin-comments', component: () => import('@/views/admin/CommentsView.vue') },
      { path: 'accounts', name: 'admin-accounts', component: () => import('@/views/admin/AccountsView.vue') },
      { path: 'friends', name: 'admin-friends', component: () => import('@/views/admin/FriendsView.vue') },
      { path: 'mail-logs', name: 'admin-mail-logs', component: () => import('@/views/admin/MailLogsView.vue') },
      { path: 'api-keys', name: 'admin-api-keys', component: () => import('@/views/admin/ApiKeysView.vue') },
      { path: 'api-usage', name: 'admin-api-usage', component: () => import('@/views/admin/UsageView.vue') },
      { path: 'banned-ips', name: 'admin-banned-ips', component: () => import('@/views/admin/BannedIpsView.vue') },
      { path: 'settings', name: 'admin-settings', component: () => import('@/views/admin/SettingsView.vue') },
    ],
  },
]

/**
 * 后台登录守卫：/admin/**（除登录页）必须有 Supabase 会话。
 * SSG 构建时 /admin 已被排除渲染，此守卫只影响客户端导航。
 */
export function setupAdminGuard(router: Router) {
  router.beforeEach(async to => {
    if (to.path.startsWith('/admin') && to.name !== 'admin-login') {
      const { supabase } = await import('@/lib/supabase')
      const { data } = await supabase.auth.getSession()
      if (!data.session) return { name: 'admin-login', query: { redirect: to.fullPath } }
      return true
    }

    const requiresUserAuth = to.matched.some(record => record.meta.requiresUserAuth || record.meta.requiresVerifiedUser)
    const requiresVerifiedUser = to.matched.some(record => record.meta.requiresVerifiedUser)
    if (!requiresUserAuth) return true
    if (import.meta.env.SSR) return true

    const { useUserAuth } = await import('@/composables/useUserAuth')
    const { user, ready, init } = useUserAuth()
    if (!ready.value) await init()
    if (!user.value) return { name: 'login', query: { redirect: to.fullPath } }
    if (requiresVerifiedUser && !user.value.emailVerified) {
      // 不能再跳 /account 内页面（父路由同样要求验证），否则形成重定向死循环；
      // 统一跳到公开的 /verify-email 引导页，并保留原始目标供验证完成后返回。
      return { name: 'verify-email', query: { redirect: to.fullPath } }
    }
    return true
  })
}
