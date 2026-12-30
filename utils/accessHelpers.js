const User = require('../models/User');

function isOrgAdminRequest(req) {
  return Boolean(req.user?.isSystemAdmin || req.userScope === 'ORG' || req.userPermissions?.has('*'));
}

async function isUserAdmin(userId) {
  if (!userId) return false;
  const user = await User.findById(userId)
    .populate('roleIds', 'slug scope')
    .select('isSystemAdmin roleIds')
    .lean();
  if (!user) return false;
  if (user.isSystemAdmin) return true;
  return (user.roleIds || []).some(
    (r) => r.scope === 'ORG' || ['super_admin', 'organization_admin'].includes(r.slug)
  );
}

module.exports = { isOrgAdminRequest, isUserAdmin };
