const nodemailer = require('nodemailer');
const env = require('../config/environment');

let transporter = null;

function getTransporter() {
  if (transporter) return transporter;
  if (env.smtp.host && env.smtp.user) {
    transporter = nodemailer.createTransport({
      host: env.smtp.host,
      port: env.smtp.port,
      secure: env.smtp.port === 465,
      auth: { user: env.smtp.user, pass: env.smtp.pass },
    });
  }
  return transporter;
}

async function sendEmail({ to, subject, text, html }) {
  const mailer = getTransporter();
  if (!mailer) {
    console.log(`[Email Stub] To: ${to} | Subject: ${subject} | ${text}`);
    return { delivered: false, mode: 'console' };
  }
  const info = await mailer.sendMail({
    from: env.smtp.from,
    to,
    subject,
    text,
    html: html || `<p>${text}</p>`,
  });
  return { delivered: true, messageId: info.messageId };
}

module.exports = { sendEmail };
