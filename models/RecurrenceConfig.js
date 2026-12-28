const mongoose = require('mongoose');

const recurrenceConfigSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    frequency: { type: String, enum: ['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY'], default: 'WEEKLY' },
    interval: { type: Number, default: 1 },
    dayOfWeek: { type: Number, min: 0, max: 6, default: 1 },
    dayOfMonth: { type: Number, min: 1, max: 31, default: null },
    startDate: { type: Date, required: true },
    endDate: { type: Date, default: null },
    lastGeneratedAt: { type: Date, default: null },
    nextOccurrenceDate: { type: Date, default: null },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('RecurrenceConfig', recurrenceConfigSchema);
