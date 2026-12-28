const mongoose = require('mongoose');

const minuteSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    meetingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Meeting', required: true, index: true },
    agendaId: { type: mongoose.Schema.Types.ObjectId, ref: 'Agenda', required: true, index: true },
    discussionSummary: { type: String, required: true },
    issues: [{ type: String }],
    observations: [{ type: String }],
    followUpRequired: { type: Boolean, default: false },
    followUpNotes: { type: String, default: '' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    approvalStatus: { type: String, enum: ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED'], default: 'DRAFT' },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    approvedAt: { type: Date, default: null },
    rejectionReason: { type: String, default: '' },
    currentVersion: { type: Number, default: 1 },
    aiGenerated: { type: Boolean, default: false },
    aiModel: { type: String, default: null },
    sourceTranscriptId: { type: String, default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Minute', minuteSchema);
