const express = require('express');
const reportController = require('../controllers/reportController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');
const { PERMISSIONS } = require('../utils/permissions');

const router = express.Router();
router.use(authenticate);
router.use(requirePermission(PERMISSIONS.REPORT_ORGANIZATION, PERMISSIONS.REPORT_DEPARTMENT));

router.get('/tasks', reportController.getTaskReport);
router.get('/export', reportController.exportReport);

module.exports = router;
