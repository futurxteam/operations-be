const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    employeeId: { type: String, required: true, trim: true },
    firstName: { type: String, trim: true, default: '' },
    lastName: { type: String, trim: true, default: '' },
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true },
    passwordHash: { type: String, required: true },
    designation: { type: String, default: 'Employee' },
    departmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null, index: true },
    reportingManagerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    roleIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Role' }],
    status: { type: String, enum: ['ACTIVE', 'INACTIVE', 'TRANSFERRED'], default: 'ACTIVE' },
    employeeType: { type: String, enum: ['STAFF', 'FACULTY', 'HR'], default: 'STAFF' },
    employmentStatus: { type: String, enum: ['PERMANENT', 'PROBATION'], default: 'PERMANENT' },
    gender: { type: String, enum: ['MALE', 'FEMALE', 'OTHER', ''], default: '' },
    onboardedDate: { type: Date, default: null },
    monthlySalary: { type: Number, default: 0, min: 0 },
    payrollSkipAttendance: { type: Boolean, default: false },
    lmsLink: {
      linked: { type: Boolean, default: false },
      lmsFacultyId: { type: String, default: null },
      lmsEmail: { type: String, default: null },
      syncedAt: { type: Date, default: null },
    },
    salesLink: {
      linked: { type: Boolean, default: false },
      salesUserId: { type: String, default: null },
      salesEmail: { type: String, default: null },
      salesRole: { type: String, default: null },
      syncedAt: { type: Date, default: null },
    },
    biometricLink: {
      linked: { type: Boolean, default: false },
      hikPersonId: { type: String, default: null },
      personCode: { type: String, default: null },
      hikName: { type: String, default: null },
      hikGroup: { type: String, default: null },
      syncedAt: { type: Date, default: null },
    },
    isSystemAdmin: { type: Boolean, default: false },
    resetToken: { type: String, default: null },
    resetTokenExpiresAt: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
  },
  { timestamps: true }
);

userSchema.index({ organizationId: 1, email: 1 }, { unique: true });
userSchema.index({ organizationId: 1, employeeId: 1 }, { unique: true });

module.exports = mongoose.model('User', userSchema);
