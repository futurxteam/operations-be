const mongoose = require('mongoose');
const { MEETING_TYPES } = require('../utils/pdcaConstants');

const meetingSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    meetingCode: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    meetingType: { type: String, enum: MEETING_TYPES, default: 'WEEKLY_PDCA' },
    meetingLevel: {
      type: String,
      enum: ['DIRECTORS_MEETING', 'DEPARTMENT_LEVEL', 'ORG_WIDE'],
      default: 'DEPARTMENT_LEVEL',
      index: true,
    },
    taskReviewPolicy: {
      type: String,
      enum: ['MEETING_OWNER', 'NO_REVIEW_SELF_SUBMIT', 'ASSIGN_REVIEWER'],
      default: 'MEETING_OWNER',
    },
    defaultReviewerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    date: { type: Date, required: true, index: true },
    startTime: { type: String, default: '10:00' },
    endTime: { type: String, default: '11:30' },
    durationMinutes: { type: Number, default: 90 },
    isRecurring: { type: Boolean, default: false },
    recurrenceConfigId: { type: mongoose.Schema.Types.ObjectId, ref: 'RecurrenceConfig', default: null },
    seriesParentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Meeting', default: null },
    followUpFromMeetingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Meeting', default: null, index: true },
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    departmentIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Department' }],
    associatedObjectives: [{ type: String }],
    status: { type: String, enum: ['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'], default: 'SCHEDULED' },
    meetingProvider: { type: String, enum: ['INTERNAL', 'PEERJS', 'ZOOM', 'GOOGLE_MEET', 'MICROSOFT_TEAMS'], default: 'INTERNAL' },
    externalMeetingId: { type: String, default: null },
    meetingJoinUrl: { type: String, default: null },
    recordingUrl: { type: String, default: null },
    transcriptStatus: { type: String, enum: ['NOT_AVAILABLE', 'PENDING', 'PROCESSING', 'READY'], default: 'NOT_AVAILABLE' },
  },
  { timestamps: true }
);

meetingSchema.index({ organizationId: 1, date: -1 });

module.exports = mongoose.model('Meeting', meetingSchema);
