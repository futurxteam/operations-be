const mongoose = require('mongoose');

const departmentSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, trim: true, uppercase: true },
    description: { type: String, default: '' },
    headUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    eisenhowerTargets: {
      Q1: { type: Number, default: null },
      Q2: { type: Number, default: null },
      Q3: { type: Number, default: null },
      Q4: { type: Number, default: null },
    },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

departmentSchema.index({ organizationId: 1, code: 1 }, { unique: true });

module.exports = mongoose.model('Department', departmentSchema);
