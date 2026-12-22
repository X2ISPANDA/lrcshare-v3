-- ============================================================================
-- 33 · 全站账号评论、两级回复与点赞（v4 先验证）
-- ----------------------------------------------------------------------------
-- 身份：author_account_id 保存 Better Auth 用户 ID。认证表迁入 identity 后
--       可另行增加外键；本脚本不依赖认证库位置，也不复制用户资料。
-- 权限：浏览器 anon/authenticated 不直接读写；全部由 Netlify 服务端校验
--       Better Auth 会话后使用 service_role 访问。
-- 内容：纯文本，不在数据库拼接 HTML；删除主评论保留占位，回复继续展示。
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.comments (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_path          text NOT NULL,
  parent_id            uuid REFERENCES public.comments(id) ON DELETE SET NULL,
  root_id              uuid REFERENCES public.comments(id) ON DELETE CASCADE,
  author_account_id    text NOT NULL,
  reply_to_account_id  text,
  content              text NOT NULL,
  status               text NOT NULL DEFAULT 'visible'
                       CHECK (status IN ('visible', 'deleted', 'hidden')),
  like_count           integer NOT NULL DEFAULT 0 CHECK (like_count >= 0),
  reply_count          integer NOT NULL DEFAULT 0 CHECK (reply_count >= 0),
  created_at           timestamptz NOT NULL DEFAULT now(),
  deleted_at           timestamptz,
  hidden_at            timestamptz,
  CONSTRAINT comments_thread_path_len_chk
    CHECK (char_length(thread_path) BETWEEN 1 AND 500),
  CONSTRAINT comments_content_len_chk CHECK (
    status IN ('deleted', 'hidden')
    OR char_length(btrim(content)) BETWEEN 1 AND 2000
  ),
  CONSTRAINT comments_reply_shape_chk CHECK (
    (parent_id IS NULL AND root_id IS NULL)
    OR (parent_id = root_id AND root_id IS NOT NULL)
    OR (parent_id IS NOT NULL AND root_id IS NOT NULL AND parent_id <> root_id)
  )
);

-- 便于在早期版本上重复执行：补齐回复计数并替换正文状态约束。
ALTER TABLE public.comments ADD COLUMN IF NOT EXISTS reply_count integer NOT NULL DEFAULT 0;
ALTER TABLE public.comments DROP CONSTRAINT IF EXISTS comments_content_len_chk;
ALTER TABLE public.comments
  ADD CONSTRAINT comments_content_len_chk CHECK (
    status IN ('deleted', 'hidden')
    OR char_length(btrim(content)) BETWEEN 1 AND 2000
  );

CREATE INDEX IF NOT EXISTS idx_comments_thread_roots
  ON public.comments (thread_path, status, created_at DESC)
  WHERE parent_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_comments_root_replies
  ON public.comments (root_id, status, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_comments_author_created
  ON public.comments (author_account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_comments_admin_status_created
  ON public.comments (status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.comment_likes (
  comment_id  uuid NOT NULL REFERENCES public.comments(id) ON DELETE CASCADE,
  account_id  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (comment_id, account_id)
);

CREATE INDEX IF NOT EXISTS idx_comment_likes_account
  ON public.comment_likes (account_id, created_at DESC);

-- 创建评论/回复：校验同一 thread、父评论可见，并原子维护主评论回复数。
CREATE OR REPLACE FUNCTION public.comment_create(
  p_thread_path text,
  p_account_id text,
  p_content text,
  p_parent_id uuid DEFAULT NULL
)
RETURNS public.comments
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_parent public.comments%ROWTYPE;
  v_root_id uuid;
  v_reply_to text;
  v_row public.comments%ROWTYPE;
BEGIN
  IF p_account_id IS NULL OR btrim(p_account_id) = '' THEN
    RAISE EXCEPTION '缺少评论账号';
  END IF;
  IF p_thread_path IS NULL OR char_length(p_thread_path) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION '评论路径无效';
  END IF;
  IF p_content IS NULL OR char_length(btrim(p_content)) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION '评论内容需为 1–2000 字';
  END IF;

  IF p_parent_id IS NULL THEN
    INSERT INTO public.comments (thread_path, author_account_id, content)
    VALUES (p_thread_path, p_account_id, btrim(p_content))
    RETURNING * INTO v_row;
    RETURN v_row;
  END IF;

  SELECT * INTO v_parent
    FROM public.comments
   WHERE id = p_parent_id
   FOR UPDATE;
  IF NOT FOUND OR v_parent.status <> 'visible' THEN
    RAISE EXCEPTION '要回复的评论不存在或已删除';
  END IF;
  IF v_parent.thread_path <> p_thread_path THEN
    RAISE EXCEPTION '回复与当前页面不匹配';
  END IF;

  v_root_id := COALESCE(v_parent.root_id, v_parent.id);
  v_reply_to := v_parent.author_account_id;

  INSERT INTO public.comments (
    thread_path, parent_id, root_id, author_account_id,
    reply_to_account_id, content
  ) VALUES (
    p_thread_path, p_parent_id, v_root_id, p_account_id,
    v_reply_to, btrim(p_content)
  )
  RETURNING * INTO v_row;

  UPDATE public.comments
     SET reply_count = reply_count + 1
   WHERE id = v_root_id;

  RETURN v_row;
END $$;

-- 自删/管理员处置：软删清空正文；隐藏保留正文供管理员恢复；彻底删除仅限管理员。
-- 回复计数只在 visible -> deleted/hidden、hidden -> visible 或物理删除时变化。
CREATE OR REPLACE FUNCTION public.comment_moderate(
  p_comment_id uuid,
  p_action text,
  p_account_id text,
  p_is_admin boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_row public.comments%ROWTYPE;
  v_root uuid;
BEGIN
  IF p_action NOT IN ('delete', 'hide', 'restore', 'purge') THEN
    RAISE EXCEPTION '评论操作无效';
  END IF;
  IF p_action <> 'delete' AND NOT p_is_admin THEN
    RAISE EXCEPTION '需要管理员权限';
  END IF;

  SELECT * INTO v_row FROM public.comments WHERE id = p_comment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '评论不存在'; END IF;
  IF p_action = 'delete' AND NOT p_is_admin AND v_row.author_account_id <> p_account_id THEN
    RAISE EXCEPTION '只能删除自己的评论';
  END IF;

  v_root := v_row.root_id;

  IF p_action = 'delete' THEN
    IF v_row.status = 'visible' AND v_root IS NOT NULL THEN
      UPDATE public.comments SET reply_count = GREATEST(0, reply_count - 1) WHERE id = v_root;
    END IF;
    UPDATE public.comments
       SET status = 'deleted', content = '', deleted_at = now()
     WHERE id = p_comment_id;
  ELSIF p_action = 'hide' THEN
    IF v_row.status <> 'visible' THEN RAISE EXCEPTION '仅正常评论可隐藏'; END IF;
    IF v_root IS NOT NULL THEN
      UPDATE public.comments SET reply_count = GREATEST(0, reply_count - 1) WHERE id = v_root;
    END IF;
    UPDATE public.comments SET status = 'hidden', hidden_at = now() WHERE id = p_comment_id;
  ELSIF p_action = 'restore' THEN
    IF v_row.status <> 'hidden' THEN RAISE EXCEPTION '仅隐藏评论可恢复'; END IF;
    IF v_root IS NOT NULL THEN
      UPDATE public.comments SET reply_count = reply_count + 1 WHERE id = v_root;
    END IF;
    UPDATE public.comments SET status = 'visible', hidden_at = NULL WHERE id = p_comment_id;
  ELSIF p_action = 'purge' THEN
    IF v_row.status = 'visible' AND v_root IS NOT NULL THEN
      UPDATE public.comments SET reply_count = GREATEST(0, reply_count - 1) WHERE id = v_root;
    END IF;
    -- 删除中间回复时保留其下回复：先把直接子回复上移到主楼层，
    -- 避免 parent_id ON DELETE SET NULL 后违反 replies 的 root/parent 形状约束。
    -- 删除主评论时 v_root 为 NULL，其子回复会随 root_id ON DELETE CASCADE 一起清理。
    IF v_root IS NOT NULL THEN
      UPDATE public.comments
         SET parent_id = v_root
       WHERE parent_id = p_comment_id;
    END IF;
    DELETE FROM public.comments WHERE id = p_comment_id;
  END IF;

  RETURN jsonb_build_object('success', true, 'action', p_action, 'id', p_comment_id);
END $$;

-- 点赞原子切换：锁定评论计数行，避免并发 insert/delete 后重复加减。
CREATE OR REPLACE FUNCTION public.comment_toggle_like(
  p_comment_id uuid,
  p_account_id text,
  p_liked boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_count integer;
  v_changed boolean := false;
BEGIN
  IF p_account_id IS NULL OR btrim(p_account_id) = '' THEN
    RAISE EXCEPTION '缺少点赞账号';
  END IF;

  SELECT like_count INTO v_count
    FROM public.comments
   WHERE id = p_comment_id AND status = 'visible'
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION '评论不存在或不可点赞';
  END IF;

  IF p_liked THEN
    INSERT INTO public.comment_likes (comment_id, account_id)
    VALUES (p_comment_id, p_account_id)
    ON CONFLICT (comment_id, account_id) DO NOTHING;
    GET DIAGNOSTICS v_changed = ROW_COUNT;
    IF v_changed THEN
      v_count := v_count + 1;
      UPDATE public.comments SET like_count = v_count WHERE id = p_comment_id;
    END IF;
  ELSE
    DELETE FROM public.comment_likes
     WHERE comment_id = p_comment_id AND account_id = p_account_id;
    GET DIAGNOSTICS v_changed = ROW_COUNT;
    IF v_changed THEN
      v_count := GREATEST(0, v_count - 1);
      UPDATE public.comments SET like_count = v_count WHERE id = p_comment_id;
    END IF;
  END IF;

  RETURN jsonb_build_object('liked', p_liked, 'like_count', v_count);
END $$;

ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comment_likes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.comments FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.comment_likes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.comments TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.comment_likes TO service_role;

REVOKE ALL ON FUNCTION public.comment_create(text, text, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.comment_create(text, text, text, uuid)
  TO service_role;

REVOKE ALL ON FUNCTION public.comment_moderate(uuid, text, text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.comment_moderate(uuid, text, text, boolean)
  TO service_role;

REVOKE ALL ON FUNCTION public.comment_toggle_like(uuid, text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.comment_toggle_like(uuid, text, boolean)
  TO service_role;

COMMIT;

-- 提交后只读验证：预期两张表、函数各 1 行，anon 无表权限。
SELECT table_name
  FROM information_schema.tables
 WHERE table_schema = 'public'
   AND table_name IN ('comments', 'comment_likes')
 ORDER BY table_name;

SELECT has_table_privilege('anon', 'public.comments', 'SELECT') AS anon_select,
       has_table_privilege('anon', 'public.comments', 'INSERT') AS anon_insert,
       has_function_privilege('anon', 'public.comment_toggle_like(uuid,text,boolean)', 'EXECUTE') AS anon_like_exec;
