const jwt = require('jsonwebtoken');
const env = require('../config/environment');
const User = require('../models/User');
const { AppError, asyncHandler } = require('../utils/httpUtils');

const authenticate = asyncHandler(async (req, res, next) => {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;

  if (!token) throw new AppError('Authentication token required', 401);

  let decoded;
  try {
    decoded = jwt.verify(token, env.jwtSecret);
  } catch {
    throw new AppError('Invalid or expired authentication token', 401);
  }

  const user = await User.findById(decoded.userId)
    .populate('roleIds')
    .populate('departmentId', 'name code')
    .select('-passwordHash');

  if (!user || user.status !== 'ACTIVE') {
    throw new AppError('User account is inactive or not found', 401);
  }

  const permissionSet = new Set();
  let scope = 'SELF';

  if (user.isSystemAdmin) {
    permissionSet.add('*');
    scope = 'ORG';
  } else {
    for (const role of user.roleIds || []) {
      for (const perm of role.permissions || []) permissionSet.add(perm);
      if (role.scope === 'ORG') scope = 'ORG';
      else if (role.scope === 'DEPARTMENT' && scope !== 'ORG') scope = 'DEPARTMENT';
    }
  }

  req.user = user;
  req.userPermissions = permissionSet;
  req.userScope = scope;
  next();
});

module.exports = { authenticate };
