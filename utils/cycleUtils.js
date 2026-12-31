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
    permanentPaidLeavesMale: raw.permanentPaidLeavesMale !== undefined ? Math.max(0, Number(raw.permanentPaidLeavesMale) || 0) : 2,
    permanentPaidLeavesFemale: raw.permanentPaidLeavesFemale !== undefined ? Math.max(0, Number(raw.permanentPaidLeavesFemale) || 0) : 3,
    probationPaidLeaves: raw.probationPaidLeaves !== undefined ? Math.max(0, Number(raw.probationPaidLeaves) || 0) : 0,
    overtimeClassAmount: raw.overtimeClassAmount !== undefined ? Math.max(0, Number(raw.overtimeClassAmount) || 0) : 150,
    minOnboardingDaysForPayroll: raw.minOnboardingDaysForPayroll !== undefined ? Math.max(0, Number(raw.minOnboardingDaysForPayroll) || 0) : 8,
  };
}

function resolveAllowedPaidLeaves(user, payrollConfig) {
  const cfg = normalizePayrollConfig(payrollConfig);
  if (user?.employmentStatus === 'PROBATION') {
    return cfg.probationPaidLeaves;
  }
  if (user?.gender === 'FEMALE') {
    return cfg.permanentPaidLeavesFemale;
  }
  return cfg.permanentPaidLeavesMale;
}

/**
 * Active payroll cycle containing today (IST).
 * Example (25th to 25th): on Dec 31 -> 2026-12-25 to 2027-01-25; on Dec 10 -> 2026-11-25 to 2026-12-25.
 */
function computeCurrentCycleRange(payrollConfig) {
  const cfg = normalizePayrollConfig(payrollConfig);
  const nowIst = new Date(Date.now() + 5.5 * 3600 * 1000);
  const y = nowIst.getUTCFullYear();
  const m = nowIst.getUTCMonth() + 1;
  const d = nowIst.getUTCDate();

  const startDay = cfg.cycleStartDay;
  const endDay = cfg.cycleEndDay;

  if (startDay < endDay) {
    return {
      fromDate: formatUtcDate(y, m, clampDay(y, m, startDay)),
      toDate: formatUtcDate(y, m, clampDay(y, m, endDay)),
    };
  }

  let startY = y;
  let startM = m;
  if (d < startDay) {
    startM -= 1;
    if (startM === 0) {
      startM = 12;
      startY -= 1;
    }
  }
  let endY = startY;
  let endM = startM + 1;
  if (endM === 13) {
    endM = 1;
    endY += 1;
  }

  return {
    fromDate: formatUtcDate(startY, startM, clampDay(startY, startM, startDay)),
    toDate: formatUtcDate(endY, endM, clampDay(endY, endM, endDay)),
  };
}

/**
 * Most recently completed cycle (used as default for Payroll).
 */
function computeCompletedCycleRange(payrollConfig) {
  const cfg = normalizePayrollConfig(payrollConfig);
  const nowIst = new Date(Date.now() + 5.5 * 3600 * 1000);
  const y = nowIst.getUTCFullYear();
  const m = nowIst.getUTCMonth() + 1;
  const d = nowIst.getUTCDate();

  const startDay = cfg.cycleStartDay;
  const endDay = cfg.cycleEndDay;

  if (startDay < endDay) {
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

function computePreviousCycleRange(payrollConfig) {
  const cfg = normalizePayrollConfig(payrollConfig);
  const cur = computeCurrentCycleRange(cfg);
  const [y, m] = cur.fromDate.split('-').map(Number);

  let prevStartY = y;
  let prevStartM = m - 1;
  if (prevStartM === 0) {
    prevStartM = 12;
    prevStartY -= 1;
  }

  if (cfg.cycleStartDay < cfg.cycleEndDay) {
    return {
      fromDate: formatUtcDate(prevStartY, prevStartM, clampDay(prevStartY, prevStartM, cfg.cycleStartDay)),
      toDate: formatUtcDate(prevStartY, prevStartM, clampDay(prevStartY, prevStartM, cfg.cycleEndDay)),
    };
  }

  return {
    fromDate: formatUtcDate(prevStartY, prevStartM, clampDay(prevStartY, prevStartM, cfg.cycleStartDay)),
    toDate: formatUtcDate(y, m, clampDay(y, m, cfg.cycleEndDay)),
  };
}

module.exports = {
  normalizePayrollConfig,
  resolveAllowedPaidLeaves,
  computeCurrentCycleRange,
  computePreviousCycleRange,
  computeCompletedCycleRange,
  enumerateDates,
};
