const Task = require('../models/Task');
const TaskCollaborator = require('../models/TaskCollaborator');
const TaskDependency = require('../models/TaskDependency');
const TaskUpdate = require('../models/TaskUpdate');
const TaskReview = require('../models/TaskReview');
const Attachment = require('../models/Attachment');
const { PERMISSIONS } = require('../utils/permissions');
const { asyncHandler, AppError, parsePagination, buildPageMeta } = require('../utils/httpUtils');
const { isOrgAdminRequest, isUserAdmin } = require('../utils/accessHelpers');
const { recordAudit } = require('../services/auditService');
const { eventBus, DOMAIN_EVENTS } = require('../utils/eventBus');

exports.listTasks = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const filter = { organizationId: req.user.organizationId };

  if (req.query.status) filter.status = req.query.status;
  if (req.query.pdcaStage) filter.pdcaStage = req.query.pdcaStage;
  if (req.query.eisenhowerQuadrant) filter.eisenhowerQuadrant = req.query.eisenhowerQuadrant;
  if (req.query.departmentId) filter.departmentId = req.query.departmentId;
  if (req.query.primaryOwnerId) filter.primaryOwnerId = req.query.primaryOwnerId;
  if (req.query.sourceMeetingId) filter.sourceMeetingId = req.query.sourceMeetingId;
  if (req.query.overdue === 'true') {
    filter.deadline = { $lt: new Date() };
    filter.status = { $nin: ['COMPLETED'] };
  }
  if (req.query.search) {
    const rx = new RegExp(req.query.search, 'i');
    filter.$or = [{ title: rx }, { taskCode: rx }, { description: rx }];
  }

  if (req.query.mine === 'true') {
    const collabTaskIds = await TaskCollaborator.distinct('taskId', { userId: req.user._id });
    filter.$and = [
      ...(filter.$and || []),
      { $or: [{ primaryOwnerId: req.user._id }, { _id: { $in: collabTaskIds } }] },
    ];
  } else if (!req.userPermissions.has('*') && !req.userPermissions.has(PERMISSIONS.TASK_VIEW_ALL) && req.userScope !== 'ORG') {
    if (req.userScope === 'DEPARTMENT' && req.userDepartmentIds?.length) {
      filter.$and = [
        ...(filter.$and || []),
        { $or: [{ departmentId: { $in: req.userDepartmentIds } }, { primaryOwnerId: req.user._id }, { reviewerId: req.user._id }] },
      ];
    } else {
      const collabTaskIds = await TaskCollaborator.distinct('taskId', { userId: req.user._id });
      filter.$and = [
        ...(filter.$and || []),
        { $or: [{ primaryOwnerId: req.user._id }, { reviewerId: req.user._id }, { _id: { $in: collabTaskIds } }] },
      ];
    }
  }

  const [tasks, total] = await Promise.all([
    Task.find(filter)
      .populate('primaryOwnerId', 'name email designation employeeId')
      .populate('reviewerId', 'name email')
      .populate('departmentId', 'name code')
      .populate('sourceMeetingId', 'title meetingCode date')
      .sort({ deadline: 1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Task.countDocuments(filter),
  ]);

  if (req.query.includeAttachments === 'true' && tasks.length > 0) {
    const taskIds = tasks.map((t) => t._id);
    const allAttachments = await Attachment.find({
      entityType: { $in: ['TASK', 'TASK_REVIEW', 'TASK_UPDATE'] },
      entityId: { $in: taskIds },
    })
      .select('entityId fileName fileUrl mimeType createdAt')
      .sort({ createdAt: -1 })
      .lean();
    const byTask = new Map();
    for (const att of allAttachments) {
      const k = String(att.entityId);
      if (!byTask.has(k)) byTask.set(k, []);
      byTask.get(k).push(att);
    }
    for (const t of tasks) {
      t.evidenceAttachments = byTask.get(String(t._id)) || [];
    }
  }

  res.json({ success: true, tasks, ...buildPageMeta(total, page, limit) });
});

exports.getTaskById = asyncHandler(async (req, res) => {
  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId })
    .populate('primaryOwnerId', 'name email designation employeeId')
    .populate('originalOwnerId', 'name email')
    .populate('reviewerId', 'name email')
    .populate('departmentId', 'name code')
    .populate('sourceMeetingId', 'title meetingCode date')
    .populate('sourceDecisionId', 'decisionCode title');

  if (!task) throw new AppError('Task not found', 404);

  const [collaborators, dependencies, updates, reviews, attachments] = await Promise.all([
    TaskCollaborator.find({ taskId: task._id }).populate('userId', 'name email designation'),
    TaskDependency.find({ taskId: task._id }).populate('dependsOnTaskId', 'taskCode title status'),
    TaskUpdate.find({ taskId: task._id }).populate('updatedBy', 'name email').sort({ createdAt: -1 }),
    TaskReview.find({ taskId: task._id })
      .populate('submittedBy', 'name email')
      .populate('reviewerId', 'name email')
      .sort({ createdAt: -1 }),
    Attachment.find({ entityType: { $in: ['TASK', 'TASK_UPDATE', 'TASK_REVIEW'] }, entityId: task._id }),
  ]);

  res.json({ success: true, task, collaborators, dependencies, updates, reviews, attachments });
});

exports.createTask = asyncHandler(async (req, res) => {
  const {
    title, description, sourceType, sourceMeetingId, sourceDecisionId, parentTaskId,
    primaryOwnerId, collaboratorIds, departmentId, reviewerId, startDate, deadline,
    pdcaStage, eisenhowerQuadrant, taskCategory, expectedOutcome, completionCriteria, requireProof,
  } = req.body;

  if (!title || !primaryOwnerId || !deadline) {
    throw new AppError('title, primaryOwnerId, and deadline are required', 400);
  }

  const count = await Task.countDocuments({ organizationId: req.user.organizationId });
  const taskCode = `ACT-${String(count + 1).padStart(4, '0')}`;

  const task = await Task.create({
    organizationId: req.user.organizationId,
    taskCode,
    title,
    description: description || '',
    sourceType: sourceType || 'MANUAL',
    sourceMeetingId: sourceMeetingId || null,
    sourceDecisionId: sourceDecisionId || null,
    parentTaskId: parentTaskId || null,
    primaryOwnerId,
    originalOwnerId: primaryOwnerId,
    departmentId: departmentId || null,
    reviewerId: reviewerId || req.user._id,
    startDate: startDate ? new Date(startDate) : new Date(),
    deadline: new Date(deadline),
    pdcaStage: pdcaStage || 'DO',
    eisenhowerQuadrant: eisenhowerQuadrant || 'Q2',
    taskCategory: taskCategory || 'OPERATIONAL',
    expectedOutcome: expectedOutcome || '',
    completionCriteria: completionCriteria || '',
    requireProof: Boolean(requireProof),
    createdBy: req.user._id,
  });

  if (Array.isArray(collaboratorIds) && collaboratorIds.length > 0) {
    await TaskCollaborator.insertMany(
      collaboratorIds.map((uid) => ({ organizationId: req.user.organizationId, taskId: task._id, userId: uid }))
    );
  }

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'TASK_CREATED',
    entityType: 'Task',
    entityId: task._id,
    newValue: { taskCode, title, primaryOwnerId, pdcaStage: task.pdcaStage, eisenhowerQuadrant: task.eisenhowerQuadrant },
  });

  eventBus.emit(DOMAIN_EVENTS.TASK_ASSIGNED, {
    organizationId: req.user.organizationId,
    taskId: task._id,
    taskCode: task.taskCode,
    title: task.title,
    primaryOwnerId,
    collaboratorIds: collaboratorIds || [],
    actorId: req.user._id,
  });

  res.status(201).json({ success: true, task });
});

exports.updateTask = asyncHandler(async (req, res) => {
  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) throw new AppError('Task not found', 404);
  if (!isOrgAdminRequest(req) && (await isUserAdmin(task.createdBy))) {
    throw new AppError('Forbidden: Department Heads cannot edit tasks created by an Admin', 403);
  }
  const oldValue = task.toObject();

  const fields = [
    'title', 'description', 'departmentId', 'reviewerId', 'startDate', 'deadline',
    'pdcaStage', 'eisenhowerQuadrant', 'taskCategory', 'expectedOutcome', 'completionCriteria', 'requireProof',
  ];

  if (req.body.eisenhowerQuadrant && req.body.eisenhowerQuadrant !== task.eisenhowerQuadrant) {
    task.eisenhowerShiftCount += 1;
  }

  for (const f of fields) {
    if (req.body[f] !== undefined) task[f] = req.body[f];
  }

  if (req.body.primaryOwnerId && String(req.body.primaryOwnerId) !== String(task.primaryOwnerId)) {
    if (!task.originalOwnerId) task.originalOwnerId = task.primaryOwnerId;
    task.primaryOwnerId = req.body.primaryOwnerId;
    eventBus.emit(DOMAIN_EVENTS.TASK_REASSIGNED, {
      organizationId: req.user.organizationId,
      taskId: task._id,
      taskCode: task.taskCode,
      title: task.title,
      newOwnerId: task.primaryOwnerId,
      actorId: req.user._id,
    });
  }

  await task.save();

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'TASK_UPDATED',
    entityType: 'Task',
    entityId: task._id,
    oldValue,
    newValue: task.toObject(),
  });

  res.json({ success: true, task });
});

exports.addTaskUpdate = asyncHandler(async (req, res) => {
  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) throw new AppError('Task not found', 404);

  const { progressPercent, status, comment, blockers, nextSteps, attachmentIds } = req.body;
  const nextProgress = progressPercent !== undefined ? Number(progressPercent) : task.progressPercent;
  const nextStatus = status || (nextProgress > 0 && task.status === 'NOT_STARTED' ? 'IN_PROGRESS' : task.status);

  if (nextStatus === 'COMPLETED') {
    throw new AppError('Tasks must be submitted for review and verified by a reviewer before completion', 400);
  }

  const oldStatus = task.status;
  task.progressPercent = nextProgress;
  task.status = nextStatus;
  await task.save();

  const update = await TaskUpdate.create({
    organizationId: req.user.organizationId,
    taskId: task._id,
    updatedBy: req.user._id,
    progressPercent: nextProgress,
    statusSnapshot: nextStatus,
    comment: comment || '',
    blockers: blockers || '',
    nextSteps: nextSteps || '',
    attachmentIds: attachmentIds || [],
  });

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'TASK_PROGRESS_UPDATED',
    entityType: 'Task',
    entityId: task._id,
    oldValue: { status: oldStatus },
    newValue: { status: nextStatus, progressPercent: nextProgress },
  });

  eventBus.emit(DOMAIN_EVENTS.TASK_PROGRESS_UPDATED, {
    organizationId: req.user.organizationId,
    taskId: task._id,
    taskCode: task.taskCode,
    title: task.title,
    progressPercent: nextProgress,
    actorId: req.user._id,
  });

  res.status(201).json({ success: true, task, update });
});

exports.submitForReview = asyncHandler(async (req, res) => {
  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) throw new AppError('Task not found', 404);
  if (Number(task.progressPercent || 0) < 100) {
    throw new AppError('Task progress must be 100% before submitting for review.', 400);
  }

  const evidenceIds = Array.isArray(req.body.evidenceAttachmentIds) ? req.body.evidenceAttachmentIds : [];
  if (task.requireProof && evidenceIds.length === 0) {
    const existingCount = await Attachment.countDocuments({
      entityType: { $in: ['TASK', 'TASK_REVIEW'] },
      entityId: task._id,
    });
    if (existingCount === 0) {
      throw new AppError('Proof file upload is required by Admin before submitting this task for review.', 400);
    }
  }

  const isSelfComplete = task.reviewPolicy === 'NO_REVIEW_SELF_SUBMIT';

  task.progressPercent = 100;
  task.submittedAt = new Date();
  if (isSelfComplete) {
    task.status = 'COMPLETED';
    task.isVerifiedCompletion = true;
    task.verifiedAt = new Date();
    task.verifiedBy = req.user._id;
  } else {
    task.status = 'SUBMITTED_FOR_REVIEW';
    task.isVerifiedCompletion = false;
  }
  await task.save();

  const review = await TaskReview.create({
    organizationId: req.user.organizationId,
    taskId: task._id,
    submittedBy: req.user._id,
    reviewerId: isSelfComplete ? req.user._id : task.reviewerId,
    reviewedAt: isSelfComplete ? new Date() : null,
    submissionNotes: req.body.submissionNotes || '',
    comments: isSelfComplete ? 'Self-completed (No Review Required)' : '',
    evidenceAttachmentIds: req.body.evidenceAttachmentIds || [],
    decision: isSelfComplete ? 'APPROVED' : 'PENDING',
  });

  await TaskUpdate.create({
    organizationId: req.user.organizationId,
    taskId: task._id,
    updatedBy: req.user._id,
    progressPercent: 100,
    statusSnapshot: task.status,
    comment: req.body.submissionNotes || (isSelfComplete ? 'Self-completed' : 'Submitted for verification'),
  });

  if (isSelfComplete) {
    eventBus.emit(DOMAIN_EVENTS.TASK_VERIFIED, {
      organizationId: req.user.organizationId,
      taskId: task._id,
      taskCode: task.taskCode,
      title: task.title,
      primaryOwnerId: task.primaryOwnerId,
      actorId: req.user._id,
    });
  } else {
    eventBus.emit(DOMAIN_EVENTS.TASK_SUBMITTED_FOR_REVIEW, {
      organizationId: req.user.organizationId,
      taskId: task._id,
      taskCode: task.taskCode,
      title: task.title,
      reviewerId: task.reviewerId,
      submittedBy: req.user._id,
    });
  }

  res.status(201).json({ success: true, task, review });
});

exports.reviewTask = asyncHandler(async (req, res) => {
  const { decision, comments } = req.body;
  if (!['APPROVED', 'REJECTED'].includes(decision)) {
    throw new AppError('decision must be APPROVED or REJECTED', 400);
  }

  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) throw new AppError('Task not found', 404);
  if (!isOrgAdminRequest(req) && String(task.primaryOwnerId) === String(req.user._id)) {
    throw new AppError('Forbidden: You cannot review or approve your own assigned task', 403);
  }

  let review = await TaskReview.findOne({ taskId: task._id, decision: 'PENDING' }).sort({ createdAt: -1 });
  if (!review) {
    review = await TaskReview.create({
      organizationId: req.user.organizationId,
      taskId: task._id,
      submittedBy: task.primaryOwnerId,
      reviewerId: req.user._id,
    });
  }

  review.reviewerId = req.user._id;
  review.reviewedAt = new Date();
  review.decision = decision;
  review.comments = comments || '';
  await review.save();

  if (decision === 'APPROVED') {
    task.status = 'COMPLETED';
    task.isVerifiedCompletion = true;
    task.verifiedAt = new Date();
    task.verifiedBy = req.user._id;
    eventBus.emit(DOMAIN_EVENTS.TASK_VERIFIED, {
      organizationId: req.user.organizationId,
      taskId: task._id,
      taskCode: task.taskCode,
      title: task.title,
      primaryOwnerId: task.primaryOwnerId,
      actorId: req.user._id,
    });
  } else {
    task.status = 'REOPENED';
    task.isVerifiedCompletion = false;
    eventBus.emit(DOMAIN_EVENTS.TASK_REJECTED, {
      organizationId: req.user.organizationId,
      taskId: task._id,
      taskCode: task.taskCode,
      title: task.title,
      primaryOwnerId: task.primaryOwnerId,
      comments: comments || '',
      actorId: req.user._id,
    });
  }

  await task.save();

  await TaskUpdate.create({
    organizationId: req.user.organizationId,
    taskId: task._id,
    updatedBy: req.user._id,
    progressPercent: task.progressPercent,
    statusSnapshot: task.status,
    comment: `Reviewer ${decision}: ${comments || ''}`,
  });

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: `TASK_REVIEW_${decision}`,
    entityType: 'Task',
    entityId: task._id,
    newValue: { status: task.status, comments },
  });

  res.json({ success: true, task, review });
});

exports.reopenTask = asyncHandler(async (req, res) => {
  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) throw new AppError('Task not found', 404);
  if (!isOrgAdminRequest(req) && (await isUserAdmin(task.createdBy))) {
    throw new AppError('Forbidden: Department Heads cannot reopen tasks created by an Admin', 403);
  }

  task.status = 'REOPENED';
  task.isVerifiedCompletion = false;
  await task.save();

  await TaskUpdate.create({
    organizationId: req.user.organizationId,
    taskId: task._id,
    updatedBy: req.user._id,
    progressPercent: task.progressPercent,
    statusSnapshot: 'REOPENED',
    comment: req.body.reason || 'Task reopened for follow-up',
  });

  eventBus.emit(DOMAIN_EVENTS.TASK_REOPENED, {
    organizationId: req.user.organizationId,
    taskId: task._id,
    taskCode: task.taskCode,
    title: task.title,
    primaryOwnerId: task.primaryOwnerId,
    actorId: req.user._id,
  });

  res.json({ success: true, task });
});

exports.addDependency = asyncHandler(async (req, res) => {
  const { dependsOnTaskId, type } = req.body;
  if (!dependsOnTaskId) throw new AppError('dependsOnTaskId is required', 400);
  const dep = await TaskDependency.create({
    organizationId: req.user.organizationId,
    taskId: req.params.id,
    dependsOnTaskId,
    type: type || 'DEPENDS_ON',
  });
  res.status(201).json({ success: true, dependency: dep });
});
