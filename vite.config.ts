import { fileURLToPath, URL } from 'node:url'
import { readdirSync } from 'node:fs'
import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import AutoImport from 'unplugin-auto-import/vite'
import Components from 'unplugin-vue-components/vite'
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers'
import Icons from 'unplugin-icons/vite'
import { FileSystemIconLoader } from 'unplugin-icons/loaders'
import { createClient } from '@supabase/supabase-js'

/**
 * SSG 动态路由收集：构建时从数据库拉取全部实体 id/slug，
 * 为每首歌/艺术家/专辑/贡献者/文章生成独立真实 HTML（Google 可收录）。
 * 数据库不可达时降级为仅静态页面，不阻塞构建。
 */
async function collectDynamicRoutes(env: Record<string, string>): Promise<string[]> {
  const url = env.VITE_SUPABASE_URL
  const key = env.VITE_SUPABASE_ANON_KEY
  if (!url || !key) {
    console.warn('[SSG] 缺少 Supabase 环境变量，仅预渲染静态页面')
    return []
  }
  const supabase = createClient(url, key)
  const paths: string[] = []
  try {
    const [songs, artists, albums, contributors, articles] = await Promise.all([
      supabase.from('songs').select('id').eq('status', 'published'),
      supabase.from('artists').select('id').eq('is_show', true),
      supabase.from('albums').select('id'),
      supabase.from('contributors').select('id'),
      supabase.from('articles').select('slug').eq('status', 'published'),
    ])
    ;(songs.data || []).forEach(s => paths.push(`/song/${s.id}`))
    ;(artists.data || []).forEach(a => paths.push(`/artist/${a.id}`))
    ;(albums.data || []).forEach(a => paths.push(`/album/${a.id}`))
    ;(contributors.data || []).forEach(c => paths.push(`/contributor/${c.id}`))
    ;(articles.data || []).forEach(a => paths.push(`/post/${a.slug}`))
    console.log(
      `[SSG] 动态页面：${songs.data?.length || 0} 歌曲 / ${artists.data?.length || 0} 艺术家 / ${albums.data?.length || 0} 专辑 / ${contributors.data?.length || 0} 贡献者 / ${articles.data?.length || 0} 文章`,
    )
  } catch (e) {
    console.warn('[SSG] 数据库不可达，仅预渲染静态页面：', e)
  }
  return paths
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [
      vue(),
      tailwindcss(),
      // Element Plus 按需自动引入（组件 + ElMessage 等命令式 API）
      AutoImport({ resolvers: [ElementPlusResolver()] }),
      Components({ resolvers: [ElementPlusResolver()] }),
      // Iconify 图标构建期按需打包（~icons/ 前缀，零运行时请求，替代 v2 的 iconify CDN）
      // brand 集合 = iconfont.cn 精选彩色品牌 logo（src/assets/icons/*.svg，构建期内联，SSG 零闪烁）
      Icons({
        compiler: 'vue3',
        customCollections: {
          brand: FileSystemIconLoader('./src/assets/icons'),
        },
      }),
    ],
    resolve: {
      // 防止 SSG 入口与异步路由把 Vue/Pinia/Vue Router 解析成多个模块实例。
      // Windows 下 D:/ 与 d:/ 两种模块 ID 曾让 vite-ssg 和业务组件各持有一份
      // injection symbol，生产水合时分别报读取 '_s' / 'path' 失败。
      dedupe: ['vue', 'pinia', 'vue-router'],
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    // 固定端口（17321，冷门端口避免与其它项目冲突）；strictPort 保证端口被占时直接报错而不是悄悄换端口
    server: {
      port: 17321,
      strictPort: true,
    },
    preview: {
      port: 17321,
      strictPort: true,
    },
    // SSG 服务端渲染时打包 Element Plus（否则其 CSS 导入会被 Node 原样加载而报错）
    ssr: {
      noExternal: ['element-plus'],
    },
    // vite-ssg：动态路由实体清单（构建时执行）。
    // paths 含未解析的路由模式（如 song/:id）与空串，需过滤后与实体页合并；
    // /admin 与账号相关页面为纯 SPA，排除预渲染，避免固化加载态或私有状态。
    // 站内开发文档（/docs/:slug）：slug 构建期从 sql/ 目录的 md 文件名派生，不依赖数据库。
    ssgOptions: {
      includedRoutes: async paths => [
        ...paths.filter(p => {
          if (!p) return false
          // vite-ssg 对 '/' 的子路由可能返回 'login'、'account/submit'（无前导斜杠），
          // 必须先归一化，否则 startsWith('/login') 等排除规则不会命中。
          const path = p.startsWith('/') ? p : `/${p}`
          return !path.includes(':') && !path.startsWith('/admin')
            && path !== '/submit' && path !== '/music-share/submit'
            && !path.startsWith('/login') && !path.startsWith('/register')
            && !path.startsWith('/forgot-password') && !path.startsWith('/reset-password')
            && !path.startsWith('/r/') && !path.startsWith('/verify-email')
            && path !== '/invite' && !path.startsWith('/account')
        }),
        ...readdirSync(fileURLToPath(new URL('./sql', import.meta.url)))
          .filter(f => f.endsWith('.md'))
          .map(f => `/docs/${f.replace(/\.md$/, '')}`),
        ...(await collectDynamicRoutes(env)),
      ],
    },
  }
})