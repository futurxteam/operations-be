const Organization = require('../models/Organization');
const User = require('../models/User');
const EmployeeAttendance = require('../models/EmployeeAttendance');
const OvertimeClassRequest = require('../models/OvertimeClassRequest');
const { asyncHandler, AppError } = require('../utils/httpUtils');
const { recordAudit } = require('../services/auditService');
const { syncAttendanceIfAllowed, normalizeSla } = require('../services/hikConnectService');
const {
  normalizePayrollConfig,
  resolveAllowedPaidLeaves,
  computeCurrentCycleRange,
  computePreviousCycleRange,
  computeCompletedCycleRange: computeDefaultCycleRange,
  enumerateDates,
} = require('../utils/cycleUtils');

function resolveDayStatus(attRecord, isFaculty = false) {
  if (attRecord?.manualOverride?.status) {
    return { status: attRecord.manualOverride.status, isManual: true };
  }
  if (!attRecord) {
    return { status: 'ABSENT', isManual: false };
  }
  if (isFaculty) {
    return { status: 'PRESENT', isManual: false };
  }
  if (attRecord.status === 'HALF_DAY' || attRecord.status === 'SINGLE_PUNCH') {
    return { status: 'HALF_DAY', isManual: false };
  }
  return { status: 'PRESENT', isManual: false };
}

function calculateEmployeePayroll({
  user,
  dates,
  workingSet,
  attByDate,
  payrollConfig,
  toDate,
  overtimeClasses = 0,
  overtimePay = 0,
}) {
  const halfDaySalaryPercent = payrollConfig.halfDaySalaryPercent;
  const allowedPaidLeaves = resolveAllowedPaidLeaves(user, payrollConfig);
  const isFaculty = user.employeeType === 'FACULTY';
  const minOnboardingDays = Number(payrollConfig.minOnboardingDaysForPayroll ?? 8);

  const onboardStr = user.onboardedDate ? new Date(user.onboardedDate).toISOString().slice(0, 10) : null;
  let forwardedToNextCycle = false;
  let daysFromOnboardToEnd = null;
  if (onboardStr) {
    daysFromOnboardToEnd =
      Math.floor((new Date(`${toDate}T00:00:00Z`) - new Date(`${onboardStr}T00:00:00Z`)) / 86400000) + 1;
    if (onboardStr > toDate || daysFromOnboardToEnd < minOnboardingDays) {
      forwardedToNextCycle = true;
    }
  }

  let totalWorkingDays = 0;
  let presentDays = 0;
  let paidLeaveDays = 0;
  let halfDays = 0;
  let absentDays = 0;

  const rawCalendar = dates.map(({ date, weekday }) => {
    const isBeforeOnboard = Boolean(onboardStr && date < onboardStr);
    const isWorkingDay = workingSet.has(weekday) && !isBeforeOnboard;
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
        note: att?.manualOverride?.note || (isBeforeOnboard ? 'Before onboarded date' : ''),
      };
    }

    totalWorkingDays += 1;
    const resolved = resolveDayStatus(att, isFaculty);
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
  const skipAttendance = Boolean(user.payrollSkipAttendance);
  // Fixed 30-day salary calculation; unpaid leaves & half-day rates deducted from working days pay
  const perDaySalary = monthlySalary / 30;
  const deductionDays = skipAttendance ? 0 : absentDays + halfDays * (1 - halfDaySalaryPercent / 100);
  const payableDays = Math.max(0, 30 - deductionDays);
  const baseReceivableSalary = skipAttendance
    ? monthlySalary
    : forwardedToNextCycle
    ? 0
    : Math.max(0, Math.round(monthlySalary - deductionDays * perDaySalary));
  const receivableSalary = baseReceivableSalary + (forwardedToNextCycle && !skipAttendance ? 0 : Number(overtimePay || 0));

  return {
    calendar,
    summary: {
      monthlySalary,
      payrollSkipAttendance: skipAttendance,
      totalWorkingDays,
      presentDays,
      paidLeaveDays,
      halfDays,
      absentDays,
      allowedPaidLeaves: Number(allowedPaidLeaves || 0),
      halfDaySalaryPercent,
      deductionDays: Number(deductionDays.toFixed(2)),
      payableDays: Number(payableDays.toFixed(2)),
      perDaySalary: Math.round(perDaySalary),
      overtimeClasses: Number(overtimeClasses || 0),
      overtimePay: forwardedToNextCycle && !skipAttendance ? 0 : Number(overtimePay || 0),
      forwardedToNextCycle: skipAttendance ? false : forwardedToNextCycle,
      onboardedDate: onboardStr,
      minOnboardingDays,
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

  const [users, attendances, overtimeReqs] = await Promise.all([
    User.find({ organizationId: req.user.organizationId, status: 'ACTIVE' })
      .populate('departmentId', 'name code')
      .select('employeeId name email designation employeeType employmentStatus gender onboardedDate monthlySalary payrollSkipAttendance departmentId biometricLink')
      .sort({ name: 1 })
      .lean(),
    EmployeeAttendance.find({
      organizationId: req.user.organizationId,
      date: { $gte: fromDate, $lte: toDate },
    }).lean(),
    OvertimeClassRequest.find({
      organizationId: req.user.organizationId,
      status: 'APPROVED',
      date: { $gte: fromDate, $lte: toDate },
    }).lean(),
  ]);

  const attMap = new Map();
  for (const a of attendances) {
    const uid = String(a.userId);
    if (!attMap.has(uid)) attMap.set(uid, new Map());
    attMap.get(uid).set(a.date, a);
  }

  const otMap = new Map();
  for (const ot of overtimeReqs) {
    const uid = String(ot.userId);
    const prev = otMap.get(uid) || { classes: 0, pay: 0 };
    prev.classes += Number(ot.classCount || 0);
    prev.pay += Number(ot.totalAmount || (ot.classCount || 0) * payrollConfig.overtimeClassAmount);
    otMap.set(uid, prev);
  }

  const dates = enumerateDates(fromDate, toDate);
  const workingSet = new Set(payrollConfig.workingDays);

  const rows = users.map((u) => {
    const userAtt = attMap.get(String(u._id)) || new Map();
    const ot = otMap.get(String(u._id)) || { classes: 0, pay: 0 };
    const { summary } = calculateEmployeePayroll({
      user: u,
      dates,
      workingSet,
      attByDate: userAtt,
      payrollConfig,
      toDate,
      overtimeClasses: ot.classes,
      overtimePay: ot.pay,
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
    .select('employeeId name email designation employeeType employmentStatus gender onboardedDate monthlySalary payrollSkipAttendance departmentId biometricLink')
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

  const [attendances, overtimeReqs] = await Promise.all([
    EmployeeAttendance.find({
      organizationId: req.user.organizationId,
      userId: user._id,
      date: { $gte: fromDate, $lte: toDate },
    }).lean(),
    OvertimeClassRequest.find({
      organizationId: req.user.organizationId,
      userId: user._id,
      status: 'APPROVED',
      date: { $gte: fromDate, $lte: toDate },
    }).lean(),
  ]);

  const otClasses = overtimeReqs.reduce((s, o) => s + Number(o.classCount || 0), 0);
  const otPay = overtimeReqs.reduce(
    (s, o) => s + Number(o.totalAmount || (o.classCount || 0) * payrollConfig.overtimeClassAmount),
    0
  );

  const attByDate = new Map(attendances.map((a) => [a.date, a]));
  const dates = enumerateDates(fromDate, toDate);
  const workingSet = new Set(payrollConfig.workingDays);
  const { calendar, summary } = calculateEmployeePayroll({
    user,
    dates,
    workingSet,
    attByDate,
    payrollConfig,
    toDate,
    overtimeClasses: otClasses,
    overtimePay: otPay,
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
  const updateFields = { monthlySalary };
  if (req.body.payrollSkipAttendance !== undefined) {
    updateFields.payrollSkipAttendance = Boolean(req.body.payrollSkipAttendance);
  }
  const user = await User.findOneAndUpdate(
    { _id: req.params.userId, organizationId: req.user.organizationId },
    { $set: updateFields },
    { new: true }
  ).select('employeeId name monthlySalary payrollSkipAttendance');
  if (!user) throw new AppError('Employee not found', 404);

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'EMPLOYEE_SALARY_UPDATED',
    entityType: 'User',
    entityId: user._id,
    newValue: updateFields,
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
