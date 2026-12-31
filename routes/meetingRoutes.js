const express = require('express');
const meetingController = require('../controllers/meetingController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');
const { PERMISSIONS } = require('../utils/permissions');

const router = express.Router();
router.use(authenticate);

router.get('/', requirePermission(PERMISSIONS.MEETING_VIEW), meetingController.listMeetings);
router.get('/:id', requirePermission(PERMISSIONS.MEETING_VIEW), meetingController.getMeetingById);
router.post('/', requirePermission(PERMISSIONS.MEETING_CREATE), meetingController.createMeeting);
router.post('/:id/follow-up', requirePermission(PERMISSIONS.MEETING_CREATE), meetingController.createFollowUpMeeting);
router.put('/:id', requirePermission(PERMISSIONS.MEETING_UPDATE), meetingController.updateMeeting);
router.delete('/:id', requirePermission(PERMISSIONS.MEETING_UPDATE), meetingController.deleteMeeting);
router.post('/:id/participants', requirePermission(PERMISSIONS.MEETING_UPDATE), meetingController.addParticipants);
router.patch('/:id/attendance', requirePermission(PERMISSIONS.MEETING_UPDATE), meetingController.updateAttendance);

// Jitsi Meet video session
router.get('/:id/jitsi-session', requirePermission(PERMISSIONS.MEETING_VIEW), meetingController.getJitsiSession);

module.exports = router;
