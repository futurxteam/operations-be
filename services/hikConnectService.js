const Organization = require('../models/Organization');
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

async function fetchDateAttendanceReport({ organizationId, date }) {
  const { token, expiresAt } = await resolveValidToken(organizationId);
  const targetDate = String(date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    throw new AppError('Valid date (YYYY-MM-DD) is required', 400);
  }

  const base = getBaseApiUrl();
  const events = [];
  let pageIndex = 1;

  while (pageIndex <= 30) {
    const res = await fetch(`${base}/hccgw/acs/v1/event/certificaterecords/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Token: token,
      },
      body: JSON.stringify({
        pageIndex,
        pageSize: 100,
        beginTime: `${targetDate}T00:00:00+05:30`,
        endTime: `${targetDate}T23:59:59+05:30`,
      }),
    });

    if (res.status === 401 || res.status === 403) {
      throw new AppError('Hik-Connect token was rejected or expired. Please update it in Settings.', 401);
    }
    if (!res.ok) {
      throw new AppError(`Hik-Connect API returned status ${res.status}`, 502);
    }

    const json = await res.json().catch(() => ({}));
    if (json?.errorCode && json.errorCode !== '0') {
      throw new AppError(json.message || `Hik-Connect error (${json.errorCode})`, 400);
    }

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

module.exports = { fetchDateAttendanceReport, generateAndStoreToken };
