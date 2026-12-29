const nodemailer = require('nodemailer');
const env = require('../config/environment');
const Organization = require('../models/Organization');

let cachedTransporter = null;

function getEnvTransporter() {
  if (cachedTransporter) return cachedTransporter;
  if (env.smtp.host && env.smtp.user && env.smtp.pass) {
    cachedTransporter = nodemailer.createTransport({
      host: env.smtp.host,
      port: env.smtp.port,
      secure: env.smtp.port === 465,
      auth: { user: env.smtp.user, pass: env.smtp.pass },
    });
  }
  return cachedTransporter;
}

async function isEmailAllowed(organizationId, triggerKey = null) {
  if (!organizationId) return true;
  const org = await Organization.findById(organizationId).select('settings.emailConfig').lean();
  const ec = org?.settings?.emailConfig;
  if (ec && ec.enabled === false) return false;
  if (triggerKey && ec?.triggers && ec.triggers[triggerKey] === false) return false;
  return true;
}

async function sendEmail({ organizationId = null, triggerKey = null, to, subject, text, html }) {
  const allowed = await isEmailAllowed(organizationId, triggerKey);
  if (!allowed) {
    return { delivered: false, mode: 'disabled' };
  }

  const transporter = getEnvTransporter();
  if (!transporter) {
    console.log(`[Email Stub] To: ${to} | Subject: ${subject} | ${text}`);
    return { delivered: false, mode: 'console' };
  }

  const info = await transporter.sendMail({
    from: env.smtp.from || env.smtp.user,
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
