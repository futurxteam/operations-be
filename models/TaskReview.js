const mongoose = require('mongoose');

const taskReviewSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', required: true, index: true },
    submittedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    submittedAt: { type: Date, default: Date.now },
    submissionNotes: { type: String, default: '' },
    reviewerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    decision: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'PENDING' },
    comments: { type: String, default: '' },
    evidenceAttachmentIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Attachment' }],
  },
  { timestamps: true }
);

module.exports = mongoose.model('TaskReview', taskReviewSchema);
