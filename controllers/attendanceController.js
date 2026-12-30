const { asyncHandler } = require('../utils/httpUtils');
const { fetchDateAttendanceReport, generateAndStoreToken } = require('../services/hikConnectService');

function getYesterdayIstDate() {
  const now = new Date(Date.now() + 5.5 * 3600 * 1000 - 86400 * 1000);
  return now.toISOString().slice(0, 10);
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
