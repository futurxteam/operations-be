const Organization = require('../models/Organization');
const User = require('../models/User');
const Department = require('../models/Department');
const EmployeeAttendance = require('../models/EmployeeAttendance');
const LeaveRequest = require('../models/LeaveRequest');
const Notification = require('../models/Notification');
const { asyncHandler, AppError } = require('../utils/httpUtils');
const { recordAudit } = require('../services/auditService');
const { computeSlaSummary } = require('../services/hikConnectService');
const { normalizePayrollConfig, computeCurrentCycleRange, computePreviousCycleRange, enumerateDates } = require('../utils/cycleUtils');

function isAdminUser(req) {
  return Boolean(
    req.user?.isSystemAdmin ||
      req.userScope === 'ORG' ||
      req.userPermissions?.has('*') ||
      req.userPermissions?.has('organization.manage')
  );
}

function isAdminOrHrUser(req) {
  return isAdminUser(req) || req.user?.employeeType === 'HR';
}

async function computePaidLeaveBalance({ organizationId, userId, cycleFrom, cycleTo, allowedPaidLeaves }) {
  const [approvedLeaves, pendingLeaves, manualPaidOverrides] = await Promise.all([
    LeaveRequest.find({
      organizationId,
      userId,
      cycleFrom,
      cycleTo,
      leaveType: 'PAID_LEAVE',
      status: 'APPROVED',
    }).lean(),
    LeaveRequest.find({
      organizationId,
      userId,
      cycleFrom,
      cycleTo,
      leaveType: 'PAID_LEAVE',
      status: 'PENDING',
    }).lean(),
    EmployeeAttendance.find({
      organizationId,
      userId,
      date: { $gte: cycleFrom, $lte: cycleTo },
      'manualOverride.status': 'PAID_LEAVE',
    })
      .select('date')
      .lean(),
  ]);

  const approvedDates = new Set();
  for (const lr of approvedLeaves) {
    for (const d of enumerateDates(lr.fromDate, lr.toDate)) {
      approvedDates.add(d.date);
    }
  }
  // Include any manual PAID_LEAVE overrides not already covered by an approved leave request
  let extraManual = 0;
  for (const rec of manualPaidOverrides) {
    if (!approvedDates.has(rec.date)) extraManual += 1;
  }

  const approvedDays = approvedLeaves.reduce((s, l) => s + (l.daysCount || 0), 0) + extraManual;
  const pendingDays = pendingLeaves.reduce((s, l) => s + (l.daysCount || 0), 0);
  const used = approvedDays + pendingDays;
  const remaining = Math.max(0, Number(allowedPaidLeaves || 0) - used);

  return {
    allowed: Number(allowedPaidLeaves || 0),
    approvedDays,
    pendingDays,
    used,
    remaining,
    noPaidLeaveLeft: remaining <= 0,
  };
}

exports.getMyWorkAndLeave = asyncHandler(async (req, res) => {
  const org = await Organization.findById(req.user.organizationId)
    .select('settings.payrollConfig settings.attendanceSla settings.hikConnectConfig.lastAttendanceSyncAt')
    .lean();

  const payrollConfig = normalizePayrollConfig(org?.settings?.payrollConfig);
  const currentCycle = computeCurrentCycleRange(payrollConfig);
  const previousCycle = computePreviousCycleRange(payrollConfig);
  const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : currentCycle.fromDate;
  const toDate = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : currentCycle.toDate;
  const workingSet = new Set(payrollConfig.workingDays);
  const cycleDates = enumerateDates(fromDate, toDate);
  const totalWorkingDays = cycleDates.filter((d) => workingSet.has(d.weekday)).length;

  const [user, records, leaves, paidLeaveBalance] = await Promise.all([
    User.findById(req.user._id)
      .populate('departmentId', 'name code')
      .select('employeeId name email designation employeeType departmentId biometricLink')
      .lean(),
    EmployeeAttendance.find({
      organizationId: req.user.organizationId,
      userId: req.user._id,
      date: { $gte: fromDate, $lte: toDate },
    })
      .sort({ date: -1 })
      .lean(),
    LeaveRequest.find({
      organizationId: req.user.organizationId,
      userId: req.user._id,
    })
      .populate('reviewedBy', 'name employeeId')
      .sort({ createdAt: -1 })
      .limit(50)
      .lean(),
    computePaidLeaveBalance({
      organizationId: req.user.organizationId,
      userId: req.user._id,
      cycleFrom: currentCycle.fromDate,
      cycleTo: currentCycle.toDate,
      allowedPaidLeaves: payrollConfig.allowedPaidLeaves,
    }),
  ]);

  const slaSummary = computeSlaSummary(records, org?.settings?.attendanceSla);

  res.json({
    success: true,
    user,
    currentCycle,
    previousCycle,
    viewRange: { fromDate, toDate },
    payrollConfig,
    totalWorkingDays,
    slaSummary,
    paidLeaveBalance,
    leaves,
    lastSyncedAt: org?.settings?.hikConnectConfig?.lastAttendanceSyncAt || null,
  });
});

exports.applyLeave = asyncHandler(async (req, res) => {
  const { fromDate, toDate, leaveType = 'PAID_LEAVE', reason = '' } = req.body;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate || '') || !/^\d{4}-\d{2}-\d{2}$/.test(toDate || '')) {
    throw new AppError('Valid From Date and To Date (YYYY-MM-DD) are required', 400);
  }
  if (fromDate > toDate) {
    throw new AppError('From Date cannot be after To Date', 400);
  }
  if (!['PAID_LEAVE', 'UNPAID_LEAVE'].includes(leaveType)) {
    throw new AppError('Invalid leaveType. Must be PAID_LEAVE or UNPAID_LEAVE', 400);
  }
  if (!String(reason).trim()) {
    throw new AppError('Reason is required', 400);
  }

  const org = await Organization.findById(req.user.organizationId).select('settings.payrollConfig').lean();
  const payrollConfig = normalizePayrollConfig(org?.settings?.payrollConfig);
  const currentCycle = computeCurrentCycleRange(payrollConfig);

  if (fromDate < currentCycle.fromDate || toDate > currentCycle.toDate) {
    throw new AppError(
      `Leave dates must fall within the active cycle (${currentCycle.fromDate} to ${currentCycle.toDate})`,
      400
    );
  }

  const workingSet = new Set(payrollConfig.workingDays);
  const daysInRange = enumerateDates(fromDate, toDate);
  const workingDaysInRange = daysInRange.filter((d) => workingSet.has(d.weekday));
  if (workingDaysInRange.length === 0) {
    throw new AppError('Selected date range has no working days', 400);
  }

  const overlapping = await LeaveRequest.findOne({
    organizationId: req.user.organizationId,
    userId: req.user._id,
    status: { $in: ['PENDING', 'APPROVED'] },
    fromDate: { $lte: toDate },
    toDate: { $gte: fromDate },
  }).lean();
  if (overlapping) {
    throw new AppError(`You already have a ${overlapping.status.toLowerCase()} leave overlapping ${overlapping.fromDate} to ${overlapping.toDate}`, 409);
  }

  if (leaveType === 'PAID_LEAVE') {
    const balance = await computePaidLeaveBalance({
      organizationId: req.user.organizationId,
      userId: req.user._id,
      cycleFrom: currentCycle.fromDate,
      cycleTo: currentCycle.toDate,
      allowedPaidLeaves: payrollConfig.allowedPaidLeaves,
    });
    if (balance.noPaidLeaveLeft) {
      throw new AppError('No paid leave left for this cycle. Please submit as Unpaid Leave.', 400);
    }
    if (workingDaysInRange.length > balance.remaining) {
      throw new AppError(`Only ${balance.remaining} paid leave day(s) remaining in this cycle.`, 400);
    }
  }

  const leave = await LeaveRequest.create({
    organizationId: req.user.organizationId,
    userId: req.user._id,
    departmentId: req.user.departmentId || null,
    fromDate,
    toDate,
    daysCount: workingDaysInRange.length,
    leaveType,
    reason: String(reason).trim(),
    cycleFrom: currentCycle.fromDate,
    cycleTo: currentCycle.toDate,
    status: 'PENDING',
  });

  // Notify Admin / HR users
  const approvers = await User.find({
    organizationId: req.user.organizationId,
    status: 'ACTIVE',
    _id: { $ne: req.user._id },
    $or: [{ isSystemAdmin: true }, { employeeType: 'HR' }],
  })
    .select('_id')
    .lean();

  if (approvers.length > 0) {
    await Notification.insertMany(
      approvers.map((a) => ({
        organizationId: req.user.organizationId,
        userId: a._id,
        eventType: 'LEAVE_APPLIED',
        title: 'New Leave Application',
        message: `${req.user.name} requested ${workingDaysInRange.length} day(s) (${leaveType === 'PAID_LEAVE' ? 'Paid' : 'Unpaid'}) from ${fromDate} to ${toDate}.`,
        entityType: 'LeaveRequest',
        entityId: leave._id,
        channelsSent: ['IN_APP'],
      }))
    ).catch(() => {});
  }

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'LEAVE_APPLIED',
    entityType: 'LeaveRequest',
    entityId: leave._id,
    newValue: { fromDate, toDate, daysCount: workingDaysInRange.length, leaveType },
  });

  res.status(201).json({ success: true, leave });
});

exports.cancelMyLeave = asyncHandler(async (req, res) => {
  const leave = await LeaveRequest.findOne({
    _id: req.params.id,
    organizationId: req.user.organizationId,
    userId: req.user._id,
  });
  if (!leave) throw new AppError('Leave request not found', 404);
  if (leave.status !== 'PENDING') {
    throw new AppError('Only pending leave requests can be cancelled', 400);
  }
  leave.status = 'CANCELLED';
  await leave.save();

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'LEAVE_CANCELLED',
    entityType: 'LeaveRequest',
    entityId: leave._id,
  });

  res.json({ success: true, leave });
});

exports.listLeaveApprovals = asyncHandler(async (req, res) => {
  const org = await Organization.findById(req.user.organizationId).select('settings.payrollConfig').lean();
  const payrollConfig = normalizePayrollConfig(org?.settings?.payrollConfig);
  const currentCycle = computeCurrentCycleRange(payrollConfig);

  const filter = { organizationId: req.user.organizationId };
  if (req.query.status && req.query.status !== 'ALL') {
    filter.status = req.query.status;
  }

  const leaves = await LeaveRequest.find(filter)
    .populate('userId', 'employeeId name email designation employeeType departmentId')
    .populate('departmentId', 'name code')
    .populate('reviewedBy', 'name employeeId')
    .sort({ createdAt: -1 })
    .limit(200)
    .lean();

  res.json({
    success: true,
    currentCycle,
    payrollConfig,
    leaves,
  });
});

exports.reviewLeaveRequest = asyncHandler(async (req, res) => {
  const { action, reviewNote = '' } = req.body;
  if (!['APPROVED', 'REJECTED'].includes(action)) {
    throw new AppError('action must be APPROVED or REJECTED', 400);
  }

  const leave = await LeaveRequest.findOne({
    _id: req.params.id,
    organizationId: req.user.organizationId,
  });
  if (!leave) throw new AppError('Leave request not found', 404);
  if (leave.status !== 'PENDING') {
    throw new AppError(`Leave request is already ${leave.status}`, 400);
  }

  if (String(leave.userId) === String(req.user._id) && !isAdminUser(req)) {
    throw new AppError('You cannot approve or reject your own leave request', 403);
  }

  const applicant = await User.findById(leave.userId).select('employeeType isSystemAdmin').lean();
  if ((applicant?.employeeType === 'HR' || applicant?.isSystemAdmin) && !isAdminUser(req)) {
    throw new AppError('Forbidden: Leave submitted by HR can only be approved or rejected by an Administrator', 403);
  }

  if (action === 'APPROVED') {
    const org = await Organization.findById(req.user.organizationId).select('settings.payrollConfig').lean();
    const payrollConfig = normalizePayrollConfig(org?.settings?.payrollConfig);
    const workingSet = new Set(payrollConfig.workingDays);

    if (leave.leaveType === 'PAID_LEAVE') {
      const existingApproved = await LeaveRequest.find({
        organizationId: req.user.organizationId,
        userId: leave.userId,
        cycleFrom: leave.cycleFrom,
        cycleTo: leave.cycleTo,
        leaveType: 'PAID_LEAVE',
        status: 'APPROVED',
      }).lean();
      const usedApproved = existingApproved.reduce((s, l) => s + (l.daysCount || 0), 0);
      const remaining = Math.max(0, payrollConfig.allowedPaidLeaves - usedApproved);
      if (leave.daysCount > remaining) {
        throw new AppError(`Employee only has ${remaining} paid leave day(s) remaining in this cycle.`, 400);
      }
    }

    const overrideStatus = leave.leaveType === 'PAID_LEAVE' ? 'PAID_LEAVE' : 'ABSENT';
    const overrideNote = `Approved ${leave.leaveType === 'PAID_LEAVE' ? 'Paid Leave' : 'Unpaid Leave'}: ${leave.reason}`;
    const workingDates = enumerateDates(leave.fromDate, leave.toDate).filter((d) => workingSet.has(d.weekday));

    for (const d of workingDates) {
      await EmployeeAttendance.findOneAndUpdate(
        { organizationId: req.user.organizationId, userId: leave.userId, date: d.date },
        {
          $set: {
            manualOverride: {
              status: overrideStatus,
              note: overrideNote,
              updatedBy: req.user._id,
              updatedAt: new Date(),
            },
          },
        },
        { upsert: true }
      );
    }
  }

  leave.status = action;
  leave.reviewedBy = req.user._id;
  leave.reviewedAt = new Date();
  leave.reviewNote = String(reviewNote || '').trim();
  await leave.save();

  await Notification.create({
    organizationId: req.user.organizationId,
    userId: leave.userId,
    eventType: action === 'APPROVED' ? 'LEAVE_APPROVED' : 'LEAVE_REJECTED',
    title: `Leave Request ${action === 'APPROVED' ? 'Approved' : 'Rejected'}`,
    message: `Your leave request (${leave.fromDate} to ${leave.toDate}) was ${action.toLowerCase()}${leave.reviewNote ? `: ${leave.reviewNote}` : '.'}`,
    entityType: 'LeaveRequest',
    entityId: leave._id,
    channelsSent: ['IN_APP'],
  }).catch(() => {});

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: action === 'APPROVED' ? 'LEAVE_APPROVED' : 'LEAVE_REJECTED',
    entityType: 'LeaveRequest',
    entityId: leave._id,
    newValue: { status: action, reviewNote: leave.reviewNote },
  });

  res.json({ success: true, leave });
});
