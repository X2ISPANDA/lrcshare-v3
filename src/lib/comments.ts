/** 新评论先在 v4 显式开启；未开启时歌曲页继续使用原 Twikoo。 */
export const NEW_COMMENTS_ENABLED = import.meta.env.VITE_COMMENTS_ENABLED === 'true'

export interface CommentPublicProfile {
  id: string
  name: string
  image: string | null
}

export interface CommentItem {
  id: string
  thread_path: string
  parent_id: string | null
  root_id: string | null
  author: CommentPublicProfile | null
  reply_to: CommentPublicProfile | null
  content: string
  status: 'visible' | 'deleted' | 'hidden'
  like_count: number
  reply_count: number
  liked: boolean
  can_delete: boolean
  created_at: string
  deleted_at: string | null
}
