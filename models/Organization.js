const mongoose = require('mongoose');
const { DEFAULT_EISENHOWER_TARGETS } = require('../utils/pdcaConstants');

const organizationSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, trim: true, uppercase: true, unique: true },
    industry: { type: String, default: '' },
    timezone: { type: String, default: 'Asia/Kolkata' },
    settings: {
      eisenhowerTargets: {
        Q1: { type: Number, default: DEFAULT_EISENHOWER_TARGETS.Q1 },
        Q2: { type: Number, default: DEFAULT_EISENHOWER_TARGETS.Q2 },
        Q3: { type: Number, default: DEFAULT_EISENHOWER_TARGETS.Q3 },
        Q4: { type: Number, default: DEFAULT_EISENHOWER_TARGETS.Q4 },
      },
      weeklyPdcaDay: { type: String, default: 'MONDAY' },
      weeklyPdcaDurationMinutes: { type: Number, default: 90 },
      recurringMeetingLeadDays: { type: Number, default: 1, min: 0, max: 14 },
      emailConfig: {
        enabled: { type: Boolean, default: true },
        triggers: {
          meetingScheduled: { type: Boolean, default: true },
          recurringMeetingReminder: { type: Boolean, default: true },
          decisionCreated: { type: Boolean, default: true },
          minutesApproved: { type: Boolean, default: true },
          taskAssigned: { type: Boolean, default: true },
          deadlineReminders: { type: Boolean, default: true },
          taskSubmitted: { type: Boolean, default: true },
          taskVerified: { type: Boolean, default: true },
          handoverCompleted: { type: Boolean, default: true },
        },
      },
      hikConnectConfig: {
        token: { type: String, default: '' },
        tokenExpiresAt: { type: Date, default: null },
        updatedAt: { type: Date, default: null },
      },
    },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Organization', organizationSchema);
