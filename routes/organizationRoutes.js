const express = require('express');
const organizationController = require('../controllers/organizationController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');
const { PERMISSIONS } = require('../utils/permissions');

const router = express.Router();
router.use(authenticate);

router.get('/current', organizationController.getCurrentOrganization);
router.put('/current', requirePermission(PERMISSIONS.ORG_MANAGE), organizationController.updateCurrentOrganization);
router.post('/test-email', requirePermission(PERMISSIONS.ORG_MANAGE), organizationController.sendTestEmail);

module.exports = router;
