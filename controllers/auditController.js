const AuditLog = require('../models/AuditLog');
const { asyncHandler, parsePagination, buildPageMeta } = require('../utils/httpUtils');

exports.listAuditLogs = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const filter = { organizationId: req.user.organizationId };
  if (req.query.entityType) filter.entityType = req.query.entityType;
  if (req.query.entityId) filter.entityId = req.query.entityId;
  if (req.query.actorId) filter.actorId = req.query.actorId;

  const [logs, total] = await Promise.all([
    AuditLog.find(filter)
      .populate('actorId', 'name email employeeId')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    AuditLog.countDocuments(filter),
  ]);

  res.json({ success: true, logs, ...buildPageMeta(total, page, limit) });
});
