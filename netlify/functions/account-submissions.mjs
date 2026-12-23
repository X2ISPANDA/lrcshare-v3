/**
 * GET /api/account/submissions?page=1&pageSize=20&status=pending
 * 只返回当前 Better Auth 账号自己的投稿摘要。
 */
import { supabaseRest } from './_lib/supabase-rest.mjs'
import { handleUserError, json, requireVerifiedUser, userHandler } from './_lib/user-http.mjs'

const PAGE_SIZE_MAX = 50
const STATUS = new Set(['pending', 'approved', 'rejected', 'withdrawn'])

function titleFromSongData(songData, fallback = '未命名投稿') {
  if (!songData || typeof songData !== 'object') return fallback
  return String(songData.title || songData.song_title || fallback).slice(0, 200)
}

function textOrNull(value, max = 2000) {
  if (typeof value !== 'string') return null
  return value.slice(0, max)
}

export default userHandler(async request => {
  if (request.method !== 'GET') return json({ success: false, error: 'Method not allowed' }, 405)
  try {
    const session = await requireVerifiedUser(request, { requireEmail: false })
    const url = new URL(request.url)
    const page = Math.max(1, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1)
    const pageSize = Math.min(PAGE_SIZE_MAX, Math.max(1, Number.parseInt(url.searchParams.get('pageSize') || '20', 10) || 20))
    if (page * pageSize > 1000) {
      return json({ success: false, error: '分页范围过大，请缩小页码' }, 400)
    }
    const statusParam = url.searchParams.get('status') || ''
    const status = STATUS.has(statusParam) ? statusParam : ''
    const from = (page - 1) * pageSize
    // 两类记录先各自取到当前页所需的累计位置，再统一按时间排序后切片。
    // 不能只各取 pageSize 再合并，否则被当前页挤掉的记录会在下一页因 offset 前进而漏掉。
    const fetchLimit = page * pageSize

    const [lyricResult, shareResult] = await Promise.all([
      supabaseRest('submissions', {
        query: {
          select: 'id,status,reject_reason,created_at,approved_at,rejected_at,contributor_id,user_name,song_data,batch_id,batch_size',
          submitter_account_id: `eq.${session.user.id}`,
          ...(status ? { status: `eq.${status}` } : {}),
          order: 'created_at.desc',
          limit: fetchLimit,
        },
      }),
      supabaseRest('music_shares', {
        query: {
          select: 'id,status,reject_reason,created_at,approved_at,reviewed_at,contributor_id,submitter_name,title,artist,media_type,platform',
          submitter_account_id: `eq.${session.user.id}`,
          ...(status ? { status: `eq.${status}` } : {}),
          order: 'created_at.desc',
          limit: fetchLimit,
        },
      }),
    ])

    const lyricRows = Array.isArray(lyricResult.data) ? lyricResult.data : []
    const shareRows = Array.isArray(shareResult.data) ? shareResult.data : []
    const items = [
      ...lyricRows.map(row => ({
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
      ...shareRows.map(row => ({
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

    const pageItems = items.slice(from, from + pageSize)
    return json({
      success: true,
      data: {
        items: pageItems,
        page,
        pageSize,
        hasMore: items.length > from + pageSize || lyricRows.length === fetchLimit || shareRows.length === fetchLimit,
        emailVerified: !!session.user.emailVerified,
      },
    })
  } catch (error) {
    return handleUserError(error, '读取我的投稿失败，请稍后重试')
  }
})
