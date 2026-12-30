const Meeting = require('../models/Meeting');
const MeetingParticipant = require('../models/MeetingParticipant');
const Task = require('../models/Task');
const TaskCollaborator = require('../models/TaskCollaborator');
const Department = require('../models/Department');
const AuditLog = require('../models/AuditLog');
const { asyncHandler } = require('../utils/httpUtils');

function aggregateTasks(tasks) {
  const now = new Date();
  const byStatus = {};
  const byPdca = { PLAN: 0, DO: 0, CHECK: 0, ACT: 0 };
  const byEisenhower = { Q1: 0, Q2: 0, Q3: 0, Q4: 0 };
  let completed = 0;
  let overdue = 0;
  let pending = 0;

  for (const t of tasks) {
    byStatus[t.status] = (byStatus[t.status] || 0) + 1;
    byPdca[t.pdcaStage] = (byPdca[t.pdcaStage] || 0) + 1;
    byEisenhower[t.eisenhowerQuadrant] = (byEisenhower[t.eisenhowerQuadrant] || 0) + 1;

    if (t.status === 'COMPLETED') completed += 1;
    else {
      pending += 1;
      if (t.deadline && new Date(t.deadline) < now) overdue += 1;
    }
  }

  return {
    totalTasks: tasks.length,
    completedTasks: completed,
    pendingTasks: pending,
    overdueTasks: overdue,
    completionRate: tasks.length ? Math.round((completed / tasks.length) * 100) : 0,
    byStatus,
    byPdca,
    byEisenhower,
  };
}

exports.getOrganizationDashboard = asyncHandler(async (req, res) => {
  const orgId = req.user.organizationId;
  const now = new Date();

  const isOrgLevel = req.userScope === 'ORG' || req.userPermissions.has('*');
  const isAdmin = req.userPermissions.has('*') || req.userPermissions.has('audit.view') || req.userScope === 'ORG';
  const canViewAllDepts = req.userPermissions.has('*') || req.userPermissions.has('department.view_all') || req.userScope === 'ORG';
  const deptFilter = { organizationId: orgId, isActive: true };
  if (!canViewAllDepts) {
    if (req.userScope === 'DEPARTMENT' && req.userDepartmentIds?.length) {
      deptFilter._id = { $in: req.userDepartmentIds };
    } else {
      deptFilter._id = { $in: [] };
    }
  }

  const baseMeetingFilter = { organizationId: orgId };
  const baseTaskFilter = { organizationId: orgId };

  if (!isOrgLevel) {
    const [participantMeetingIds, collabTaskIds] = await Promise.all([
      MeetingParticipant.distinct('meetingId', { userId: req.user._id }),
      TaskCollaborator.distinct('taskId', { userId: req.user._id }),
    ]);

    baseMeetingFilter.$or = [
      { ownerId: req.user._id },
      { _id: { $in: participantMeetingIds } },
      { meetingLevel: 'ORG_WIDE' },
      ...(req.userScope === 'DEPARTMENT' && req.userDepartmentIds?.length
        ? [{ departmentIds: { $in: req.userDepartmentIds }, meetingLevel: { $ne: 'DIRECTORS_MEETING' } }]
        : []),
    ];

    if (req.userScope === 'DEPARTMENT' && req.userDepartmentIds?.length) {
      baseTaskFilter.$or = [
        { departmentId: { $in: req.userDepartmentIds } },
        { primaryOwnerId: req.user._id },
        { reviewerId: req.user._id },
        { _id: { $in: collabTaskIds } },
      ];
    } else {
      baseTaskFilter.$or = [
        { primaryOwnerId: req.user._id },
        { reviewerId: req.user._id },
        { _id: { $in: collabTaskIds } },
      ];
    }
  }

  const upcomingFilter = { ...baseMeetingFilter, status: 'SCHEDULED', date: { $gte: now } };

  const [totalMeetings, upcomingMeetings, tasks, departments, recentActivities] = await Promise.all([
    Meeting.countDocuments(baseMeetingFilter),
    Meeting.find(upcomingFilter)
      .sort({ date: 1 })
      .limit(5)
      .populate('ownerId', 'name'),
    Task.find(baseTaskFilter).populate('departmentId', 'name code'),
    Department.find(deptFilter).select('name code'),
    isAdmin
      ? AuditLog.find({ organizationId: orgId }).sort({ createdAt: -1 }).limit(12).populate('actorId', 'name email')
      : Promise.resolve([]),
  ]);

  const stats = aggregateTasks(tasks);
  const tasksByDepartment = departments.map((d) => {
    const deptTasks = tasks.filter((t) => String(t.departmentId?._id || t.departmentId) === String(d._id));
    return { departmentId: d._id, name: d.name, code: d.code, ...aggregateTasks(deptTasks) };
  });

  res.json({
    success: true,
    totalMeetings,
    upcomingMeetings,
    ...stats,
    tasksByDepartment,
    recentActivities,
  });
});

exports.getDepartmentDashboard = asyncHandler(async (req, res) => {
  const orgId = req.user.organizationId;
  const { departmentId } = req.params;

  const tasks = await Task.find({ organizationId: orgId, departmentId }).populate('primaryOwnerId', 'name email designation');
  const stats = aggregateTasks(tasks);

  const workloadMap = new Map();
  for (const t of tasks) {
    const ownerId = String(t.primaryOwnerId?._id || t.primaryOwnerId);
    if (!workloadMap.has(ownerId)) {
      workloadMap.set(ownerId, {
        userId: ownerId,
        name: t.primaryOwnerId?.name || 'Unassigned',
        designation: t.primaryOwnerId?.designation || '',
        total: 0,
        completed: 0,
        overdue: 0,
      });
    }
    const entry = workloadMap.get(ownerId);
    entry.total += 1;
    if (t.status === 'COMPLETED') entry.completed += 1;
    else if (t.deadline && new Date(t.deadline) < new Date()) entry.overdue += 1;
  }

  res.json({
    success: true,
    departmentId,
    ...stats,
    employeeWorkload: Array.from(workloadMap.values()),
  });
});

exports.getMyDashboard = asyncHandler(async (req, res) => {
  const orgId = req.user.organizationId;
  const userId = req.user._id;
  const collabTaskIds = await TaskCollaborator.distinct('taskId', { userId });

  const [assignedTasks, collaborativeTasks, awaitingReview] = await Promise.all([
    Task.find({ organizationId: orgId, primaryOwnerId: userId })
      .populate('departmentId', 'name code')
      .populate('sourceMeetingId', 'title meetingCode')
      .sort({ deadline: 1 }),
    Task.find({ organizationId: orgId, _id: { $in: collabTaskIds } })
      .populate('primaryOwnerId', 'name')
      .sort({ deadline: 1 }),
    Task.find({ organizationId: orgId, reviewerId: userId, status: 'SUBMITTED_FOR_REVIEW' })
      .populate('primaryOwnerId', 'name email')
      .sort({ submittedAt: 1 }),
  ]);

  const stats = aggregateTasks(assignedTasks);
  res.json({ success: true, ...stats, assignedTasks, collaborativeTasks, awaitingReview });
});
