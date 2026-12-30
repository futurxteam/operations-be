const Minute = require('../models/Minute');
const MinuteVersion = require('../models/MinuteVersion');
const Agenda = require('../models/Agenda');
const MeetingParticipant = require('../models/MeetingParticipant');
const { asyncHandler, AppError } = require('../utils/httpUtils');
const { isOrgAdminRequest, isUserAdmin } = require('../utils/accessHelpers');
const { recordAudit } = require('../services/auditService');
const { eventBus, DOMAIN_EVENTS } = require('../utils/eventBus');

exports.listMinutes = asyncHandler(async (req, res) => {
  const filter = { organizationId: req.user.organizationId };
  if (req.query.meetingId) filter.meetingId = req.query.meetingId;
  if (req.query.agendaId) filter.agendaId = req.query.agendaId;
  if (req.query.approvalStatus) filter.approvalStatus = req.query.approvalStatus;

  const minutes = await Minute.find(filter)
    .populate('agendaId', 'title order pdcaStage')
    .populate('createdBy', 'name email')
    .populate('approvedBy', 'name email')
    .sort({ createdAt: 1 });

  res.json({ success: true, minutes });
});

exports.getMinuteVersions = asyncHandler(async (req, res) => {
  const versions = await MinuteVersion.find({
    minuteId: req.params.id,
    organizationId: req.user.organizationId,
  })
    .populate('editedBy', 'name email')
    .sort({ versionNumber: -1 });
  res.json({ success: true, versions });
});

exports.createMinute = asyncHandler(async (req, res) => {
  const { meetingId, agendaId, discussionSummary, issues, observations, followUpRequired, followUpNotes } = req.body;
  if (!meetingId || !agendaId || !discussionSummary) {
    throw new AppError('meetingId, agendaId, and discussionSummary are required', 400);
  }

  const minute = await Minute.create({
    organizationId: req.user.organizationId,
    meetingId,
    agendaId,
    discussionSummary,
    issues: issues || [],
    observations: observations || [],
    followUpRequired: Boolean(followUpRequired),
    followUpNotes: followUpNotes || '',
    createdBy: req.user._id,
  });

  await Agenda.findByIdAndUpdate(agendaId, { status: 'DISCUSSED' });

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'MINUTE_CREATED',
    entityType: 'Minute',
    entityId: minute._id,
    newValue: { meetingId, agendaId },
  });

  res.status(201).json({ success: true, minute });
});

exports.updateMinute = asyncHandler(async (req, res) => {
  const minute = await Minute.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!minute) throw new AppError('Minute not found', 404);

  if (!isOrgAdminRequest(req) && (await isUserAdmin(minute.createdBy))) {
    throw new AppError('Forbidden: Department Heads cannot edit minutes created by an Admin', 403);
  }

  if (minute.approvalStatus === 'APPROVED' || minute.approvalStatus === 'REJECTED') {
    await MinuteVersion.create({
      organizationId: req.user.organizationId,
      minuteId: minute._id,
      versionNumber: minute.currentVersion,
      discussionSummary: minute.discussionSummary,
      issues: minute.issues,
      observations: minute.observations,
      followUpRequired: minute.followUpRequired,
      followUpNotes: minute.followUpNotes,
      editedBy: req.user._id,
      changeReason: req.body.changeReason || 'Updated after review/approval',
    });
    minute.currentVersion += 1;
    if (minute.approvalStatus === 'APPROVED') {
      minute.approvalStatus = 'DRAFT';
      minute.approvedBy = null;
      minute.approvedAt = null;
    }
  }

  const { discussionSummary, issues, observations, followUpRequired, followUpNotes } = req.body;
  if (discussionSummary !== undefined) minute.discussionSummary = discussionSummary;
  if (issues !== undefined) minute.issues = issues;
  if (observations !== undefined) minute.observations = observations;
  if (followUpRequired !== undefined) minute.followUpRequired = followUpRequired;
  if (followUpNotes !== undefined) minute.followUpNotes = followUpNotes;

  await minute.save();

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'MINUTE_UPDATED',
    entityType: 'Minute',
    entityId: minute._id,
    newValue: { currentVersion: minute.currentVersion },
  });

  res.json({ success: true, minute });
});

exports.submitMinute = asyncHandler(async (req, res) => {
  const minute = await Minute.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!minute) throw new AppError('Minute not found', 404);
  minute.approvalStatus = 'SUBMITTED';
  await minute.save();

  eventBus.emit(DOMAIN_EVENTS.MINUTES_SUBMITTED, {
    organizationId: req.user.organizationId,
    minuteId: minute._id,
    meetingId: minute.meetingId,
    actorId: req.user._id,
  });

  res.json({ success: true, minute });
});

exports.approveMinute = asyncHandler(async (req, res) => {
  const minute = await Minute.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!minute) throw new AppError('Minute not found', 404);

  minute.approvalStatus = 'APPROVED';
  minute.approvedBy = req.user._id;
  minute.approvedAt = new Date();
  minute.rejectionReason = '';
  await minute.save();

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'MINUTE_APPROVED',
    entityType: 'Minute',
    entityId: minute._id,
    newValue: { approvedAt: minute.approvedAt },
  });

  const participantIds = await MeetingParticipant.distinct('userId', { meetingId: minute.meetingId });
  eventBus.emit(DOMAIN_EVENTS.MINUTES_APPROVED, {
    organizationId: req.user.organizationId,
    minuteId: minute._id,
    meetingId: minute.meetingId,
    participantIds: participantIds.map(String),
    actorId: req.user._id,
  });

  res.json({ success: true, minute });
});

exports.rejectMinute = asyncHandler(async (req, res) => {
  const minute = await Minute.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!minute) throw new AppError('Minute not found', 404);

  minute.approvalStatus = 'REJECTED';
  minute.rejectionReason = req.body.reason || 'Returned for modification';
  await minute.save();

  eventBus.emit(DOMAIN_EVENTS.MINUTES_REJECTED, {
    organizationId: req.user.organizationId,
    minuteId: minute._id,
    meetingId: minute.meetingId,
    createdBy: minute.createdBy,
    reason: minute.rejectionReason,
    actorId: req.user._id,
  });

  res.json({ success: true, minute });
});
