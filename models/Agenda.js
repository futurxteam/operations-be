const mongoose = require('mongoose');
const { PDCA_STAGES } = require('../utils/pdcaConstants');

const agendaSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    meetingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Meeting', required: true, index: true },
    title: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    responsibleUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    departmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null },
    carriedFromAgendaId: { type: mongoose.Schema.Types.ObjectId, ref: 'Agenda', default: null },
    carriedFromMeetingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Meeting', default: null },
    expectedOutcome: { type: String, default: '' },
    priority: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'], default: 'MEDIUM' },
    order: { type: Number, default: 1 },
    pdcaStage: { type: String, enum: PDCA_STAGES, default: 'CHECK' },
    status: { type: String, enum: ['PENDING', 'DISCUSSED', 'CARRIED_FORWARD', 'CLOSED'], default: 'PENDING' },
    suggestionStatus: { type: String, enum: ['APPROVED', 'SUGGESTED', 'REJECTED'], default: 'APPROVED' },
    suggestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    rejectionReason: { type: String, default: '' },
    kpiReferences: [{ type: String }],
    aiSuggested: { type: Boolean, default: false },
  },
  { timestamps: true }
);

agendaSchema.index({ meetingId: 1, order: 1 });

module.exports = mongoose.model('Agenda', agendaSchema);
