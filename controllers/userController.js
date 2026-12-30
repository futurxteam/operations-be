const bcrypt = require('bcryptjs');
const User = require('../models/User');
const env = require('../config/environment');
const { asyncHandler, AppError, parsePagination, buildPageMeta } = require('../utils/httpUtils');
const { recordAudit } = require('../services/auditService');
const { eventBus, DOMAIN_EVENTS } = require('../utils/eventBus');

exports.listUsers = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const filter = { organizationId: req.user.organizationId };
  if (req.query.departmentId) filter.departmentId = req.query.departmentId;
  if (req.query.status) filter.status = req.query.status;
  if (req.query.search) {
    const rx = new RegExp(req.query.search, 'i');
    filter.$or = [{ name: rx }, { email: rx }, { employeeId: rx }, { designation: rx }];
  }

  const [users, total] = await Promise.all([
    User.find(filter)
      .populate('departmentId', 'name code')
      .populate('roleIds', 'name slug scope')
      .populate('reportingManagerId', 'name email')
      .select('-passwordHash')
      .sort({ name: 1 })
      .skip(skip)
      .limit(limit),
    User.countDocuments(filter),
  ]);

  res.json({ success: true, users, ...buildPageMeta(total, page, limit) });
});

exports.createUser = asyncHandler(async (req, res) => {
  const { employeeId, name, email, password, designation, departmentId, reportingManagerId, roleIds, employeeType, lmsLink, salesLink } = req.body;
  if (!employeeId || !name || !email || !password) {
    throw new AppError('employeeId, name, email, and password are required', 400);
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const user = await User.create({
    organizationId: req.user.organizationId,
    employeeId,
    name,
    email: email.toLowerCase().trim(),
    passwordHash,
    designation: designation || (employeeType === 'FACULTY' ? 'Faculty' : 'Employee'),
    employeeType: employeeType === 'FACULTY' ? 'FACULTY' : 'STAFF',
    lmsLink: lmsLink || { linked: false },
    salesLink: salesLink || { linked: false },
    departmentId: departmentId || null,
    reportingManagerId: reportingManagerId || null,
    roleIds: roleIds || [],
  });

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'EMPLOYEE_CREATED',
    entityType: 'User',
    entityId: user._id,
    newValue: { employeeId: user.employeeId, name: user.name, email: user.email, departmentId: user.departmentId },
  });

  eventBus.emit(DOMAIN_EVENTS.EMPLOYEE_ONBOARDED, {
    organizationId: req.user.organizationId,
    userId: user._id,
    actorId: req.user._id,
    departmentId: user.departmentId,
  });

  const populated = await User.findById(user._id)
    .populate('departmentId', 'name code')
    .populate('roleIds', 'name slug scope')
    .select('-passwordHash');

  res.status(201).json({ success: true, user: populated });
});

exports.updateUser = asyncHandler(async (req, res) => {
  const user = await User.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!user) throw new AppError('Employee not found', 404);
  const oldValue = {
    name: user.name,
    designation: user.designation,
    departmentId: user.departmentId,
    reportingManagerId: user.reportingManagerId,
    roleIds: user.roleIds,
    status: user.status,
  };

  const { name, designation, departmentId, reportingManagerId, roleIds, status, password, employeeType, lmsLink, salesLink } = req.body;
  if (name !== undefined) user.name = name;
  if (designation !== undefined) user.designation = designation;
  if (employeeType !== undefined) user.employeeType = employeeType === 'FACULTY' ? 'FACULTY' : 'STAFF';
  if (lmsLink !== undefined) user.lmsLink = lmsLink;
  if (salesLink !== undefined) user.salesLink = salesLink;
  if (departmentId !== undefined) user.departmentId = departmentId || null;
  if (reportingManagerId !== undefined) user.reportingManagerId = reportingManagerId || null;
  if (roleIds !== undefined) user.roleIds = roleIds;
  if (status !== undefined) user.status = status;
  if (password && password.length >= 6) {
    user.passwordHash = await bcrypt.hash(password, 10);
  }

  await user.save();

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'EMPLOYEE_UPDATED',
    entityType: 'User',
    entityId: user._id,
    oldValue,
    newValue: {
      name: user.name,
      designation: user.designation,
      departmentId: user.departmentId,
      reportingManagerId: user.reportingManagerId,
      roleIds: user.roleIds,
      status: user.status,
    },
  });

  const populated = await User.findById(user._id)
    .populate('departmentId', 'name code')
    .populate('roleIds', 'name slug scope')
    .populate('reportingManagerId', 'name email')
    .select('-passwordHash');

  res.json({ success: true, user: populated });
});

exports.lookupLmsFaculty = asyncHandler(async (req, res) => {
  const email = String(req.query.email || '').trim().toLowerCase();
  if (!email) throw new AppError('Faculty email is required for LMS lookup', 400);

  if (!env.lms.apiBaseUrl) {
    return res.json({
      success: true,
      configured: false,
      found: false,
      message: 'LMS_API_BASE_URL is not configured in server .env yet.',
    });
  }

  const base = env.lms.apiBaseUrl.replace(/\/+$/, '').replace(/\/api$/i, '');
  const resp = await fetch(`${base}/api/external/faculty/lookup?email=${encodeURIComponent(email)}`, {
    headers: env.lms.serviceKey ? { 'x-api-key': env.lms.serviceKey } : {},
  });

  if (!resp.ok) {
    return res.json({
      success: true,
      configured: true,
      found: false,
      message: `LMS lookup returned status ${resp.status}`,
    });
  }

  const data = await resp.json().catch(() => ({}));
  const faculty = data.faculty || data.user || null;
  res.json({
    success: true,
    configured: true,
    found: Boolean(faculty),
    faculty: faculty
      ? {
          lmsFacultyId: String(faculty._id || faculty.id || faculty.facultyId || ''),
          name: faculty.name || '',
          email: faculty.email || email,
          department: faculty.department || '',
        }
      : null,
  });
});

exports.lookupSalesEmployee = asyncHandler(async (req, res) => {
  const email = String(req.query.email || '').trim().toLowerCase();
  if (!email) throw new AppError('Email is required for Sales lookup', 400);

  if (!env.leadManagement?.apiBaseUrl) {
    return res.json({
      success: true,
      configured: false,
      found: false,
      message: 'LEAD_MANAGEMENT_API_URL is not configured in server .env yet.',
    });
  }

  const base = env.leadManagement.apiBaseUrl.replace(/\/+$/, '').replace(/\/api$/i, '');
  const resp = await fetch(`${base}/api/external/sales/lookup?email=${encodeURIComponent(email)}`, {
    headers: env.leadManagement.serviceKey ? { 'x-api-key': env.leadManagement.serviceKey } : {},
  });

  if (!resp.ok) {
    return res.json({
      success: true,
      configured: true,
      found: false,
      message: `Sales lookup returned status ${resp.status}`,
    });
  }

  const data = await resp.json().catch(() => ({}));
  const salesUser = data.user || null;
  res.json({
    success: true,
    configured: true,
    found: Boolean(salesUser),
    salesUser: salesUser
      ? {
          salesUserId: String(salesUser.salesUserId || salesUser._id || ''),
          name: salesUser.name || '',
          email: salesUser.email || email,
          role: salesUser.role || 'sales',
          title: salesUser.title || '',
        }
      : null,
  });
});
