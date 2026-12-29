const Meeting = require('../models/Meeting');
const RecurrenceConfig = require('../models/RecurrenceConfig');
const MeetingParticipant = require('../models/MeetingParticipant');
const Agenda = require('../models/Agenda');
const { asyncHandler, AppError, parsePagination, buildPageMeta } = require('../utils/httpUtils');
const { recordAudit } = require('../services/auditService');
const { eventBus, DOMAIN_EVENTS } = require('../utils/eventBus');

function computeNextDate(date, frequency = 'WEEKLY', interval = 1) {
  const next = new Date(date);
  if (frequency === 'DAILY') next.setDate(next.getDate() + interval);
  else if (frequency === 'WEEKLY') next.setDate(next.getDate() + 7 * interval);
  else if (frequency === 'BIWEEKLY') next.setDate(next.getDate() + 14 * interval);
  else if (frequency === 'MONTHLY') next.setMonth(next.getMonth() + interval);
  return next;
}

exports.listMeetings = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const filter = { organizationId: req.user.organizationId };

  if (req.query.status) filter.status = req.query.status;
  if (req.query.meetingType) filter.meetingType = req.query.meetingType;
  if (req.query.departmentId) filter.departmentIds = req.query.departmentId;
  if (req.query.from || req.query.to) {
    filter.date = {};
    if (req.query.from) filter.date.$gte = new Date(req.query.from);
    if (req.query.to) filter.date.$lte = new Date(req.query.to);
  }

  if (req.userScope !== 'ORG' && !req.userPermissions.has('*')) {
    const participantMeetingIds = await MeetingParticipant.distinct('meetingId', { userId: req.user._id });
    const deptId = req.user.departmentId?._id || req.user.departmentId;
    filter.$or = [
      { ownerId: req.user._id },
      { _id: { $in: participantMeetingIds } },
      ...(deptId ? [{ departmentIds: deptId }] : []),
    ];
  }

  const [meetings, total] = await Promise.all([
    Meeting.find(filter)
      .populate('ownerId', 'name email designation')
      .populate('departmentIds', 'name code')
      .sort({ date: -1 })
      .skip(skip)
      .limit(limit),
    Meeting.countDocuments(filter),
  ]);

  res.json({ success: true, meetings, ...buildPageMeta(total, page, limit) });
});

exports.getMeetingById = asyncHandler(async (req, res) => {
  const meeting = await Meeting.findOne({ _id: req.params.id, organizationId: req.user.organizationId })
    .populate('ownerId', 'name email designation')
    .populate('departmentIds', 'name code')
    .populate('recurrenceConfigId');

  if (!meeting) throw new AppError('Meeting not found', 404);

  const [participants, agendas] = await Promise.all([
    MeetingParticipant.find({ meetingId: meeting._id }).populate('userId', 'name email designation employeeId departmentId'),
    Agenda.find({ meetingId: meeting._id })
      .populate('responsibleUserId', 'name email')
      .populate('departmentId', 'name code')
      .sort({ order: 1 }),
  ]);

  res.json({ success: true, meeting, participants, agendas });
});

exports.createMeeting = asyncHandler(async (req, res) => {
  const {
    title, description, meetingType, date, startTime, endTime, durationMinutes,
    isRecurring, recurrence, departmentIds, participantIds, associatedObjectives, meetingProvider,
  } = req.body;

  if (!title || !date) throw new AppError('Meeting title and date are required', 400);

  let recurrenceConfigId = null;
  if (isRecurring && recurrence) {
    const rec = await RecurrenceConfig.create({
      organizationId: req.user.organizationId,
      frequency: recurrence.frequency || 'WEEKLY',
      interval: recurrence.interval || 1,
      dayOfWeek: recurrence.dayOfWeek ?? new Date(date).getDay(),
      startDate: new Date(date),
      endDate: recurrence.endDate ? new Date(recurrence.endDate) : null,
      lastGeneratedAt: new Date(date),
      nextOccurrenceDate: computeNextDate(date, recurrence.frequency || 'WEEKLY', recurrence.interval || 1),
    });
    recurrenceConfigId = rec._id;
  }

  const count = await Meeting.countDocuments({ organizationId: req.user.organizationId });
  const meetingCode = `MTG-${String(count + 1).padStart(4, '0')}`;

  const meeting = await Meeting.create({
    organizationId: req.user.organizationId,
    meetingCode,
    title,
    description: description || '',
    meetingType: meetingType || 'WEEKLY_PDCA',
    date: new Date(date),
    startTime: startTime || '10:00',
    endTime: endTime || '11:30',
    durationMinutes: durationMinutes || 90,
    isRecurring: Boolean(isRecurring),
    recurrenceConfigId,
    ownerId: req.user._id,
    departmentIds: departmentIds || [],
    associatedObjectives: associatedObjectives || [],
    meetingProvider: meetingProvider || 'INTERNAL',
  });

  const uniqueParticipants = new Set([String(req.user._id), ...(participantIds || []).map(String)]);
  await MeetingParticipant.insertMany(
    Array.from(uniqueParticipants).map((uid) => ({
      organizationId: req.user.organizationId,
      meetingId: meeting._id,
      userId: uid,
      role: uid === String(req.user._id) ? 'OWNER' : 'PARTICIPANT',
    }))
  );

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'MEETING_CREATED',
    entityType: 'Meeting',
    entityId: meeting._id,
    newValue: { meetingCode: meeting.meetingCode, title: meeting.title, date: meeting.date },
  });

  eventBus.emit(DOMAIN_EVENTS.MEETING_SCHEDULED, {
    organizationId: req.user.organizationId,
    meetingId: meeting._id,
    title: meeting.title,
    date: meeting.date,
    participantIds: Array.from(uniqueParticipants),
    actorId: req.user._id,
  });

  res.status(201).json({ success: true, meeting });
});

exports.updateMeeting = asyncHandler(async (req, res) => {
  const meeting = await Meeting.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!meeting) throw new AppError('Meeting not found', 404);
  const oldValue = meeting.toObject();

  const updatable = [
    'title', 'description', 'meetingType', 'date', 'startTime', 'endTime', 'durationMinutes',
    'departmentIds', 'associatedObjectives', 'status', 'meetingProvider', 'externalMeetingId', 'meetingJoinUrl', 'recordingUrl',
  ];
  for (const field of updatable) {
    if (req.body[field] !== undefined) meeting[field] = req.body[field];
  }
  await meeting.save();

  if (Array.isArray(req.body.participantIds)) {
    const ownerIdStr = String(meeting.ownerId);
    const desiredIds = new Set([ownerIdStr, ...req.body.participantIds.map(String)]);
    await MeetingParticipant.deleteMany({
      meetingId: meeting._id,
      userId: { $nin: Array.from(desiredIds) },
      role: { $ne: 'OWNER' },
    });
    for (const uid of desiredIds) {
      await MeetingParticipant.updateOne(
        { meetingId: meeting._id, userId: uid },
        {
          $setOnInsert: {
            organizationId: req.user.organizationId,
            meetingId: meeting._id,
            userId: uid,
            role: uid === ownerIdStr ? 'OWNER' : 'PARTICIPANT',
          },
        },
        { upsert: true }
      );
    }
  }

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'MEETING_UPDATED',
    entityType: 'Meeting',
    entityId: meeting._id,
    oldValue,
    newValue: meeting.toObject(),
  });

  const participants = await MeetingParticipant.distinct('userId', { meetingId: meeting._id });
  eventBus.emit(DOMAIN_EVENTS.MEETING_UPDATED, {
    organizationId: req.user.organizationId,
    meetingId: meeting._id,
    title: meeting.title,
    participantIds: participants.map(String),
    actorId: req.user._id,
  });

  res.json({ success: true, meeting });
});

exports.addParticipants = asyncHandler(async (req, res) => {
  const { userIds = [], role = 'PARTICIPANT' } = req.body;
  const meeting = await Meeting.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!meeting) throw new AppError('Meeting not found', 404);

  for (const userId of userIds) {
    await MeetingParticipant.updateOne(
      { meetingId: meeting._id, userId },
      { $setOnInsert: { organizationId: req.user.organizationId, meetingId: meeting._id, userId, role } },
      { upsert: true }
    );
  }

  const participants = await MeetingParticipant.find({ meetingId: meeting._id })
    .populate('userId', 'name email designation employeeId');
  res.json({ success: true, participants });
});

exports.updateAttendance = asyncHandler(async (req, res) => {
  const { records = [] } = req.body;
  for (const rec of records) {
    await MeetingParticipant.updateOne(
      { meetingId: req.params.id, userId: rec.userId },
      { $set: { attendanceStatus: rec.attendanceStatus } }
    );
  }
  const participants = await MeetingParticipant.find({ meetingId: req.params.id })
    .populate('userId', 'name email designation employeeId');
  res.json({ success: true, participants });
});
