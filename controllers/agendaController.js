const Agenda = require('../models/Agenda');
const Meeting = require('../models/Meeting');
const MeetingParticipant = require('../models/MeetingParticipant');
const User = require('../models/User');
const env = require('../config/environment');
const { asyncHandler, AppError } = require('../utils/httpUtils');
const { isOrgAdminRequest, isUserAdmin } = require('../utils/accessHelpers');
const { recordAudit } = require('../services/auditService');
const { eventBus, DOMAIN_EVENTS } = require('../utils/eventBus');

function getPrimaryClientBase() {
  const raw = env.clientUrl || 'https://operations.futureaceacademy.com';
  return raw.split(',')[0].trim().replace(/\/+$/, '');
}

exports.listAgendas = asyncHandler(async (req, res) => {
  const filter = { organizationId: req.user.organizationId };
  if (req.query.meetingId) filter.meetingId = req.query.meetingId;
  if (req.query.status) filter.status = req.query.status;
  if (req.query.suggestionStatus) filter.suggestionStatus = req.query.suggestionStatus;

  const agendas = await Agenda.find(filter)
    .populate('responsibleUserId', 'name email')
    .populate('suggestedBy', 'name email')
    .populate('reviewedBy', 'name email')
    .populate('departmentId', 'name code')
    .sort({ order: 1, createdAt: 1 });

  res.json({ success: true, agendas });
});

exports.createAgenda = asyncHandler(async (req, res) => {
  const { meetingId, title, description, responsibleUserId, departmentId, expectedOutcome, priority, pdcaStage } = req.body;
  if (!meetingId || !title) throw new AppError('meetingId and title are required', 400);

  const meeting = await Meeting.findOne({ _id: meetingId, organizationId: req.user.organizationId });
  if (!meeting) throw new AppError('Meeting not found', 404);

  const count = await Agenda.countDocuments({ meetingId });
  const agenda = await Agenda.create({
    organizationId: req.user.organizationId,
    meetingId,
    title,
    description: description || '',
    responsibleUserId: responsibleUserId || null,
    departmentId: departmentId || null,
    expectedOutcome: expectedOutcome || '',
    priority: priority || 'MEDIUM',
    pdcaStage: pdcaStage || 'CHECK',
    order: count + 1,
    suggestionStatus: 'APPROVED',
    createdBy: req.user._id,
  });

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'AGENDA_CREATED',
    entityType: 'Agenda',
    entityId: agenda._id,
    newValue: { meetingId, title },
  });

  res.status(201).json({ success: true, agenda });
});

exports.suggestAgenda = asyncHandler(async (req, res) => {
  const { meetingId, title, description, expectedOutcome, priority, pdcaStage } = req.body;
  if (!meetingId || !title) throw new AppError('meetingId and title are required', 400);

  const meeting = await Meeting.findOne({ _id: meetingId, organizationId: req.user.organizationId });
  if (!meeting) throw new AppError('Meeting not found', 404);

  if (meeting.meetingLevel === 'DIRECTORS_MEETING' && req.userScope !== 'ORG' && !req.userPermissions.has('*')) {
    const isPart = await MeetingParticipant.exists({ meetingId: meeting._id, userId: req.user._id });
    if (!isPart) throw new AppError('You are not authorized to suggest agendas for this Directors Meeting', 403);
  }

  const count = await Agenda.countDocuments({ meetingId });
  const agenda = await Agenda.create({
    organizationId: req.user.organizationId,
    meetingId,
    title: title.trim(),
    description: description || '',
    expectedOutcome: expectedOutcome || '',
    priority: priority || 'MEDIUM',
    pdcaStage: pdcaStage || 'CHECK',
    order: count + 1,
    suggestionStatus: 'SUGGESTED',
    suggestedBy: req.user._id,
    aiSuggested: false,
  });

  const admins = await User.find({
    organizationId: req.user.organizationId,
    isSystemAdmin: true,
    status: 'ACTIVE',
  })
    .select('_id')
    .lean();
  const recipientIds = [...new Set([String(meeting.ownerId), ...admins.map((a) => String(a._id))])];

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'AGENDA_SUGGESTED',
    entityType: 'Agenda',
    entityId: agenda._id,
    newValue: { meetingId, title: agenda.title, suggestedBy: req.user.name },
  });

  eventBus.emit(DOMAIN_EVENTS.AGENDA_SUGGESTED, {
    organizationId: req.user.organizationId,
    meetingId: meeting._id,
    meetingCode: meeting.meetingCode,
    meetingTitle: meeting.title,
    agendaId: agenda._id,
    agendaTitle: agenda.title,
    suggestedByName: req.user.name,
    recipientIds,
    reviewUrl: `${getPrimaryClientBase()}/meetings/${meeting._id}?tab=agendas`,
  });

  const populated = await Agenda.findById(agenda._id).populate('suggestedBy', 'name email');
  res.status(201).json({ success: true, agenda: populated });
});

exports.approveSuggestion = asyncHandler(async (req, res) => {
  const agenda = await Agenda.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!agenda) throw new AppError('Agenda item not found', 404);

  if (!isOrgAdminRequest(req)) {
    const creatorId = agenda.createdBy || (await Meeting.findById(agenda.meetingId).select('ownerId').lean())?.ownerId;
    if (await isUserAdmin(creatorId)) {
      throw new AppError('Forbidden: Department Heads cannot edit agendas created by an Admin', 403);
    }
  }

  agenda.suggestionStatus = 'APPROVED';
  agenda.reviewedBy = req.user._id;
  agenda.rejectionReason = '';
  await agenda.save();

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'AGENDA_SUGGESTION_APPROVED',
    entityType: 'Agenda',
    entityId: agenda._id,
  });

  res.json({ success: true, agenda });
});

exports.rejectSuggestion = asyncHandler(async (req, res) => {
  const agenda = await Agenda.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!agenda) throw new AppError('Agenda item not found', 404);

  if (!isOrgAdminRequest(req)) {
    const creatorId = agenda.createdBy || (await Meeting.findById(agenda.meetingId).select('ownerId').lean())?.ownerId;
    if (await isUserAdmin(creatorId)) {
      throw new AppError('Forbidden: Department Heads cannot edit agendas created by an Admin', 403);
    }
  }

  agenda.suggestionStatus = 'REJECTED';
  agenda.reviewedBy = req.user._id;
  agenda.rejectionReason = req.body.reason || 'Not included in this meeting';
  await agenda.save();

  res.json({ success: true, agenda });
});

exports.updateAgenda = asyncHandler(async (req, res) => {
  const agenda = await Agenda.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!agenda) throw new AppError('Agenda item not found', 404);

  if (!isOrgAdminRequest(req)) {
    const creatorId = agenda.createdBy || (await Meeting.findById(agenda.meetingId).select('ownerId').lean())?.ownerId;
    if (await isUserAdmin(creatorId)) {
      throw new AppError('Forbidden: Department Heads cannot edit agendas created by an Admin', 403);
    }
  }
  const oldValue = agenda.toObject();

  const fields = ['title', 'description', 'responsibleUserId', 'departmentId', 'expectedOutcome', 'priority', 'order', 'pdcaStage', 'status', 'suggestionStatus'];
  for (const f of fields) {
    if (req.body[f] !== undefined) agenda[f] = req.body[f];
  }
  await agenda.save();

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'AGENDA_UPDATED',
    entityType: 'Agenda',
    entityId: agenda._id,
    oldValue,
    newValue: agenda.toObject(),
  });

  res.json({ success: true, agenda });
});

exports.deleteAgenda = asyncHandler(async (req, res) => {
  const agenda = await Agenda.findOneAndDelete({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!agenda) throw new AppError('Agenda item not found', 404);

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'AGENDA_DELETED',
    entityType: 'Agenda',
    entityId: agenda._id,
    oldValue: { title: agenda.title, meetingId: agenda.meetingId },
  });

  res.json({ success: true, message: 'Agenda item removed' });
});

exports.carryForwardAgendas = asyncHandler(async (req, res) => {
  const { targetMeetingId, sourceAgendaIds = [] } = req.body;
  if (!targetMeetingId || !sourceAgendaIds.length) {
    throw new AppError('targetMeetingId and sourceAgendaIds are required', 400);
  }

  const targetMeeting = await Meeting.findOne({ _id: targetMeetingId, organizationId: req.user.organizationId });
  if (!targetMeeting) throw new AppError('Target meeting not found', 404);

  let order = await Agenda.countDocuments({ meetingId: targetMeetingId });
  const created = [];

  for (const srcId of sourceAgendaIds) {
    const src = await Agenda.findOne({ _id: srcId, organizationId: req.user.organizationId });
    if (!src) continue;
    order += 1;
    const item = await Agenda.create({
      organizationId: req.user.organizationId,
      meetingId: targetMeetingId,
      title: src.title,
      description: src.description,
      responsibleUserId: src.responsibleUserId,
      departmentId: src.departmentId,
      carriedFromAgendaId: src._id,
      carriedFromMeetingId: src.meetingId,
      expectedOutcome: src.expectedOutcome,
      priority: src.priority,
      pdcaStage: src.pdcaStage,
      order,
      status: 'PENDING',
      suggestionStatus: 'APPROVED',
    });
    src.status = 'CARRIED_FORWARD';
    await src.save();
    created.push(item);
  }

  res.status(201).json({ success: true, agendas: created });
});
