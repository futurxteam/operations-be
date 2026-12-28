const { AppError } = require('../utils/httpUtils');

function requirePermission(...requiredPermissions) {
  return (req, res, next) => {
    if (!req.user || !req.userPermissions) {
      return next(new AppError('Unauthorized', 401));
    }
    if (req.userPermissions.has('*')) {
      return next();
    }
    const hasAny = requiredPermissions.some((perm) => req.userPermissions.has(perm));
    if (!hasAny) {
      return next(new AppError(`Forbidden: missing required permission (${requiredPermissions.join(' or ')})`, 403));
    }
    return next();
  };
}

module.exports = { requirePermission };
