const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const Task = require('../models/Task');
const Meeting = require('../models/Meeting');
const { asyncHandler, parsePagination, buildPageMeta } = require('../utils/httpUtils');

async function fetchReportRows(req) {
  const filter = { organizationId: req.user.organizationId };
  if (req.query.departmentId) filter.departmentId = req.query.departmentId;
  if (req.query.pdcaStage) filter.pdcaStage = req.query.pdcaStage;
  if (req.query.eisenhowerQuadrant) filter.eisenhowerQuadrant = req.query.eisenhowerQuadrant;
  if (req.query.status) filter.status = req.query.status;
  if (req.query.overdue === 'true') {
    filter.deadline = { $lt: new Date() };
    filter.status = { $ne: 'COMPLETED' };
  }

  return Task.find(filter)
    .populate('primaryOwnerId', 'name email')
    .populate('departmentId', 'name code')
    .populate('sourceMeetingId', 'meetingCode title')
    .sort({ deadline: 1 });
}

exports.getTaskReport = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const filter = { organizationId: req.user.organizationId };
  if (req.query.departmentId) filter.departmentId = req.query.departmentId;
  if (req.query.pdcaStage) filter.pdcaStage = req.query.pdcaStage;
  if (req.query.eisenhowerQuadrant) filter.eisenhowerQuadrant = req.query.eisenhowerQuadrant;
  if (req.query.status) filter.status = req.query.status;
  if (req.query.overdue === 'true') {
    filter.deadline = { $lt: new Date() };
    filter.status = { $ne: 'COMPLETED' };
  }

  const [tasks, total, meetingsCount] = await Promise.all([
    Task.find(filter)
      .populate('primaryOwnerId', 'name email')
      .populate('departmentId', 'name code')
      .populate('sourceMeetingId', 'meetingCode title')
      .sort({ deadline: 1 })
      .skip(skip)
      .limit(limit),
    Task.countDocuments(filter),
    Meeting.countDocuments({ organizationId: req.user.organizationId }),
  ]);

  res.json({ success: true, ...buildPageMeta(total, page, limit), meetingsCount, tasks });
});

exports.exportReport = asyncHandler(async (req, res) => {
  const format = (req.query.format || 'csv').toLowerCase();
  const tasks = await fetchReportRows(req);

  if (format === 'csv') {
    const headers = ['Task Code', 'Title', 'Owner', 'Department', 'PDCA', 'Eisenhower', 'Status', 'Progress %', 'Deadline', 'Source Meeting'];
    const lines = [
      headers.join(','),
      ...tasks.map((t) =>
        [
          t.taskCode,
          `"${(t.title || '').replace(/"/g, '""')}"`,
          `"${t.primaryOwnerId?.name || ''}"`,
          `"${t.departmentId?.name || ''}"`,
          t.pdcaStage,
          t.eisenhowerQuadrant,
          t.status,
          t.progressPercent,
          t.deadline ? new Date(t.deadline).toISOString().slice(0, 10) : '',
          `"${t.sourceMeetingId?.meetingCode || 'MANUAL'}"`,
        ].join(',')
      ),
    ];
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="pdca-tasks-report.csv"');
    return res.send(lines.join('\n'));
  }

  if (format === 'excel' || format === 'xlsx') {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('PDCA Tasks Report');
    sheet.columns = [
      { header: 'Task Code', key: 'taskCode', width: 14 },
      { header: 'Title', key: 'title', width: 35 },
      { header: 'Owner', key: 'owner', width: 22 },
      { header: 'Department', key: 'department', width: 20 },
      { header: 'PDCA', key: 'pdcaStage', width: 10 },
      { header: 'Eisenhower', key: 'eisenhowerQuadrant', width: 12 },
      { header: 'Status', key: 'status', width: 22 },
      { header: 'Progress %', key: 'progressPercent', width: 12 },
      { header: 'Deadline', key: 'deadline', width: 14 },
    ];
    tasks.forEach((t) =>
      sheet.addRow({
        taskCode: t.taskCode,
        title: t.title,
        owner: t.primaryOwnerId?.name || '',
        department: t.departmentId?.name || '',
        pdcaStage: t.pdcaStage,
        eisenhowerQuadrant: t.eisenhowerQuadrant,
        status: t.status,
        progressPercent: t.progressPercent,
        deadline: t.deadline ? new Date(t.deadline).toISOString().slice(0, 10) : '',
      })
    );
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="pdca-tasks-report.xlsx"');
    await workbook.xlsx.write(res);
    return res.end();
  }

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'attachment; filename="pdca-tasks-report.pdf"');
  const doc = new PDFDocument({ margin: 40 });
  doc.pipe(res);
  doc.fontSize(16).text('Weekly PDCA — Operational Task Report', { align: 'left' });
  doc.fontSize(10).fillColor('#555').text(`Generated: ${new Date().toLocaleString()} | Total Tasks: ${tasks.length}`);
  doc.moveDown();

  tasks.forEach((t, idx) => {
    doc
      .fillColor('#111')
      .fontSize(10)
      .text(
        `${idx + 1}. [${t.taskCode}] ${t.title} — ${t.status} (${t.progressPercent}%) | PDCA: ${t.pdcaStage} | ${t.eisenhowerQuadrant} | Owner: ${t.primaryOwnerId?.name || 'N/A'} | Due: ${t.deadline ? new Date(t.deadline).toISOString().slice(0, 10) : 'N/A'}`
      );
    doc.moveDown(0.35);
  });
  doc.end();
});
