const mongoose = require('mongoose');

const handoverSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    fromUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    toUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    initiatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, default: 'Role transition / Offboarding' },
    reassignedTaskIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Task' }],
    transferredMeetingIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Meeting' }],
    notes: { type: String, default: '' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Handover', handoverSchema);
