const Decision = require('../models/Decision');
const Meeting = require('../models/Meeting');
const Task = require('../models/Task');
const TaskCollaborator = require('../models/TaskCollaborator');
const User = require('../models/User');
const { asyncHandler, AppError } = require('../utils/httpUtils');
const { recordAudit } = require('../services/auditService');
const { eventBus, DOMAIN_EVENTS } = require('../utils/eventBus');

exports.listDecisions = asyncHandler(async (req, res) => {
  const filter = { organizationId: req.user.organizationId };
  if (req.query.meetingId) filter.meetingId = req.query.meetingId;
  if (req.query.minuteId) filter.minuteId = req.query.minuteId;

  const decisions = await Decision.find(filter)
    .populate('ownerId', 'name email')
    .populate('departmentId', 'name code')
    .sort({ createdAt: -1 });

  res.json({ success: true, decisions });
});

exports.createDecision = asyncHandler(async (req, res) => {
  const { meetingId, agendaId, minuteId, title, description, pdcaStage, ownerId, departmentId, isInformationalOnly } = req.body;
  if (!meetingId || !title) throw new AppError('meetingId and title are required', 400);

  const count = await Decision.countDocuments({ organizationId: req.user.organizationId });
  const decisionCode = `DEC-${String(count + 1).padStart(4, '0')}`;

  const decision = await Decision.create({
    organizationId: req.user.organizationId,
    decisionCode,
    meetingId,
    agendaId: agendaId || null,
    minuteId: minuteId || null,
    title,
    description: description || '',
    pdcaStage: pdcaStage || 'ACT',
    ownerId: ownerId || null,
    departmentId: departmentId || null,
    isInformationalOnly: Boolean(isInformationalOnly),
    createdBy: req.user._id,
  });

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'DECISION_CREATED',
    entityType: 'Decision',
    entityId: decision._id,
    newValue: { decisionCode, title },
  });

  eventBus.emit(DOMAIN_EVENTS.DECISION_CREATED, {
    organizationId: req.user.organizationId,
    decisionId: decision._id,
    decisionCode: decision.decisionCode,
    title: decision.title,
    ownerId: decision.ownerId,
    meetingId,
    actorId: req.user._id,
  });

  res.status(201).json({ success: true, decision });
});

exports.generateTasksFromDecision = asyncHandler(async (req, res) => {
  const decision = await Decision.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!decision) throw new AppError('Decision not found', 404);
  if (decision.isInformationalOnly) {
    throw new AppError('Informational decisions cannot generate action tasks', 400);
  }

  const { tasks = [] } = req.body;
  if (!Array.isArray(tasks) || tasks.length === 0) {
    throw new AppError('Provide at least one task definition in tasks[]', 400);
  }

  const sourceMeeting = await Meeting.findById(decision.meetingId).select('taskReviewPolicy defaultReviewerId ownerId').lean();
  let taskCount = await Task.countDocuments({ organizationId: req.user.organizationId });
  const createdTasks = [];

  for (const item of tasks) {
    taskCount += 1;
    const taskCode = `ACT-${String(taskCount).padStart(4, '0')}`;
    let resolvedDeptId = item.departmentId || decision.departmentId || null;
    if (!resolvedDeptId && item.primaryOwnerId) {
      const ownerDoc = await User.findById(item.primaryOwnerId).select('departmentId').lean();
      resolvedDeptId = ownerDoc?.departmentId || null;
    }
    const resolvedPolicy = item.reviewPolicy || sourceMeeting?.taskReviewPolicy || 'MEETING_OWNER';
    const resolvedReviewerId =
      item.reviewerId ||
      (resolvedPolicy === 'ASSIGN_REVIEWER' && sourceMeeting?.defaultReviewerId
        ? sourceMeeting.defaultReviewerId
        : sourceMeeting?.ownerId || req.user._id);

    const created = await Task.create({
      organizationId: req.user.organizationId,
      taskCode,
      title: item.title,
      description: item.description || decision.description || '',
      sourceType: 'MEETING_DECISION',
      sourceMeetingId: decision.meetingId,
      sourceDecisionId: decision._id,
      primaryOwnerId: item.primaryOwnerId,
      originalOwnerId: item.primaryOwnerId,
      departmentId: resolvedDeptId,
      reviewerId: resolvedReviewerId,
      reviewPolicy: resolvedPolicy,
      startDate: item.startDate ? new Date(item.startDate) : new Date(),
      deadline: new Date(item.deadline),
      pdcaStage: item.pdcaStage || decision.pdcaStage || 'DO',
      eisenhowerQuadrant: item.eisenhowerQuadrant || 'Q2',
      taskCategory: item.taskCategory || 'OPERATIONAL',
      expectedOutcome: item.expectedOutcome || '',
      completionCriteria: item.completionCriteria || '',
      requireProof: Boolean(item.requireProof),
      createdBy: req.user._id,
    });

    if (Array.isArray(item.collaboratorIds) && item.collaboratorIds.length > 0) {
      await TaskCollaborator.insertMany(
        item.collaboratorIds.map((uid) => ({
          organizationId: req.user.organizationId,
          taskId: created._id,
          userId: uid,
        }))
      );
    }

    eventBus.emit(DOMAIN_EVENTS.TASK_ASSIGNED, {
      organizationId: req.user.organizationId,
      taskId: created._id,
      taskCode: created.taskCode,
      title: created.title,
      primaryOwnerId: created.primaryOwnerId,
      collaboratorIds: item.collaboratorIds || [],
      actorId: req.user._id,
    });

    createdTasks.push(created);
  }

  decision.status = 'ACTIONED';
  await decision.save();

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'DECISION_ACTION_PLANS_GENERATED',
    entityType: 'Decision',
    entityId: decision._id,
    newValue: { generatedTaskIds: createdTasks.map((t) => t._id) },
  });

  res.status(201).json({ success: true, tasks: createdTasks });
});
