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
      emailConfig: {
        enabled: { type: Boolean, default: false },
        host: { type: String, default: '' },
        port: { type: Number, default: 587 },
        secure: { type: Boolean, default: false },
        user: { type: String, default: '' },
        pass: { type: String, default: '' },
        fromName: { type: String, default: 'Futureace PDCA' },
        fromEmail: { type: String, default: '' },
      },
    },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Organization', organizationSchema);
