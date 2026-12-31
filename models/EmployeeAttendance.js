const mongoose = require('mongoose');

const employeeAttendanceSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    hikPersonId: { type: String, default: '' },
    personCode: { type: String, default: '' },
    date: { type: String, required: true, index: true }, // YYYY-MM-DD (IST)
    checkIn: { type: String, default: '' }, // HH:mm:ss
    checkOut: { type: String, default: '' }, // HH:mm:ss
    punchCount: { type: Number, default: 0 },
    workMinutes: { type: Number, default: 0 },
    lateMinutes: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ['ON_TIME', 'LATE', 'SINGLE_PUNCH', 'HALF_DAY'],
      default: 'ON_TIME',
    },
    device: { type: String, default: '' },
    manualOverride: {
      status: { type: String, enum: ['PRESENT', 'HALF_DAY', 'ABSENT', 'PAID_LEAVE', null], default: null },
      note: { type: String, default: '' },
      updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      updatedAt: { type: Date, default: null },
    },
  },
  { timestamps: true }
);

employeeAttendanceSchema.index({ organizationId: 1, userId: 1, date: 1 }, { unique: true });

module.exports = mongoose.model('EmployeeAttendance', employeeAttendanceSchema);
