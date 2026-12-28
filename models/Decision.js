const mongoose = require('mongoose');
const { PDCA_STAGES } = require('../utils/pdcaConstants');

const decisionSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    decisionCode: { type: String, required: true, trim: true },
    meetingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Meeting', required: true, index: true },
    agendaId: { type: mongoose.Schema.Types.ObjectId, ref: 'Agenda', default: null },
    minuteId: { type: mongoose.Schema.Types.ObjectId, ref: 'Minute', default: null },
    title: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    pdcaStage: { type: String, enum: PDCA_STAGES, default: 'ACT' },
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    departmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null },
    isInformationalOnly: { type: Boolean, default: false },
    status: { type: String, enum: ['OPEN', 'ACTIONED', 'CLOSED'], default: 'OPEN' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Decision', decisionSchema);
