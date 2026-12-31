const mongoose = require('mongoose');

const leaveRequestSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    departmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null },
    fromDate: { type: String, required: true }, // YYYY-MM-DD
    toDate: { type: String, required: true }, // YYYY-MM-DD
    daysCount: { type: Number, required: true, min: 1 },
    leaveType: { type: String, enum: ['PAID_LEAVE', 'UNPAID_LEAVE'], default: 'PAID_LEAVE' },
    reason: { type: String, required: true, trim: true },
    cycleFrom: { type: String, required: true }, // YYYY-MM-DD
    cycleTo: { type: String, required: true }, // YYYY-MM-DD
    status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'], default: 'PENDING', index: true },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    reviewNote: { type: String, default: '', trim: true },
  },
  { timestamps: true }
);

leaveRequestSchema.index({ organizationId: 1, status: 1, createdAt: -1 });
leaveRequestSchema.index({ organizationId: 1, userId: 1, cycleFrom: 1, cycleTo: 1 });

module.exports = mongoose.model('LeaveRequest', leaveRequestSchema);
