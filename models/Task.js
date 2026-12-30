const mongoose = require('mongoose');
const { PDCA_STAGES, TASK_STATUSES } = require('../utils/pdcaConstants');

const taskSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    taskCode: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    sourceType: { type: String, enum: ['MEETING_DECISION', 'MANUAL', 'FOLLOW_UP'], default: 'MANUAL' },
    sourceMeetingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Meeting', default: null, index: true },
    followUpMeetingIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Meeting', index: true }],
    sourceDecisionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Decision', default: null },
    parentTaskId: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', default: null },
    primaryOwnerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    originalOwnerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    departmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null, index: true },
    reviewerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    startDate: { type: Date, default: Date.now },
    deadline: { type: Date, required: true, index: true },
    pdcaStage: { type: String, enum: PDCA_STAGES, default: 'DO', index: true },
    eisenhowerQuadrant: { type: String, enum: ['Q1', 'Q2', 'Q3', 'Q4'], default: 'Q2', index: true },
    eisenhowerShiftCount: { type: Number, default: 0 },
    taskCategory: { type: String, enum: ['OPERATIONAL', 'COMPLIANCE', 'CORRECTIVE', 'PREVENTIVE', 'IMPROVEMENT'], default: 'OPERATIONAL' },
    expectedOutcome: { type: String, default: '' },
    completionCriteria: { type: String, default: '' },
    requireProof: { type: Boolean, default: false },
    reviewPolicy: {
      type: String,
      enum: ['MEETING_OWNER', 'NO_REVIEW_SELF_SUBMIT', 'ASSIGN_REVIEWER'],
      default: 'MEETING_OWNER',
    },
    status: { type: String, enum: TASK_STATUSES, default: 'NOT_STARTED', index: true },
    progressPercent: { type: Number, min: 0, max: 100, default: 0 },
    submittedAt: { type: Date, default: null },
    verifiedAt: { type: Date, default: null },
    verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    isVerifiedCompletion: { type: Boolean, default: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    kpiReferences: [{ type: String }],
    aiRecommendationIds: [{ type: String }],
  },
  { timestamps: true }
);

taskSchema.index({ organizationId: 1, taskCode: 1 }, { unique: true });

module.exports = mongoose.model('Task', taskSchema);
