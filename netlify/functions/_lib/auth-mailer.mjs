/**
 * 账号认证邮件：验证邮箱、重置密码。
 *
 * 必须显式配置 AUTH_SMTP_*，不读取生产 mailer 的 settings，避免 v4 测试环境
 * 误用生产发信配置。收件人只来自 Better Auth 已创建的用户，不接受任意 to。
 */
import { createHash } from 'node:crypto'
import nodemailer from 'nodemailer'
import { getAuthPool } from './auth-db.mjs'

const RESEND_WINDOW_SECONDS = 60

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function emailHash(email) {
  const secret = process.env.AUTH_SECRET || ''
  return createHash('sha256').update(`${secret}:${String(email).trim().toLowerCase()}`).digest('hex')
}

async function reserveSend(email, purpose) {
  const pool = getAuthPool()
  const result = await pool.query(
    `SELECT 1
       FROM auth_email_send_log
      WHERE email_hash = $1 AND purpose = $2
        AND created_at > now() - make_interval(secs => $3)
      LIMIT 1`,
    [emailHash(email), purpose, RESEND_WINDOW_SECONDS],
  )
  if (result.rowCount > 0) {
    const error = new Error('验证邮件发送过于频繁，请稍后再试')
    error.code = 'AUTH_EMAIL_RATE_LIMITED'
    throw error
  }
  await pool.query(
    'INSERT INTO auth_email_send_log (email_hash, purpose) VALUES ($1, $2)',
    [emailHash(email), purpose],
  )
}

/**
 * 发信前预检频控窗口（只读，不写日志）。
 * 供调用方在生成一次性令牌之前先行拦截，避免频控拒绝时旧令牌已被作废。
 */
export async function assertSendWindow(email, purpose) {
  const result = await getAuthPool().query(
    `SELECT 1
       FROM auth_email_send_log
      WHERE email_hash = $1 AND purpose = $2
        AND created_at > now() - make_interval(secs => $3)
      LIMIT 1`,
    [emailHash(email), purpose, RESEND_WINDOW_SECONDS],
  )
  if (result.rowCount > 0) {
    const error = new Error('验证邮件发送过于频繁，请稍后再试')
    error.code = 'AUTH_EMAIL_RATE_LIMITED'
    throw error
  }
}

async function releaseSendReservation(email, purpose) {
  try {
    await getAuthPool().query(
      `DELETE FROM auth_email_send_log
        WHERE email_hash = $1 AND purpose = $2
          AND created_at > now() - interval '2 minutes'`,
      [emailHash(email), purpose],
    )
  } catch {
    // 释放失败不应覆盖原始发信错误；最坏情况是用户等待 60 秒后重试。
  }
}

let transporter = null

function getTransporter() {
  if (transporter) return transporter
  const host = process.env.AUTH_SMTP_HOST
  const user = process.env.AUTH_SMTP_USER
  const pass = process.env.AUTH_SMTP_PASS
  if (!host || !user || !pass) throw new Error('缺少 AUTH_SMTP_HOST / AUTH_SMTP_USER / AUTH_SMTP_PASS')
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

function shell({ title, intro, actionText, url, note }) {
  const safeUrl = escapeHtml(url)
  return `<!doctype html><html lang="zh-CN"><body style="margin:0;background:#fdf2f8;padding:24px;font-family:Arial,'Microsoft YaHei',sans-serif;color:#374151">
  <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:16px;padding:32px;box-shadow:0 8px 30px rgba(236,72,153,.08)">
    <h1 style="margin:0 0 8px;font-size:24px;color:#db2777">LrcShare 账号</h1>
    <h2 style="margin:20px 0 12px;font-size:18px">${escapeHtml(title)}</h2>
    <p style="line-height:1.8">${escapeHtml(intro)}</p>
    <p style="margin:28px 0;text-align:center">
      <a href="${safeUrl}" style="display:inline-block;padding:12px 24px;border-radius:10px;background:#ec4899;color:#fff;text-decoration:none;font-weight:700">${escapeHtml(actionText)}</a>
    </p>
    <p style="font-size:12px;color:#9ca3af;line-height:1.7">${escapeHtml(note)}<br>如果按钮无法打开，请复制以下链接到浏览器：<br><span style="word-break:break-all">${safeUrl}</span></p>
  </div></body></html>`
}

async function sendMail({ user, url, purpose, title, intro, actionText, subject, note }) {
  await reserveSend(user.email, purpose)
  try {
    const from = process.env.AUTH_SMTP_FROM || process.env.AUTH_SMTP_USER
    await getTransporter().sendMail({
      from,
      to: user.email,
      subject: `【LrcShare】${subject}`,
      html: shell({ title, intro, actionText, url, note }),
    })
  } catch (error) {
    await releaseSendReservation(user.email, purpose)
    throw error
  }
}

export async function sendVerificationEmail({ user, url }) {
  await sendMail({
    user,
    url,
    purpose: 'verify-email',
    subject: '验证你的邮箱',
    title: '验证邮箱',
    intro: `你好，${user.name || '投稿者'}。请验证邮箱后再提交歌词或歌曲分享。`,
    actionText: '验证邮箱',
    note: '链接有时效限制。如果这不是你本人的操作，请忽略此邮件，不要转发链接。',
  })
}

/**
 * 邮箱换绑确认邮件。
 * Better Auth 在换绑回调中传入的 user.email 已是待生效的新邮箱，因此收件人和文案地址一致。
 * 发信频控复用 verify-email 用途（auth_email_send_log.purpose 的 CHECK 无需扩展）。
 */
export async function sendChangeEmailEmail({ user, url }) {
  await sendMail({
    user,
    url,
    purpose: 'verify-email',
    subject: '确认换绑邮箱',
    title: '确认换绑邮箱',
    intro: `你正在将 LrcShare 账号的登录邮箱更换为 ${user.email}。请点击下方按钮确认新邮箱，确认后换绑立即生效，今后需使用新邮箱登录。`,
    actionText: '确认换绑',
    note: '链接 24 小时内有效。如果这不是你本人的操作，请忽略此邮件，你的登录邮箱不会被修改，也不要转发链接。',
  })
}

export async function sendResetPasswordEmail({ user, url }) {
  await sendMail({
    user,
    url,
    purpose: 'reset-password',
    subject: '重置密码',
    title: '重置密码',
    intro: '我们收到了重置你 LrcShare 账号密码的请求。',
    actionText: '设置新密码',
    note: '链接有时效限制。如果这不是你本人的操作，请忽略此邮件，你的密码不会被修改。',
  })
}

/** 邀请激活验证码：收件邮箱由受邀人在有效邀请链接中主动填写。 */
export async function sendInviteEmailCode({ email, name, code }) {
  await reserveSend(email, 'invite-otp')
  try {
    const from = process.env.AUTH_SMTP_FROM || process.env.AUTH_SMTP_USER
    const safeName = escapeHtml(name || '贡献者')
    const safeCode = escapeHtml(code)
    await getTransporter().sendMail({
      from,
      to: email,
      subject: '【LrcShare】贡献者账号激活验证码',
      html: `<!doctype html><html lang="zh-CN"><body style="margin:0;background:#fdf2f8;padding:24px;font-family:Arial,'Microsoft YaHei',sans-serif;color:#374151">
  <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:16px;padding:32px;box-shadow:0 8px 30px rgba(236,72,153,.08)">
    <h1 style="margin:0 0 8px;font-size:24px;color:#db2777">LrcShare 贡献者账号激活</h1>
    <p style="line-height:1.8">你好，${safeName}。请使用以下 6 位验证码完成邮箱确认：</p>
    <p style="margin:28px 0;text-align:center;font-size:34px;line-height:1;letter-spacing:10px;font-weight:800;color:#be185d">${safeCode}</p>
    <p style="font-size:13px;color:#6b7280;line-height:1.8">验证码 10 分钟内有效，最多可尝试 5 次。如果这不是你本人的操作，请忽略此邮件，不要把验证码或邀请链接转发给他人。</p>
  </div></body></html>`,
    })
  } catch (error) {
    await releaseSendReservation(email, 'invite-otp')
    throw error
  }
}

/**
 * 历史贡献者激活邮件：收件人是预建账号时填入的真实邮箱，链接为一次性邀请链接。
 * 发信频控复用 invite-otp 用途（与激活验证码邮件共享同一邮箱 60 秒窗口，
 * auth_email_send_log.purpose 的 CHECK 无需扩展）。
 */
export async function sendInviteActivationEmail({ user, url }) {
  await sendMail({
    user,
    url,
    purpose: 'invite-otp',
    subject: '激活你的贡献者账号',
    title: '激活贡献者账号',
    intro: `你好，${user.name || '贡献者'}。你是 LrcShare 的历史贡献者，我们已为你预建了账号。点击下方按钮设置登录密码，即可激活账号并接管你的作品归属。`,
    actionText: '激活账号',
    note: '链接 30 天内有效，仅可使用一次。如果没收到本邮件，请检查垃圾箱；如有疑问请联系站长 lrcshare@qq.com。如果这不是你本人的操作，请忽略此邮件，不要转发链接。',
  })
}
