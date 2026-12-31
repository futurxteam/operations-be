const bcrypt = require('bcryptjs');
const User = require('../models/User');
const Department = require('../models/Department');
const Role = require('../models/Role');
const env = require('../config/environment');
const { asyncHandler, AppError, parsePagination, buildPageMeta } = require('../utils/httpUtils');
const { recordAudit } = require('../services/auditService');
const { eventBus, DOMAIN_EVENTS } = require('../utils/eventBus');
const { searchHikPersons, syncEmployeeAttendanceRange } = require('../services/hikConnectService');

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

function splitNameFields(name = '', firstName = '', lastName = '') {
  const f = String(firstName || '').trim();
  const l = String(lastName || '').trim();
  if (f || l) {
    return {
      firstName: f,
      lastName: l,
      name: [f, l].filter(Boolean).join(' '),
    };
  }
  const full = String(name || '').trim();
  if (!full) return { firstName: '', lastName: '', name: '' };
  const parts = full.split(/\s+/);
  return {
    firstName: parts[0] || '',
    lastName: parts.slice(1).join(' '),
    name: full,
  };
}

exports.createUser = asyncHandler(async (req, res) => {
  const {
    employeeId, firstName, lastName, name, email, password, designation,
    departmentId, reportingManagerId, roleIds, employeeType, employmentStatus,
    gender, onboardedDate, monthlySalary, lmsLink, salesLink, biometricLink,
  } = req.body;
  const resolvedNames = splitNameFields(name, firstName, lastName);
  if (!resolvedNames.name || !email || !password) {
    throw new AppError('name (or firstName), email, and password are required', 400);
  }

  let resolvedEmployeeId = employeeId ? String(employeeId).trim() : '';
  if (!resolvedEmployeeId) {
    const orgUsers = await User.find({ organizationId: req.user.organizationId }).select('employeeId').lean();
    let maxNum = 0;
    for (const u of orgUsers) {
      const match = /^EMP-(\d+)$/i.exec(u.employeeId || '');
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxNum) maxNum = num;
      }
    }
    resolvedEmployeeId = `EMP-${String(maxNum + 1).padStart(3, '0')}`;
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const user = await User.create({
    organizationId: req.user.organizationId,
    employeeId: resolvedEmployeeId,
    firstName: resolvedNames.firstName,
    lastName: resolvedNames.lastName,
    name: resolvedNames.name,
    email: email.toLowerCase().trim(),
    passwordHash,
    designation: designation || (employeeType === 'FACULTY' ? 'Faculty' : employeeType === 'HR' ? 'HR' : 'Employee'),
    employeeType: ['FACULTY', 'HR'].includes(employeeType) ? employeeType : 'STAFF',
    employmentStatus: ['PERMANENT', 'PROBATION'].includes(employmentStatus) ? employmentStatus : 'PERMANENT',
    gender: ['MALE', 'FEMALE', 'OTHER', ''].includes(gender) ? (gender || '') : '',
    onboardedDate: onboardedDate ? new Date(onboardedDate) : null,
    monthlySalary: Number(monthlySalary) > 0 ? Number(monthlySalary) : 0,
    lmsLink: lmsLink || { linked: false },
    salesLink: salesLink || { linked: false },
    biometricLink: biometricLink || { linked: false },
    departmentId: departmentId || null,
    reportingManagerId: reportingManagerId || null,
    roleIds: roleIds || [],
  });

  if (user.departmentId && (user.roleIds || []).length > 0) {
    const deptHeadRole = await Role.findOne({ _id: { $in: user.roleIds }, slug: 'department_head' }).select('_id');
    if (deptHeadRole) {
      await Department.findOneAndUpdate(
        { _id: user.departmentId, organizationId: req.user.organizationId },
        { headUserId: user._id }
      );
    }
  }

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

  const {
    firstName, lastName, name, designation, departmentId, reportingManagerId,
    roleIds, status, password, employeeType, employmentStatus, gender, onboardedDate,
    monthlySalary, lmsLink, salesLink, biometricLink,
  } = req.body;
  const wasBiometricLinked = Boolean(user.biometricLink?.linked);
  if (firstName !== undefined || lastName !== undefined || name !== undefined) {
    const resolvedNames = splitNameFields(
      name !== undefined ? name : user.name,
      firstName !== undefined ? firstName : (name !== undefined ? '' : user.firstName),
      lastName !== undefined ? lastName : (name !== undefined ? '' : user.lastName)
    );
    if (resolvedNames.name) {
      user.firstName = resolvedNames.firstName;
      user.lastName = resolvedNames.lastName;
      user.name = resolvedNames.name;
    }
  }
  if (designation !== undefined) user.designation = designation;
  if (employeeType !== undefined) user.employeeType = ['FACULTY', 'HR'].includes(employeeType) ? employeeType : 'STAFF';
  if (employmentStatus !== undefined) user.employmentStatus = ['PERMANENT', 'PROBATION'].includes(employmentStatus) ? employmentStatus : 'PERMANENT';
  if (gender !== undefined) user.gender = ['MALE', 'FEMALE', 'OTHER', ''].includes(gender) ? (gender || '') : '';
  if (onboardedDate !== undefined) user.onboardedDate = onboardedDate ? new Date(onboardedDate) : null;
  if (monthlySalary !== undefined) user.monthlySalary = Math.max(0, Number(monthlySalary) || 0);
  if (lmsLink !== undefined) user.lmsLink = lmsLink;
  if (salesLink !== undefined) user.salesLink = salesLink;
  if (biometricLink !== undefined) user.biometricLink = biometricLink;
  if (departmentId !== undefined) user.departmentId = departmentId || null;
  if (reportingManagerId !== undefined) user.reportingManagerId = reportingManagerId || null;
  if (roleIds !== undefined) user.roleIds = roleIds;
  if (status !== undefined) user.status = status;
  if (password && password.length >= 6) {
    user.passwordHash = await bcrypt.hash(password, 10);
  }

  await user.save();

  if (user.biometricLink?.linked && (!wasBiometricLinked || biometricLink)) {
    const nowIst = new Date(Date.now() + 5.5 * 3600 * 1000);
    const monthStr = nowIst.toISOString().slice(0, 7);
    const fromDate = `${monthStr}-01`;
    const toDate = nowIst.toISOString().slice(0, 10);
    syncEmployeeAttendanceRange({
      organizationId: req.user.organizationId,
      fromDate,
      toDate,
      targetUserIds: [user._id],
    }).catch(() => {});
  }

  if (user.departmentId && (user.roleIds || []).length > 0) {
    const deptHeadRole = await Role.findOne({ _id: { $in: user.roleIds }, slug: 'department_head' }).select('_id');
    if (deptHeadRole) {
      await Department.findOneAndUpdate(
        { _id: user.departmentId, organizationId: req.user.organizationId },
        { headUserId: user._id }
      );
    }
  }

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

exports.deleteUser = asyncHandler(async (req, res) => {
  const user = await User.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!user) throw new AppError('Employee not found', 404);
  if (String(user._id) === String(req.user._id)) {
    throw new AppError('You cannot delete your own currently logged-in account', 400);
  }

  await Department.updateMany(
    { organizationId: req.user.organizationId, headUserId: user._id },
    { $set: { headUserId: null } }
  );

  await User.deleteOne({ _id: user._id, organizationId: req.user.organizationId });

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'EMPLOYEE_DELETED',
    entityType: 'User',
    entityId: user._id,
    oldValue: { employeeId: user.employeeId, name: user.name, email: user.email },
  });

  res.json({ success: true, message: 'Employee account deleted' });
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

exports.lookupBiometricPerson = asyncHandler(async (req, res) => {
  const q = String(req.query.q || req.query.search || '').trim();
  const persons = await searchHikPersons({
    organizationId: req.user.organizationId,
    query: q,
  });
  res.json({ success: true, persons });
});
