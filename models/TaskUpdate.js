const mongoose = require('mongoose');

const taskUpdateSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', required: true, index: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    progressPercent: { type: Number, min: 0, max: 100, required: true },
    statusSnapshot: { type: String, required: true },
    comment: { type: String, default: '' },
    blockers: { type: String, default: '' },
    nextSteps: { type: String, default: '' },
    attachmentIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Attachment' }],
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

module.exports = mongoose.model('TaskUpdate', taskUpdateSchema);
