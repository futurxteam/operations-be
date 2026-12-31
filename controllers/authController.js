const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const env = require('../config/environment');
const User = require('../models/User');
const Organization = require('../models/Organization');
const Role = require('../models/Role');
const { DEFAULT_ROLES } = require('../utils/permissions');
const { AppError, asyncHandler } = require('../utils/httpUtils');
const { recordAudit } = require('../services/auditService');

function signToken(user) {
  return jwt.sign({ userId: user._id, organizationId: user.organizationId }, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn,
  });
}

function formatUserResponse(user) {
  const perms = new Set();
  let scope = 'SELF';
  if (user.isSystemAdmin) {
    perms.add('*');
    scope = 'ORG';
  } else {
    for (const r of user.roleIds || []) {
      for (const p of r.permissions || []) perms.add(p);
      if (r.scope === 'ORG') scope = 'ORG';
      else if (r.scope === 'DEPARTMENT' && scope !== 'ORG') scope = 'DEPARTMENT';
    }
  }
  return {
    _id: user._id,
    organizationId: user.organizationId,
    employeeId: user.employeeId,
    name: user.name,
    email: user.email,
    designation: user.designation,
    departmentId: user.departmentId,
    reportingManagerId: user.reportingManagerId,
    roles: (user.roleIds || []).map((r) => ({ _id: r._id, name: r.name, slug: r.slug, scope: r.scope })),
    permissions: Array.from(perms),
    scope,
    status: user.status,
    employeeType: user.employeeType || 'STAFF',
    isSystemAdmin: user.isSystemAdmin,
  };
}

exports.login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) throw new AppError('Email and password are required', 400);

  const user = await User.findOne({ email: email.toLowerCase().trim() })
    .populate('roleIds')
    .populate('departmentId', 'name code');

  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    throw new AppError('Invalid email or password', 401);
  }
  if (user.status !== 'ACTIVE') {
    throw new AppError('Account is inactive or transferred', 403);
  }

  user.lastLoginAt = new Date();
  await user.save();

  const token = signToken(user);
  res.json({ success: true, token, user: formatUserResponse(user) });
});

exports.getMe = asyncHandler(async (req, res) => {
  res.json({ success: true, user: formatUserResponse(req.user) });
});

exports.changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword || newPassword.length < 6) {
    throw new AppError('Current password and new password (min 6 chars) are required', 400);
  }
  const user = await User.findById(req.user._id);
  const valid = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!valid) throw new AppError('Current password is incorrect', 400);
  user.passwordHash = await bcrypt.hash(newPassword, 10);
  await user.save();
  res.json({ success: true, message: 'Password updated successfully' });
});

exports.forgotPassword = asyncHandler(async (req, res) => {
  const { email } = req.body;
  const user = await User.findOne({ email: (email || '').toLowerCase().trim() });
  if (user) {
    const rawToken = crypto.randomBytes(24).toString('hex');
    user.resetToken = rawToken;
    user.resetTokenExpiresAt = new Date(Date.now() + 60 * 60 * 1000);
    await user.save();
    console.log(`[Auth] Password reset token for ${user.email}: ${rawToken}`);
  }
  res.json({ success: true, message: 'If the email exists, a password reset link/token has been issued.' });
});

exports.resetPassword = asyncHandler(async (req, res) => {
  const { token, newPassword } = req.body;
  if (!token || !newPassword || newPassword.length < 6) {
    throw new AppError('Valid token and new password (min 6 chars) are required', 400);
  }
  const user = await User.findOne({ resetToken: token, resetTokenExpiresAt: { $gt: new Date() } });
  if (!user) throw new AppError('Invalid or expired reset token', 400);
  user.passwordHash = await bcrypt.hash(newPassword, 10);
  user.resetToken = null;
  user.resetTokenExpiresAt = null;
  await user.save();
  res.json({ success: true, message: 'Password reset successful' });
});

exports.bootstrapOrganization = asyncHandler(async (req, res) => {
  const { organizationName, organizationCode, adminName, adminEmail, adminPassword } = req.body;
  if (!organizationName || !organizationCode || !adminName || !adminEmail || !adminPassword) {
    throw new AppError('All organization and admin fields are required', 400);
  }

  const org = await Organization.create({ name: organizationName, code: organizationCode.toUpperCase() });
  const createdRoles = await Role.insertMany(DEFAULT_ROLES.map((r) => ({ ...r, organizationId: org._id })));
  const superAdminRole = createdRoles.find((r) => r.slug === 'super_admin');

  const passwordHash = await bcrypt.hash(adminPassword, 10);
  const adminUser = await User.create({
    organizationId: org._id,
    employeeId: 'EMP-001',
    name: adminName,
    email: adminEmail.toLowerCase(),
    passwordHash,
    designation: 'System Administrator',
    roleIds: [superAdminRole._id],
    isSystemAdmin: true,
  });

  await recordAudit({
    organizationId: org._id,
    actorId: adminUser._id,
    action: 'ORGANIZATION_BOOTSTRAPPED',
    entityType: 'Organization',
    entityId: org._id,
    newValue: { name: org.name, code: org.code },
  });

  const populated = await User.findById(adminUser._id).populate('roleIds');
  const token = signToken(populated);

  res.status(201).json({ success: true, token, organization: org, user: formatUserResponse(populated) });
});
