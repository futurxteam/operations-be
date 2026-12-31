const Organization = require('../models/Organization');
const User = require('../models/User');
const EmployeeAttendance = require('../models/EmployeeAttendance');
const { asyncHandler, AppError } = require('../utils/httpUtils');
const {
  fetchDateAttendanceReport,
  generateAndStoreToken,
  syncAttendanceIfAllowed,
  computeSlaSummary,
} = require('../services/hikConnectService');
const { computeCurrentCycleRange, computePreviousCycleRange } = require('../utils/cycleUtils');

function getYesterdayIstDate() {
  const now = new Date(Date.now() + 5.5 * 3600 * 1000 - 86400 * 1000);
  return now.toISOString().slice(0, 10);
}

function getMonthRange(monthStr) {
  const nowIst = new Date(Date.now() + 5.5 * 3600 * 1000);
  const targetMonth = /^\d{4}-\d{2}$/.test(monthStr || '') ? monthStr : nowIst.toISOString().slice(0, 7);
  const [y, m] = targetMonth.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    month: targetMonth,
    fromDate: `${targetMonth}-01`,
    toDate: `${targetMonth}-${String(lastDay).padStart(2, '0')}`,
  };
}

exports.getAttendanceReport = asyncHandler(async (req, res) => {
  const date = req.query.date ? String(req.query.date).trim() : getYesterdayIstDate();
  const report = await fetchDateAttendanceReport({
    organizationId: req.user.organizationId,
    date,
  });
  res.json({ success: true, ...report });
});

exports.generateToken = asyncHandler(async (req, res) => {
  const result = await generateAndStoreToken(req.user.organizationId);
  res.json({
    success: true,
    token: result.token,
    tokenExpiresAt: result.tokenExpiresAt,
    message: `Hik-Connect token generated. Valid till ${new Date(result.tokenExpiresAt).toLocaleString()}`,
  });
});

exports.syncMonthAttendance = asyncHandler(async (req, res) => {
  const { month, fromDate, toDate } = getMonthRange(req.body.month || req.query.month);
  const result = await syncAttendanceIfAllowed({
    organizationId: req.user.organizationId,
    fromDate: req.body.fromDate || fromDate,
    toDate: req.body.toDate || toDate,
  });
  res.json({ success: true, month, ...result });
});

exports.listLinkedUsersAttendance = asyncHandler(async (req, res) => {
  const org = await Organization.findById(req.user.organizationId)
    .select('settings.attendanceSla settings.payrollConfig settings.hikConnectConfig.lastAttendanceSyncAt')
    .lean();
  const cycleRange = computeCurrentCycleRange(org?.settings?.payrollConfig);
  const monthRange = req.query.month ? getMonthRange(req.query.month) : null;
  const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '')
    ? req.query.from
    : (monthRange ? monthRange.fromDate : cycleRange.fromDate);
  const toDate = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '')
    ? req.query.to
    : (monthRange ? monthRange.toDate : cycleRange.toDate);
  const month = monthRange?.month || fromDate.slice(0, 7);

  const linkedUsers = await User.find({
    organizationId: req.user.organizationId,
    'biometricLink.linked': true,
    status: 'ACTIVE',
  })
    .populate('departmentId', 'name code')
    .select('employeeId name email designation employeeType departmentId biometricLink')
    .sort({ name: 1 })
    .lean();

  let syncInfo = {
    synced: false,
    skipped: false,
    lastSyncedAt: org?.settings?.hikConnectConfig?.lastAttendanceSyncAt || null,
  };
  if (linkedUsers.length > 0 && req.query.sync === 'true') {
    syncInfo = await syncAttendanceIfAllowed({
      organizationId: req.user.organizationId,
      fromDate,
      toDate,
    }).catch((err) => ({ ...syncInfo, error: err.message }));
  }

  const records = await EmployeeAttendance.find({
    organizationId: req.user.organizationId,
    userId: { $in: linkedUsers.map((u) => u._id) },
    date: { $gte: fromDate, $lte: toDate },
  }).lean();

  const byUser = new Map();
  for (const r of records) {
    const k = String(r.userId);
    if (!byUser.has(k)) byUser.set(k, []);
    byUser.get(k).push(r);
  }

  const users = linkedUsers.map((u) => {
    const userRecords = byUser.get(String(u._id)) || [];
    const summary = computeSlaSummary(userRecords, org?.settings?.attendanceSla);
    return {
      ...u,
      summary,
    };
  });

  res.json({
    success: true,
    month,
    fromDate,
    toDate,
    currentCycle: cycleRange,
    previousCycle: computePreviousCycleRange(org?.settings?.payrollConfig),
    syncInfo,
    users,
  });
});

async function buildUserAttendancePayload({ organizationId, userId, query }) {
  const user = await User.findOne({ _id: userId, organizationId })
    .populate('departmentId', 'name code')
    .select('employeeId name email designation employeeType departmentId biometricLink')
    .lean();
  if (!user) throw new AppError('Employee not found', 404);

  const org = await Organization.findById(organizationId)
    .select('settings.attendanceSla settings.payrollConfig settings.hikConnectConfig.lastAttendanceSyncAt')
    .lean();
  const cycleRange = computeCurrentCycleRange(org?.settings?.payrollConfig);
  const monthRange = query.month ? getMonthRange(query.month) : null;
  const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(query.from || '')
    ? query.from
    : (monthRange ? monthRange.fromDate : cycleRange.fromDate);
  const toDate = /^\d{4}-\d{2}-\d{2}$/.test(query.to || '')
    ? query.to
    : (monthRange ? monthRange.toDate : cycleRange.toDate);
  const range = { month: monthRange?.month || fromDate.slice(0, 7), fromDate, toDate };

  let syncInfo = {
    synced: false,
    skipped: false,
    lastSyncedAt: org?.settings?.hikConnectConfig?.lastAttendanceSyncAt || null,
  };

  if (!user.biometricLink?.linked) {
    return {
      linked: false,
      user,
      month: range.month,
      fromDate,
      toDate,
      syncInfo,
      slaSummary: computeSlaSummary([], org?.settings?.attendanceSla),
      records: [],
    };
  }

  if (query.sync === 'true') {
    syncInfo = await syncAttendanceIfAllowed({
      organizationId,
      fromDate,
      toDate,
      targetUserIds: [user._id],
    }).catch((err) => ({ ...syncInfo, error: err.message }));
  }

  const records = await EmployeeAttendance.find({
    organizationId,
    userId: user._id,
    date: { $gte: fromDate, $lte: toDate },
  })
    .sort({ date: -1 })
    .lean();

  const slaSummary = computeSlaSummary(records, org?.settings?.attendanceSla);
  const filtered = query.status ? records.filter((r) => r.status === query.status) : records;

  return {
    linked: true,
    user,
    month: range.month,
    fromDate,
    toDate,
    currentCycle: cycleRange,
    previousCycle: computePreviousCycleRange(org?.settings?.payrollConfig),
    syncInfo,
    slaSummary,
    records: filtered,
  };
}

exports.getUserAttendance = asyncHandler(async (req, res) => {
  const payload = await buildUserAttendancePayload({
    organizationId: req.user.organizationId,
    userId: req.params.userId,
    query: req.query,
  });
  res.json({ success: true, ...payload });
});

exports.getMyAttendance = asyncHandler(async (req, res) => {
  const payload = await buildUserAttendancePayload({
    organizationId: req.user.organizationId,
    userId: req.user._id,
    query: req.query,
  });
  res.json({ success: true, ...payload });
});
