const Organization = require('../models/Organization');
const { asyncHandler, AppError } = require('../utils/httpUtils');
const { recordAudit } = require('../services/auditService');

exports.getCurrentOrganization = asyncHandler(async (req, res) => {
  const org = await Organization.findById(req.user.organizationId);
  if (!org) throw new AppError('Organization not found', 404);
  res.json({ success: true, organization: org });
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
    org.settings = {
      ...org.settings.toObject(),
      ...settings,
      eisenhowerTargets: {
        ...org.settings.eisenhowerTargets.toObject(),
        ...(settings.eisenhowerTargets || {}),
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
