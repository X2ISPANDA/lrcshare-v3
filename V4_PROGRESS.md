# LrcShare v4 开发进度与交接记录

> 最后更新：2026-12-22  
> 当前分支：`feature/user-auth-submissions`  
> 文档用途：记录 v4 已完成内容、验证证据、部署版本、未完成事项和下一步顺序。后续每完成一个阶段，都应同步更新本文档，避免只依赖聊天上下文。

---

## 0. 会话交接（2026-12-22 最新）

### 0.1 代码与分支

- 分支 `feature/user-auth-submissions`，最新提交 `bfd3f1b`，已推送 `origin/feature/user-auth-submissions`。
- 该提交含 87 个文件（`sql/28`~`sql/38`、账号/评论/后台云函数与前端、本文件），**不含** `src/data/changelog.ts`、`CHANGELOG.md`、README 能力条目。
- 提交信息末行已写明豁免理由：更新日志与 README 能力条目待 v4 账号体系完成并合入主站后再补。
- `changelog.ts` / `CHANGELOG.md` 已还原到 `2026-12-14` 状态，工作区干净。
- 未合并 `main`，未切换正式站。

### 0.2 线上部署

| 项 | 值 |
| --- | --- |
| v4 地址 | <https://v4.lrcshare.com>、<https://lrcshare-v4.netlify.app> |
| 当前 Production Deployment | `6b29d75d7720007c189cd25c` |
| 入口 | `app-DuB91Ydc.js` |
| 构建模式 | `npm run build -- --mode v4`；`VITE_COMMENTS_ENABLED=true`、`VITE_MAIL_BASE=https://lrcshare-v4.netlify.app`、`VITE_IMAGE_BACKUP_URL=` |
| 部署命令 | `npx --yes netlify-cli@latest deploy --prod --no-build --dir=dist --functions=netlify/functions --site=a5603d24-bbc3-46f5-872a-a06e0128eb6f` |

### 0.3 环境事实（重要，勿混淆）

- v4 站点连接的认证库是远程共享 Supabase 的**测试库**，项目 ref `gsgtuzjzhruynrjvlhpu`，`AUTH_DB_SCHEMA=identity`。
- `.env.v4.local` 中的 `AUTH_DATABASE_URL` 指向另一个 Neon 库（`neondb`），**不要**用它判断或操作 v4 认证库。
- v4 后台走 Supabase Auth，与前台 Better Auth 是两套登录态：入口 `https://v4.lrcshare.com/admin/login`，账号 `v4-admin@lrcshare.test`。`.test` 是保留域名收不到邮件，密码只能经 Admin API 重置；密码未写入本文件。
- v4 Supabase 项目的 Site URL 仍是 `localhost:3000`，因此邮件类链接错误；要用邮件流程需先在控制台改为 `https://v4.lrcshare.com` 并加 Redirect URLs。
- 用户在 `pjcjxvqzueageulvpury` 项目建过一个账号，与 v4 无关；若它是正式主站项目，该账号应清理。

### 0.4 已完成

- 账号体系：注册/验证/找回/改绑邮箱、登录会话、公开资料、我的投稿、邀请激活。
- 账号安全：TOTP 二步验证 + 10 个一次性备用码 + 信任设备 30 天，开启/关闭/重置均需密码确认。
- 评论：全站按路径共用评论区、两级回复、点赞、本人删除；管理员隐藏/恢复/彻底删除；已删除且无子回复不再残留占位。
- 后台：评论管理批量操作 + 时间范围/路径/关键词筛选 + 前端分页；AccountsView（两张表）、BannedIpsView、DoubtsView、MailLogsView 统一 `AdminTable` + 移动端卡片；`AdminTable` 增加 `#empty` 插槽；状态筛选补中文 placeholder；日期控件与分页中文化（注册 `dayjs/locale/zh-cn`）。
- 一次性 E2E 账号及关联数据已物理清理，认证库仅剩真实账号 `XgI3g7mrWP4DB8KACWOxgS1fCvtxyi57`。

### 0.5 下一步（按顺序）

0. ✅ 已完成补充（2026-12-22）：P2 类型治理——旧后台 24 个 `DefaultRow` 类型错误已清零，`npm run type-check` 退出码 0（详见 [5.1](#51-最近一次验证结果) 与第 8 节最新日志）。
0. ✅ 已完成补充（2026-12-22）：GoTrue 多实例告警已消除——前台 `supabase` 客户端退出登录态管理（独立 `storageKey` + 关闭会话持久化/自动刷新/URL 会话探测），后台路由守卫改读 `supabaseAdmin`；本地 `localhost:17321` 实测首页与 `/admin/login` 控制台均无该告警。
0. ✅ 已完成补充（2026-12-22）：`vite-ssg` 28.3.0 → **29.1.0**、`@unhead/vue` 2.1.17 → **3.5.5**（29 内置 unhead v3 与项目 v2 冲突，必须同步升级），控制台 `VUE_ROUTER_R0025` 告警消除；v4 构建成功且 SSG 页面数不变（778/469/354/45/4），**尚未部署**。
0. ✅ 已完成补充（2026-12-22）：C 组补测全部通过——有子回复的删除占位、后台评论批量隐藏/恢复/彻底删除、错误 TOTP 锁定、回复邮件真实送达（用户确认收到）；一次性账号与全部测试数据已物理清理。
1. **更新日志清单（只在合入主分支时写，不得在测试分支写）**，共三条：
   - 账号体系：注册 / 验证 / 找回 / 会话 / 我的投稿，账号归属与公开贡献者身份分开记录。
   - 评论区：验证邮箱后可评论、两级回复、点赞、本人删除；管理员可隐藏 / 恢复 / 彻底删除。
   - 账号安全与后台：TOTP 二步验证 + 备用码 + 信任设备；后台评论管理与表格统一。
   同时补 `README.md` 功能清单与数据库演进（`sql/28`~`sql/38`），措辞改为上线口径，不得再写“v4 测试中”。
2. 未实测分支：有子回复的删除占位、错误 TOTP 锁定、手机真实扫码、信任设备自然到期、回复邮件真实送达、后台批量操作与筛选的用户实测。
3. P1 历史贡献者合并业务决策（作品归属回填、旧作者页别名、重名/冲突合并）。定案前 `show_in_contributors` / `is_owner` 只是记录，前台仍读 `public.contributors`。
4. 正式迁移需单独审批：正式 Supabase 执行 SQL、环境变量、域名切换、历史评论迁移。
5. 已知未改：`SubmissionsView` 批量审核弹窗与 `UsageView` IP 明细仍是裸 `el-table`（位于弹窗/嵌套区域，套 `AdminTable` 会破坏布局）。

### 0.6 工作区注意

- 未跟踪且刻意不提交：`mtw-plugin/`、`.worktrees/`、`.trae/`、`.trae-html-share-packages/`、`docs/code-review/`、`about-page-rewrite.md`、`.tmp-v4-restore.log`。
- 临时脚本一律放 `C:\Users\xmy32\AppData\Local\Temp` 并删除，不落工作区。

---

## 1. 环境与发布信息

| 项目 | 当前记录 |
| --- | --- |
| v4 访问地址 | <https://v4.lrcshare.com> |
| Netlify Site ID | `a5603d24-bbc3-46f5-872a-a06e0128eb6f` |
| Netlify 站点名 | `lrcshare-v4` |
| 当前已知最新 Production Deployment | `6b29d75d7720007c189cd25c`（后台表格统一 + 中文日期 + 评论占位过滤，入口 `app-DuB91Ydc.js`） |
| 最新 Unique URL | <https://6b29d75d7720007c189cd25c--lrcshare-v4.netlify.app> |
| 认证体系 | Better Auth；v4 前台普通用户与 Supabase 后台管理员是两套登录态 |
| 前台认证表方向 | v4 远程共享 Supabase 测试库 `identity` schema；`sql/32`、`sql/34`、`sql/37`、`sql/38` 为当前路线 |
| 本地环境样例 | [`.env.v4.example`](./.env.v4.example) |
| 真实密钥文件 | `.env.v4.local`（已被 Git 忽略；禁止把密码、连接串、service role key、AUTH_SECRET 写入本文档或聊天记录） |

> **环境口径（2026-12-21 用户纠正）**：本文档中的“v4 生产部署 / Production Deployment”仅指 Netlify v4 站点的生产别名发布（`--prod` 到 Site `a5603d24-...`）；v4 站点当前连接的是**远程共享 Supabase 云测试库**（Netlify `AUTH_DATABASE_URL` 与本地 `.env.v4.local` 的 `V4_SUPABASE_*` 指向同一项目，schema 为 `identity`），不是本地一次性空库，也**不是正式主站数据库迁移或 `master` 发布**。正式主站 SQL 迁移、正式环境变量与域名切换需待 v4 完整验收后另行审批。另注意：本地 `.env.v4.local` 中的 `AUTH_DATABASE_URL` 指向另一个 Neon 库（无 `identity` 业务表），不能把 `sql/38` 等认证 DDL 执行到该 Neon 库。

已验证可用的 v4 发布命令形式：

```bash
npm run build

npx --yes netlify-cli@latest deploy --prod --no-build \
  --dir=dist \
  --functions=netlify/functions \
  --site=a5603d24-bbc3-46f5-872a-a06e0128eb6f
```

发布前必须确认构建产物读取的是 v4 的 `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` / `VITE_MAIL_BASE` 等变量，不能误用正式主站环境。未经用户明确确认，不操作正式 Supabase、正式主站、生产环境变量或正式发布切换；不主动 commit / push。

---

## 2. 状态图例

- ✅ **已完成并在 v4 验收**：代码、构建、部署和浏览器/接口验证有明确记录。
- 🟡 **代码或 SQL 已具备，尚未完整启用/验收**：例如功能开关关闭、数据库执行状态待核对、尚未做端到端验收。
- ⬜ **未开发或待业务决策**：尚不能直接开始编码，需要先确认方案、数据口径或迁移策略。
- 🔒 **生产发布事项**：v4 测试环境结论不等于正式主站发布许可，需单独审批生产 SQL、环境变量、域名和回滚方案。

---

## 3. 当前已完成内容总览

### 3.1 v4 独立站点与函数部署

- ✅ v4 使用独立 Netlify 站点和独立环境，不复用正式主站发布流程。
- ✅ [`netlify.toml`](./netlify.toml#L17-L22) 为 `feature/user-auth-submissions` 分支配置完整 Vue SSG 构建和 `dist` 发布目录；普通 Netlify 函数站点配置仍保留。
- ✅ [`netlify.toml`](./netlify.toml) 已配置 `/api/auth/*`、账号资料、邮箱换绑、我的投稿、投稿创建、评论、管理员账号、邀请接受、邮件短链等函数路由。
- ✅ 最新部署 `6b294d4e` 输出 `Deploy is live!`，部署规模 1886 files / 17 个函数入口（实际上传 1720 files）；此前 `6b29215b` 同为 1886 files / 17 functions，`6b28daa8` 记录为 1884 files / 16 functions（实际上传 1718 files）。
- ✅ 当前工作区有大量既有未提交改动；不能把所有 `git status` 中的文件都视为最近一次侧栏任务的改动。提交前需要按功能分组，并先阅读项目 Git 提交与文档约束。

### 3.2 普通用户认证、邮箱验证与密码找回

代码入口：

- 服务端认证配置：[`netlify/functions/_lib/auth.mjs`](./netlify/functions/_lib/auth.mjs)
- 前端认证客户端：[`src/lib/authClient.ts`](./src/lib/authClient.ts)
- 登录/注册/找回/重置/验证页面：[`src/views/auth/`](./src/views/auth/)
- 路由：[`src/router/index.ts`](./src/router/index.ts#L35-L42)（登录、注册、找回/重置、验证短链、邀请激活）

已完成：

- ✅ 邮箱密码注册、登录、退出、会话恢复。
- ✅ 注册后发送验证邮件，支持重新发送验证邮件。
- ✅ Better Auth 邮箱验证回调和项目自定义短链验证页：
  - `/verify-email`
  - `/v/:code`
- ✅ 忘记密码、重置密码和重置邮件短链。
- ✅ 验证邮件/重置邮件短票据只保存 SHA-256 短码哈希和加密后的原始 token，相关 SQL 为 [`sql/31-auth-email-short-links.sql`](./sql/31-auth-email-short-links.sql)。
- ✅ 服务端配置了认证、发信、重置、换绑等速率限制和 Cookie/可信来源策略。
- ✅ 未登录访问 `/account/**` 会跳转登录并携带 `redirect`。
- ✅ **口径（2026-12-21 用户确认）：未完成邮箱验证的账号视为注册未完成**。守卫已收紧为整个 `/account/**` 都要求 `emailVerified`，未验证统一重定向到公开的 `/verify-email` 引导页（保留 `redirect` 回跳目标），引导页支持重发验证邮件、“我已完成验证”复查和“使用正确邮箱重新注册”；歌曲页投稿入口的未验证跳转也已从 `/account/submissions?verify=1` 改到该引导页。AccountLayout 内原验证 Alert/重发逻辑作为纵深防御保留。
- ✅ 上述守卫收紧与引导页已随 `6b28daa8` 部署，并用一次性未验证账号完成浏览器实测：未登录跳登录、未验证登录后访问 `/account/submissions` 与 `/account/profile` 均跳 `/verify-email?redirect=...`；引导页错误反馈、重发验证邮件、手动验证后进入用户中心均通过，测试账号和数据已清理。

### 3.3 用户中心框架与左侧菜单

代码入口：

- 布局：[`src/layouts/AccountLayout.vue`](./src/layouts/AccountLayout.vue)
- 路由：[`src/router/index.ts`](./src/router/index.ts#L43-L54)（`/account` 父路由与 4 个子页面）
- 资料页：[`src/views/account/ProfileView.vue`](./src/views/account/ProfileView.vue)
- 我的投稿：[`src/views/account/MySubmissionsView.vue`](./src/views/account/MySubmissionsView.vue)

已完成：

- ✅ `/account` 默认重定向到 `/account/submissions`。
- ✅ 桌面端为 224px 白色左侧菜单卡片，菜单项包含图标、文案、浅粉高亮和 sticky 跟随。
- ✅ 移动端菜单在白色卡片内部横向滑动，不使用抽屉，不造成整页横向溢出。
- ✅ 菜单包含：
  1. 我的投稿：`/account/submissions`
  2. 公开资料：`/account/profile`
  3. 投稿歌词：`/account/submit`
  4. 歌曲分享：`/account/music-share/submit`
  5. 账号安全：`/account/profile#security`
- ✅ 账号安全锚点可从菜单进入；[`src/main.ts`](./src/main.ts#L45-L75) 会等待异步 ProfileView 挂载，硬刷新 `/account/profile#security` 也能定位，并避开 sticky 全局导航。
- ✅ 邮箱未验证提示和“重新发送验证邮件”逻辑保留。
- ✅ `<KeepAlive :include="['SubmitView', 'MusicShareSubmitView']">` 保留，切换菜单不会丢失两个投稿表单状态。
- ✅ 浏览器验收：
  - 桌面宽屏：左侧菜单、高亮、锚点定位正常；安全卡片顶部距全局头部底部约 26px。
  - 390px 移动模拟：`document.documentElement.scrollWidth = 390`，无整页横向溢出；菜单内容宽度 536px、容器 341px，可内部横滑到“账号安全”。
  - 移动硬刷新 `#security`：自动滚动到安全卡片，`sectionTop=80`、头部底部 64、间距 16。

### 3.4 公开资料、联系方式与账号安全

代码入口：[`src/views/account/ProfileView.vue`](./src/views/account/ProfileView.vue)

已完成：

- ✅ 昵称、QQ 号、个人简介、是否公开简介。
- ✅ QQ 数字邮箱/QQ 号头像识别与默认昵称首字头像。
- ✅ 13 个固定联系方式输入项：QQ、微信、B 站、GitHub、博客、抖音、微博、Twitter/X、小红书、网易云、主页、电话、手机号。
- ✅ 联系方式前端逐项校验，保存时跳过空值。
- ✅ `contact_value.email` 作为投稿/歌曲分享/后台通知实际使用的字段，不在联系方式网格中展示，但保存资料时会原样透传，避免被前端全量覆盖丢失。
- ✅ “在公开作者页显示联系方式”开关。
- ✅ “有人回复我的评论时发送邮件通知”开关，对应 `notify_comment_reply` 字段。
- ✅ 账号安全卡片：
  - 只读展示登录邮箱和验证状态；
  - 当前密码、新密码、确认新密码；
  - 前端校验当前密码非空、新密码长度 8–128、两次输入一致；
  - 调用 `authClient.changePassword`；
  - “修改后退出其他设备上的登录状态（当前设备保持登录）”默认勾选；
  - 对 `INVALID_PASSWORD`、`CREDENTIAL_ACCOUNT_NOT_FOUND`、`PASSWORD_TOO_SHORT`、`PASSWORD_TOO_LONG` 等错误做中文映射。
- ✅ 修复移动端改密复选框长文案不换行问题：复用已有 `profile-checkbox` 样式类；复验 label 的 `white-space` 为 `normal`，高度 42px，文案正常换两行。
- ✅ **邮箱换绑（已上线并完成真实邮件 E2E，2026-12-21）**：
  - 采用 Better Auth 1.7.30 原生 `POST /api/auth/change-email` 的一步式流程：已验证登录会话发起，确认邮件发送至**新邮箱**，点击 `/v/:code` 短链后由 `/api/email-link/verify` 透传 BA `/verify-email` 完成换绑；不要求当前密码（用户已确认）。
  - [`netlify/functions/_lib/auth.mjs`](./netlify/functions/_lib/auth.mjs)：开启 `user.changeEmail.enabled`；新增 `/change-email` 限流（1 小时 5 次）；发信回调解析 JWT `requestType === "change-email-verification"`，切换专属邮件模板，短链加密存储逻辑与普通验证完全复用；**无新增 SQL、无新增环境变量**（短链/发信日志的 `purpose` 仍用 `verify-email`，其 CHECK 约束无需扩展）。
  - [`netlify/functions/_lib/auth-mailer.mjs`](./netlify/functions/_lib/auth-mailer.mjs)：新增 `sendChangeEmailEmail`（“确认换绑邮箱”主题/文案）。
  - 新增 [`netlify/functions/account-email-change.mjs`](./netlify/functions/account-email-change.mjs) 与 `/api/account/email/change` 路由：同源校验 → `requireVerifiedUser`（强制已验证）→ 邮箱格式/长度/同邮箱校验 → 用户级固定窗口频控（复用 `identity.auth_rate_limit`，60 秒 20 次，防登录态邮箱枚举）→ SQL `lower(email)` 查重，占用返回 `409 EMAIL_TAKEN` 明确中文提示 → 调用 `getAuth().api.changeEmail` 发信。
  - [`src/views/account/ProfileView.vue`](./src/views/account/ProfileView.vue)：仅已验证账号显示“换绑邮箱”按钮和对话框（新邮箱 + 确认新邮箱，前端校验格式/一致性/与当前邮箱不同）；未验证账号不显示入口；成功后提示去新邮箱点击链接。
  - [`src/views/auth/VerifyShortLinkView.vue`](./src/views/auth/VerifyShortLinkView.vue)：依据 BA 返回体区分结果——换绑成功返回 `user.email`（普通验证为 `user:null`），显示“邮箱换绑成功，登录邮箱已更新为 …”并引导至 `/account/profile#security`。
  - 已知可接受边界：查重与 BA 发信之间存在秒级 TOCTOU 竞态，若邮箱恰在其间被注册，BA 防枚举分支会静默返回成功但不发信；正常路径由前置 409 拦截。
  - 线上 E2E 证据（Deployment `6b28daa8`）：无会话 401、恶源 Origin 403、登录态非法邮箱 400 `INVALID_EMAIL`、同邮箱 400 `EMAIL_SAME`、真实换绑 200 `{status:true}`；邮件与短链落库（`auth_email_verification_link.id=2`、`auth_email_send_log.id=3`）；用户在 QQ 邮箱点击「确认换绑邮箱」链接后，短链 `used_at=2026-12-21T08:29:00.308Z` 原子消费，`identity.auth_user.email` 更新为 `254716908@qq.com`、`emailVerified` 保持 true；`GET /api/account/profile` 直查库返回新邮箱（200）。换绑后旧会话不失效（本次未开 `revokeOtherSessions`，与 UI 文案一致）；BA `cookieCache` 5 分钟内 `get-session` 可能暂返回旧邮箱，到期自动回源，非缺陷。
  - 未覆盖：`409 EMAIL_TAKEN` 与 `429` 登录态实测（生产库仅 1 个账号，造第二个账号或触发 21 次/分均会产生额外数据/邮件，经用户选择 A 方案后未做；代码路径已复核）；换绑弹窗的浏览器点击流程由等价的同源 fetch 用例覆盖，用户本人完成了邮件链接页的最终操作并确认成功。

### 3.5 我的投稿与服务端投稿鉴权

相关 SQL：[`sql/28-user-submission-ownership.sql`](./sql/28-user-submission-ownership.sql)

相关函数：

- [`netlify/functions/account-submissions.mjs`](./netlify/functions/account-submissions.mjs)
- [`netlify/functions/submission-create.mjs`](./netlify/functions/submission-create.mjs)
- [`netlify/functions/account-profile.mjs`](./netlify/functions/account-profile.mjs)
- [`netlify/functions/_lib/user-http.mjs`](./netlify/functions/_lib/user-http.mjs)

已完成：

- ✅ `submissions` 和 `music_shares` 增加 `submitter_account_id`，只保存 Better Auth 用户 ID，不创建跨库外键。
- ✅ “我的投稿”按 `submitter_account_id = 当前会话用户 ID` 查询，不通过 `contributor_id` 推断账号归属。
- ✅ 账号查询和投稿创建通过服务端校验 Better Auth 会话；投稿入口还会校验邮箱验证状态。
- ✅ SQL 脚本包含收回匿名 `INSERT` 权限的方向，避免继续走旧匿名投稿路径。
- ✅ 歌词投稿、歌曲分享投稿保留原有批量、查重、规范化、审核字段和通知等业务逻辑；账号化是在原链路上增加鉴权和归属，不是重写审核系统。
- 🟡 `sql/28` 在当前 v4 数据库的实际执行状态本会话未重新连库核对；后续做数据迁移或生产发布前应用只读 SQL/接口再次确认列、索引和 GRANT/REVOKE。

### 3.6 历史贡献者邀请激活

相关 SQL：[`sql/37-contributor-invite-activation.sql`](./sql/37-contributor-invite-activation.sql)

相关代码：

- 管理员账号/作者管理：[`src/views/admin/AccountsView.vue`](./src/views/admin/AccountsView.vue)
- 管理员接口：[`netlify/functions/admin-accounts.mjs`](./netlify/functions/admin-accounts.mjs)
- 受邀人激活页：[`src/views/auth/InviteAcceptView.vue`](./src/views/auth/InviteAcceptView.vue)
- 激活接口：[`netlify/functions/invite-accept.mjs`](./netlify/functions/invite-accept.mjs)
- 邀请存储：[`netlify/functions/_lib/invite-store.mjs`](./netlify/functions/_lib/invite-store.mjs)

已完成：

- ✅ `sql/37-contributor-invite-activation.sql` 已在 v4 测试库执行，无需重复执行。
- ✅ 管理员后台支持历史贡献者列表、生成/重新生成一次性邀请链接、作废邀请、查看邀请状态和有效期。
- ✅ 邀请令牌 30 天有效，库内仅保存 SHA-256 哈希；明文链接只在管理员生成时展示一次。
- ✅ 受邀人通过 `/invite` 填写真实邮箱、6 位邮箱验证码并设置密码后激活；验证码 10 分钟有效、最多校验 5 次。
- ✅ 已完成真实邮件验证码激活 E2E；测试账号、测试邀请、验证码、会话和 credential 等关联测试数据已清理。
- ✅ 当前没有批量给全部历史贡献者生成或发送邀请；后续是否批量邀请需要单独确认名单、邮件内容和发送节奏。

### 3.7 评论系统（已启用并完成浏览器 E2E；一处引导链接修复待重新部署）

相关 SQL：[`sql/33-comments.sql`](./sql/33-comments.sql)

相关代码：

- 前端组件：[`src/components/comments/`](./src/components/comments/)
- 前端 API/类型：[`src/lib/comments.ts`](./src/lib/comments.ts)
- 用户评论函数：[`netlify/functions/comments.mjs`](./netlify/functions/comments.mjs)
- 管理员评论函数：[`netlify/functions/admin-comments.mjs`](./netlify/functions/admin-comments.mjs)
- 回复邮件通知：[`netlify/functions/_lib/comment-notify.mjs`](./netlify/functions/_lib/comment-notify.mjs)
- 后台评论管理：[`src/views/admin/CommentsView.vue`](./src/views/admin/CommentsView.vue)
- 全局挂载位置：[`src/layouts/DefaultLayout.vue`](./src/layouts/DefaultLayout.vue#L37-L44)

已完成：

- ✅ v4 远程共享 Supabase 测试库已执行 [`sql/33-comments.sql`](./sql/33-comments.sql)：`public.comments`、`public.comment_likes`、`comment_create`、`comment_moderate`、`comment_toggle_like` 均已在库。
- ✅ 评论 API 已完成真实 E2E：游客读取、未登录 `401`、未验证 `403 EMAIL_NOT_VERIFIED`、主评论/两级回复、点赞与取消、回复计数、`rootId` 展开、自删软删均通过；测试评论与限流键已清理，`public.comments` 复核为 0 行。
- ✅ 评论开关为构建期变量 `VITE_COMMENTS_ENABLED`；已用 `--mode v4 VITE_COMMENTS_ENABLED=true VITE_MAIL_BASE=https://lrcshare-v4.netlify.app VITE_IMAGE_BACKUP_URL=` 构建并随 `6b29215b` 部署（入口 `app-d5PDgKQd.js`），线上评论 UI 已启用。
- ✅ 关闭时 `showComments` 直接为 `false`；开启时也会排除 `/account`、`/admin`、登录/验证、`/r/`、`/v/` 等页面；E2E 中稳定加载后这些页面均无评论区。
- ✅ 2026-12-21 已用一次性隔离账号完成歌曲页（`/song/e00ab648-e47e-40d7-b141-74cabfd488c8`）浏览器 E2E：游客只读且“去登录”携带 `redirect`；未验证账号显示验证引导；已验证账号主评论、二级回复、点赞/取消、刷新持久化、`rootId` 展开回复、主评论与回复自删（显示“该评论已删除”）全部通过；测试评论、点赞与限流键已物理清理，`public.comments` / `public.comment_likes` 复核为 0。
- ✅ 2026-12-22 评论管理后台已统一到 `AdminTable` 并随 `6b29d2da` 部署：行选择 + 批量隐藏/恢复/彻底删除、状态（默认“全部状态”）+ 日期范围 + 页面路径 + 内容关键词筛选、前端分页 10/20/50、移动端卡片、列宽改 `min-width` + `show-overflow-tooltip`（去掉操作列 `fixed`）。后端 [`admin-comments.mjs`](./netlify/functions/admin-comments.mjs) 的 list 新增 `keyword`/`from`/`to`，`limit` 上限提到 500，moderate 支持 `commentIds`（上限 200）并汇总成功/失败。已知边界：已删除评论正文已清空，内容关键词搜不到；批量彻底删除主评论会级联删回复。
- ✅ 无子回复的已删除主评论过滤已随 `6b29d2da` 部署（[`comments.mjs`](./netlify/functions/comments.mjs#L55-L64)），线上 `/api/comments?path=/` 返回空列表，截图中的残留占位已不再出现；**有子回复的占位分支已于 2026-12-22 补测通过**：主评论+子回复存在时删除主评论，前台显示「该评论已删除」+「查看 1 条回复」，再删子回复后占位消失并回到「还没有评论，来抢沙发。」。
- 🐛 E2E 发现并已修复、已部署（`6b294d4e`，入口 `app-CaMP71RI.js`）：未验证账号看到的“前往用户中心”文案与实际链接 `/login?redirect=...` 不一致。已改为游客保留“去登录”→ `loginTarget`；已登录未验证显示“前往邮箱验证”→ 新增 `verifyEmailTarget`（`/verify-email?redirect=<当前路径>`，由 VerifyEmailView 验证成功后回跳），见 [`CommentThread.vue`](./src/components/comments/CommentThread.vue#L32-L35)。部署后线上冒烟：三域名均引用 `app-CaMP71RI.js`，线上 JS 含“前往邮箱验证”与 `verify-email?redirect=` 拼接、旧文案 0 处；独立浏览器游客视角歌曲页“去登录”href 精确为 `/login?redirect=%2Fsong%2Fe00ab648-e47e-40d7-b141-74cabfd488c8`，页面无“前往邮箱验证/前往用户中心”，控制台无 error。已登录未验证分支的线上点击复验仍待一次性未验证账号（本次按用户选择不新建账号）。
- ✅ 后台已有评论管理路由 `/admin/comments`，支持按状态、页面路径查询，以及隐藏、恢复、彻底删除；后台审核与回复邮件真实送达本轮尚未验收（自回复按 [`comment-notify.mjs`](./netlify/functions/_lib/comment-notify.mjs#L48-L51) 既有逻辑跳过通知）。

### 3.8 历史贡献者迁移与只读审计

相关 SQL：

- [`sql/34-account-profiles.sql`](./sql/34-account-profiles.sql)：扩展 `identity.auth_user` 资料、联系方式、通知、作者目录和历史贡献者绑定字段。
- [`sql/35-contributor-account-migration.sql`](./sql/35-contributor-account-migration.sql)：创建 `identity.contributor_account_map` 审阅映射表并填充候选映射；默认不修改 `auth_user`，不回填作品。
- [`sql/36-contributor-account-readonly-audit.sql`](./sql/36-contributor-account-readonly-audit.sql)：纯只读审计脚本，盘点显式绑定、邮箱候选、冲突、历史作品引用和投稿归属。

当前口径：

- ✅ 管理员账号页已支持维护 `show_in_contributors` 和 `contributor_legacy_id`。
- ✅ 明确不通过同邮箱、同 ID 或候选映射自动认领历史作品。
- ⬜ 历史作品归属回填、旧作者页别名、冲突邮箱/重名贡献者合并、批量邀请策略仍需业务决策。
- 🔒 `sql/35` / `sql/36` 的结论用于审阅，不构成正式主站库直接迁移许可；正式执行前需要备份、灰度和回滚方案。

### 3.9 账号 2FA/TOTP 与备用恢复码（已部署并完成隔离 E2E）

- ✅ [`sql/38-two-factor.sql`](./sql/38-two-factor.sql) 已在 v4 远程共享 Supabase 测试库执行并只读核对：`identity.auth_user` 新增 `"twoFactorEnabled" boolean NOT NULL DEFAULT false`；新表 `identity.auth_two_factor` 含 id/secret/加密备用码/`"userId"` 唯一约束/`verified`/失败计数/锁定时间；RLS 启用，`service_role` 有 SELECT/INSERT/UPDATE/DELETE，`anon`/`authenticated` 无授权；按用户确认删除了冗余的 `auth_two_factor_user_id_idx` 普通索引（仅保留唯一约束自动创建的唯一索引与 secret 索引）。
- ✅ 服务端 [`auth.mjs`](./netlify/functions/_lib/auth.mjs#L142-L157) 接入 Better Auth `twoFactor`（issuer `LrcShare`、`twoFactorTable: 'auth_two_factor'`、10 个加密备用码、TOTP 6 位/30 秒、信任设备 30 天）；客户端 [`authClient.ts`](./src/lib/authClient.ts) 接入 `twoFactorClient`，`AuthUser` 增加可选 `twoFactorEnabled`。
- ✅ UI：[`TwoFactorSection.vue`](./src/components/account/TwoFactorSection.vue) 提供密码确认、浏览器本地二维码/手动密钥、10 个备用码一次性展示与保存确认、6 位 TOTP 确认绑定、重新生成备用码、密码确认关闭；[`LoginView.vue`](./src/views/auth/LoginView.vue) 在 `/login` 页内切换 TOTP/备用码第二步挑战，支持信任设备、错误提示与返回密码登录。
- ✅ 随 `6b29215b` 部署后，用一次性账号完成绑定 → TOTP 登录 → 备用码一次性登录 → 重新生成（旧备用码全部失效、新码可用）→ 信任设备（库内新增 `trust-device-*` 记录，同浏览器免挑战）→ 清除 trust 记录后 TOTP 登录 → UI 关闭 2FA（`twoFactorEnabled` 复位、`auth_two_factor` 行与 trust 记录删除）全链路 E2E；账号及全部关联数据已物理清理。
- 未覆盖：真实手机扫码、信任设备 30 天自然到期；错误 TOTP/账号锁定路径已于 2026-12-22 用一次性账号补测通过（单次挑战错 5 次 → `400 TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE` 并作废 two-factor cookie；累计错 10 次 → 库内 `failedVerificationCount=10`、`lockedUntil` +15 分钟 → 后续校验 `429 ACCOUNT_TEMPORARILY_LOCKED`）；本期不做管理员重置/关闭他人 2FA。

---

## 4. 已知部署记录

以下为当前聊天和交接记录中可确认的 v4 Production Deployment；更早的基础环境部署以 Netlify 后台记录为准。

| 日期 | Deployment ID | 内容 | 状态 |
| --- | --- | --- | --- |
| 2026-12-22 | `6b29d75d7720007c189cd25c` | 后台表格统一：AccountsView（2 表）/BannedIps/Doubts/MailLogs 接入 `AdminTable` + 移动端卡片；`AdminTable` 新增 `#empty` 插槽；CommentsView 补中文 placeholder；App.vue 注册 dayjs 中文语言包（入口 `app-DuB91Ydc.js`） | 已部署 `Deploy is live!`；两域名 hash、`/admin/login`、4 个页面分包、评论 API 均 200；窄屏卡片与日期面板中文待用户目视确认 |
| 2026-12-22 | `6b29d2da3c261eba2413d036` | 评论管理统一 `AdminTable` + 批量（隐藏/恢复/彻底删除）+ 时间范围/路径/内容筛选 + 前端分页；无子回复的已删除主评论不再返回；后台默认状态改“全部状态”（入口 `app-BF95ov1E.js`，1886 files / 17 functions，上传 1721） | 已部署 `Deploy is live!`；两域名 hash、`/admin/login`、`CommentsView` 分包、`/api/comments?path=/` 返回空列表均通过；后台交互待用户按隐藏/恢复/批量流程实测 |
| 2026-12-22 | `6b294d4e7f63a671a7ce5c32` | 评论未验证引导链接/文案修复（入口 `app-CaMP71RI.js`，1886 files / 17 functions，上传 1720） | 已部署 `Deploy is live!`；三域名 hash、线上 JS 内容、`/verify-email` 路由、评论 API、游客“去登录”链接冒烟全部 PASS |
| 2026-12-21 | `6b29215b82bb0cfd704f155b` | 2FA/TOTP + 评论系统启用（入口 `app-d5PDgKQd.js`，1886 files / 17 函数入口） | 已部署 `Deploy is live!`；`sql/38` 已在 v4 远程测试库执行；评论 UI 与 2FA 全链路隔离 E2E 通过并清理；评论引导链接修复由次日 `6b294d4e` 补发 |
| 2026-12-21 | `6b28daa8a91bee76a62b8660` | 邮箱换绑 + `/account` 验证守卫收紧 + 验证引导页 | 已部署；换绑真实邮件 E2E 通过（账号邮箱已变更为 `254716908@qq.com`），未验证守卫分支已由一次性账号补测通过 |
| 2026-12-21 | `6b2890cf112eb1015844f195` | 37 号邀请激活相关版本 | 已部署并完成邀请激活 E2E |
| 2026-12-21 | `6b28b5688d99f48d453af439` | 公开资料、固定联系方式、账号安全与登录态改密 | 已部署并做线上探测 |
| 2026-12-21 | `6b28bef207792580f0ac6069` | 用户中心白色左侧菜单、账号安全锚点 | 已部署并完成桌面/移动主路径验收 |
| 2026-12-21 | `6b28c3d1fbdc0e91920dab54` | 修复移动端改密复选框长文案溢出 | 已部署并复验换行 |
| 2026-12-21 | `6b28c77f1b4045c1f3bd4a6d` | 修复硬刷新 `#security` 时异步组件导致锚点不滚动 | 已部署并硬刷新复验（已被 `6b28daa8` 取代） |

---

## 5. 本地检查与已知问题

### 5.1 最近一次验证结果

- ✅ 2026-12-22 `VUE_ROUTER_R0025` 告警消除：[`package.json`](./package.json) 将 `vite-ssg` 28.3.0 升至 **29.1.0**（其内部守卫已改为返回值式，不再使用 `next()`），同时把 `@unhead/vue` 由 2.1.17 升到 **3.5.5**（vite-ssg 29 内置 unhead v3，版本不一致会导致构建报 `head.render is not a function`）。验证：`npm run type-check` 退出码 0；`--mode v4` 构建 `Build finished.`，SSG 778 歌曲 / 469 艺术家 / 354 专辑 / 45 贡献者 / 4 文章；首页标题与 description、歌曲页标题正常；本地 `localhost:17321` 首页与 `/admin/login` 控制台零告警零错误。未部署。
- ✅ 2026-12-22 GoTrue 多实例告警消除：[`src/lib/supabase.ts`](./src/lib/supabase.ts#L64-L82) 前台客户端改为 `persistSession: false` + `autoRefreshToken: false` + `detectSessionInUrl: false` + 独立 `storageKey: 'lrcshare-public-readonly'`；[`src/router/index.ts`](./src/router/index.ts#L100-L104) 后台守卫改读 `supabaseAdmin.auth.getSession()`。`npm run type-check` 退出码 0；本地 `localhost:17321` 首页与 `/admin/login` 控制台仅剩既有 `VUE_ROUTER_R0025` 告警，无 `Multiple GoTrueClient instances`；首页艺术家/最新歌词数据正常渲染。
- ✅ 2026-12-22 旧后台 `DefaultRow` 类型错误清零：9 个后台页面 24 处模板调用补 `row as 目标类型` 断言（AlbumsView、ApiKeysView、ArticlesView、ArtistsView、ContributorsView、FriendsView、MusicSharesView、SponsorsView、SubmissionsView），沿用 AccountsView / BannedIpsView / CommentsView 既有写法；`npm run type-check` 退出码 **0**、零 error；`git diff --stat` 为 24 增 24 删，纯编译期断言、无运行行为变化；`git diff --check` 通过。
- ✅ 2026-12-22 评论引导链接修复已部署并冒烟通过（`6b294d4e7f63a671a7ce5c32`）：`lrcshare-v4.netlify.app`、`v4.lrcshare.com`、Unique URL 首页均 200 且引用 `app-CaMP71RI.js`；`/verify-email`、`/login` 200；评论 API 空列表 200；线上 JS（188,933 字节）含“前往邮箱验证”1 处、`verify-email?redirect=` 1 处、旧文案“前往用户中心”0 处；独立浏览器游客歌曲页“去登录”href 与预期完全一致、无 error 级控制台消息（仅既有 GoTrue 多实例 warn）。
- ✅ 2026-12-21 评论引导链接修复后复建：[`CommentThread.vue`](./src/components/comments/CommentThread.vue) 编辑器诊断 0；`npm run type-check` 退出码 2，仍为 **24** 个旧后台 `DefaultRow` 错误（9 个 admin 页面），`src/components/comments/` 0 错误；`git diff --check` 通过；`VITE_COMMENTS_ENABLED=true VITE_MAIL_BASE=https://lrcshare-v4.netlify.app VITE_IMAGE_BACKUP_URL= npm run build -- --mode v4` 成功（`Build finished.`，SSG 778 歌曲 / 469 艺术家 / 354 专辑 / 45 贡献者 / 4 文章），新入口 `app-CaMP71RI.js`；产物含“前往邮箱验证”文案与 `verify-email?redirect=` 拼接 1 处，旧正式 host `opentrust.net` 0 处、`lrcshare-v4.netlify.app` 6 处、`.supabase.co` 4 处；旧入口 `app-d5PDgKQd.js` 已随 outDir 清理移除。
- ✅ 2026-12-21 深夜 2FA 代码 + 评论启用构建（随后已部署为 `6b29215b`）：`node --check netlify/functions/_lib/auth.mjs` 与 netlify/functions 下全部 29 个 `.js/.mjs` 语法检查通过；改动 Vue/TS 文件编辑器诊断 0；`npm run type-check` 仍仅余 24 个旧后台 `DefaultRow` 错误，本次新增文件 0 错误；`VITE_COMMENTS_ENABLED=true ... npm run build -- --mode v4` 成功，产物评论开关、2FA 代码分包和 v4 环境 host 扫描符合预期；`git diff --check` 指定文件通过。
- ✅ 2026-12-21 邮箱换绑 + 守卫收紧已部署（`6b28daa8`）并完成真实邮件 E2E：`node --check` 三个改动/新增 mjs 通过；`npm run build`（vite-ssg）成功；`git diff --check` 指定文件无空白错误；线上 401/403/400/200 用例、短链消费、邮箱落库、资料接口均核验通过（详见 3.4）。
- ✅ 历史记录（2026-12-22 已清零，见本节首条）：此前复跑 `npm run type-check` 曾有 **24** 个旧后台页面 `DefaultRow` 类型错误（FriendsView 实为 2 个，此前文档清点为 23）；当时改动的 router/auth/account/Verify 相关文件 0 新增错误。
- ✅ 此前用户中心左侧菜单任务：`npm run build`（含 `vue-tsc --noEmit`）成功，SSG 页面生成与 `AccountLayout` 代码分割正常。
- ✅ 本次改动文件编辑器诊断：AccountLayout、ProfileView、main.ts 均为 0。
- ✅ `git diff --check`：本次指定文件无空白错误；Git 仅提示 LF/CRLF 转换 warning。
- ✅ 历史记录（该批错误已于 2026-12-22 全部清零，以下文件清单仅作留档）：`npm run type-check`（侧栏任务当时的记录）退出码为 2，当时清点为 23 个旧后台页面 `DefaultRow` 类型错误（2026-12-21 晚复跑核实总数为 24，FriendsView 有 2 个），分布在：
  - `src/views/admin/AlbumsView.vue`
  - `src/views/admin/ApiKeysView.vue`
  - `src/views/admin/ArticlesView.vue`
  - `src/views/admin/ArtistsView.vue`
  - `src/views/admin/ContributorsView.vue`
  - `src/views/admin/FriendsView.vue`
  - `src/views/admin/MusicSharesView.vue`
  - `src/views/admin/SponsorsView.vue`
  - `src/views/admin/SubmissionsView.vue`
- 本次账号中心、ProfileView、main.ts 未新增类型错误。除非用户明确要求专项治理，否则不顺手修改这些旧后台类型问题。
- 浏览器控制台存在此前已见的 GoTrue 多实例 warning：`Multiple GoTrueClient instances detected in the same browser context`。它是 warning，不是本次侧栏改动引入的阻断错误；后续可单独排查 Supabase 管理员客户端初始化。

### 5.2 Git / 工作区注意事项

- 当前分支：`feature/user-auth-submissions`。
- 工作区存在大量未提交修改和未跟踪文件，包括 v4 函数、SQL、账号页面、评论组件和文档。
- 未经用户明确要求，不 commit、不 push。
- 如果之后用户要求提交：
  1. 先阅读 [`.trae/rules/git main分支提交与文档约束.md`](./.trae/rules/git%20main%E5%88%86%E6%94%AF%E6%8F%90%E4%BA%A4%E4%B8%8E%E6%96%87%E6%A1%A3%E7%BA%A6%E6%9D%9F.md)；
  2. 按认证、账号中心、评论、SQL、文档等功能分组暂存；
  3. 禁止 `git add -A` / `git add .`，避免把 `.env.v4.local`、临时日志、缓存或无关改动带入提交。

---

## 6. 尚未完成与建议优先级

### P0：先选择下一条开发战线

#### 6.1 邮箱换绑 ✅（已上线 `6b28daa8` 并完成真实邮件 E2E；守卫“未验证”分支已补测通过）

> **E2E 副作用记录（2026-12-21，用户选择 A 方案并亲自完成邮件确认）**：v4 远程共享 Supabase 测试库此前唯一账号 `xmy329@gmail.com`（id `XgI3g7mrWP4DB8KACWOxgS1fCvtxyi57`）的登录邮箱已通过换绑流程变更为 `254716908@qq.com`，邮箱保持已验证；今后该账号在 v4 需用 `254716908@qq.com` 登录。`.env.v4.local` 中的 `V4_TEST_USER_EMAIL=lrcshare@qq.com` 在该 Supabase 测试库 `identity.auth_user` 中并不存在（该变量对应的是另一个 Neon 库，勿再用于 v4 线上登录）。

已确认的业务口径（2026-12-21 用户拍板）：

1. **一步式流程**：已验证登录会话发起，仅向新邮箱发送确认邮件，不做旧邮箱双重确认。
2. 不要求输入当前密码；有效会话 + 新邮箱控制权即可。
3. 新邮箱已被其他账号占用时，明确提示“该邮箱已被其他账号使用”（自定义函数前置 SQL 查重返回 `409 EMAIL_TAKEN`；BA 原生防枚举静默仅作为 TOCTOU 竞态兜底）。
4. **未验证邮箱的账号 = 注册未完成**：整个 `/account/**` 仅已验证可进，未验证统一跳 `/verify-email` 引导页。

代码与验证状态：实现明细见 [3.2](#32-普通用户认证邮箱验证与密码找回) 与 [3.4](#34-公开资料联系方式与账号安全) 末尾“邮箱换绑”条目；已用 v4 环境变量构建并部署 `6b28daa8`，真实邮件 E2E 通过。

E2E 清单结果：

1. ✅ 已按第 1 节使用 `.env.v4.local` 的 v4 `VITE_SUPABASE_URL/ANON_KEY`、`VITE_MAIL_BASE=https://lrcshare-v4.netlify.app`、清空 `VITE_IMAGE_BACKUP_URL` 重新构建；产物扫描无正式环境标识。
2. ✅ 未验证账号访问 `/account/submissions`、`/account/profile` 跳 `/verify-email?redirect=...` 已用一次性账号实测；引导页错误反馈、重发验证邮件、“我已完成验证”复查和验证后进入用户中心均通过，测试账号及关联数据已清理。
3. ✅ 接口用例：未登录 401、恶源 403、非法邮箱 400、同邮箱 400 已实测；占用 409 与频控 429 已用登录态连续请求实测，前 20 次为 `409 EMAIL_TAKEN`，第 21 次起为 `429 RATE_LIMITED`，请求在发信前被拦截，未产生换绑邮件，限流键已清理。
4. ✅ 真实新邮箱 `254716908@qq.com` 收到“确认换绑邮箱”邮件，用户点击 `/v/:code` 完成兑换；短链原子消费、邮箱落库更新、`/api/account/profile` 返回新邮箱均已核验；换绑不踢会话，cookie 缓存 5 分钟内可能显示旧邮箱。
5. ✅ 2FA+评论版本（`6b29215b`）已部署，并用一次性账号完成评论 UI 与 2FA 全链路 E2E（见 3.7、3.9、6.2、6.3 与第 8 节最新日志）；登录/注册/忘记密码/重置/邀请激活的逐页全量回归仍未系统执行。

#### 6.2 账号 2FA / TOTP ✅（sql/38 已在 v4 测试库执行、已部署 `6b29215b` 并完成隔离 E2E）

已确认口径（2026-12-21 用户拍板）：

1. 仅做认证器 TOTP + 10 个一次性备用恢复码；本期不做邮箱 OTP，不做管理员重置/关闭他人 2FA。
2. 2FA 默认关闭，注册后由用户在「账号安全」自愿开启。
3. 二维码使用新增 `qrcode` 依赖在浏览器本地生成，不把 `otpauth://` 地址发给第三方服务。
4. 登录挑战放在现有 `/login` 页内第二步，不新增独立 `/two-factor` 路由；支持「信任此设备 30 天」。

已完成代码：

- 新增迁移：[`sql/38-two-factor.sql`](./sql/38-two-factor.sql)：`identity.auth_user` 增加 `"twoFactorEnabled"`；新增 `identity.auth_two_factor`（加密 secret、加密备用码、`verified`、失败计数、锁定时间、用户唯一约束、索引、RLS 与 service_role 授权）。**已于 2026-12-21T12:49:15.723Z 在 v4 远程共享 Supabase 测试库执行并只读核对通过**：执行前仅 1 个真实用户、3 个会话；执行后列/表/约束/索引/RLS/授权全部正确，原用户、会话与评论计数未变；按用户确认未创建冗余普通索引 `auth_two_factor_user_id_idx`（仅保留 `userId` 唯一约束自动索引与 secret 索引）。
- 服务端：[`netlify/functions/_lib/auth.mjs`](./netlify/functions/_lib/auth.mjs) 接入 `better-auth/plugins/two-factor`，表名 `auth_two_factor`，issuer `LrcShare`，10 个加密备用码，TOTP 6 位/30 秒，信任设备 30 天。
- 客户端：[`src/lib/authClient.ts`](./src/lib/authClient.ts) 接入 `twoFactorClient`，`AuthUser` 增加可选 `twoFactorEnabled`。
- 账号安全 UI：新增 [`src/components/account/TwoFactorSection.vue`](./src/components/account/TwoFactorSection.vue)，并挂入 [`ProfileView.vue`](./src/views/account/ProfileView.vue)；覆盖密码确认、二维码/手动密钥、备用码一次性展示与复制、动态码确认启用、重新生成备用码、密码确认关闭。
- 登录 UI：[`LoginView.vue`](./src/views/auth/LoginView.vue) 识别 `twoFactorRedirect`，页内切换 TOTP/备用码、信任设备、错误提示和返回邮箱密码登录。
- 依赖：`qrcode@^1.5.4`、`@types/qrcode@^1.5.6`，已更新 `package.json` / `package-lock.json`。

验证状态：

- ✅ `node --check netlify/functions/_lib/auth.mjs` 通过；`netlify/functions` 下 29 个 `.js/.mjs` 文件语法检查全部通过。
- ✅ 本次新增/修改 Vue、TS 文件编辑器诊断 0；`npm run type-check` 无新增错误，仍仅余 24 个旧后台 `DefaultRow` 错误。
- ✅ 带评论开关的 v4 构建成功，2FA 代码进入 `ProfileView-*.js` 与 `LoginView-*.js` 分包；已随 `6b29215b` 部署（1886 files / 17 函数入口，`Deploy is live!`）。
- ✅ 隔离 E2E（一次性账号 `lrcshare.e2e.mxxbzji35a6789b7@example.invalid`，已物理清理）：真实 UI 注册 → 库内置 `emailVerified=true` → 密码校验/二维码/手动密钥/10 备用码 → 浏览器 WebCrypto 计算 TOTP 完成绑定（库内字段核对正确）→ 退出后页内 TOTP 挑战 → 备用码一次性登录 → 重新生成后旧备用码（含已消费/未消费）均被拒、新码可登录 → 勾选信任设备后库内出现 `trust-device-*` 记录且同浏览器免挑战 → 删除 trust 记录后 TOTP 登录成功 → UI 密码确认关闭 2FA 后 `twoFactorEnabled=false`、`auth_two_factor` 行与 trust 记录清零 → 普通密码登录恢复。
- 未覆盖：真实手机扫码、信任设备 30 天自然到期（错误 TOTP/账号锁定路径已于 2026-12-22 补测通过，见 3.9）。不得用真实主账号做绑定/解绑试验。

#### 6.3 评论系统启用与验收 ✅（已随 `6b29215b` 启用并完成浏览器 UI E2E；引导链接修复待重新部署）

当前核对结论：

1. ✅ v4 远程共享 Supabase 测试库已执行 [`sql/33-comments.sql`](./sql/33-comments.sql)。
2. ✅ Netlify v4 站点环境已有 `VITE_COMMENTS_ENABLED=true`；评论 UI 已随 `6b29215b`（入口 `app-d5PDgKQd.js`）部署启用。注意 `--no-build` 部署只上传本地 `dist`，开关必须在本地构建时注入，Netlify 后台变量不会回溯编译旧产物。
3. ✅ 浏览器 UI E2E 已通过（详见 3.7），测试数据已清理；稳定加载下 `/account/profile`、`/login`、`/r/*`、`/v/*`、`/verify-email`、`/admin`（跳 `/admin/login`）与未知路径 404 均无评论区。
4. ✅ 未验证引导链接与文案不一致已修复并部署（`6b294d4e`，入口 `app-CaMP71RI.js`）；游客分支线上冒烟已通过，已登录未验证分支的点击复验（“前往邮箱验证”→ `/verify-email?redirect=...` → 验证后回跳歌曲页）仍待一次性未验证账号，可在下次 E2E 时补测。
5. 仍待验收（需额外条件，不阻塞本次功能闭环）：
   - ✅ 回复邮件通知真实送达（2026-12-22 补测：真实账号为被回复人，测试账号回复后用户确认收到「【LrcShare】有人回复了你的评论」邮件）；
   - ✅ `/admin/comments` 批量隐藏、恢复、彻底删除与关键词筛选（2026-12-22 用管理员会话在 UI 实测通过，见第 8 节最新日志）；
   - 账号页关闭“有人回复我的评论时发送邮件通知”后的行为。

### P1：历史作品归属与贡献者迁移 ⬜

需要先完成审阅和业务决策：

1. 在 v4 库运行/复核 `sql/36` 只读审计结果。
2. 审阅 `sql/35` 映射表中的：
   - `conflict_existing_id`
   - `conflict_duplicate_email`
   - `email_available`
   - `matched_auth_user_id`
3. 决定历史作品归属规则：
   - 哪些情况允许通过 `contributor_legacy_id` 显式绑定后回填；
   - 同邮箱/重名/多贡献者冲突如何人工处理；
   - 外部歌词源 NULL 归属保持不变；
   - 旧作者页 URL/别名如何兼容。
4. 决定剩余历史贡献者邀请策略：
   - 是否批量生成；
   - 邮件模板、发送频率、有效期；
   - 未激活账号在前台作者目录中的展示策略。
5. 生产迁移前单独准备备份、SQL 审批、回滚和灰度方案。

### P2：质量与发布治理 🔒

- ✅ 旧后台页面 24 个 `DefaultRow` 类型错误已清零（2026-12-22，`npm run type-check` 退出码 0）。
- ✅ GoTrue 多实例告警已消除（2026-12-22）：前台 `supabase` 客户端不再管理登录态（独立 `storageKey` + 关闭持久化/自动刷新/URL 探测），后台守卫统一走 `supabaseAdmin`，避免两个 GoTrueClient 争用同一存储键刷新令牌。
- 整理当前大量未提交改动，按功能拆分为可审查提交。
- v4 稳定后再规划正式主站发布：
  - 生产 SQL 与 GRANT/REVOKE；
  - 生产环境变量和密钥；
  - Netlify/正式域名切换；
  - 旧链接、邮件链接、API 域名和静态资源缓存；
  - 发布后回归与回滚预案。

---

## 7. 后续更新规则

每次继续开发时，在本文档中同步更新：

1. **当前状态**：把对应事项从 ⬜/🟡 更新为 ✅，或记录阻塞原因。
2. **改动文件**：列出真实修改的源码、SQL、配置和文档路径。
3. **数据库/环境变量**：记录 SQL 编号、是否已在哪个环境执行、新增变量名（不写变量值）。
4. **验证证据**：构建、类型检查、接口探测、浏览器验收、SQL 只读核对结果。
5. **部署记录**：Deployment ID、Unique URL、部署时间和验收结论。
6. **遗留风险**：未完成分支、已知错误、需要用户决策的产品/数据口径。

建议在第 4 节“已知部署记录”表格顶部追加最新部署，并在第 8 节追加详细开发日志。

### 日志模板

```md
## YYYY-MM-DD · 任务名称

- 范围：
- 改动文件：
- SQL / 环境变量：
- 验证：
- 部署：Deployment ID `...`
- 遗留 / 下一步：
```

---

## 8. 开发日志

### 2026-12-21 · 用户中心左侧菜单与账号安全锚点

- 范围：将账号中心顶部胶囊导航改为常见白色左侧菜单；移动端保持内部横滑；增加“账号安全”锚点；修复窄屏复选框溢出和锚点硬加载时序。
- 改动文件：
  - [`src/layouts/AccountLayout.vue`](./src/layouts/AccountLayout.vue)
  - [`src/views/account/ProfileView.vue`](./src/views/account/ProfileView.vue)
  - [`src/main.ts`](./src/main.ts)
- SQL / 环境变量：无新增；未修改 `.env.v4.local`。
- 验证：
  - `npm run build` 成功；
  - 指定文件 `git diff --check` 通过；
  - 编辑器诊断 0；
  - 桌面和 390px 移动视口浏览器验收通过；
  - `npm run type-check` 仅剩旧后台页面 23 个既有 `DefaultRow` 错误。
- 部署：
  - `6b28bef207792580f0ac6069`：左侧菜单与锚点；
  - `6b28c3d1fbdc0e91920dab54`：移动端复选框换行修复；
  - `6b28c77f1b4045c1f3bd4a6d`：硬刷新锚点等待修复，当前最新 Production。
- 遗留 / 下一步：等待用户选择邮箱换绑、2FA/TOTP、评论启用验收或历史作品归属迁移中的下一任务。

### 2026-12-21（晚） · 邮箱换绑 + 账号中心验证守卫收紧（代码完成，未部署）

- 范围：
  1. 邮箱换绑一步式流程（仅向新邮箱发确认邮件，不要求当前密码，占用明确提示）；
  2. 落实“未验证 = 注册未完成”口径：`/account/**` 全部要求已验证，未验证统一到 `/verify-email` 引导页。
- 改动文件：
  - 路由守卫：[`src/router/index.ts`](./src/router/index.ts)（`/account` 父路由新增 `requiresVerifiedUser`；未验证跳转由 `/account/submissions?verify=1` 改为 `/verify-email?redirect=`）。
  - 投稿入口：[`src/views/SongView.vue`](./src/views/SongView.vue)（未验证跳转同步改到引导页）。
  - 验证引导页：[`src/views/auth/VerifyEmailView.vue`](./src/views/auth/VerifyEmailView.vue)（保留带 token 回调原逻辑；无 token 时区分未登录/已验证/未验证，新增重发、我已完成验证、重新注册入口与防循环回跳）。
  - 服务端认证配置：[`netlify/functions/_lib/auth.mjs`](./netlify/functions/_lib/auth.mjs)（`user.changeEmail.enabled`、`/change-email` 限流 1h5 次、按 JWT `requestType` 切换换绑邮件模板）。
  - 邮件模板：[`netlify/functions/_lib/auth-mailer.mjs`](./netlify/functions/_lib/auth-mailer.mjs) 新增 `sendChangeEmailEmail`。
  - 新增函数：[`netlify/functions/account-email-change.mjs`](./netlify/functions/account-email-change.mjs)（同源、强制已验证、格式/同邮箱校验、用户级 60s20 次频控、`lower(email)` 占用查重 409、调用 `getAuth().api.changeEmail`）。
  - 路由：[`netlify.toml`](./netlify.toml) 新增 `/api/account/email/change` 精确 redirect。
  - 账号安全 UI：[`src/views/account/ProfileView.vue`](./src/views/account/ProfileView.vue)（换绑入口与对话框、前端校验、成功提示）。
  - 短链结果页：[`src/views/auth/VerifyShortLinkView.vue`](./src/views/auth/VerifyShortLinkView.vue)（按 BA 返回 `user.email` 识别换绑成功态与文案）。
- SQL / 环境变量：**无新增**。复用 `identity.auth_user`、`identity.auth_rate_limit`、`auth_email_verification_link`、`auth_email_send_log`；`purpose` 仍用 `verify-email`，现有 CHECK 无需扩展；未改 `.env.v4.local`。
- 验证：
  - `node --check`（account-email-change.mjs、_lib/auth.mjs、auth-mailer.mjs）通过；
  - `npm run build`（vite-ssg，注入 `.env.v4.local` 的 v4 `VITE_SUPABASE_URL/ANON_KEY`、`VITE_MAIL_BASE=https://lrcshare-v4.netlify.app`、清空 `VITE_IMAGE_BACKUP_URL`）成功；产物扫描：v4 Supabase host 命中 2 处、正式 host 0、正式邮件域名 0、备份图床域名 0，v4 邮件域名 6 处；
  - `git diff --check` 指定文件通过（仅 LF/CRLF warning）；
  - `npm run type-check`：本次改动文件 0 错误；全量仍有 24 个旧后台 `DefaultRow` 错误（与本次无关，未顺手修改）。
- 部署：**已部署生产**，Deployment ID `6b28daa8a91bee76a62b8660`，Unique URL <https://6b28daa8a91bee76a62b8660--lrcshare-v4.netlify.app>（`Deploy is live!`）。
- 部署后线上冒烟（2026-12-21）：
  - `GET /api/account/email/change` → 405 `{"success":false,"error":"Method not allowed"}`；
  - 无会话 `POST` → 401 `code:"UNAUTHORIZED"`「请先登录」；
  - 伪造 `Origin: https://evil.example` → 403 `code:"FORBIDDEN"`「请求来源不受信任」（同源校验先于会话）；
  - `GET /verify-email`、`GET /account/submissions` → 200 text/html（SPA 回退正常）。
- E2E（2026-12-21 晚，用户选 A 方案并授权 Chrome MCP，隔离上下文 + page 1 会话只读/同源请求）：
  - 隔离浏览器未登录访问 `/account/submissions` → 正确重定向 `/login?redirect=/account/submissions`；
  - page 1 登录态同源 fetch：非法邮箱 400 `INVALID_EMAIL`、同邮箱 400 `EMAIL_SAME`、真实换绑到 `254716908@qq.com` → 200 `{status:true}`；
  - 只读取证：`auth_email_verification_link.id=2`（purpose `verify-email`、24h、初始未消费）与 `auth_email_send_log.id=3` 同秒生成；
  - 用户在 QQ 邮箱点击确认链接后：`id=2.used_at=2026-12-21T08:29:00.308Z`；`identity.auth_user` 唯一账号邮箱更新为 `254716908@qq.com`、`emailVerified=true`、`updatedAt=08:29:00.682Z`；`GET /api/account/profile` 200 且 `data.email` 为新邮箱；
  - 换绑后旧会话仍有效（未配置 `revokeOtherSessions`，符合 UI 文案）；`get-session` 因 `session.cookieCache.maxAge=300` 在 5 分钟内可能仍返回旧邮箱，属缓存预期；
  - 环境勘误：Netlify 生产 `AUTH_DATABASE_URL` 指向 Supabase `aws-1-eu-west-1.pooler.supabase.com:5432/postgres` + `AUTH_DB_SCHEMA=identity`；本地 `.env.v4.local` 的 `AUTH_DATABASE_URL` 指向另一个 Neon 库（仅 xmy329 账号），`V4_TEST_USER_EMAIL=lrcshare@qq.com` 在生产库不存在，后续 E2E 勿再使用。
- 遗留 / 下一步：
  1. 未验证账号守卫分支（`/verify-email` 引导页重发/复查/重新注册/防循环）待注册新号或造一次性测试用户后补浏览器实测；
  2. `409 EMAIL_TAKEN`、`429 RATE_LIMITED` 登录态用例与登录/注册/找回/邀请激活回归待下次有测试账号时补；
  3. 后续战线：2FA/TOTP、评论系统启用验收、历史贡献者归属（均待用户选择）。

### 2026-12-21（深夜） · 守卫/409/429 补测清理 + 评论全链路核查 + 2FA 代码完成（未执行 DDL/未部署）

- ① 守卫与频控补测：
  - 新建一次性未验证账号，Chrome 隔离上下文实测 `/account/submissions`、`/account/profile` 均跳 `/verify-email?redirect=...`；引导页未验证复查错误、重发邮件、手动置已验证后进入用户中心均通过。
  - 登录态连续请求邮箱换绑查重：第 1–20 次为 `409 EMAIL_TAKEN`，第 21–23 次为 `429 RATE_LIMITED`；均未触发换绑邮件。
  - 测试用户、`auth_account`、`auth_session`、邮箱短链、评论、`auth_rate_limit` 键均物理清理并复核；生产 `identity.auth_user` 仅余真实主账号。
- ③ 评论系统核查：
  - 生产 Supabase 已执行 `sql/33`；评论函数 API 完成游客/未登录/未验证/发布/回复/点赞/列表/rootId/自删 E2E，测试数据已清理。
  - 发现 Netlify 环境变量虽为 `VITE_COMMENTS_ENABLED=true`，但线上 `6b28daa8` 使用本地 `dist --no-build`，旧产物 `app-DDq8tXns.js` 将评论开关编译为 `false`，线上 UI 未启用。
  - 已带 `VITE_COMMENTS_ENABLED=true` 重新本地构建，新产物 `app-d5PDgKQd.js` 已进入评论真实显示分支；该 `dist` 尚未部署。
- ② 2FA/TOTP 代码：
  - 新增 [`sql/38-two-factor.sql`](./sql/38-two-factor.sql)（未执行）。
  - 修改 [`netlify/functions/_lib/auth.mjs`](./netlify/functions/_lib/auth.mjs)、[`src/lib/authClient.ts`](./src/lib/authClient.ts)、[`src/views/account/ProfileView.vue`](./src/views/account/ProfileView.vue)、[`src/views/auth/LoginView.vue`](./src/views/auth/LoginView.vue)。
  - 新增 [`src/components/account/TwoFactorSection.vue`](./src/components/account/TwoFactorSection.vue)。
  - 新增依赖 `qrcode@^1.5.4` 与 `@types/qrcode@^1.5.6`。
- 验证：
  - `node --check netlify/functions/_lib/auth.mjs` 通过，模块 import 解析成功；
  - 本次改动文件编辑器诊断 0；`npm run type-check` 仅余 24 个既有旧后台 `DefaultRow` 错误；
  - `VITE_COMMENTS_ENABLED=true VITE_MAIL_BASE=https://lrcshare-v4.netlify.app VITE_IMAGE_BACKUP_URL= npm run build -- --mode v4` 成功；
  - 产物扫描：v4 Supabase host 2 处、旧正式 host 0、v4 邮件域名 6 处、旧邮件域名 0；
  - `git diff --check` 指定文件通过。
- 部署：**无新部署**；生产 `sql/38` 未执行。
- 待用户确认后的下一步：
  1. 审批并在生产 Supabase 执行 `sql/38-two-factor.sql`；
  2. 使用当前已构建 `dist`（含评论开关与 2FA）部署到 v4 Production；
  3. 新建一次性已验证账号，完成评论浏览器 UI 与 2FA 绑定/TOTP/备用码/信任设备/重生成/解绑 E2E；
  4. 测试后物理清理账号、twoFactor、session、verification、rate limit、评论等关联数据。

### 2026-12-21（深夜续） · sql/38 执行 + 2FA/评论部署 E2E + 评论引导链接修复重建

- 范围：
  1. 经用户明确授权，在 v4 站点连接的远程共享 Supabase 测试库执行并核对 `sql/38-two-factor.sql`；
  2. 部署含 2FA 与评论开关的 `dist` + Netlify Functions 到 v4 站点；
  3. 用一次性隔离账号完成评论 UI 与 2FA 全链路 E2E，并物理清理全部测试数据；
  4. 修复 E2E 发现的未验证评论引导链接/文案不一致，重新构建待部署。
- SQL / 环境变量：
  - 执行 [`sql/38-two-factor.sql`](./sql/38-two-factor.sql)（执行时刻 `2026-12-21T12:49:15.723Z`，一次性 Temp CJS 脚本，执行后已删除）：`identity.auth_user."twoFactorEnabled"` 列（boolean NOT NULL DEFAULT false）、`identity.auth_two_factor` 表（7 列）、主键/外键/`userId` 唯一约束/secret 索引、RLS、`service_role` 的 SELECT/INSERT/UPDATE/DELETE 与 `anon`/`authenticated` 零授权全部核对正确；冗余普通索引 `auth_two_factor_user_id_idx` 按用户此前确认未创建；执行前后真实用户（1）、会话（3）、评论（0）计数未变，新表 0 行。
  - 未改任何 Netlify 环境变量与 `.env.v4.local`；本地 `AUTH_DATABASE_URL` 指向的 Neon 库无 `identity` 业务表，与本次执行目标无关，未对其执行 DDL。
- 部署：Deployment `6b29215b82bb0cfd704f155b`，Unique URL <https://6b29215b82bb0cfd704f155b--lrcshare-v4.netlify.app>，`Deploy is live!`，1886 files / 17 函数入口；`lrcshare-v4.netlify.app`、`v4.lrcshare.com`、Unique URL 三个地址首页均 200 且引用 `app-d5PDgKQd.js`，`LoginView`/`ProfileView` chunk 200，`/api/auth/get-session` 200 返回 `null`，评论 API 参数校验与有效路径空列表均正常。
- E2E 证据（内置隔离浏览器，未使用用户真实 Chrome/登录态）：
  - 评论（歌曲 `/song/e00ab648-e47e-40d7-b141-74cabfd488c8`《你以为你是谁啊？》- 法老）：游客可见评论区但无输入框、“去登录”携带 `redirect`；未验证账号显示验证提示；已验证账号主评论、二级回复、点赞 ♥1/取消 ♡0、刷新持久化、“查看 1 条回复”按 `rootId` 加载、回复与主评论自删显示“该评论已删除”全部通过；稳定加载下 `/account/profile`、`/login`、`/r/nonexistent-e2e-check`、`/v/nonexistent-e2e-check`、`/verify-email`、`/admin`（跳 `/admin/login`）、未知 404 均无评论区。
  - 2FA（第一个一次性账号 runId `e2e-mxxbzji35a6789b7`，邮箱 `lrcshare.e2e.mxxbzji35a6789b7@example.invalid`）：UI 注册 → 库内置已验证 → 开启时密码校验/二维码/手动密钥/10 备用码 → 浏览器 WebCrypto 按 secret 计算 TOTP 绑定，库内 `twoFactorEnabled=true`、`verified=true`、失败计数 0、无锁定 → 退出后页内第二步挑战 → 备用码一次性登录 → 重新生成后旧未使用/已消费备用码均被拒、新码可登录 → 勾选信任设备后库内 1 条 `trust-device-*` 记录，同浏览器退出再登录免挑战 → 精确删除 trust 记录后 TOTP 登录成功 → UI 密码确认关闭后 `twoFactorEnabled=false`、`auth_two_factor` 行删除、trust 记录为 0 → 普通密码登录恢复。
  - 清理与最终审计：两个一次性账号及其评论（2 条，清理时硬删）、评论限流键（2）、关联账号/会话/2FA/短链/验证记录/点赞全部物理删除；最终只读审计仅余真实账号 `XgI3g7mrWP4DB8KACWOxgS1fCvtxyi57`（`2***@qq.com`，昵称 `X2ISPANDA`，`emailVerified=true`，`twoFactorEnabled=false`）、其 3 个真实会话、2 条历史邮箱短链与 `auth_email_send_log` 的 hash/purpose 审计行；`public.comments`、`public.comment_likes`、`identity.auth_two_factor`、`2fa-*`/`trust-device-*` 验证记录均为 0；Temp 状态/脚本/审计文件已删除，Glob 无 `lrcshare-v4-e2e-*` 残留。
- 修复（部署后发现并修改，**尚未重新部署**）：[`CommentThread.vue`](./src/components/comments/CommentThread.vue#L32-L35) 已登录未验证分支的链接从统一 `loginTarget` 拆为新增 `verifyEmailTarget`（`/verify-email?redirect=${encodeURIComponent(route.fullPath)}`），文案由“前往用户中心”改为“前往邮箱验证”；游客“去登录”分支及评论发布/回复/点赞/删除/API/排除规则均未改动。依据：[`VerifyEmailView.vue`](./src/views/auth/VerifyEmailView.vue#L78-L84) 已支持 `redirect`/`callbackURL` 并在验证成功后回跳，[`redirect.ts`](./src/lib/redirect.ts#L2-L11) 允许 `/song/...` 站内路径。
- 修复后验证：编辑器诊断 0；`npm run type-check` 仍为 24 个既有后台 `DefaultRow` 错误（`src/components/comments/` 0 错误，未顺手修旧错误）；`git diff --check` 通过；`VITE_COMMENTS_ENABLED=true VITE_MAIL_BASE=https://lrcshare-v4.netlify.app VITE_IMAGE_BACKUP_URL= npm run build -- --mode v4` 成功（`Build finished.`，SSG 778 歌曲 / 469 艺术家 / 354 专辑 / 45 贡献者 / 4 文章），新入口 `app-CaMP71RI.js`；产物含“前往邮箱验证”与 `verify-email?redirect=` 拼接 1 处，`opentrust.net` 0 处、`lrcshare-v4.netlify.app` 6 处、`.supabase.co` 4 处，旧入口 `app-d5PDgKQd.js` 已随 outDir 清理。
- 遗留 / 下一步：
  1. 链接修复后的 `dist`（`app-CaMP71RI.js`）已经用户确认并于 2026-12-22 部署为 `6b294d4e7f63a671a7ce5c32`，游客分支冒烟通过；已登录未验证分支的点击复验可在下次用一次性账号补测；
  2. 未覆盖：错误 TOTP/账号锁定路径、手机真实扫码、信任设备 30 天自然到期、`/admin/comments` 审核操作、回复邮件真实送达；
  3. 未 commit / push，当前分支仍为 `feature/user-auth-submissions`；正式主站 SQL 迁移、正式环境变量、域名切换与 Cloudflare/OSS/正式 API 均需 v4 完整验收后单独审批；未来提交须先阅读并遵守 Git 提交与文档约束，精确暂存本轮文件。

### 2026-12-22 · 评论引导链接修复部署与线上冒烟

- 范围：部署前一日构建的评论引导链接修复（`CommentThread.vue` + `app-CaMP71RI.js`）到 v4 站点并做不新建账号的线上冒烟。
- 改动文件：无新增代码改动；仅同步本文档。代码改动见上一条日志与 [`CommentThread.vue`](./src/components/comments/CommentThread.vue#L32-L35)。
- 部署：`npx --yes netlify-cli@latest deploy --prod --no-build --dir=dist --functions=netlify/functions --site=a5603d24-bbc3-46f5-872a-a06e0128eb6f` → `Deploy is live!`；Deployment ID `6b294d4e7f63a671a7ce5c32`，Unique URL <https://6b294d4e7f63a671a7ce5c32--lrcshare-v4.netlify.app>，1886 files / 17 functions，实际上传 1720 files。
- 冒烟证据：
  - `https://lrcshare-v4.netlify.app/`、`https://v4.lrcshare.com/`、Unique URL 首页均 200 且引用 `/assets/app-CaMP71RI.js`；
  - `/verify-email`、`/login` 均 200（SPA 精确回退正常）；`GET /api/comments?path=%2Fsong%2Fe00ab648-...&limit=20` → 200 `{"success":true,"data":{"items":[],"hasMore":false,"nextCursor":null}}`；`/assets/app-CaMP71RI.js` → 200（188,933 字节）；
  - 线上 JS 内容核对：“前往邮箱验证”1 处、`verify-email?redirect=` 1 处、旧文案“前往用户中心”0 处；
  - 独立隔离浏览器（未使用用户真实 Chrome/登录态）打开歌曲页，评论区与游客提示正常，“去登录”href 精确为 `/login?redirect=%2Fsong%2Fe00ab648-e47e-40d7-b141-74cabfd488c8`，页面无“前往邮箱验证/前往用户中心”，控制台无 error（仅既有 GoTrue 多实例 warn）。
- 遗留 / 下一步：v4 功能侧（认证、2FA、评论）已闭环；剩余为可选补测（未验证分支点击、管理员审核、邮件送达、锁定路径）与 P1 历史贡献者迁移决策；未 commit/push，正式发布另行审批。

### 2026-12-22（续） · 评论管理后台统一改造 + 已删除占位过滤部署

- 范围：评论管理页从裸 `el-table` 改为与其他后台页一致的 `AdminTable`；新增批量操作、时间/路径/内容筛选、前端分页、移动端卡片；修复默认筛选停在“已隐藏”；部署无子回复已删除主评论的过滤。
- 改动文件：
  - [`src/views/admin/CommentsView.vue`](./src/views/admin/CommentsView.vue)：默认状态改空（全部）、`AdminTable` + `type="selection"`、批量条、`el-date-picker` 日期范围、内容关键词、前端分页、`#card` 移动端卡片、列宽统一 `min-width`。
  - [`netlify/functions/admin-comments.mjs`](./netlify/functions/admin-comments.mjs)：list 增加 `keyword`/`from`/`to`，`limit` 上限 500；moderate 支持 `commentIds` 批量并返回 `{succeeded, failed}`。
- SQL / 环境变量：无新增、无变更。
- 验证：`node --check` 通过；`npm run type-check` 仍为 24 个既有后台 `DefaultRow` 错误（本页 0 新增）；v4 构建成功（SSG 778 歌曲等），入口 `app-BF95ov1E.js`、`CommentsView-BMrxqVVu.js`。
- 部署：`6b29d2da3c261eba2413d036`，Unique URL <https://6b29d2da3c261eba2413d036--lrcshare-v4.netlify.app>，`Deploy is live!`，1886 files / 17 functions（上传 1721）。
- 冒烟：`lrcshare-v4.netlify.app`、`v4.lrcshare.com` 首页 200 且引用 `app-BF95ov1E.js`；`/admin/login` 200；`CommentsView-BMrxqVVu.js` 200；`/api/comments?path=%2F` 返回空列表（占位过滤生效）。
- 遗留 / 下一步：后台批量与筛选交互待用户实测；有子回复的占位分支仍缺样本；未 commit/push。

### 2026-12-22（续 2） · 后台表格统一与中文日期部署

- 范围：消除后台表格的第二套实现；修复状态下拉英文占位与日期面板英文。
- 改动文件：
  - [`src/components/admin/AdminTable.vue`](./src/components/admin/AdminTable.vue)：新增 `#empty` 插槽（桌面与移动端共用），不传时保持“暂无数据”。
  - [`src/views/admin/AccountsView.vue`](./src/views/admin/AccountsView.vue)：账号管理与历史贡献者邀请两个表改为 `AdminTable` + 卡片，操作列去掉 `fixed`。
  - [`src/views/admin/BannedIpsView.vue`](./src/views/admin/BannedIpsView.vue)、[`DoubtsView.vue`](./src/views/admin/DoubtsView.vue)、[`MailLogsView.vue`](./src/views/admin/MailLogsView.vue)：改为 `AdminTable` + 卡片；MailLogs 原手写双形态合并为一份。
  - [`src/views/admin/CommentsView.vue`](./src/views/admin/CommentsView.vue)：状态下拉补 `placeholder="全部状态"`。
  - [`src/App.vue`](./src/App.vue)：新增 `import 'dayjs/locale/zh-cn'`，日期面板月份/星期中文化。
- SQL / 环境变量：无新增、无变更。
- 验证：`npm run type-check` 仍为 24 个既有后台 `DefaultRow` 错误，本次 7 个改动文件 0 新增；v4 构建成功（SSG 778 歌曲等），入口 `app-DuB91Ydc.js`。
- 部署：`6b29d75d7720007c189cd25c`，Unique URL <https://6b29d75d7720007c189cd25c--lrcshare-v4.netlify.app>，`Deploy is live!`，1886 files / 17 functions。
- 冒烟：两域名首页 200 且引用 `app-DuB91Ydc.js`；`/admin/login` 200；`AccountsView`、`BannedIpsView`、`CommentsView`、`DoubtsView` 分包 200；`/api/comments?path=%2F` 空列表。
- 已知未改：`SubmissionsView` 批量审核弹窗与 `UsageView` IP 明细两处裸表，因位于弹窗/嵌套区域，套 `AdminTable` 会破坏布局。
- 遗留 / 下一步：窄屏卡片形态与日期面板中文需目视确认；未 commit/push。

### 2026-12-22（续 3） · 旧后台 24 个 DefaultRow 类型错误清零

- 范围：清理 9 个旧后台页面在 `vue-tsc` 下的 `TS2345: Argument of type 'DefaultRow' is not assignable to type '...'` 类型错误，让 `npm run type-check` 归零；不改运行逻辑。
- 根因：`el-table-column` 的 `#default` 插槽 `row` 由 Element Plus（2.14.5）推断为松散的 `DefaultRow`，直接传入 `openEdit(row: Album)` 这类强类型函数即报类型不兼容。
- 改动文件（每处仅补 `row as 目标类型` 断言，共 24 处）：
  - [`src/views/admin/AlbumsView.vue`](./src/views/admin/AlbumsView.vue#L33-L34)：`openEdit` / `removeOne` → `Album`
  - [`src/views/admin/ApiKeysView.vue`](./src/views/admin/ApiKeysView.vue#L49-L56)：`toggleStatus` ×2 / `removeOne` → `ApiKey`
  - [`src/views/admin/ArticlesView.vue`](./src/views/admin/ArticlesView.vue#L35-L36)：`openEdit` / `removeOne` → `Article`
  - [`src/views/admin/ArtistsView.vue`](./src/views/admin/ArtistsView.vue#L48-L54)：`toggleShow` / `openEdit` / `removeOne` → `Artist`
  - [`src/views/admin/ContributorsView.vue`](./src/views/admin/ContributorsView.vue#L34-L49)：`contactKeys` ×3 / `openEdit` / `removeOne` → `Contributor`
  - [`src/views/admin/FriendsView.vue`](./src/views/admin/FriendsView.vue#L67-L68)：`openEdit` / `removeOne` → `Friend`
  - [`src/views/admin/MusicSharesView.vue`](./src/views/admin/MusicSharesView.vue#L135-L138)：`openReview` / `openEdit` / `recallRow` / `deleteRow` → `MusicShare`
  - [`src/views/admin/SponsorsView.vue`](./src/views/admin/SponsorsView.vue#L46-L47)：`openEdit` / `removeOne` → `Sponsor`
  - [`src/views/admin/SubmissionsView.vue`](./src/views/admin/SubmissionsView.vue#L70)：`openBatchReviewForBatch` → 本文件 676 行本地 `interface ListEntry`
- 写法来源：[`AccountsView.vue`](./src/views/admin/AccountsView.vue#L34)、[`BannedIpsView.vue`](./src/views/admin/BannedIpsView.vue#L50)、[`CommentsView.vue`](./src/views/admin/CommentsView.vue#L75) 早已使用同样的模板内断言，故这些页面原本 0 错误。
- 未改动：`#card` 移动端插槽（`row` 为 `any`，无错误）、[`AdminTable.vue`](./src/components/admin/AdminTable.vue) 本身、`openReview(row: any)` 等松散签名函数、`SubmissionsView` 批量审核弹窗与 `UsageView` IP 明细两处裸表（既有已知问题）。
- SQL / 环境变量：无新增、无变更。
- 验证：`npm run type-check` 退出码 **0**（此前 24 个 error 全清）；`git diff --stat` 9 文件 24 增 24 删；`git diff --check` 通过（仅 LF/CRLF 提示）。类型断言在编译期擦除，页面渲染与交互行为不变，未起本地服务目视验收。
- 部署：无。本轮纯类型改动、无运行行为变化，未重新构建与部署，可随下次功能发布一起上线。
- 遗留 / 下一步：`SubmissionsView` 批量审核弹窗 / `UsageView` IP 明细两处裸表仍未统一；GoTrue 多实例告警由下一条日志处理；未 commit/push。

### 2026-12-22（续 4） · GoTrue 多实例告警消除

- 范围：消除浏览器控制台长期存在的 `Multiple GoTrueClient instances detected in the same browser context` 告警，并消除两个 GoTrueClient 共用同一 localStorage 会话键、同时自动刷新令牌的竞争风险（可能表现为后台随机掉登录态）。
- 根因：[`src/lib/supabase.ts`](./src/lib/supabase.ts) 在模块顶层创建了两个客户端 `supabase`（前台数据）与 `supabaseAdmin`（后台），二者都使用默认 `auth` 配置，即同一 `storageKey`（`sb-<project-ref>-auth-token`）且默认 `persistSession` / `autoRefreshToken` 均为 `true`；`@supabase/auth-js` 按 `storageKey` 做实例计数（`GoTrueClient.nextInstanceID[storageKey]`），第二个实例即打印告警。
- 事实核对：前台 `supabase` 的 `auth` 只有一处消费者——[`src/router/index.ts`](./src/router/index.ts#L100-L107) 的后台路由守卫；其余鉴权读取（[`useAdminAuth.ts`](./src/composables/useAdminAuth.ts#L3)、[`adminApi.ts`](./src/lib/adminApi.ts#L2)、AccountsView、CommentsView、DoubtsView、SubmissionsView、DashboardView、SongFormDialog）在更早改造中已统一走 `supabaseAdmin`。
- 改动文件：
  - [`src/lib/supabase.ts`](./src/lib/supabase.ts#L64-L82)：前台客户端新增 `auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'lrcshare-public-readonly' }`，并补充中文注释说明原因（前台只做匿名数据查询，不承担登录态；独立存储键避免与后台争用同一 GoTrue 存储键）。
  - [`src/router/index.ts`](./src/router/index.ts#L100-L104)：后台守卫由 `supabase.auth.getSession()` 改为 `supabaseAdmin.auth.getSession()`（`supabaseAdmin` 保持 `persistSession: true` 与默认存储键，已登录后台会话不受影响）。
- 未改动：`supabaseAdmin` 配置、`adminApi.ts`、`useAdminAuth.ts`、任何页面逻辑与 RLS。
- 验证：
  - `npm run type-check` 退出码 **0**；
  - 本地 `npm run dev`（`localhost:17321`）：首页与 `/admin/login` 控制台均无 `Multiple GoTrueClient instances`，仅剩既有 `VUE_ROUTER_R0025`（`next()` 弃用）告警；后台登录页正常渲染；首页艺术家与「最新歌词」正常加载，说明前台匿名数据链路未受影响；
  - 管理员真实登录后的会话读写未复测（缺口令），但守卫生效路径与 `supabaseAdmin` 存储键未变。
- 部署：无（纯前端鉴权客户端配置调整，未重新构建/部署，可随下次发布一起上线）。
- 遗留 / 下一步：`SubmissionsView` 批量审核弹窗 / `UsageView` IP 明细两处裸表仍未统一；`VUE_ROUTER_R0025` 由下一条日志处理；未 commit/push。

### 2026-12-22（续 5） · vite-ssg 29 + @unhead/vue 3 升级（消除 next() 弃用告警）

- 范围：消除控制台唯一剩余告警 `VUE_ROUTER_R0025`（导航守卫 `next()` 弃用）。
- 根因：项目源码 0 处 `next()`（`grep '\bnext\('` 仅命中播放器 store/组件的方法）；告警来自 `vite-ssg@28.3.0` 内部注册的 `router.beforeEach((to, from, next) => { … next() })`，而项目 `vue-router` 已是 5.2.0。
- 改动：[`package.json`](./package.json) / `package-lock.json`
  - `vite-ssg` `^28.3.0` → `^29.1.0`（29 内部守卫改为 `router.beforeEach((to) => { … })`，已核对 29.1.0 的 `dist/index.mjs`）；
  - `@unhead/vue` `^2.1.17` → `^3.5.5`：29.1.0 依赖 `@unhead/vue ^3.5.5`，两代并存会让构建在 `transformHtmlTemplate` 报 `head.render is not a function`，必须对齐。
- 兼容性依据：vite-ssg 29.1.0 peerDeps 为 `vite ^8.0.0-0`、`vue ^3.2.10`、`vue-router ^4.0.1 || ^5.0.4`，当前 8.2.1 / 3.5.41 / 5.2.0 全部满足。
- 验证：
  - `npm run type-check` 退出码 **0**；
  - `VITE_COMMENTS_ENABLED=true VITE_MAIL_BASE=https://lrcshare-v4.netlify.app VITE_IMAGE_BACKUP_URL= npm run build -- --mode v4` → `Build finished.`，`dist/song` 778、`dist/artist` 469、`dist/album` 354、`dist/contributor` 45、`dist/post` 4，与升级前一致；
  - `dist/index.html` 标题/描述正常，歌曲页标题 `日本房间 - 蛋堡 - LrcShare` 正常（unhead v3 渲染无回归）；
  - 本地 `localhost:17321` 首页与 `/admin/login` 控制台**零告警零错误**（GoTrue 多实例与 R0025 同时消失），首页艺术家 6 个、标题/描述正确。
- 部署：无（`dist` 已是 v4 构建产物，未发布）。
- 遗留 / 下一步：依赖变更需随下次发布一起上线；未 commit/push。

### 2026-12-22（续 6） · C 组补测：评论占位 / 后台批量 / TOTP 锁定 / 回复邮件

- 范围：补齐 0.5 第 2 条与 6.3 第 5 条列出的未覆盖分支；测试在 v4 线上（`https://v4.lrcshare.com`）+ 远程共享 Supabase 测试库执行，全部写入后物理清理。
- 环境与账号：
  - 一次性账号 `lrcshare.e2e.c1.7k2m9x@example.invalid`（Better Auth），注册后用 SQL 置 `emailVerified=true`，重新登录后评论权限生效；首次直接评论返回 `403 EMAIL_NOT_VERIFIED`，属会话 cookie 缓存旧用户快照（`cookieCache.maxAge=300`）的预期行为。
  - 管理员登录走 `https://v4.lrcshare.com/admin/login`（Supabase Auth 管理员账号），口令按用户提供，未写入仓库或文档。
- 结果：
  1. **有子回复的删除占位** ✅：测试账号在 `/song/e00ab648-...` 发主评论 + 子回复 → 删主评论后前台显示「该评论已删除」+「查看 1 条回复」→ 再删子回复后占位消失，回到「还没有评论，来抢沙发。」
  2. **后台批量与筛选** ✅：关键词「E2E-C3」把 5 条筛成「共 3 条评论」；批量隐藏后库内 3 条 `status=hidden`、`hidden_at` 有值、公开接口 0 条；批量恢复后 3 条回到 `visible`、`hidden_at` 清空；批量彻底删除弹出「危险操作」确认框，确认后提示「已彻底删除 3 条」，列表降至「共 0 条评论」，公开接口仍 0 条。
  3. **错误 TOTP 锁定** ✅：启用 2FA 并完成 TOTP 激活后，密码登录返回 `{twoFactorRedirect:true,twoFactorMethods:['totp']}`；同一挑战内连续错 5 次 → `400 TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE` 并作废 two-factor cookie；再次登录继续错 5 次后库内 `failedVerificationCount=10`、`lockedUntil` 为 15 分钟后，后续校验统一返回 `429 ACCOUNT_TEMPORARILY_LOCKED`（`better-auth` 默认 `maxFailedAttempts:10`、`durationSeconds:900`，项目未覆盖该配置）。
  4. **回复邮件真实送达** ✅：按真实账号 `XgI3g7mrWP4DB8KACWOxgS1fCvtxyi57` 身份插入父评论，测试账号回复后接口 201、`reply_to` 为 `X2ISPANDA`；用户确认 `254716908@qq.com` 收到「【LrcShare】有人回复了你的评论」邮件。
- 清理与复核（单事务）：删除测试账号评论 2 行、`auth_two_factor` 1 行、`auth_account` 1 行、`auth_user` 1 行、`auth_email_verification_link` 1 行、`auth_rate_limit` 1 键；复核后 `public.comments=0`、`identity.auth_two_factor=0`、`identity.auth_user` 仅剩真实账号 `XgI3g7mrWP4DB8KACWOxgS1fCvtxyi57`（`254716908@qq.com`、已验证、2FA 关闭）、会话 2 条（真实账号既有）、短链 2 条（历史真实记录）。临时巡检/执行脚本与快照文件均放在 `%TEMP%` 并已删除。
- 过程瑕疵：第一次批量彻底删除时表格筛选刷新存在竞态，选中集合包含了刚插入的 C4 测试父子评论，导致这组数据被提前删除；邮件在回复创建时已发出，不影响送达结论。
- 遗留 / 下一步：账号页关闭“回复邮件通知”开关后的行为仍未实测；未 commit/push。

### 2026-12-22（续 7） · 主站内容同步到 v4 测试库（P1 前置）

- 目的：主站 2026-12-21 新增了贡献者与作品，先让 v4 测试库与主站内容口径一致，再做 P1 归属决策审计。
- 方向与边界：**主站只读**（`.env.backup.local` 的 service role 走 REST 分页拉取），**只写 v4 的 `public` 内容表**；`identity` schema 完全未触碰。
- 同步表与结果（upsert 全量 + 删除主站已不存在的行；`music_shares` 的生成列 `norm_title`/`norm_artist` 由库自动计算，写入时显式排除）：

  | 表 | 同步前 v4 | 同步后 v4 | 主站 | 删除的 v4 独有行 |
  | --- | --- | --- | --- | --- |
  | artists | 481 | 480 | 480 | `art_v4`（人工测试行） |
  | albums | 355 | 353 | 353 | `22b07c42…`、`048af269…` |
  | contributors | 46 | 43 | 43 | `2068d10c…`(aaaaach243196)、`3493fa72…`(好名字)、`674761fe…`(goodname) |
  | songs | 779 | 779 | 779 | — |
  | lyric_versions | 791 | 791 | 791 | — |
  | submissions | 148 | 144 | 144 | `9609b0e9…`、`5d6d4c7f…`、`507b63f7…`、`cb46603b…`（历史测试残留） |
  | music_shares | 4 | 2 | 2 | `2fb13aac…`、`455cb7ad…`（历史测试残留） |

- 新增入库（主站 2026-12-21 创建）：贡献者「欧某挺宅」`57a2381e-a4ef-47f6-bd2d-7a9a232697ad`、歌曲「广场」`7c5e9220-af11-4b92-970b-9e55fe89d425`、版本 `lv_356bef2dbf88`（source=`user`）。
- 复核：`songs`/`lyric_versions` 的 `contributor_id`、`songs.album_id`、`lyric_versions.song_id` 孤儿引用均为 **0**；`submissions.dangling_account_id` 由 4 降为 **0**；`music_shares` 悬空归属清零。
- 重跑 `sql/36` 后新口径：43 位贡献者 = **18 有邮箱待邀请** + **25 无邮箱无账号**；显式绑定 0、冲突 0、共享邮箱冲突 0（合并行已随同步删除）；`songs` 779（766 有旧归属 / 13 归 NULL）、`lyric_versions` 791（774 有旧归属 / 13 不可追溯 + 4 外部源保持 NULL）；`submissions` 144（0 账号归属）、`music_shares` 2（0 账号归属）。
- 遗留：`identity.contributor_account_map` 中仍有 3 条指向已删除贡献者的 stale 行（`2068d10c…`/`3493fa72…`/`674761fe…`），待确认后清理；「欧某挺宅」缺少 map 行（`missing_map_row`），待授权方案确定后再补。
- 执行脚本与审计输出均放在 `%TEMP%`（`p1-diff.mjs`、`p1-missing.mjs`、`p1-sync.mjs`、`v4-run.mjs`、`p1-audit*.json` 等），完成后删除。

### 2026-12-22（续 8） · P1 预建 43 个贡献者账号并绑定映射（v4 测试库）

- 决策口径（用户确认）：**全部 43 位贡献者都预建账号并绑定**，走「预建 + 邀请激活」路径，为最终退役 `public.contributors` 做准备；本轮不发送任何邀请邮件。
- 执行内容（单事务，仅写 `identity` schema，主站只读）：
  - `auth_user` 插入 43 行：`id` = 贡献者 id（作品归属天然沿用）、`name`/`image`/`bio`/`public_bio`/`contact_value`/`public_contact`/`tags`/`is_owner` 取自 `public.contributors`，`show_in_contributors=true`、`contributor_legacy_id` = 贡献者 id、`status='invited'`、`emailVerified=false`；
  - 邮箱：18 位用其联系邮箱，25 位用 `<贡献者id>@legacy.invalid` 占位（不可收信）；
  - **不创建 `auth_account` 密码凭证**，因此预建账号无法登录；
  - 重建 `identity.contributor_account_map` 43 行，`matched_auth_user_id` = 自身账号 id、`reviewed_at=now()`，并清掉此前 3 条 stale 行。
- 复核：`auth_user` 共 44 行（43 invited + 1 个既有真实账号），占位邮箱 25、真实邮箱 18、`contributor_legacy_id` 43；`auth_account` 仅 1 条（既有真实账号）；`contributor_account_map` 43 行全部 matched + reviewed。
- 登录验证：占位邮箱账号与真实邮箱预建账号用任意密码登录均返回 `401 INVALID_EMAIL_OR_PASSWORD`，`/api/auth/get-session` 为 `null`；未激活账号即使拿到会话也会被 [`router/index.ts`](./src/router/index.ts#L109-L122) 拦到 `/verify-email`。
- 前台验证：`https://v4.lrcshare.com/contributors` 正常渲染 43 位贡献者（含 X2ISPANDA），贡献者页与作品归属未受影响。
- 后续（未执行）：邀请链接用现有后台能力按需生成（[`invite-store.mjs`](./netlify/functions/_lib/invite-store.mjs#L91-L118)，仅 `status='invited'` 可激活，受邀人在邀请页填真实邮箱收验证码并自设密码）；「退役 `public.contributors`」需要外键改指向账号、贡献者页切换数据源、旧 id 重定向、映射表归档四步，待单独出方案。

### 2026-12-22（续 9） · P1 邀请激活链路端到端验证（v4 线上）

- 为避免污染真实贡献者，临时插入测试数据 `cb_invite_test`（`public.contributors` + `auth_user`(invited,占位邮箱) + `contributor_account_map`），验证后整体删除。
- 管理员接口 [`admin-accounts.mjs`](./netlify/functions/admin-accounts.mjs#L98-L202) `action='invite-create'` 生成链接（同时把误生成的 MJQ 邀请 `invite-revoke` 作废）：`/invite?token=…`，有效期 30 天。
- 邀请页实测：显示「激活贡献者账号」「你好，邀请流程测试。请填写真实邮箱并设置登录密码。」，含昵称/真实邮箱/验证码/密码/确认密码，**不泄露 `@legacy.invalid` 占位邮箱**；「发送验证码」进入 60 秒倒计时，验证码邮件正常到达。
- 激活结果：提交验证码 + 密码后跳转 `/account/profile` 并提示「贡献者账号已激活，当前已自动登录」「邀请链接为一次性链接，激活后已失效」。
- 库内复核：`status=active`、`emailVerified=true`、`email` 由占位改为真实邮箱、`activated_at` 有值；`auth_account` 生成 1 条 credential 且有密码；`auth_invite_token.used_at` 已写入。
- 登录复核：`sign-out` 后 `sign-in/email` 返回 200 且 `emailVerified=true`；`/account/profile` 正常进入、未被重定向到 `/verify-email`、页面显示真实邮箱。
- 清理：删除 `auth_invite_email_code`、`auth_invite_token`、`auth_session`、`auth_account`、`contributor_account_map`、`auth_user`、`public.contributors` 中的 `cb_invite_test` 相关行；复核 `contributors=43`、`auth_user=44`、`auth_account=1`、`auth_invite_email_code=0`、`map_rows=43`。
- **发现的问题（未修复）**：`/contributor/<id>` 是 SSG 预渲染路由，v4 当前部署产物构建于同步之前，因此**主站新增贡献者「欧某挺宅」(57a2381e…) 与临时贡献者的贡献者页均返回 404**；需重新构建并部署 v4（或为贡献者页加运行时兜底渲染）才能访问。此问题与邀请链路无关，属于发布新鲜度问题。

### 2026-12-22（续 10） · 退役 `public.contributors`、完全接入账号体系（v4 测试库已执行）

- 方案文档：[`.trae/documents/contributors-account-retirement-plan.md`](./.trae/documents/contributors-account-retirement-plan.md)；用户裁定四条：① 去掉四表外键（不建跨 schema 外键，避免热备 `DROP SCHEMA public` 恢复失败）；② 不存在「无账号投稿人」（投稿强制 `requireVerifiedUser`，`submission-create.mjs:37`）；③ 不再提供账号合并；④ 丢弃 `contributors.location`。
- **SQL（均已在 v4 测试库执行并输出校验）**：
  - [`sql/39-account-directory-columns.sql`](./sql/39-account-directory-columns.sql)：`identity.auth_user` 加 `sort`、`avatar_backup` 并从旧表回填 43 个账号；逐字段 diff 0 行（置顶 1、有备份头像 1）。
  - [`sql/40-public-contributor-functions.sql`](./sql/40-public-contributor-functions.sql)：新增 `get_public_contributors` / `get_public_contributor` / `get_public_contributor_profiles` / `get_public_contributor_options`（`SECURITY DEFINER`，`REVOKE PUBLIC` 后只授予 `anon, authenticated`）；与旧 `get_top_contributors` 逐行 diff **0 行**，匿名 REST 实测 43 行。
  - [`sql/41-contributor-id-foreign-keys.sql`](./sql/41-contributor-id-foreign-keys.sql)：摘除 `songs` / `lyric_versions` / `submissions` / `music_shares` 的 `contributor_id` 外键（列与数据保留），新增 `audit_contributor_orphans()`；四表孤儿全 0。
  - [`sql/42-archive-contributors.sql`](./sql/42-archive-contributors.sql)：删除旧表触发器 `contributors_delete_music_shares`、函数 `tg_delete_music_shares_on_contributor_del` / `admin_merge_contributors` / `get_top_contributors`；旧表改名 `contributors_retired_20261222`，映射表改名 `identity.contributor_account_map_archived_20261222`（30 天后人工 DROP）。
- **代码切读**：[`api.ts`](./src/lib/api.ts) 去掉 `contributors(...)` 嵌入与降级查表，改 RPC；`getContributors` 走账号目录、新增 `getContributorOptions`（下拉框全量，遵守红线）；`getContributorWorks` 删除按名字模糊匹配 `submissions` 的死代码（anon 对其无 SELECT 权限）；[`lyricLines.ts`](./src/lib/lyricLines.ts) 作者名改批量 RPC；[`vite.config.ts`](./vite.config.ts) SSG 路径改 RPC；四个下拉框组件改用 `ContributorOption` 类型。
- **写入通道**：[`admin-accounts.mjs`](./netlify/functions/admin-accounts.mjs) 新增 `profile-update` / `profile-clear` / `contact-emails`（管理员白名单，含旧键「邮箱」兼容），`legacy-list` 改读 `identity.auth_user`，`invite-create` / `invite-revoke` 改为按账号 ID；`validateContact` 抽到 [`_lib/contact-value.mjs`](./netlify/functions/_lib/contact-value.mjs) 与资料页共用。审核四路逻辑改为「关联用旧 `contributor_id`、新投稿用 `submitter_account_id`、都不存在保持 NULL」，**不再新建任何资料行**；后台「贡献者管理」页与合并入口下线（路由、菜单、`adminApi.mergeContributors` 一并移除）。
- **验证**：`npm run type-check` 退出码 0；`npm run build -- --mode v4` 预渲染 779 歌曲 / 469 艺术家 / 353 专辑 / **43 贡献者** / 4 文章；本地 `vite preview` 浏览器实测——名单页 42 张卡（1 位纯「歌曲分享」账号按既有展示位规则过滤）、贡献者详情页作品列表正常、歌曲分享卡显示分享者昵称、歌曲页「歌词贡献」作者可点击、控制台零 error，REST/RPC 全部 200。
- **未完成（待部署 v4 后验证）**：`profile-update` / `profile-clear` / `contact-emails` 与 `invite-create` 新入参属于 Netlify 函数，本地预览无法调用；需部署 v4 后跑一次审核通过/资料更新/邀请生成回归。`db/schema.sql` 仍是旧快照（含 `contributors` 与四表外键），待归档观察期结束后重新导出。

