const express = require('express');
const attendanceController = require('../controllers/attendanceController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');
const { PERMISSIONS } = require('../utils/permissions');

const router = express.Router();
router.use(authenticate);
router.use(requirePermission(PERMISSIONS.EMPLOYEE_MANAGE, PERMISSIONS.ORG_MANAGE));

router.get('/report', attendanceController.getAttendanceReport);
router.post('/token/generate', requirePermission(PERMISSIONS.ORG_MANAGE), attendanceController.generateToken);

module.exports = router;
