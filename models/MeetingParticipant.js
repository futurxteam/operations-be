const mongoose = require('mongoose');

const meetingParticipantSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    meetingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Meeting', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    role: { type: String, enum: ['OWNER', 'PARTICIPANT', 'OBSERVER'], default: 'PARTICIPANT' },
    attendanceStatus: { type: String, enum: ['INVITED', 'ATTENDED', 'ABSENT', 'EXCUSED'], default: 'INVITED' },
  },
  { timestamps: true }
);

meetingParticipantSchema.index({ meetingId: 1, userId: 1 }, { unique: true });

module.exports = mongoose.model('MeetingParticipant', meetingParticipantSchema);
