const Task = require('../models/Task');
const Organization = require('../models/Organization');
const Department = require('../models/Department');
const { asyncHandler } = require('../utils/httpUtils');
const { DEFAULT_EISENHOWER_TARGETS } = require('../utils/pdcaConstants');

exports.getDistribution = asyncHandler(async (req, res) => {
  const orgId = req.user.organizationId;
  const match = { organizationId: orgId };
  if (req.query.departmentId) match.departmentId = req.query.departmentId;

  const [tasks, org, dept] = await Promise.all([
    Task.find(match).select('eisenhowerQuadrant status deadline eisenhowerShiftCount'),
    Organization.findById(orgId).select('settings.eisenhowerTargets'),
    req.query.departmentId ? Department.findById(req.query.departmentId).select('eisenhowerTargets name') : null,
  ]);

  const targets =
    (dept?.eisenhowerTargets?.Q1 !== null && dept?.eisenhowerTargets?.Q1 !== undefined
      ? dept.eisenhowerTargets
      : org?.settings?.eisenhowerTargets) || DEFAULT_EISENHOWER_TARGETS;

  const total = tasks.length || 1;
  const counts = { Q1: 0, Q2: 0, Q3: 0, Q4: 0 };
  const completed = { Q1: 0, Q2: 0, Q3: 0, Q4: 0 };
  const overdue = { Q1: 0, Q2: 0, Q3: 0, Q4: 0 };
  const now = new Date();

  for (const t of tasks) {
    const q = t.eisenhowerQuadrant || 'Q2';
    counts[q] += 1;
    if (t.status === 'COMPLETED') completed[q] += 1;
    else if (t.deadline && new Date(t.deadline) < now) overdue[q] += 1;
  }

  const summary = ['Q1', 'Q2', 'Q3', 'Q4'].map((q) => ({
    quadrant: q,
    count: counts[q],
    actualPercent: tasks.length ? Math.round((counts[q] / total) * 100) : 0,
    targetPercent: targets[q] ?? DEFAULT_EISENHOWER_TARGETS[q],
    completed: completed[q],
    overdue: overdue[q],
  }));

  const frequentlyShiftedCount = tasks.filter((t) => (t.eisenhowerShiftCount || 0) >= 2).length;

  res.json({
    success: true,
    totalTasks: tasks.length,
    targets,
    summary,
    frequentlyShiftedCount,
  });
});
