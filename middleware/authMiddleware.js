const jwt = require('jsonwebtoken');
const env = require('../config/environment');
const User = require('../models/User');
const Department = require('../models/Department');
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

  const headedDepartments = await Department.find({
    organizationId: user.organizationId,
    headUserId: user._id,
  }).select('_id name code');

  const deptIdMap = new Map();
  if (user.departmentId) {
    const primaryId = user.departmentId._id || user.departmentId;
    deptIdMap.set(String(primaryId), primaryId);
  }
  for (const d of headedDepartments) {
    deptIdMap.set(String(d._id), d._id);
  }

  req.user = user;
  req.userPermissions = permissionSet;
  req.userScope = scope;
  req.headedDepartments = headedDepartments;
  req.userDepartmentIds = Array.from(deptIdMap.values());
  next();
});

module.exports = { authenticate };
