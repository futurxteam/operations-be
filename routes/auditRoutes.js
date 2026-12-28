const express = require('express');
const auditController = require('../controllers/auditController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');
const { PERMISSIONS } = require('../utils/permissions');

const router = express.Router();
router.use(authenticate);

router.get('/', requirePermission(PERMISSIONS.AUDIT_VIEW, PERMISSIONS.ORG_MANAGE), auditController.listAuditLogs);

module.exports = router;
