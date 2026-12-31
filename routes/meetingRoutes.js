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

// PeerJS video room signaling & peer discovery
router.get('/:id/video-room/config', requirePermission(PERMISSIONS.MEETING_VIEW), meetingController.getVideoRoomConfig);
router.post('/:id/video-room/join', requirePermission(PERMISSIONS.MEETING_VIEW), meetingController.joinVideoRoom);
router.get('/:id/video-room/peers', requirePermission(PERMISSIONS.MEETING_VIEW), meetingController.getVideoRoomPeers);
router.post('/:id/video-room/leave', requirePermission(PERMISSIONS.MEETING_VIEW), meetingController.leaveVideoRoom);

module.exports = router;
