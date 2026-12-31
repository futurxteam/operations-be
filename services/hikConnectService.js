const Organization = require('../models/Organization');
const User = require('../models/User');
const EmployeeAttendance = require('../models/EmployeeAttendance');
const env = require('../config/environment');
const { AppError } = require('../utils/httpUtils');

function getBaseApiUrl() {
  return String(env.hikConnect?.domain || 'https://iind.hikcentralconnect.com/api/').replace(/\/+$/, '');
}

async function generateAndStoreToken(organizationId) {
  const appKey = String(env.hikConnect?.apiKey || '').trim();
  const secretKey = String(env.hikConnect?.apiSecret || '').trim();
  if (!appKey || !secretKey) {
    throw new AppError('HIK_CONNECT_API_KEY and HIK_CONNECT_API_SECRET are not configured in server .env', 400);
  }

  const base = getBaseApiUrl();
  const res = await fetch(`${base}/hccgw/platform/v1/token/get`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ appKey, secretKey }),
  });

  if (!res.ok) {
    throw new AppError(`Hik-Connect token API returned status ${res.status}`, 502);
  }
  const json = await res.json().catch(() => ({}));
  if (json?.errorCode && json.errorCode !== '0') {
    throw new AppError(json.message || `Hik-Connect token error (${json.errorCode})`, 400);
  }

  const accessToken = json?.data?.accessToken;
  const rawExpire = Number(json?.data?.expireTime || 0);
  if (!accessToken) {
    throw new AppError('Hik-Connect did not return an accessToken', 502);
  }

  const expireMs = rawExpire > 0 ? (rawExpire < 1e12 ? rawExpire * 1000 : rawExpire) : Date.now() + 7 * 86400000;
  const tokenExpiresAt = new Date(expireMs);

  await Organization.findByIdAndUpdate(organizationId, {
    $set: {
      'settings.hikConnectConfig': {
        token: accessToken,
        tokenExpiresAt,
        updatedAt: new Date(),
      },
    },
  });

  return { token: accessToken, tokenExpiresAt };
}

async function resolveValidToken(organizationId) {
  const org = await Organization.findById(organizationId).select('settings.hikConnectConfig').lean();
  const cfg = org?.settings?.hikConnectConfig || {};
  const token = String(cfg.token || '').trim();
  const expiresAt = cfg.tokenExpiresAt ? new Date(cfg.tokenExpiresAt) : null;

  if (!token || (expiresAt && !Number.isNaN(expiresAt.getTime()) && expiresAt.getTime() <= Date.now())) {
    if (env.hikConnect?.apiKey && env.hikConnect?.apiSecret) {
      const refreshed = await generateAndStoreToken(organizationId);
      return { token: refreshed.token, expiresAt: refreshed.tokenExpiresAt };
    }
    throw new AppError(
      !token
        ? 'Hik-Connect token is not configured. Please generate or add it in Settings.'
        : `Hik-Connect token expired on ${expiresAt.toLocaleDateString()}. Please regenerate it in Settings.`,
      401
    );
  }
  return { token, expiresAt };
}

function isTokenRejection(status, json) {
  if (status === 401 || status === 403) return true;
  const code = String(json?.errorCode || '');
  const msg = String(json?.message || '').toLowerCase();
  return (code && code !== '0' && (msg.includes('token') || msg.includes('auth') || msg.includes('expire')));
}

async function hikPostJson({ organizationId, path, body }) {
  const base = getBaseApiUrl();
  let { token, expiresAt } = await resolveValidToken(organizationId);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Token: token,
      },
      body: JSON.stringify(body),
    });

    const json = await res.json().catch(() => ({}));
    if (
      attempt === 0 &&
      isTokenRejection(res.status, json) &&
      env.hikConnect?.apiKey &&
      env.hikConnect?.apiSecret
    ) {
      const refreshed = await generateAndStoreToken(organizationId);
      token = refreshed.token;
      expiresAt = refreshed.tokenExpiresAt;
      continue;
    }

    if (res.status === 401 || res.status === 403) {
      throw new AppError('Hik-Connect token was rejected or expired. Please update it in Settings.', 401);
    }
    if (!res.ok) {
      throw new AppError(`Hik-Connect API returned status ${res.status}`, 502);
    }
    if (json?.errorCode && json.errorCode !== '0') {
      throw new AppError(json.message || `Hik-Connect error (${json.errorCode})`, 400);
    }

    return { json, expiresAt };
  }
}

async function fetchDateAttendanceReport({ organizationId, date }) {
  const targetDate = String(date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    throw new AppError('Valid date (YYYY-MM-DD) is required', 400);
  }
  const events = [];
  let pageIndex = 1;
  let expiresAt = null;

  while (pageIndex <= 30) {
    const resp = await hikPostJson({
      organizationId,
      path: '/hccgw/acs/v1/event/certificaterecords/search',
      body: {
        pageIndex,
        pageSize: 100,
        beginTime: `${targetDate}T00:00:00+05:30`,
        endTime: `${targetDate}T23:59:59+05:30`,
      },
    });
    expiresAt = resp.expiresAt;
    const json = resp.json;

    const list = json?.data?.recordList || [];
    if (list.length === 0) break;

    let reachedOlder = false;
    for (const ev of list) {
      const dt = ev.deviceTime || '';
      if (dt.startsWith(targetDate)) {
        events.push(ev);
      } else if (dt && dt < targetDate) {
        reachedOlder = true;
      }
    }

    if (reachedOlder || list.length < 100) break;
    pageIndex += 1;
  }

  const byPerson = new Map();
  for (const ev of events) {
    const p = ev.personInfo?.baseInfo || {};
    const name = `${p.firstName || ''} ${p.lastName || ''}`.trim() || 'Unknown';
    const id = ev.personInfo?.id || p.personCode || name;
    const group = String(p.fullPath || '—').trim();
    const time = (ev.deviceTime || '').slice(11, 19);
    const device = ev.deviceName || ev.elementName || '—';
    if (!byPerson.has(id)) {
      byPerson.set(id, {
        personId: String(id),
        name,
        group,
        personCode: p.personCode || '—',
        punches: [],
      });
    }
    byPerson.get(id).punches.push({ time, device, dt: ev.deviceTime });
  }

  const rows = Array.from(byPerson.values())
    .map((person) => {
      person.punches.sort((a, b) => a.dt.localeCompare(b.dt));
      const first = person.punches[0];
      const last = person.punches[person.punches.length - 1];
      return {
        personId: person.personId,
        name: person.name,
        group: person.group,
        personCode: person.personCode,
        checkIn: first.time,
        checkOut: person.punches.length > 1 ? last.time : '—',
        punchCount: person.punches.length,
        device: first.device,
      };
    })
    .sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));

  return {
    date: targetDate,
    totalEvents: events.length,
    totalPeople: rows.length,
    tokenExpiresAt: expiresAt,
    rows,
  };
}

function parseHhMmToMinutes(hhmm = '09:30') {
  const [h, m] = String(hhmm || '09:30').split(':').map((n) => parseInt(n, 10) || 0);
  return h * 60 + m;
}

function parseTimeToSeconds(hhmmss = '') {
  if (!hhmmss) return null;
  const parts = String(hhmmss).split(':').map((n) => parseInt(n, 10) || 0);
  return (parts[0] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[2] || 0);
}

function normalizeSla(rawSla = {}) {
  return {
    expectedArrivalTime: rawSla.expectedArrivalTime || '09:30',
    graceMinutes: Number(rawSla.graceMinutes ?? 15),
    expectedWorkHours: Number(rawSla.expectedWorkHours ?? 8),
    halfDayHours: Number(rawSla.halfDayHours ?? 4),
  };
}

function evaluateDayRecord(checkIn, checkOut, punchCount, sla) {
  const expectedArrivalSec = parseHhMmToMinutes(sla.expectedArrivalTime) * 60;
  const graceSec = Math.max(0, sla.graceMinutes) * 60;
  const inSec = parseTimeToSeconds(checkIn);
  const outSec = parseTimeToSeconds(checkOut);

  let lateMinutes = 0;
  if (inSec !== null && inSec > expectedArrivalSec + graceSec) {
    lateMinutes = Math.round((inSec - expectedArrivalSec) / 60);
  }

  let workMinutes = 0;
  if (punchCount > 1 && inSec !== null && outSec !== null && outSec > inSec) {
    workMinutes = Math.round((outSec - inSec) / 60);
  }

  let status = 'ON_TIME';
  if (punchCount <= 1 || !checkOut) {
    status = 'SINGLE_PUNCH';
  } else if (workMinutes > 0 && workMinutes < sla.halfDayHours * 60) {
    status = 'HALF_DAY';
  } else if (lateMinutes > 0) {
    status = 'LATE';
  }

  return { workMinutes, lateMinutes, status };
}

function computeSlaSummary(records = [], rawSla = {}) {
  const sla = normalizeSla(rawSla);
  const daysPunched = records.length;
  let onTimeDays = 0;
  let lateDays = 0;
  let singlePunchDays = 0;
  let halfDays = 0;
  let totalWorkMinutes = 0;
  let completedWorkDays = 0;

  for (const r of records) {
    if (r.status === 'ON_TIME') onTimeDays += 1;
    else if (r.status === 'LATE') lateDays += 1;
    else if (r.status === 'SINGLE_PUNCH') singlePunchDays += 1;
    else if (r.status === 'HALF_DAY') halfDays += 1;

    if ((r.workMinutes || 0) > 0) {
      totalWorkMinutes += r.workMinutes;
      completedWorkDays += 1;
    }
  }

  const evaluatedDays = daysPunched;
  const onTimeRate = evaluatedDays > 0 ? Math.round((onTimeDays / evaluatedDays) * 100) : 0;
  const avgWorkMinutes = completedWorkDays > 0 ? Math.round(totalWorkMinutes / completedWorkDays) : 0;

  return {
    daysPunched,
    onTimeDays,
    lateDays,
    singlePunchDays,
    halfDays,
    onTimeRate,
    avgWorkMinutes,
    totalWorkMinutes,
    sla,
  };
}

async function searchHikPersons({ organizationId, query = '' }) {
  const { token } = await resolveValidToken(organizationId);
  const base = getBaseApiUrl();
  const q = String(query || '').trim().toLowerCase();
  const all = [];
  let pageIndex = 1;

  while (pageIndex <= 10) {
    const res = await fetch(`${base}/hccgw/person/v1/persons/list`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Token: token,
      },
      body: JSON.stringify({
        pageIndex,
        pageSize: 100,
      }),
    });

    if (!res.ok) {
      throw new AppError(`Hik-Connect person API returned status ${res.status}`, 502);
    }
    const json = await res.json().catch(() => ({}));
    if (json?.errorCode && json.errorCode !== '0') {
      throw new AppError(json.message || `Hik-Connect error (${json.errorCode})`, 400);
    }

    const list = json?.data?.personList || [];
    if (list.length === 0) break;
    all.push(...list);
    if (list.length < 100 || all.length >= (json?.data?.totalNum || 0)) break;
    pageIndex += 1;
  }

  const mapped = all.map((item) => {
    const b = item.personInfo || item.baseInfo || item;
    const name = `${b.firstName || ''} ${b.lastName || ''}`.trim() || b.personName || 'Unknown';
    return {
      hikPersonId: String(b.personId || item.personId || item.id || ''),
      personCode: String(b.personCode || ''),
      name,
      group: String(b.fullPath || b.groupName || '').trim(),
      phone: String(b.phone || b.phoneNum || ''),
      email: String(b.email || ''),
    };
  });

  if (!q) return mapped.slice(0, 30);
  return mapped
    .filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.personCode.toLowerCase().includes(q) ||
        p.group.toLowerCase().includes(q) ||
        p.email.toLowerCase().includes(q) ||
        p.phone.toLowerCase().includes(q)
    )
    .slice(0, 30);
}

async function syncEmployeeAttendanceRange({ organizationId, fromDate, toDate, targetUserIds = null }) {
  const { token } = await resolveValidToken(organizationId);
  const org = await Organization.findById(organizationId).select('settings.attendanceSla').lean();
  const sla = normalizeSla(org?.settings?.attendanceSla);

  const userFilter = { organizationId, 'biometricLink.linked': true };
  if (Array.isArray(targetUserIds) && targetUserIds.length > 0) {
    userFilter._id = { $in: targetUserIds };
  }
  const linkedUsers = await User.find(userFilter).select('_id biometricLink').lean();
  if (linkedUsers.length === 0) return { syncedDays: 0, matchedUsers: 0 };

  const byHikId = new Map();
  const byCode = new Map();
  for (const u of linkedUsers) {
    if (u.biometricLink?.hikPersonId) byHikId.set(String(u.biometricLink.hikPersonId), u._id);
    if (u.biometricLink?.personCode) byCode.set(String(u.biometricLink.personCode), u._id);
  }

  const events = [];
  let pageIndex = 1;

  while (pageIndex <= 50) {
    const { json } = await hikPostJson({
      organizationId,
      path: '/hccgw/acs/v1/event/certificaterecords/search',
      body: {
        pageIndex,
        pageSize: 100,
        beginTime: `${fromDate}T00:00:00+05:30`,
        endTime: `${toDate}T23:59:59+05:30`,
      },
    });

    const list = json?.data?.recordList || [];
    if (list.length === 0) break;

    let reachedOlder = false;
    for (const ev of list) {
      const dt = (ev.deviceTime || '').slice(0, 10);
      if (dt >= fromDate && dt <= toDate) {
        events.push(ev);
      } else if (dt && dt < fromDate) {
        reachedOlder = true;
      }
    }
    if (reachedOlder || list.length < 100) break;
    pageIndex += 1;
  }

  const grouped = new Map();
  for (const ev of events) {
    const p = ev.personInfo?.baseInfo || {};
    const hikId = ev.personInfo?.id ? String(ev.personInfo.id) : '';
    const code = p.personCode ? String(p.personCode) : '';
    const userId = (hikId && byHikId.get(hikId)) || (code && byCode.get(code));
    if (!userId) continue;

    const dateStr = (ev.deviceTime || '').slice(0, 10);
    const timeStr = (ev.deviceTime || '').slice(11, 19);
    const key = `${userId}_${dateStr}`;
    if (!grouped.has(key)) {
      grouped.set(key, {
        userId,
        hikPersonId: hikId,
        personCode: code,
        date: dateStr,
        punches: [],
      });
    }
    grouped.get(key).punches.push({
      time: timeStr,
      device: ev.deviceName || ev.elementName || '—',
      dt: ev.deviceTime,
    });
  }

  let syncedDays = 0;
  for (const entry of grouped.values()) {
    entry.punches.sort((a, b) => a.dt.localeCompare(b.dt));
    const first = entry.punches[0];
    const last = entry.punches[entry.punches.length - 1];
    const checkIn = first.time;
    const checkOut = entry.punches.length > 1 ? last.time : '';
    const punchCount = entry.punches.length;
    const evalRes = evaluateDayRecord(checkIn, checkOut, punchCount, sla);

    await EmployeeAttendance.findOneAndUpdate(
      { organizationId, userId: entry.userId, date: entry.date },
      {
        $set: {
          hikPersonId: entry.hikPersonId,
          personCode: entry.personCode,
          checkIn,
          checkOut,
          punchCount,
          workMinutes: evalRes.workMinutes,
          lateMinutes: evalRes.lateMinutes,
          status: evalRes.status,
          device: first.device,
        },
      },
      { upsert: true, new: true }
    );
    syncedDays += 1;
  }

  return { syncedDays, matchedUsers: new Set(Array.from(grouped.values()).map((g) => String(g.userId))).size };
}

const SYNC_COOLDOWN_MS = 10 * 60 * 1000;

async function syncAttendanceIfAllowed({ organizationId, fromDate, toDate, targetUserIds = null }) {
  const org = await Organization.findById(organizationId).select('settings.hikConnectConfig.lastAttendanceSyncAt').lean();
  const lastSyncAt = org?.settings?.hikConnectConfig?.lastAttendanceSyncAt || null;
  const elapsed = lastSyncAt ? Date.now() - new Date(lastSyncAt).getTime() : Infinity;

  if (elapsed < SYNC_COOLDOWN_MS) {
    return {
      synced: false,
      skipped: true,
      lastSyncedAt: lastSyncAt,
      nextSyncInMinutes: Math.max(1, Math.ceil((SYNC_COOLDOWN_MS - elapsed) / 60000)),
    };
  }

  const result = await syncEmployeeAttendanceRange({ organizationId, fromDate, toDate, targetUserIds });
  const now = new Date();
  await Organization.findByIdAndUpdate(organizationId, {
    $set: { 'settings.hikConnectConfig.lastAttendanceSyncAt': now },
  });

  return {
    synced: true,
    skipped: false,
    lastSyncedAt: now,
    nextSyncInMinutes: 10,
    ...result,
  };
}

module.exports = {
  fetchDateAttendanceReport,
  generateAndStoreToken,
  searchHikPersons,
  syncEmployeeAttendanceRange,
  syncAttendanceIfAllowed,
  computeSlaSummary,
  normalizeSla,
};
