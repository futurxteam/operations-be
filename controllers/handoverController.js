const Handover = require('../models/Handover');
const Task = require('../models/Task');
const TaskUpdate = require('../models/TaskUpdate');
const Meeting = require('../models/Meeting');
const User = require('../models/User');
const { asyncHandler, AppError, parsePagination, buildPageMeta } = require('../utils/httpUtils');
const { recordAudit } = require('../services/auditService');
const { eventBus, DOMAIN_EVENTS } = require('../utils/eventBus');

function isOrgAdmin(req) {
  return req.userScope === 'ORG' || req.userPermissions.has('*') || req.userPermissions.has('employee.manage');
}

async function assertUserInManagedDepartments(req, targetUserId, label = 'employee') {
  if (isOrgAdmin(req)) return;
  const targetUser = await User.findOne({ _id: targetUserId, organizationId: req.user.organizationId }).select('departmentId').lean();
  if (!targetUser) throw new AppError(`${label} not found`, 404);
  const allowedDeptIds = new Set((req.userDepartmentIds || []).map(String));
  const targetDeptId = String(targetUser.departmentId || '');
  if (!targetDeptId || !allowedDeptIds.has(targetDeptId)) {
    throw new AppError(`Forbidden: You can only manage handovers for members of your department(s)`, 403);
  }
}

exports.listHandovers = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const filter = { organizationId: req.user.organizationId };
  if (!isOrgAdmin(req)) {
    const allowedUserIds = await User.distinct('_id', {
      organizationId: req.user.organizationId,
      departmentId: { $in: req.userDepartmentIds || [] },
    });
    filter.$or = [{ initiatedBy: req.user._id }, { fromUserId: { $in: allowedUserIds } }];
  }
  const [handovers, total] = await Promise.all([
    Handover.find(filter)
      .populate('fromUserId', 'name email employeeId')
      .populate('toUserId', 'name email employeeId')
      .populate('initiatedBy', 'name email')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    Handover.countDocuments(filter),
  ]);
  res.json({ success: true, handovers, ...buildPageMeta(total, page, limit) });
});

exports.previewHandover = asyncHandler(async (req, res) => {
  await assertUserInManagedDepartments(req, req.params.userId, 'Outgoing employee');
  const [tasks, ownedMeetings] = await Promise.all([
    Task.find({
      organizationId: req.user.organizationId,
      primaryOwnerId: req.params.userId,
      status: { $ne: 'COMPLETED' },
    })
      .populate('departmentId', 'name code')
      .sort({ deadline: 1 }),
    Meeting.find({
      organizationId: req.user.organizationId,
      ownerId: req.params.userId,
      status: { $in: ['SCHEDULED', 'IN_PROGRESS'] },
    }),
  ]);

  res.json({ success: true, activeTasks: tasks, ownedMeetings });
});

exports.executeHandover = asyncHandler(async (req, res) => {
  const { fromUserId, toUserId, taskIds, meetingIds, reason, notes, deactivateFromUser } = req.body;
  if (!fromUserId || !toUserId) {
    throw new AppError('fromUserId and toUserId are required', 400);
  }
  await assertUserInManagedDepartments(req, fromUserId, 'Outgoing employee');
  await assertUserInManagedDepartments(req, toUserId, 'Receiving employee');

  const tasksToTransfer = await Task.find({
    organizationId: req.user.organizationId,
    primaryOwnerId: fromUserId,
    status: { $ne: 'COMPLETED' },
    ...(Array.isArray(taskIds) && taskIds.length ? { _id: { $in: taskIds } } : {}),
  });

  const reassignedTaskIds = [];
  for (const task of tasksToTransfer) {
    if (!task.originalOwnerId) task.originalOwnerId = task.primaryOwnerId;
    task.primaryOwnerId = toUserId;
    await task.save();
    reassignedTaskIds.push(task._id);

    await TaskUpdate.create({
      organizationId: req.user.organizationId,
      taskId: task._id,
      updatedBy: req.user._id,
      progressPercent: task.progressPercent,
      statusSnapshot: task.status,
      comment: `Handed over from previous owner (${reason || 'Employee transition'})`,
    });
  }

  const transferredMeetingIds = [];
  if (Array.isArray(meetingIds) && meetingIds.length) {
    await Meeting.updateMany(
      { _id: { $in: meetingIds }, organizationId: req.user.organizationId },
      { $set: { ownerId: toUserId } }
    );
    transferredMeetingIds.push(...meetingIds);
  }

  if (deactivateFromUser) {
    await User.findByIdAndUpdate(fromUserId, { status: 'TRANSFERRED' });
  }

  const handover = await Handover.create({
    organizationId: req.user.organizationId,
    fromUserId,
    toUserId,
    initiatedBy: req.user._id,
    reason: reason || 'Role transition',
    reassignedTaskIds,
    transferredMeetingIds,
    notes: notes || '',
  });

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'EMPLOYEE_HANDOVER_EXECUTED',
    entityType: 'Handover',
    entityId: handover._id,
    newValue: { fromUserId, toUserId, taskCount: reassignedTaskIds.length },
  });

  eventBus.emit(DOMAIN_EVENTS.EMPLOYEE_HANDOVER_COMPLETED, {
    organizationId: req.user.organizationId,
    handoverId: handover._id,
    fromUserId,
    toUserId,
    taskCount: reassignedTaskIds.length,
  });

  res.status(201).json({ success: true, handover });
});
