/**
 * GET /api/account/submissions?page=1&pageSize=20&status=pending&q=关键词
 * 返回当前 Better Auth 账号名下的一切内容（账号 = 作者 = 投稿人）：
 * - 已发布歌曲：songs.contributor_id = 账号 AND status='published'
 * - 他人歌曲的补充版本：lyric_versions.contributor_id = 账号 AND status='published'，
 *   且所属歌曲归属不是本账号（自己歌曲下的版本由歌曲条目代表，不重复列）
 * - 已发布歌曲分享：music_shares.contributor_id = 账号 AND status='approved'
 * - 在审 / 被拒 / 已撤回投稿：submissions / music_shares.submitter_account_id = 账号
 * 已通过的投稿不单独列，由其发布产物代表。
 * 各源独立查询（allSettled 失败隔离）：单源失败不拖垮整页，仅标记 partial。
 * q 搜索仅匹配标题（songs.title / 版本父歌标题 / music_shares.title / submissions.song_data->>title），
 * counts 随 q 同步过滤，保证分页总数与搜索结果一致。
 */
import { supabaseRest } from './_lib/supabase-rest.mjs'
import { handleUserError, json, requireVerifiedUser, userHandler } from './_lib/user-http.mjs'

const PAGE_SIZE_MAX = 50
const STATUS = new Set(['pending', 'approved', 'rejected', 'withdrawn'])
const SUBMISSION_OPEN_STATUS = 'in.(pending,rejected,withdrawn)'

/** PostgREST 的 ilike 用 * 作通配，只保留中英文、数字、空格与少量安全符号。 */
function sanitizeKeyword(value) {
  return String(value || '').replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().slice(0, 50)
}

function titleFromSongData(songData, fallback = '未命名投稿') {
  if (!songData || typeof songData !== 'object') return fallback
  return String(songData.title || songData.song_title || fallback).slice(0, 200)
}

function textOrNull(value, max = 2000) {
  if (typeof value !== 'string') return null
  return value.slice(0, max)
}

/** 解析 Content-Range 头的总数（形如 0-0/404）；解析失败返回 null */
function countFromHeaders(headers) {
  const range = headers.get('content-range') || ''
  const match = range.match(/\/(\d+)$/)
  return match ? Number(match[1]) : null
}

/** 独立 count 查询（limit=1 + count=exact），失败由调用方隔离 */
async function countRows(path, query) {
  const result = await supabaseRest(path, {
    query: { limit: 1, ...query },
    prefer: 'count=exact',
  })
  return countFromHeaders(result.headers)
}

/** 任一值缺失则总数不可信，返回 null（前端不显示角标） */
function sumCounts(...values) {
  if (values.some(v => v == null)) return null
  return values.reduce((a, b) => a + b, 0)
}

export default userHandler(async request => {
  if (request.method !== 'GET') return json({ success: false, error: 'Method not allowed' }, 405)
  try {
    const session = await requireVerifiedUser(request, { requireEmail: false })
    const uid = session.user.id
    const url = new URL(request.url)
    const page = Math.max(1, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1)
    const pageSize = Math.min(PAGE_SIZE_MAX, Math.max(1, Number.parseInt(url.searchParams.get('pageSize') || '20', 10) || 20))
    if (page * pageSize > 1000) {
      return json({ success: false, error: '分页范围过大，请缩小页码' }, 400)
    }
    const statusParam = url.searchParams.get('status') || ''
    const status = STATUS.has(statusParam) ? statusParam : ''
    const keyword = sanitizeKeyword(url.searchParams.get('q'))
    // 搜索仅匹配标题；q 为空时不加过滤。版本源经 songs!inner 嵌入过滤父歌标题，
    // 投稿源标题在 song_data jsonb 里，用 PostgREST 的 ->> 取键过滤。
    const titleFilter = keyword ? { title: `ilike.*${keyword}*` } : {}
    const versionTitleFilter = keyword ? { 'songs.title': `ilike.*${keyword}*` } : {}
    const submissionTitleFilter = keyword ? { 'song_data->>title': `ilike.*${keyword}*` } : {}
    const from = (page - 1) * pageSize
    // 各源先各自取到当前页所需的累计位置，再统一按时间排序后切片。
    // 不能只各取 pageSize 再合并，否则被当前页挤掉的记录会在下一页因 offset 前进而漏掉。
    const fetchLimit = page * pageSize

    // 状态筛选映射：approved 只看发布产物；pending/rejected/withdrawn 只看在审/被拒/撤回投稿；空 = 全部
    const wantPublished = status === '' || status === 'approved'
    const wantSubmissions = status !== 'approved'
    const submissionStatusFilter = status ? `eq.${status}` : SUBMISSION_OPEN_STATUS
    // 版本源只算「他人歌曲」下的版本：父歌归属为空（匿名）或非本账号
    const versionSongFilter = `(contributor_id.is.null,contributor_id.neq.${uid})`

    const listJobs = []
    if (wantPublished) {
      listJobs.push(['songs', supabaseRest('songs', {
        query: {
          select: 'id,title,created_at,song_contributors(role,artist_id)',
          contributor_id: `eq.${uid}`,
          status: 'eq.published',
          ...titleFilter,
          order: 'created_at.desc',
          limit: fetchLimit,
        },
      })])
      listJobs.push(['versions', supabaseRest('lyric_versions', {
        query: {
          select: 'id,song_id,format,created_at,songs!inner(title,contributor_id)',
          contributor_id: `eq.${uid}`,
          status: 'eq.published',
          'songs.or': versionSongFilter,
          ...versionTitleFilter,
          order: 'created_at.desc',
          limit: fetchLimit,
        },
      })])
      listJobs.push(['sharesPublished', supabaseRest('music_shares', {
        query: {
          select: 'id,title,artist,media_type,platform,created_at,approved_at',
          contributor_id: `eq.${uid}`,
          status: 'eq.approved',
          ...titleFilter,
          order: 'created_at.desc',
          limit: fetchLimit,
        },
      })])
    }
    if (wantSubmissions) {
      listJobs.push(['submissions', supabaseRest('submissions', {
        query: {
          select: 'id,status,reject_reason,created_at,approved_at,rejected_at,contributor_id,user_name,song_data,batch_id,batch_size',
          submitter_account_id: `eq.${uid}`,
          status: submissionStatusFilter,
          ...submissionTitleFilter,
          order: 'created_at.desc',
          limit: fetchLimit,
        },
      })])
      // music_shares 状态约束只有 pending/approved/rejected（无 withdrawn），按 withdrawn 筛选时跳过
      if (status !== 'withdrawn') {
        listJobs.push(['sharesOpen', supabaseRest('music_shares', {
          query: {
            select: 'id,status,reject_reason,created_at,approved_at,reviewed_at,contributor_id,submitter_name,title,artist,media_type,platform',
            submitter_account_id: `eq.${uid}`,
            status: submissionStatusFilter,
            ...titleFilter,
            order: 'created_at.desc',
            limit: fetchLimit,
          },
        })])
      }
    }

    // counts 与状态筛选无关（始终统计全部状态桶），但随 q 同步过滤（独立 count 查询，失败置 null）
    const countJobs = [
      ['songsPublished', countRows('songs', { select: 'id', contributor_id: `eq.${uid}`, status: 'eq.published', ...titleFilter })],
      ['versionsPublished', countRows('lyric_versions', { select: 'id,songs!inner(id)', contributor_id: `eq.${uid}`, status: 'eq.published', 'songs.or': versionSongFilter, ...versionTitleFilter })],
      ['sharesPublished', countRows('music_shares', { select: 'id', contributor_id: `eq.${uid}`, status: 'eq.approved', ...titleFilter })],
      ['submissionsPending', countRows('submissions', { select: 'id', submitter_account_id: `eq.${uid}`, status: 'eq.pending', ...submissionTitleFilter })],
      ['submissionsRejected', countRows('submissions', { select: 'id', submitter_account_id: `eq.${uid}`, status: 'eq.rejected', ...submissionTitleFilter })],
      ['submissionsWithdrawn', countRows('submissions', { select: 'id', submitter_account_id: `eq.${uid}`, status: 'eq.withdrawn', ...submissionTitleFilter })],
      ['sharesPending', countRows('music_shares', { select: 'id', submitter_account_id: `eq.${uid}`, status: 'eq.pending', ...titleFilter })],
      ['sharesRejected', countRows('music_shares', { select: 'id', submitter_account_id: `eq.${uid}`, status: 'eq.rejected', ...titleFilter })],
    ]

    const settled = await Promise.allSettled([...listJobs.map(([, p]) => p), ...countJobs.map(([, p]) => p)])
    const listResults = {}
    let partial = false
    listJobs.forEach(([name], i) => {
      const r = settled[i]
      if (r.status === 'fulfilled') {
        listResults[name] = Array.isArray(r.value.data) ? r.value.data : []
      } else {
        partial = true
        listResults[name] = []
        console.error(`[account-submissions] ${name} 列表查询失败（已隔离，不拖垮整页）:`, r.reason)
      }
    })
    const countResults = {}
    countJobs.forEach(([name], i) => {
      const r = settled[listJobs.length + i]
      if (r.status === 'fulfilled') {
        countResults[name] = r.value
      } else {
        countResults[name] = null
        console.error(`[account-submissions] ${name} 计数查询失败（角标不显示）:`, r.reason)
      }
    })

    // 歌曲歌手名批量补全（与前台 getContributorWorks 同口径：singer 角色 → artists.name）
    const songRows = listResults.songs || []
    const singerIdsOf = row => (row.song_contributors || []).filter(c => c.role === 'singer').map(c => c.artist_id)
    const artistIds = [...new Set(songRows.flatMap(singerIdsOf))]
    const artistNameMap = new Map()
    if (artistIds.length) {
      try {
        const artistsResult = await supabaseRest('artists', {
          query: { select: 'id,name', id: `in.(${artistIds.join(',')})` },
        })
        for (const a of (Array.isArray(artistsResult.data) ? artistsResult.data : [])) artistNameMap.set(a.id, a.name)
      } catch (e) {
        console.error('[account-submissions] 歌手名补全失败（列表仍返回，歌手名为空）:', e)
      }
    }

    const items = [
      ...songRows.map(row => ({
        id: row.id,
        kind: 'song',
        title: row.title || '未命名歌曲',
        artist: singerIdsOf(row).map(id => artistNameMap.get(id) || '').filter(Boolean).join(' / ') || null,
        status: 'approved',
        reject_reason: null,
        created_at: row.created_at,
        reviewed_at: null,
        contributor_id: uid,
        batch_id: null,
        batch_size: null,
      })),
      ...(listResults.versions || []).map(row => ({
        id: row.id,
        kind: 'song_version',
        title: row.songs?.title || '未知歌曲',
        artist: null,
        status: 'approved',
        reject_reason: null,
        created_at: row.created_at,
        reviewed_at: null,
        contributor_id: uid,
        song_id: row.song_id,
        format: row.format || null,
        batch_id: null,
        batch_size: null,
      })),
      ...(listResults.sharesPublished || []).map(row => ({
        id: row.id,
        kind: 'music_share',
        title: row.title || '未命名分享',
        artist: row.artist || null,
        media_type: row.media_type,
        platform: row.platform,
        status: 'approved',
        reject_reason: null,
        created_at: row.created_at,
        reviewed_at: row.approved_at || null,
        contributor_id: uid,
        batch_id: null,
        batch_size: null,
      })),
      ...(listResults.submissions || []).map(row => ({
        id: row.id,
        kind: row.song_data?.type === 'song_version'
          ? 'song_version'
          : row.song_data?.type === 'profile' ? 'profile' : 'song',
        title: titleFromSongData(row.song_data),
        artist: Array.isArray(row.song_data?.artists) ? row.song_data.artists.join(' / ').slice(0, 300) : null,
        status: row.status,
        reject_reason: textOrNull(row.reject_reason),
        created_at: row.created_at,
        reviewed_at: row.approved_at || row.rejected_at || null,
        contributor_id: row.contributor_id || null,
        batch_id: row.batch_id || null,
        batch_size: row.batch_size ?? null,
      })),
      ...(listResults.sharesOpen || []).map(row => ({
        id: row.id,
        kind: 'music_share',
        title: row.title || '未命名分享',
        artist: row.artist || null,
        media_type: row.media_type,
        platform: row.platform,
        status: row.status,
        reject_reason: textOrNull(row.reject_reason),
        created_at: row.created_at,
        reviewed_at: row.reviewed_at || row.approved_at || null,
        contributor_id: row.contributor_id || null,
        batch_id: null,
        batch_size: null,
      })),
    ].sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))

    const counts = {
      pending: sumCounts(countResults.submissionsPending, countResults.sharesPending),
      approved: sumCounts(countResults.songsPublished, countResults.versionsPublished, countResults.sharesPublished),
      rejected: sumCounts(countResults.submissionsRejected, countResults.sharesRejected),
      withdrawn: countResults.submissionsWithdrawn,
    }
    counts.total = sumCounts(counts.pending, counts.approved, counts.rejected, counts.withdrawn)

    const pageItems = items.slice(from, from + pageSize)
    const sourceSizes = Object.values(listResults).map(rows => rows.length)
    return json({
      success: true,
      data: {
        items: pageItems,
        page,
        pageSize,
        hasMore: items.length > from + pageSize || sourceSizes.some(n => n === fetchLimit),
        counts,
        partial,
        emailVerified: !!session.user.emailVerified,
      },
    })
  } catch (error) {
    return handleUserError(error, '读取我的投稿失败，请稍后重试')
  }
})