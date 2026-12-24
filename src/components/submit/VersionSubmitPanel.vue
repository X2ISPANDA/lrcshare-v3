<template>
  <div class="space-y-5">
    <!-- 目标歌曲（固定时只读展示，否则搜索选择） -->
    <div v-if="!fixedSong">
      <label class="block text-sm font-medium text-gray-700 mb-1.5">
        目标歌曲<span class="text-red-500">*</span>
      </label>
      <el-select
        v-model="pickedSongKey"
        filterable
        remote
        :remote-method="searchSongs"
        :loading="songLoading"
        placeholder="搜索歌曲名 / 别名，选择要补充歌词的歌曲"
        class="w-full"
        @change="onSongPick"
      >
        <el-option
          v-for="s in songOptions"
          :key="s.id"
          :label="`${s.title} - ${s.artist_name}`"
          :value="s.id"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="truncate">{{ s.title }}</span>
            <span class="text-xs text-gray-400 truncate">{{ s.artist_name }}<template v-if="s.album_name"> · {{ s.album_name }}</template></span>
          </div>
        </el-option>
      </el-select>
    </div>
    <div v-else class="rounded-lg bg-gray-50 border border-gray-200 px-3.5 py-2.5 text-sm text-gray-600">
      目标歌曲：<b>{{ fixedSong.title }}</b>
    </div>

    <!-- 投稿人身份：取自当前登录账号（不再搜索贡献者/手填昵称邮箱） -->
    <div class="rounded-lg bg-pink-50/50 border border-pink-100 px-3.5 py-2.5 text-sm text-gray-600">
      投稿身份：<b>{{ user?.name || '账号加载中…' }}</b>
      <span class="text-xs text-gray-400">（取自当前登录账号，审核结果通知发送到账号邮箱）</span>
    </div>

    <!-- 资料维护提示：简介/联系方式/公开设置统一在「公开资料」页自助维护 -->
    <p class="text-xs text-gray-400 mt-2">
      如需修改昵称、简介、联系方式与公开设置，请前往用户中心「公开资料」页保存，即时生效。
    </p>

    <!-- 已有版本提示 + 查重 -->
    <div v-if="targetSong" class="text-xs space-y-1">
      <div class="text-gray-500">
        该歌曲已有 {{ existingVersions.length }} 个歌词版本
        <template v-if="existingByContributor.length">
          ，其中你已贡献 {{ existingByContributor.length }} 个
        </template>
      </div>
      <div v-if="dupFormat" class="text-red-500">
        你已投过该歌曲的{{ dupFormat === 'ttml' ? ' TTML ' : '逐字 LRC ' }}版本，请勿重复投稿（如需修订请联系站长）
      </div>
    </div>

    <!-- 歌词粘贴 -->
    <div>
      <label class="block text-sm font-medium text-gray-700 mb-1.5">
        歌词内容<span class="text-red-500">*</span>
        <span class="text-xs text-gray-400 font-normal">（粘贴 TTML 源代码 或 逐字 LRC；逐行 LRC 不支持多语言合并）</span>
      </label>
      <el-input
        v-model="lyrics"
        type="textarea"
        :rows="10"
        :placeholder="lyricInputPlaceholder(lyrics)"
        class="font-mono!"
      />
      <LyricFormatHint :text="lyrics" />
      <div v-if="lyricParsed && lyricVersions.length" class="mt-3">
        <LyricVersionsEditor v-model="lyricVersions" v-model:has-roman="hasRoman" :readonly-content="true" hint />
      </div>
    </div>

    <el-button type="primary" class="w-full" :loading="submitting" @click="handleSubmit">
      提交补充版本（进入审核队列）
    </el-button>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { api } from '@/lib/api'
import type { SongWithNames } from '@/lib/types'
import { useUserAuth } from '@/composables/useUserAuth'
import { loginHref } from '@/lib/userApi'
import LyricVersionsEditor, { type LyricVersionForm } from '@/components/common/LyricVersionsEditor.vue'
import LyricFormatHint from '@/components/common/LyricFormatHint.vue'
import {
  parseTtmlToRows,
  rowsToLrcText,
  composeMixedLrc,
  splitLrcToVersions,
  groupVersions,
  loadLyricLines,
  loadLyricVersionMetas,
  detectTimestampDuplicate,
  parseLrcToRows,
  rowsHaveWordTags,
  lyricInputPlaceholder,
  type ExistingLyricVersion,
  type LyricLineRow,
  type LyricVersion,
  type LyricKind,
} from '@/lib/lyricLines'

const props = defineProps<{
  /** 固定目标歌曲（歌曲主页弹框传入）；不传则组件内搜索选歌（投稿页补充模式） */
  song?: { id: string; title: string } | null
}>()
const emit = defineEmits<{ submitted: [] }>()

const fixedSong = computed(() => props.song || null)

// ============ 目标歌曲（非固定时远程搜索） ============
const pickedSongKey = ref('')
const pickedSong = ref<SongWithNames | null>(null)
const songOptions = ref<SongWithNames[]>([])
const songLoading = ref(false)
let songTimer: ReturnType<typeof setTimeout> | null = null

async function searchSongs(query: string) {
  if (songTimer) clearTimeout(songTimer)
  songLoading.value = true
  songTimer = setTimeout(async () => {
    try {
      const q = (query || '').trim()
      if (!q) { songOptions.value = []; return }
      const res = await api.search(q)
      // 歌曲标题匹配优先（补充版本场景：用户知道歌名）
      songOptions.value = [...res.songs, ...res.lyrics.filter(l => !res.songs.some(s => s.id === l.id))].slice(0, 20)
    } catch {
      songOptions.value = []
    } finally {
      songLoading.value = false
    }
  }, 250)
}

function onSongPick(id: string) {
  pickedSong.value = songOptions.value.find(s => s.id === id) || null
}

const targetSong = computed(() => fixedSong.value || (pickedSong.value ? { id: pickedSong.value.id, title: pickedSong.value.title } : null))

// ============ 投稿人身份（账号体系：取自当前登录账号） ============
// 两个使用场景（投稿页补充模式 / 歌曲页弹框）打开前都已校验「已登录 + 邮箱已验证」，
// 这里只防停留期间会话失效。
const router = useRouter()
const { user, init: initAuth } = useUserAuth()
initAuth()

/** 账号昵称（提交署名）；会话失效时提示并跳登录（登录后回到当前页），返回 null 中止提交 */
function requireAccount(): { id: string; name: string; email: string } | null {
  const u = user.value
  if (!u || !(u.name || '').trim()) {
    ElMessage.warning('登录状态已失效，请重新登录后再投稿')
    router.push(loginHref(router.currentRoute.value.fullPath))
    return null
  }
  return { id: u.id, name: u.name.trim(), email: u.email }
}

// ============ 歌词输入 ============
const lyrics = ref('')
// 含音译标记：勾选后 LRC 同戳组末行按音译拆分（2 行组也生效）；TTML 不涉及
const hasRoman = ref(false)
/** 本次粘贴是否为词级（enhanced/verbatim）LRC：由拆分结果判定，仅用于格式提示文案 */
const isWordLevel = ref(false)
const isTtml = computed(() => {
  const raw = lyrics.value.trim()
  return /^<\s*tt\b/i.test(raw) || /<p\s+begin=/i.test(raw)
})

// ============ 歌词多语言版本（粘贴 LRC 即拆分，对齐投稿新歌；TTML 不拆） ============
const lyricVersions = ref<LyricVersionForm[]>([])
const lyricParsed = ref(false)

function parseLyrics(silent = false) {
  const raw = lyrics.value.trim()
  if (!raw || isTtml.value) { lyricVersions.value = []; lyricParsed.value = false; isWordLevel.value = false; return }
  const versions = splitLrcToVersions(raw, { hasRoman: hasRoman.value })
  if (!versions.some(v => v.rows.length > 0)) {
    if (!silent) ElMessage.warning('未解析出歌词行，请检查 LRC 格式')
    return
  }
  // 词级数据往返无损：拆分结果以 enhanced 回填，词标签不丢，提交 payload 与落库 format 才能保持逐字
  isWordLevel.value = versions.some(v => rowsHaveWordTags(v.rows))
  lyricVersions.value = versions.map(v => ({ lang: v.lang, kind: v.kind, lrc: rowsToLrcText(v.rows, 'enhanced') }))
  lyricParsed.value = true
}

// 输入防抖自动拆分：停止输入 600ms 后静默拆分（失败不打断，提交时兜底）
let parseTimer: ReturnType<typeof setTimeout> | null = null
watch(lyrics, (val) => {
  if (parseTimer) clearTimeout(parseTimer)
  if (!(val || '').trim()) { lyricVersions.value = []; lyricParsed.value = false; isWordLevel.value = false; return }
  parseTimer = setTimeout(() => parseLyrics(true), 600)
})
// 「含音译」勾选切换：已有粘贴内容时按新规则静默重拆
watch(hasRoman, () => { if (lyrics.value.trim() && !isTtml.value) parseLyrics(true) })

// ============ 已有版本 + 同人同格式查重 ============
const existingVersions = ref<Awaited<ReturnType<typeof loadLyricVersionMetas>>>([])
watch(targetSong, async (song) => {
  existingVersions.value = []
  if (!song) return
  try {
    existingVersions.value = await loadLyricVersionMetas(song.id)
  } catch { existingVersions.value = [] }
}, { immediate: true })

/** 当前投稿人已有的版本（按 contributor_id；账号 id 即发布归属 id，迁移账号沿用旧贡献者 id） */
const existingByContributor = computed(() =>
  user.value?.id
    ? existingVersions.value.filter(v => v.contributor_id === user.value!.id)
    : [],
)
/** 粘贴格式与已有版本撞车：ttml ↔ format='ttml'；lrc ↔ format='lrc'/'enhanced' */
const dupFormat = computed<'ttml' | 'lrc' | null>(() => {
  if (!lyrics.value.trim() || !existingByContributor.value.length) return null
  const fmt = isTtml.value ? 'ttml' : 'lrc'
  const hit = existingByContributor.value.some(v => fmt === 'ttml' ? v.format === 'ttml' : v.format !== 'ttml')
  return hit ? fmt : null
})

// ============ 提交 ============
const submitting = ref(false)

async function handleSubmit() {
  if (!targetSong.value) { ElMessage.warning('请先选择目标歌曲'); return }
  const account = requireAccount()
  if (!account) return
  const raw = lyrics.value.trim()
  if (!raw) { ElMessage.warning('请粘贴歌词内容（TTML 或逐字 LRC）'); return }
  if (dupFormat.value) { ElMessage.error('你已投过该歌曲的同格式版本，请勿重复投稿'); return }

  // 解析歌词：TTML 截留原文 + 降级 LRC；LRC 自动拆分多语言版本
  let ttmlText: string | undefined
  let lrcText = ''
  let versions: { lang: string; kind: string; lrc: string }[] | undefined
  // 解析后的版本组（查重用：原文组前 3 句时间戳）
  let parsedGroups: LyricVersion[] = []
  if (isTtml.value) {
    if (raw.length > 500 * 1024) { ElMessage.warning('TTML 原文超过 500KB 限制，请精简样式后重试'); return }
    ttmlText = raw
    const rows = parseTtmlToRows(raw)
    if (!rows.length) { ElMessage.warning('TTML 解析失败，请检查格式（仅支持 clock-time 时间戳，如 00:01:02.500）'); return }
    lrcText = rowsToLrcText(rows)
    parsedGroups = [{ lang: 'und', kind: 'original', rows }]
  } else {
    // LRC：粘贴时已自动拆分到 lyricVersions（用户可调语言）；兜底重拆后按调整后的版本提交
    if (!lyricParsed.value) parseLyrics(true)
    const vers = lyricVersions.value
      .filter(v => v.lrc.trim())
      .map(v => ({ lang: v.lang?.trim() || 'zh', kind: v.kind, lrc: v.lrc.trim() }))
    if (!vers.length) { ElMessage.warning('LRC 解析失败：未识别到带时间戳的歌词行'); return }
    const parsed = vers.map(v => ({ lang: v.lang, kind: v.kind as LyricKind, rows: parseLrcToRows(v.lrc) }))
    versions = vers
    lrcText = composeMixedLrc(parsed, 'enhanced')
    parsedGroups = parsed
  }

  submitting.value = true
  try {
    // 复制查重：前 3 句原文行开始时间戳毫秒级比对（手打轴不可能撞车）；请求异常放行由审核端兜底
    try {
      const [metas, dbRows] = await Promise.all([
        loadLyricVersionMetas(targetSong.value.id, true),
        loadLyricLines(targetSong.value.id),
      ])
      const metaIds = new Set(metas.map(m => m.id))
      // 行表按版本容器分桶（不属于任何已发布容器的归入 '' 兜底桶）
      const buckets = new Map<string, LyricLineRow[]>()
      for (const r of dbRows) {
        const vid = r.version_id && metaIds.has(r.version_id) ? r.version_id : ''
        if (!buckets.has(vid)) buckets.set(vid, [])
        buckets.get(vid)!.push(r)
      }
      const existing: ExistingLyricVersion[] = []
      for (const [vid, rows] of buckets) {
        const groups = groupVersions(rows)
        if (!groups.some(g => g.kind === 'original' && g.rows.some(r => r.time_ms != null))) continue
        const meta = vid ? metas.find(m => m.id === vid) : null
        const fmtLabel = meta?.format === 'enhanced' ? '逐字 LRC' : 'LRC'
        existing.push({
          label: meta?.contributor_name ? `${meta.contributor_name} 的${fmtLabel}版本` : `官方${fmtLabel}版本`,
          groups,
        })
      }
      // TTML 版本：解析原文行成单个原文组参与比对（跨格式抓「TTML 转 LRC 照抄」）
      for (const m of metas) {
        if (m.format !== 'ttml' || !m.ttml_text) continue
        const trows = parseTtmlToRows(m.ttml_text)
        if (!trows.some(r => r.time_ms != null)) continue
        existing.push({
          label: m.contributor_name ? `${m.contributor_name} 的 TTML 版本` : 'TTML 版本',
          groups: [{ lang: 'und', kind: 'original', rows: trows }],
        })
      }
      const hit = detectTimestampDuplicate(parsedGroups, existing)
      if (hit && !hit.hasTranslationDelta) {
        ElMessage({
          type: 'error',
          duration: 8000,
          showClose: true,
          message: `歌词前几句的时间轴与已有的「${hit.label}」完全一致，疑似照抄该版本投稿，请自行制作歌词时间轴；如仅提交更好的翻译，请连原文带译文一起粘贴`,
        })
        return
      }
    } catch (e) {
      console.warn('[version-submit] 复制查重失败，放行由审核端兜底：', e)
    }

    await api.submitSubmissionV2({
      submitter_name: account.name,
      // 账号邮箱作通知快照；归属由发布链按 submitter_account_id 兜底（账号即作者）
      contact_value: { email: account.email },
      contributor_id: null,
      song_data: {
        type: 'song_version',
        title: targetSong.value.title,
        song_id: targetSong.value.id,
        song_title: targetSong.value.title,
        artists: [],
        album_artists: [],
        lyricist_arr: [],
        composer_arr: [],
        lrc_text: lrcText,
        ttml_text: ttmlText,
        versions,
      },
    })
    ElMessage.success('补充版本已提交，进入审核队列')
    // 重置歌词（目标歌曲保留，身份跟随账号，同人连投常用）
    lyrics.value = ''
    hasRoman.value = false
    emit('submitted')
  } catch (e: any) {
    console.error(e)
    ElMessage.error(e?.message || '网络错误，请稍后重试')
  } finally {
    submitting.value = false
  }
}
</script>
