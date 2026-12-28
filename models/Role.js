const mongoose = require('mongoose');

const roleSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, trim: true, lowercase: true },
    scope: { type: String, enum: ['ORG', 'DEPARTMENT', 'SELF'], default: 'SELF' },
    permissions: [{ type: String }],
    isSystem: { type: Boolean, default: false },
  },
  { timestamps: true }
);

roleSchema.index({ organizationId: 1, slug: 1 }, { unique: true });

module.exports = mongoose.model('Role', roleSchema);
