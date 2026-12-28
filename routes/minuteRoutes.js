const express = require('express');
const minuteController = require('../controllers/minuteController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');
const { PERMISSIONS } = require('../utils/permissions');

const router = express.Router();
router.use(authenticate);

router.get('/', requirePermission(PERMISSIONS.MEETING_VIEW), minuteController.listMinutes);
router.get('/:id/versions', requirePermission(PERMISSIONS.MEETING_VIEW), minuteController.getMinuteVersions);
router.post('/', requirePermission(PERMISSIONS.MINUTES_WRITE), minuteController.createMinute);
router.put('/:id', requirePermission(PERMISSIONS.MINUTES_WRITE), minuteController.updateMinute);
router.post('/:id/submit', requirePermission(PERMISSIONS.MINUTES_WRITE), minuteController.submitMinute);
router.post('/:id/approve', requirePermission(PERMISSIONS.MINUTES_APPROVE), minuteController.approveMinute);
router.post('/:id/reject', requirePermission(PERMISSIONS.MINUTES_APPROVE), minuteController.rejectMinute);

module.exports = router;
