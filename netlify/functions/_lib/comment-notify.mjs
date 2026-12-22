/** 评论回复邮件：只通知被回复者本人，且其已验证邮箱、未关闭通知。 */
import nodemailer from 'nodemailer'
import { getAuthPool } from './auth-db.mjs'

let transporter = null
let notifyColumnCheck = null

async function notifyPreferenceExpression() {
  if (!notifyColumnCheck) {
    notifyColumnCheck = getAuthPool().query(
      `SELECT 1
         FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name = 'auth_user'
          AND column_name = 'notify_comment_reply'
        LIMIT 1`,
    ).then(result => result.rowCount > 0).catch(() => false)
  }
  return (await notifyColumnCheck) ? 'notify_comment_reply' : 'true'
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function getTransporter() {
  if (transporter) return transporter
  const host = process.env.AUTH_SMTP_HOST
  const user = process.env.AUTH_SMTP_USER
  const pass = process.env.AUTH_SMTP_PASS
  if (!host || !user || !pass) return null
  const port = Number.parseInt(process.env.AUTH_SMTP_PORT || '465', 10)
  transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    requireTLS: port === 587,
    auth: { user, pass },
  })
  return transporter
}

export async function sendCommentReplyNotification({ replyRow, replierName }) {
  try {
    if (!replyRow?.reply_to_account_id || replyRow.reply_to_account_id === replyRow.author_account_id) return
    const notifyColumn = await notifyPreferenceExpression()
    const result = await getAuthPool().query(
      `SELECT email, name, "emailVerified", ${notifyColumn} AS notify_comment_reply
         FROM auth_user
        WHERE id = $1`,
      [replyRow.reply_to_account_id],
    )
    const recipient = result.rows[0]
    if (!recipient?.emailVerified || recipient.notify_comment_reply === false) return
    const mailer = getTransporter()
    if (!mailer) return // 未配置认证 SMTP 的环境跳过，不影响评论主流程。

    const appOrigin = (process.env.AUTH_APP_ORIGIN || process.env.URL || '').replace(/\/+$/, '')
    if (!appOrigin) return
    const path = String(replyRow.thread_path || '/').split(/[?#]/, 1)[0]
    const link = `${appOrigin}${path}`
    const content = String(replyRow.content || '').slice(0, 500)
    const from = process.env.AUTH_SMTP_FROM || process.env.AUTH_SMTP_USER
    await mailer.sendMail({
      from,
      to: recipient.email,
      subject: '【LrcShare】有人回复了你的评论',
      html: `<!doctype html><html lang="zh-CN"><body style="margin:0;background:#fdf2f8;padding:24px;font-family:Arial,'Microsoft YaHei',sans-serif;color:#374151">
        <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:16px;padding:30px">
          <h2 style="color:#db2777;margin-top:0">你收到一条回复</h2>
          <p>${escapeHtml(replierName || '其他用户')} 回复了你在 LrcShare 的评论：</p>
          <div style="background:#f9fafb;border-left:3px solid #f9a8d4;padding:12px 14px;white-space:pre-wrap;word-break:break-word;line-height:1.7">${escapeHtml(content)}</div>
          <p style="margin:24px 0"><a href="${escapeHtml(link)}" style="display:inline-block;padding:11px 22px;border-radius:10px;background:#db2777;color:#fff;text-decoration:none">查看评论</a></p>
          <p style="font-size:12px;color:#9ca3af;line-height:1.7">如不想再收到回复通知，可在「用户中心 → 公开资料」中关闭。邮件由系统自动发送，请勿回复。</p>
        </div></body></html>`,
    })
  } catch (error) {
    // 通知是评论成功后的旁路；不能因为 SMTP 故障让用户误以为评论失败。
    console.error('[comment-notify] skipped:', error?.message || 'unknown')
  }
}
