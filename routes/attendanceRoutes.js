const express = require('express');
const attendanceController = require('../controllers/attendanceController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');
const { PERMISSIONS } = require('../utils/permissions');

const router = express.Router();
router.use(authenticate);

// Employee self-service attendance
router.get('/my', attendanceController.getMyAttendance);

// Admin attendance endpoints
router.get('/report', requirePermission(PERMISSIONS.EMPLOYEE_MANAGE, PERMISSIONS.ORG_MANAGE), attendanceController.getAttendanceReport);
router.post('/sync', requirePermission(PERMISSIONS.EMPLOYEE_MANAGE, PERMISSIONS.ORG_MANAGE), attendanceController.syncMonthAttendance);
router.get('/linked-users', requirePermission(PERMISSIONS.EMPLOYEE_MANAGE, PERMISSIONS.ORG_MANAGE), attendanceController.listLinkedUsersAttendance);
router.get('/linked-users/export', requirePermission(PERMISSIONS.EMPLOYEE_MANAGE, PERMISSIONS.ORG_MANAGE), attendanceController.exportLinkedUsersAttendance);
router.get('/user/:userId', requirePermission(PERMISSIONS.EMPLOYEE_MANAGE, PERMISSIONS.ORG_MANAGE), attendanceController.getUserAttendance);
router.post('/token/generate', requirePermission(PERMISSIONS.ORG_MANAGE), attendanceController.generateToken);

module.exports = router;
