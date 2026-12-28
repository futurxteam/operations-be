const mongoose = require('mongoose');

const attachmentSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    fileName: { type: String, required: true },
    fileUrl: { type: String, required: true },
    mimeType: { type: String, default: '' },
    size: { type: Number, default: 0 },
    entityType: {
      type: String,
      enum: ['MEETING', 'AGENDA', 'MINUTE', 'TASK', 'TASK_UPDATE', 'TASK_REVIEW'],
      required: true,
      index: true,
    },
    entityId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    extractedTextStatus: { type: String, enum: ['PENDING', 'PROCESSING', 'COMPLETED', 'NOT_APPLICABLE'], default: 'PENDING' },
    embeddingStatus: { type: String, enum: ['NOT_GENERATED', 'PENDING', 'GENERATED'], default: 'NOT_GENERATED' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Attachment', attachmentSchema);
