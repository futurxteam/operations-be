const nodemailer = require('nodemailer');
const env = require('../config/environment');
const Organization = require('../models/Organization');

async function resolveMailer(organizationId = null) {
  let cfg = null;
  if (organizationId) {
    const org = await Organization.findById(organizationId).select('settings.emailConfig').lean();
    const ec = org?.settings?.emailConfig;
    const hasSavedConfig = Boolean(ec && (ec.host || ec.user || ec.fromEmail));
    if (ec && ec.enabled === false && hasSavedConfig) {
      return { transporter: null, from: env.smtp.from, disabled: true };
    }
    if (ec?.enabled && ec.host && ec.user && ec.pass) {
      cfg = {
        host: ec.host,
        port: Number(ec.port) || 587,
        secure: Boolean(ec.secure) || Number(ec.port) === 465,
        user: ec.user,
        pass: ec.pass,
        from: ec.fromEmail ? `${ec.fromName || 'PDCA'} <${ec.fromEmail}>` : ec.user,
      };
    }
  }

  if (!cfg && env.smtp.host && env.smtp.user) {
    cfg = {
      host: env.smtp.host,
      port: env.smtp.port,
      secure: env.smtp.port === 465,
      user: env.smtp.user,
      pass: env.smtp.pass,
      from: env.smtp.from || env.smtp.user,
    };
  }

  if (!cfg) return { transporter: null, from: env.smtp.from };

  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
  });

  return { transporter, from: cfg.from };
}

async function sendEmail({ organizationId = null, to, subject, text, html }) {
  const { transporter, from } = await resolveMailer(organizationId);
  if (!transporter) {
    console.log(`[Email Stub] To: ${to} | Subject: ${subject} | ${text}`);
    return { delivered: false, mode: 'console' };
  }
  const info = await transporter.sendMail({
    from,
    to,
    subject,
    text,
    html:
      html ||
      `<div style="font-family:sans-serif;line-height:1.5;color:#0f172a;">
        <h3 style="margin:0 0 8px;">${subject}</h3>
        <p style="margin:0;">${text}</p>
      </div>`,
  });
  return { delivered: true, messageId: info.messageId };
}

module.exports = { sendEmail };
