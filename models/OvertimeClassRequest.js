const mongoose = require('mongoose');

const overtimeClassRequestSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    departmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null },
    date: { type: String, required: true }, // YYYY-MM-DD
    classCount: { type: Number, required: true, min: 1, default: 1 },
    topic: { type: String, required: true, trim: true },
    cycleFrom: { type: String, required: true }, // YYYY-MM-DD
    cycleTo: { type: String, required: true }, // YYYY-MM-DD
    amountPerClass: { type: Number, default: 150, min: 0 },
    totalAmount: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'], default: 'PENDING', index: true },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    reviewNote: { type: String, default: '', trim: true },
  },
  { timestamps: true }
);

overtimeClassRequestSchema.index({ organizationId: 1, status: 1, createdAt: -1 });
overtimeClassRequestSchema.index({ organizationId: 1, userId: 1, date: 1 });

module.exports = mongoose.model('OvertimeClassRequest', overtimeClassRequestSchema);
