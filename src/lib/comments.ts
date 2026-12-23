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
