const Department = require('../models/Department');
const User = require('../models/User');
const { PERMISSIONS } = require('../utils/permissions');
const { asyncHandler, AppError, parsePagination, buildPageMeta } = require('../utils/httpUtils');
const { recordAudit } = require('../services/auditService');

exports.listDepartments = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const filter = { organizationId: req.user.organizationId };
  if (req.userScope === 'DEPARTMENT' && req.userDepartmentIds?.length && !req.userPermissions.has(PERMISSIONS.DEPARTMENT_VIEW_ALL)) {
    filter._id = { $in: req.userDepartmentIds };
  }
  const [departments, total] = await Promise.all([
    Department.find(filter)
      .populate('headUserId', 'name email designation employeeId')
      .sort({ name: 1 })
      .skip(skip)
      .limit(limit),
    Department.countDocuments(filter),
  ]);
  res.json({ success: true, departments, ...buildPageMeta(total, page, limit) });
});

exports.createDepartment = asyncHandler(async (req, res) => {
  const { name, code, description, headUserId, eisenhowerTargets } = req.body;
  if (!name || !code) throw new AppError('Department name and code are required', 400);

  const dept = await Department.create({
    organizationId: req.user.organizationId,
    name,
    code: code.toUpperCase(),
    description,
    headUserId: headUserId || null,
    eisenhowerTargets,
  });

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'DEPARTMENT_CREATED',
    entityType: 'Department',
    entityId: dept._id,
    newValue: dept.toObject(),
  });

  res.status(201).json({ success: true, department: dept });
});

exports.updateDepartment = asyncHandler(async (req, res) => {
  const dept = await Department.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!dept) throw new AppError('Department not found', 404);
  const oldValue = dept.toObject();

  const { name, code, description, headUserId, eisenhowerTargets, isActive } = req.body;
  if (name !== undefined) dept.name = name;
  if (code !== undefined) dept.code = code.toUpperCase();
  if (description !== undefined) dept.description = description;
  if (headUserId !== undefined) dept.headUserId = headUserId || null;
  if (eisenhowerTargets !== undefined) dept.eisenhowerTargets = eisenhowerTargets;
  if (isActive !== undefined) dept.isActive = isActive;

  await dept.save();
  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'DEPARTMENT_UPDATED',
    entityType: 'Department',
    entityId: dept._id,
    oldValue,
    newValue: dept.toObject(),
  });

  res.json({ success: true, department: dept });
});

exports.deleteDepartment = asyncHandler(async (req, res) => {
  const dept = await Department.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!dept) throw new AppError('Department not found', 404);

  await User.updateMany(
    { organizationId: req.user.organizationId, departmentId: dept._id },
    { $set: { departmentId: null } }
  );
  await Department.deleteOne({ _id: dept._id, organizationId: req.user.organizationId });

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'DEPARTMENT_DELETED',
    entityType: 'Department',
    entityId: dept._id,
    oldValue: { code: dept.code, name: dept.name },
  });

  res.json({ success: true, message: 'Department deleted' });
});

exports.listDepartmentEmployees = asyncHandler(async (req, res) => {
  const employees = await User.find({
    organizationId: req.user.organizationId,
    departmentId: req.params.id,
  })
    .populate('roleIds', 'name slug')
    .populate('reportingManagerId', 'name email')
    .select('-passwordHash')
    .sort({ name: 1 });
  res.json({ success: true, employees });
});
