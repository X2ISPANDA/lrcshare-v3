/**
 * 投稿写入字段白名单与基础校验。
 * 前端仍保留完整业务校验；这里是绕过浏览器后的服务端最后一道输入边界。
 */
import { randomUUID } from 'node:crypto'

const LYRIC_FIELDS = [
  'user_name', 'contact_value', 'submitter_public_contact', 'contributor_id',
  'submitter_request_update', 'submitter_request_clear', 'submitter_bio',
  'song_data', 'batch_id', 'batch_size',
]

const MUSIC_FIELDS = [
  'platform', 'media_type', 'platform_id', 'source_url', 'title', 'artist',
  'cover_url', 'tracks', 'reason', 'is_own_work', 'contributor_id',
  'submitter_name', 'submitter_contact', 'submitter_public_contact', 'user_email',
  'submitter_request_update', 'submitter_request_clear', 'submitter_bio',
]

function pick(source, fields) {
  const out = {}
  for (const key of fields) {
    if (Object.prototype.hasOwnProperty.call(source, key)) out[key] = source[key]
  }
  return out
}

function assertObject(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    const error = new Error(`${name} 格式错误`)
    error.status = 400
    throw error
  }
}

function assertString(value, name, { required = false, max = 10_000 } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) {
      const error = new Error(`缺少${name}`)
      error.status = 400
      throw error
    }
    return
  }
  if (typeof value !== 'string' || value.length > max) {
    const error = new Error(`${name}格式或长度不合法`)
    error.status = 400
    throw error
  }
}

function assertBoolean(value, name) {
  if (value !== undefined && typeof value !== 'boolean') {
    const error = new Error(`${name}必须是布尔值`)
    error.status = 400
    throw error
  }
}

function validateCommon(row) {
  assertObject(row.contact_value ?? row.submitter_contact ?? {}, '联系方式')
  assertBoolean(row.submitter_public_contact, '公开联系方式标记')
  assertBoolean(row.submitter_request_update, '资料更新标记')
  assertBoolean(row.submitter_request_clear, '资料清空标记')
  assertBoolean(row.is_own_work, '原创标记')
  assertString(row.contributor_id, '贡献者 ID', { max: 100 })
  assertString(row.submitter_bio, '简介', { max: 10_000 })
  if (row.submitter_request_update && row.submitter_request_clear) {
    const error = new Error('更新信息和清空信息不能同时勾选')
    error.status = 400
    throw error
  }
}

export function buildLyricSubmission(input, accountId) {
  assertObject(input, '投稿内容')
  const row = pick(input, LYRIC_FIELDS)
  validateCommon(row)
  assertObject(row.song_data, '歌曲数据')
  assertString(row.user_name, '昵称', { required: true, max: 100 })

  const type = row.song_data.type
  if (!['song', 'song_version', 'profile'].includes(type)) {
    const error = new Error('不支持的投稿类型')
    error.status = 400
    throw error
  }
  if (type === 'song') {
    assertString(row.song_data.title, '歌曲名', { required: true, max: 300 })
    assertString(row.song_data.lrc_text, '歌词', { required: true, max: 800_000 })
    if (!Array.isArray(row.song_data.artists) || row.song_data.artists.length === 0) {
      const error = new Error('缺少歌手')
      error.status = 400
      throw error
    }
  } else if (type === 'song_version') {
    assertString(row.song_data.song_id, '歌曲 ID', { required: true, max: 100 })
    assertString(row.song_data.lrc_text, '歌词', { required: true, max: 800_000 })
  }

  if (row.batch_id !== undefined && row.batch_id !== null) {
    assertString(row.batch_id, '批次 ID', { max: 100 })
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(row.batch_id)) {
      const error = new Error('批次 ID 格式错误')
      error.status = 400
      throw error
    }
    const size = row.batch_size
    if (!Number.isInteger(size) || size < 1 || size > 200) {
      const error = new Error('批次数量必须为 1–200 的整数')
      error.status = 400
      throw error
    }
  } else {
    row.batch_id = null
    row.batch_size = null
  }

  const now = new Date().toISOString()
  return {
    ...row,
    id: randomUUID(),
    submitter_account_id: accountId,
    status: 'pending',
    created_at: now,
    approved_at: null,
    rejected_at: null,
    reject_reason: '',
    published_refs: null,
  }
}

export function buildMusicShareSubmission(input, accountId) {
  assertObject(input, '歌曲分享内容')
  const row = pick(input, MUSIC_FIELDS)
  validateCommon(row)
  assertString(row.submitter_name, '昵称', { required: true, max: 100 })
  assertString(row.platform, '平台', { required: true, max: 30 })
  assertString(row.media_type, '媒体类型', { required: true, max: 20 })
  assertString(row.platform_id, '平台 ID', { required: true, max: 200 })
  assertString(row.source_url, '来源链接', { required: true, max: 2048 })
  assertString(row.title, '标题', { required: true, max: 300 })
  assertString(row.artist, '艺人', { max: 300 })
  assertString(row.cover_url, '封面', { max: 2048 })
  assertString(row.reason, '推荐理由', { required: true, max: 1000 })
  assertString(row.user_email, '邮箱', { max: 320 })
  if (!['netease', 'youtube', 'soundcloud'].includes(row.platform)) {
    const error = new Error('不支持的音乐平台')
    error.status = 400
    throw error
  }
  if (!['song', 'album'].includes(row.media_type)) {
    const error = new Error('不支持的分享类型')
    error.status = 400
    throw error
  }
  try {
    const url = new URL(row.source_url)
    if (url.protocol !== 'https:') throw new Error('https required')
  } catch {
    const error = new Error('来源链接必须是合法的 HTTPS 地址')
    error.status = 400
    throw error
  }

  const now = new Date().toISOString()
  return {
    ...row,
    id: randomUUID(),
    submitter_account_id: accountId,
    status: 'pending',
    created_at: now,
    reviewed_at: null,
    approved_at: null,
    reject_reason: null,
    sort: 0,
    pinned_until: null,
  }
}
