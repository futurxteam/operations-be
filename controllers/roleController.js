const Role = require('../models/Role');
const { ALL_PERMISSION_KEYS } = require('../utils/permissions');
const { asyncHandler, AppError, parsePagination, buildPageMeta } = require('../utils/httpUtils');
const { recordAudit } = require('../services/auditService');

exports.listPermissions = asyncHandler(async (req, res) => {
  res.json({ success: true, permissions: ALL_PERMISSION_KEYS });
});

exports.listRoles = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const filter = { organizationId: req.user.organizationId };
  const [roles, total] = await Promise.all([
    Role.find(filter).sort({ name: 1 }).skip(skip).limit(limit),
    Role.countDocuments(filter),
  ]);
  res.json({ success: true, roles, ...buildPageMeta(total, page, limit) });
});

exports.createRole = asyncHandler(async (req, res) => {
  const { name, slug, scope, permissions } = req.body;
  if (!name || !slug) throw new AppError('Role name and slug are required', 400);

  const role = await Role.create({
    organizationId: req.user.organizationId,
    name,
    slug: slug.toLowerCase(),
    scope: scope || 'SELF',
    permissions: permissions || [],
    isSystem: false,
  });

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'ROLE_CREATED',
    entityType: 'Role',
    entityId: role._id,
    newValue: role.toObject(),
  });

  res.status(201).json({ success: true, role });
});

exports.updateRole = asyncHandler(async (req, res) => {
  const role = await Role.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!role) throw new AppError('Role not found', 404);
  const oldValue = role.toObject();

  const { name, scope, permissions } = req.body;
  if (name !== undefined) role.name = name;
  if (scope !== undefined) role.scope = scope;
  if (permissions !== undefined) role.permissions = permissions;

  await role.save();
  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'ROLE_UPDATED',
    entityType: 'Role',
    entityId: role._id,
    oldValue,
    newValue: role.toObject(),
  });

  res.json({ success: true, role });
});
