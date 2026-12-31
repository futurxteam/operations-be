const Organization = require('../models/Organization');
const User = require('../models/User');
const EmployeeAttendance = require('../models/EmployeeAttendance');
const { asyncHandler, AppError } = require('../utils/httpUtils');
const { recordAudit } = require('../services/auditService');
const { syncAttendanceIfAllowed, normalizeSla } = require('../services/hikConnectService');

function pad2(n) {
  return String(n).padStart(2, '0');
}

function clampDay(year, month1Based, day) {
  const maxDay = new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
  return Math.min(Math.max(1, day), maxDay);
}

function formatUtcDate(year, month1Based, day) {
  return `${year}-${pad2(month1Based)}-${pad2(day)}`;
}

function normalizePayrollConfig(raw = {}) {
  return {
    workingDays: Array.isArray(raw.workingDays) && raw.workingDays.length ? raw.workingDays.map(Number) : [1, 2, 3, 4, 5, 6],
    cycleStartDay: Number(raw.cycleStartDay || 25),
    cycleEndDay: Number(raw.cycleEndDay || 25),
    halfDaySalaryPercent: raw.halfDaySalaryPercent !== undefined ? Number(raw.halfDaySalaryPercent) : 50,
    allowedPaidLeaves: raw.allowedPaidLeaves !== undefined ? Math.max(0, Number(raw.allowedPaidLeaves) || 0) : 1,
  };
}

function computeDefaultCycleRange(payrollConfig) {
  const nowIst = new Date(Date.now() + 5.5 * 3600 * 1000);
  const y = nowIst.getUTCFullYear();
  const m = nowIst.getUTCMonth() + 1;
  const d = nowIst.getUTCDate();

  const startDay = payrollConfig.cycleStartDay;
  const endDay = payrollConfig.cycleEndDay;

  if (startDay < endDay) {
    // Same-month cycle (e.g. 1st to 31st): default to previous calendar month
    let targetY = y;
    let targetM = m - 1;
    if (targetM === 0) {
      targetM = 12;
      targetY -= 1;
    }
    return {
      fromDate: formatUtcDate(targetY, targetM, clampDay(targetY, targetM, startDay)),
      toDate: formatUtcDate(targetY, targetM, clampDay(targetY, targetM, endDay)),
    };
  }

  // Cross-month cycle (e.g. 25th to 25th)
  let endY = y;
  let endM = m;
  if (d < endDay) {
    endM -= 1;
    if (endM === 0) {
      endM = 12;
      endY -= 1;
    }
  }
  let startY = endY;
  let startM = endM - 1;
  if (startM === 0) {
    startM = 12;
    startY -= 1;
  }
  return {
    fromDate: formatUtcDate(startY, startM, clampDay(startY, startM, startDay)),
    toDate: formatUtcDate(endY, endM, clampDay(endY, endM, endDay)),
  };
}

function enumerateDates(fromDate, toDate) {
  const out = [];
  let cur = new Date(`${fromDate}T00:00:00Z`);
  const end = new Date(`${toDate}T00:00:00Z`);
  let guard = 0;
  while (cur <= end && guard < 62) {
    out.push({
      date: cur.toISOString().slice(0, 10),
      weekday: cur.getUTCDay(),
    });
    cur = new Date(cur.getTime() + 86400000);
    guard += 1;
  }
  return out;
}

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
