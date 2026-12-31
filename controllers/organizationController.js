const Organization = require('../models/Organization');
const { asyncHandler, AppError } = require('../utils/httpUtils');
const { recordAudit } = require('../services/auditService');
const { sendEmail } = require('../services/emailService');

exports.getCurrentOrganization = asyncHandler(async (req, res) => {
  const org = await Organization.findById(req.user.organizationId);
  if (!org) throw new AppError('Organization not found', 404);
  res.json({ success: true, organization: org });
});

exports.sendTestEmail = asyncHandler(async (req, res) => {
  const to = (req.body.to || req.user.email || '').trim();
  if (!to) throw new AppError('Recipient email is required', 400);

  const result = await sendEmail({
    organizationId: req.user.organizationId,
    to,
    subject: 'PDCA Email Configuration Test',
    text: 'Your PDCA SMTP email configuration is working! Meeting schedules, decisions, deadline reminders, and task verification emails will be delivered here.',
  });

  if (!result.delivered) {
    throw new AppError('SMTP is not enabled or missing credentials. Save valid SMTP settings first.', 400);
  }

  res.json({ success: true, message: `Test email sent to ${to}` });
});

exports.updateCurrentOrganization = asyncHandler(async (req, res) => {
  const org = await Organization.findById(req.user.organizationId);
  if (!org) throw new AppError('Organization not found', 404);

  const oldValue = org.toObject();
  const { name, industry, timezone, settings } = req.body;
  if (name !== undefined) org.name = name;
  if (industry !== undefined) org.industry = industry;
  if (timezone !== undefined) org.timezone = timezone;
  if (settings) {
    const existingSettings = org.settings.toObject();
    const incomingEmail = settings.emailConfig || {};
    const existingEmail = existingSettings.emailConfig || {};
    const existingHik = existingSettings.hikConnectConfig || {};
    const incomingHik = settings.hikConnectConfig || {};
    const existingSla = existingSettings.attendanceSla || {};
    const incomingSla = settings.attendanceSla || {};
    const existingPayroll = existingSettings.payrollConfig || {};
    const incomingPayroll = settings.payrollConfig || {};
    const existingVideo = existingSettings.videoConfig || {};
    const incomingVideo = settings.videoConfig || {};
    org.settings = {
      ...existingSettings,
      ...settings,
      eisenhowerTargets: {
        ...existingSettings.eisenhowerTargets,
        ...(settings.eisenhowerTargets || {}),
      },
      emailConfig: {
        ...existingEmail,
        ...incomingEmail,
        triggers: {
          ...(existingEmail.triggers || {}),
          ...(incomingEmail.triggers || {}),
        },
      },
      hikConnectConfig: {
        ...existingHik,
        ...incomingHik,
        ...(settings.hikConnectConfig ? { updatedAt: new Date() } : {}),
      },
      attendanceSla: {
        ...existingSla,
        ...incomingSla,
      },
      payrollConfig: {
        ...existingPayroll,
        ...incomingPayroll,
      },
      videoConfig: {
        ...existingVideo,
        ...incomingVideo,
      },
    };
  }
  await org.save();

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'ORGANIZATION_UPDATED',
    entityType: 'Organization',
    entityId: org._id,
    oldValue,
    newValue: org.toObject(),
  });

  res.json({ success: true, organization: org });
});

exports.sendTestEmail = asyncHandler(async (req, res) => {
  const to = (req.body.to || req.user.email || '').trim();
  if (!to) throw new AppError('Recipient email is required', 400);

  const result = await sendEmail({
    organizationId: req.user.organizationId,
    to,
    subject: 'PDCA Email Configuration Test',
    text: 'Your PDCA SMTP email configuration is working! Meeting schedules, decisions, deadline reminders, and task verification emails will be delivered here.',
  });

  if (!result.delivered) {
    throw new AppError('SMTP is not enabled or missing credentials. Save valid SMTP settings first.', 400);
  }

  res.json({ success: true, message: `Test email sent to ${to}` });
});
