const mongoose = require('mongoose');

const minuteVersionSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    minuteId: { type: mongoose.Schema.Types.ObjectId, ref: 'Minute', required: true, index: true },
    versionNumber: { type: Number, required: true },
    discussionSummary: { type: String, required: true },
    issues: [{ type: String }],
    observations: [{ type: String }],
    followUpRequired: { type: Boolean, default: false },
    followUpNotes: { type: String, default: '' },
    editedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    changeReason: { type: String, default: '' },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

module.exports = mongoose.model('MinuteVersion', minuteVersionSchema);
