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
        lastAttendanceSyncAt: { type: Date, default: null },
      },
      attendanceSla: {
        expectedArrivalTime: { type: String, default: '09:30' },
        graceMinutes: { type: Number, default: 15 },
        expectedWorkHours: { type: Number, default: 8 },
        halfDayHours: { type: Number, default: 4 },
      },
      payrollConfig: {
        workingDays: { type: [Number], default: [1, 2, 3, 4, 5, 6] }, // 0=Sun..6=Sat
        cycleStartDay: { type: Number, default: 25, min: 1, max: 31 },
        cycleEndDay: { type: Number, default: 25, min: 1, max: 31 },
        halfDaySalaryPercent: { type: Number, default: 50, min: 0, max: 100 },
        allowedPaidLeaves: { type: Number, default: 1, min: 0, max: 31 },
        permanentPaidLeavesMale: { type: Number, default: 2, min: 0, max: 31 },
        permanentPaidLeavesFemale: { type: Number, default: 3, min: 0, max: 31 },
        probationPaidLeaves: { type: Number, default: 0, min: 0, max: 31 },
        overtimeClassAmount: { type: Number, default: 150, min: 0 },
        minOnboardingDaysForPayroll: { type: Number, default: 8, min: 0, max: 31 },
      },
      videoConfig: {
        jitsiDomain: { type: String, default: 'meet.jit.si' },
      },
    },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Organization', organizationSchema);
