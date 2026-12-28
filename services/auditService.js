const AuditLog = require('../models/AuditLog');

async function recordAudit({
  organizationId,
  actorId = null,
  action,
  entityType,
  entityId,
  oldValue = null,
  newValue = null,
  metadata = {},
}) {
  if (!organizationId || !action || !entityType || !entityId) return null;
  return AuditLog.create({
    organizationId,
    actorId,
    action,
    entityType,
    entityId,
    oldValue,
    newValue,
    metadata,
  });
}

module.exports = { recordAudit };
