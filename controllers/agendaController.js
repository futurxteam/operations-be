const Agenda = require('../models/Agenda');
const Meeting = require('../models/Meeting');
const { asyncHandler, AppError } = require('../utils/httpUtils');
const { recordAudit } = require('../services/auditService');

exports.listAgendas = asyncHandler(async (req, res) => {
  const filter = { organizationId: req.user.organizationId };
  if (req.query.meetingId) filter.meetingId = req.query.meetingId;
  if (req.query.status) filter.status = req.query.status;

  const agendas = await Agenda.find(filter)
    .populate('responsibleUserId', 'name email')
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

exports.updateAgenda = asyncHandler(async (req, res) => {
  const agenda = await Agenda.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!agenda) throw new AppError('Agenda item not found', 404);
  const oldValue = agenda.toObject();

  const fields = ['title', 'description', 'responsibleUserId', 'departmentId', 'expectedOutcome', 'priority', 'order', 'pdcaStage', 'status'];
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
    });
    src.status = 'CARRIED_FORWARD';
    await src.save();
    created.push(item);
  }

  res.status(201).json({ success: true, agendas: created });
});
