const Organization = require('../models/Organization');
const User = require('../models/User');
const EmployeeAttendance = require('../models/EmployeeAttendance');
const { asyncHandler, AppError } = require('../utils/httpUtils');
const { recordAudit } = require('../services/auditService');
const { syncAttendanceIfAllowed, normalizeSla } = require('../services/hikConnectService');

const {
  normalizePayrollConfig,
  computeCurrentCycleRange,
  computePreviousCycleRange,
  computeCompletedCycleRange: computeDefaultCycleRange,
  enumerateDates,
} = require('../utils/cycleUtils');

function resolveDayStatus(attRecord) {
  if (attRecord?.manualOverride?.status) {
    return { status: attRecord.manualOverride.status, isManual: true };
  }
  if (!attRecord) {
    return { status: 'ABSENT', isManual: false };
  }
  if (attRecord.status === 'HALF_DAY' || attRecord.status === 'SINGLE_PUNCH') {
    return { status: 'HALF_DAY', isManual: false };
  }
  return { status: 'PRESENT', isManual: false };
}

function calculateEmployeePayroll({ user, dates, workingSet, attByDate, halfDaySalaryPercent, allowedPaidLeaves = 1 }) {
  let totalWorkingDays = 0;
  let presentDays = 0;
  let paidLeaveDays = 0;
  let halfDays = 0;
  let absentDays = 0;

  const rawCalendar = dates.map(({ date, weekday }) => {
    const isWorkingDay = workingSet.has(weekday);
    const att = attByDate.get(date) || null;
    if (!isWorkingDay) {
      return {
        date,
        weekday,
        isWorkingDay: false,
        dayStatus: 'NON_WORKING',
        isManual: false,
        checkIn: att?.checkIn || '',
        checkOut: att?.checkOut || '',
        workMinutes: att?.workMinutes || 0,
        note: att?.manualOverride?.note || '',
      };
    }

    totalWorkingDays += 1;
    const resolved = resolveDayStatus(att);
    return {
      date,
      weekday,
      isWorkingDay: true,
      dayStatus: resolved.status,
      isManual: resolved.isManual,
      checkIn: att?.checkIn || '',
      checkOut: att?.checkOut || '',
      workMinutes: att?.workMinutes || 0,
      note: att?.manualOverride?.note || '',
    };
  });

  // Allocate allowedPaidLeaves: count manual PAID_LEAVE first, then convert first N ABSENT working days to PAID_LEAVE
  const manualPaidCount = rawCalendar.filter((d) => d.isWorkingDay && d.dayStatus === 'PAID_LEAVE').length;
  let remainingAutoPaid = Math.max(0, Number(allowedPaidLeaves || 0) - manualPaidCount);

  const calendar = rawCalendar.map((day) => {
    if (!day.isWorkingDay) return day;
    if (day.dayStatus === 'ABSENT' && !day.isManual && remainingAutoPaid > 0) {
      remainingAutoPaid -= 1;
      paidLeaveDays += 1;
      return { ...day, dayStatus: 'PAID_LEAVE', isAutoPaidLeave: true };
    }
    if (day.dayStatus === 'PRESENT') presentDays += 1;
    else if (day.dayStatus === 'PAID_LEAVE') paidLeaveDays += 1;
    else if (day.dayStatus === 'HALF_DAY') halfDays += 1;
    else absentDays += 1;
    return day;
  });

  const monthlySalary = Number(user.monthlySalary || 0);
  const perDaySalary = totalWorkingDays > 0 ? monthlySalary / totalWorkingDays : 0;
  const payableDays = presentDays + paidLeaveDays + halfDays * (halfDaySalaryPercent / 100);
  const receivableSalary = Math.round(payableDays * perDaySalary);

  return {
    calendar,
    summary: {
      monthlySalary,
      totalWorkingDays,
      presentDays,
      paidLeaveDays,
      halfDays,
      absentDays,
      allowedPaidLeaves: Number(allowedPaidLeaves || 0),
      halfDaySalaryPercent,
      payableDays: Number(payableDays.toFixed(2)),
      perDaySalary: Math.round(perDaySalary),
      receivableSalary,
    },
  };
}

exports.getPayrollSummary = asyncHandler(async (req, res) => {
  const org = await Organization.findById(req.user.organizationId)
    .select('settings.payrollConfig settings.attendanceSla settings.hikConnectConfig.lastAttendanceSyncAt')
    .lean();
  const payrollConfig = normalizePayrollConfig(org?.settings?.payrollConfig);
  const defaultRange = computeDefaultCycleRange(payrollConfig);
  const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : defaultRange.fromDate;
  const toDate = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : defaultRange.toDate;

  let syncInfo = {
    synced: false,
    skipped: false,
    lastSyncedAt: org?.settings?.hikConnectConfig?.lastAttendanceSyncAt || null,
  };
  if (req.query.sync === 'true') {
    syncInfo = await syncAttendanceIfAllowed({
      organizationId: req.user.organizationId,
      fromDate,
      toDate,
    }).catch((err) => ({ ...syncInfo, error: err.message }));
  }

  const [users, attendances] = await Promise.all([
    User.find({ organizationId: req.user.organizationId, status: 'ACTIVE' })
      .populate('departmentId', 'name code')
      .select('employeeId name email designation employeeType monthlySalary departmentId biometricLink')
      .sort({ name: 1 })
      .lean(),
    EmployeeAttendance.find({
      organizationId: req.user.organizationId,
      date: { $gte: fromDate, $lte: toDate },
    }).lean(),
  ]);

  const attMap = new Map();
  for (const a of attendances) {
    const uid = String(a.userId);
    if (!attMap.has(uid)) attMap.set(uid, new Map());
    attMap.get(uid).set(a.date, a);
  }

  const dates = enumerateDates(fromDate, toDate);
  const workingSet = new Set(payrollConfig.workingDays);

  const rows = users.map((u) => {
    const userAtt = attMap.get(String(u._id)) || new Map();
    const { summary } = calculateEmployeePayroll({
      user: u,
      dates,
      workingSet,
      attByDate: userAtt,
      halfDaySalaryPercent: payrollConfig.halfDaySalaryPercent,
      allowedPaidLeaves: payrollConfig.allowedPaidLeaves,
    });
    return {
      ...u,
      summary,
    };
  });

  res.json({
    success: true,
    fromDate,
    toDate,
    currentCycle: computeCurrentCycleRange(payrollConfig),
    previousCycle: computePreviousCycleRange(payrollConfig),
    payrollConfig,
    sla: normalizeSla(org?.settings?.attendanceSla),
    syncInfo,
    employees: rows,
  });
});

exports.getEmployeePayrollDetail = asyncHandler(async (req, res) => {
  const user = await User.findOne({ _id: req.params.userId, organizationId: req.user.organizationId })
    .populate('departmentId', 'name code')
    .select('employeeId name email designation employeeType monthlySalary departmentId biometricLink')
    .lean();
  if (!user) throw new AppError('Employee not found', 404);

  const org = await Organization.findById(req.user.organizationId)
    .select('settings.payrollConfig settings.hikConnectConfig.lastAttendanceSyncAt')
    .lean();
  const payrollConfig = normalizePayrollConfig(org?.settings?.payrollConfig);
  const defaultRange = computeDefaultCycleRange(payrollConfig);
  const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : defaultRange.fromDate;
  const toDate = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : defaultRange.toDate;

  let syncInfo = {
    synced: false,
    skipped: false,
    lastSyncedAt: org?.settings?.hikConnectConfig?.lastAttendanceSyncAt || null,
  };
  if (user.biometricLink?.linked && req.query.sync === 'true') {
    syncInfo = await syncAttendanceIfAllowed({
      organizationId: req.user.organizationId,
      fromDate,
      toDate,
      targetUserIds: [user._id],
    }).catch((err) => ({ ...syncInfo, error: err.message }));
  }

  const attendances = await EmployeeAttendance.find({
    organizationId: req.user.organizationId,
    userId: user._id,
    date: { $gte: fromDate, $lte: toDate },
  }).lean();

  const attByDate = new Map(attendances.map((a) => [a.date, a]));
  const dates = enumerateDates(fromDate, toDate);
  const workingSet = new Set(payrollConfig.workingDays);
  const { calendar, summary } = calculateEmployeePayroll({
    user,
    dates,
    workingSet,
    attByDate,
    halfDaySalaryPercent: payrollConfig.halfDaySalaryPercent,
    allowedPaidLeaves: payrollConfig.allowedPaidLeaves,
  });

  res.json({
    success: true,
    user,
    fromDate,
    toDate,
    currentCycle: computeCurrentCycleRange(payrollConfig),
    previousCycle: computePreviousCycleRange(payrollConfig),
    payrollConfig,
    syncInfo,
    summary,
    calendar,
  });
});

exports.updateEmployeeSalary = asyncHandler(async (req, res) => {
  const monthlySalary = Math.max(0, Number(req.body.monthlySalary) || 0);
  const user = await User.findOneAndUpdate(
    { _id: req.params.userId, organizationId: req.user.organizationId },
    { $set: { monthlySalary } },
    { new: true }
  ).select('employeeId name monthlySalary');
  if (!user) throw new AppError('Employee not found', 404);

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'EMPLOYEE_SALARY_UPDATED',
    entityType: 'User',
    entityId: user._id,
    newValue: { monthlySalary },
  });

  res.json({ success: true, user });
});

exports.overrideEmployeeDayStatus = asyncHandler(async (req, res) => {
  const { date, status, note = '' } = req.body;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) {
    throw new AppError('Valid date (YYYY-MM-DD) is required', 400);
  }
  if (!['PRESENT', 'HALF_DAY', 'ABSENT', 'PAID_LEAVE'].includes(status)) {
    throw new AppError('status must be PRESENT, HALF_DAY, PAID_LEAVE, or ABSENT', 400);
  }

  const user = await User.findOne({ _id: req.params.userId, organizationId: req.user.organizationId }).select('_id name');
  if (!user) throw new AppError('Employee not found', 404);

  const record = await EmployeeAttendance.findOneAndUpdate(
    { organizationId: req.user.organizationId, userId: user._id, date },
    {
      $set: {
        manualOverride: {
          status,
          note: String(note || '').trim(),
          updatedBy: req.user._id,
          updatedAt: new Date(),
        },
      },
    },
    { upsert: true, new: true }
  );

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'PAYROLL_DAY_OVERRIDDEN',
    entityType: 'EmployeeAttendance',
    entityId: record._id,
    newValue: { userId: user._id, date, status, note },
  });

  res.json({ success: true, record });
});
