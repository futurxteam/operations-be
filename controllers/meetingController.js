const Meeting = require('../models/Meeting');
const RecurrenceConfig = require('../models/RecurrenceConfig');
const MeetingParticipant = require('../models/MeetingParticipant');
const Agenda = require('../models/Agenda');
const Minute = require('../models/Minute');
const Decision = require('../models/Decision');
const Task = require('../models/Task');
const Department = require('../models/Department');
const User = require('../models/User');
const env = require('../config/environment');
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

function getPrimaryClientBase() {
  const raw = env.clientUrl || 'https://operations.futureaceacademy.com';
  return raw.split(',')[0].trim().replace(/\/+$/, '');
}

exports.listMeetings = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const filter = { organizationId: req.user.organizationId };

  if (req.query.status) filter.status = req.query.status;
  if (req.query.meetingType) filter.meetingType = req.query.meetingType;
  if (req.query.meetingLevel) filter.meetingLevel = req.query.meetingLevel;
  if (req.query.departmentId) filter.departmentIds = req.query.departmentId;
  if (req.query.from || req.query.to) {
    filter.date = {};
    if (req.query.from) filter.date.$gte = new Date(req.query.from);
    if (req.query.to) filter.date.$lte = new Date(req.query.to);
  }

  if (req.userScope !== 'ORG' && !req.userPermissions.has('*')) {
    const participantMeetingIds = await MeetingParticipant.distinct('meetingId', { userId: req.user._id });
    filter.$or = [
      { ownerId: req.user._id },
      { _id: { $in: participantMeetingIds } },
      { meetingLevel: 'ORG_WIDE' },
      ...(req.userScope === 'DEPARTMENT' && req.userDepartmentIds?.length
        ? [{ departmentIds: { $in: req.userDepartmentIds }, meetingLevel: { $ne: 'DIRECTORS_MEETING' } }]
        : []),
    ];
  }

  const [meetings, total] = await Promise.all([
    Meeting.find(filter)
      .populate('ownerId', 'name email designation')
      .populate('defaultReviewerId', 'name email')
      .populate('departmentIds', 'name code')
      .populate('followUpFromMeetingId', 'meetingCode title')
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
    .populate('defaultReviewerId', 'name email designation')
    .populate('departmentIds', 'name code')
    .populate('recurrenceConfigId')
    .populate('followUpFromMeetingId', 'meetingCode title date');

  if (!meeting) throw new AppError('Meeting not found', 404);

  if (meeting.meetingLevel === 'DIRECTORS_MEETING' && req.userScope !== 'ORG' && !req.userPermissions.has('*')) {
    const isParticipant = await MeetingParticipant.exists({ meetingId: meeting._id, userId: req.user._id });
    if (!isParticipant && String(meeting.ownerId?._id || meeting.ownerId) !== String(req.user._id)) {
      throw new AppError('Forbidden: Directors Meeting details are restricted to Admins and invited participants', 403);
    }
  }

  const [participants, agendas, followUpTasks] = await Promise.all([
    MeetingParticipant.find({ meetingId: meeting._id }).populate('userId', 'name email designation employeeId departmentId'),
    Agenda.find({ meetingId: meeting._id })
      .populate('responsibleUserId', 'name email')
      .populate('suggestedBy', 'name email')
      .populate('reviewedBy', 'name email')
      .populate('departmentId', 'name code')
      .sort({ order: 1, createdAt: 1 }),
    Task.find({
      organizationId: req.user.organizationId,
      $or: [{ sourceMeetingId: meeting._id }, { followUpMeetingIds: meeting._id }],
    })
      .populate('primaryOwnerId', 'name email designation')
      .populate('departmentId', 'name code')
      .sort({ deadline: 1 }),
  ]);

  res.json({ success: true, meeting, participants, agendas, followUpTasks });
});

exports.createMeeting = asyncHandler(async (req, res) => {
  const {
    title, description, meetingType, meetingLevel, taskReviewPolicy, defaultReviewerId,
    date, startTime, endTime, durationMinutes, isRecurring, recurrence,
    departmentIds, participantIds, associatedObjectives, meetingProvider, useVideoConference, initialAgendas,
    sendEmailOnCreate = true,
  } = req.body;

  if (!title || !date) throw new AppError('Meeting title and date are required', 400);

  const resolvedLevel = meetingLevel || 'DEPARTMENT_LEVEL';
  if (resolvedLevel === 'DIRECTORS_MEETING' && req.userScope !== 'ORG' && !req.userPermissions.has('*')) {
    throw new AppError('Only Admins can create a Directors Meeting', 403);
  }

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
  const enablePeerVideo = Boolean(useVideoConference) || meetingProvider === 'PEERJS';
  const resolvedProvider = enablePeerVideo ? 'PEERJS' : (meetingProvider || 'INTERNAL');

  const meeting = await Meeting.create({
    organizationId: req.user.organizationId,
    meetingCode,
    title,
    description: description || '',
    meetingType: meetingType || 'WEEKLY_PDCA',
    meetingLevel: resolvedLevel,
    taskReviewPolicy: taskReviewPolicy || 'MEETING_OWNER',
    defaultReviewerId: taskReviewPolicy === 'ASSIGN_REVIEWER' && defaultReviewerId ? defaultReviewerId : null,
    date: new Date(date),
    startTime: startTime || '10:00',
    endTime: endTime || '11:30',
    durationMinutes: durationMinutes || 90,
    isRecurring: Boolean(isRecurring),
    recurrenceConfigId,
    ownerId: req.user._id,
    departmentIds: departmentIds || [],
    associatedObjectives: associatedObjectives || [],
    meetingProvider: resolvedProvider,
  });

  if (resolvedProvider === 'PEERJS') {
    meeting.externalMeetingId = `futurx-${meetingCode.toLowerCase()}-${String(meeting._id).slice(-6)}`;
    meeting.meetingJoinUrl = `${getPrimaryClientBase()}/meetings/${meeting._id}?video=1`;
    await meeting.save();
  }

  const uniqueParticipants = new Set([String(req.user._id), ...(participantIds || []).map(String)]);
  await MeetingParticipant.insertMany(
    Array.from(uniqueParticipants).map((uid) => ({
      organizationId: req.user.organizationId,
      meetingId: meeting._id,
      userId: uid,
      role: uid === String(req.user._id) ? 'OWNER' : 'PARTICIPANT',
    }))
  );

  // Optional initial agendas provided at creation time
  const createdAgendas = [];
  if (Array.isArray(initialAgendas) && initialAgendas.length > 0) {
    let order = 0;
    for (const a of initialAgendas) {
      if (!a?.title?.trim()) continue;
      order += 1;
      const ag = await Agenda.create({
        organizationId: req.user.organizationId,
        meetingId: meeting._id,
        title: a.title.trim(),
        description: a.description || '',
        pdcaStage: a.pdcaStage || 'CHECK',
        priority: a.priority || 'MEDIUM',
        expectedOutcome: a.expectedOutcome || '',
        order,
        suggestionStatus: 'APPROVED',
      });
      createdAgendas.push(ag);
    }
  }

  // Determine notification & email recipients:
  // Selected participants + Dept Heads of selected departments + (if non-ORG creator) Org Admins
  const notifyIds = new Set(uniqueParticipants);
  if (Array.isArray(departmentIds) && departmentIds.length > 0) {
    const depts = await Department.find({ _id: { $in: departmentIds } }).select('headUserId').lean();
    for (const d of depts) {
      if (d.headUserId) notifyIds.add(String(d.headUserId));
    }
  }
  if (req.userScope !== 'ORG') {
    const admins = await User.find({
      organizationId: req.user.organizationId,
      isSystemAdmin: true,
      status: 'ACTIVE',
    })
      .select('_id')
      .lean();
    for (const a of admins) notifyIds.add(String(a._id));
  }

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'MEETING_CREATED',
    entityType: 'Meeting',
    entityId: meeting._id,
    newValue: { meetingCode: meeting.meetingCode, title: meeting.title, date: meeting.date, meetingLevel: resolvedLevel },
  });

  const suggestUrl = `${getPrimaryClientBase()}/meetings/${meeting._id}?tab=agendas&suggest=1`;
  eventBus.emit(DOMAIN_EVENTS.MEETING_SCHEDULED, {
    organizationId: req.user.organizationId,
    meetingId: meeting._id,
    meetingCode: meeting.meetingCode,
    title: meeting.title,
    meetingLevel: resolvedLevel,
    date: meeting.date,
    startTime: meeting.startTime,
    endTime: meeting.endTime,
    agendas: createdAgendas.map((a) => ({ order: a.order, title: a.title, pdcaStage: a.pdcaStage, priority: a.priority })),
    suggestUrl,
    participantIds: Array.from(notifyIds),
    actorId: req.user._id,
    skipEmail: sendEmailOnCreate === false,
  });

  res.status(201).json({ success: true, meeting, agendas: createdAgendas });
});

exports.updateMeeting = asyncHandler(async (req, res) => {
  const meeting = await Meeting.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!meeting) throw new AppError('Meeting not found', 404);
  const oldValue = meeting.toObject();

  const updatable = [
    'title', 'description', 'meetingType', 'meetingLevel', 'taskReviewPolicy', 'defaultReviewerId',
    'date', 'startTime', 'endTime', 'durationMinutes',
    'departmentIds', 'associatedObjectives', 'status', 'meetingProvider', 'externalMeetingId', 'meetingJoinUrl', 'recordingUrl',
  ];
  for (const field of updatable) {
    if (req.body[field] !== undefined) meeting[field] = req.body[field];
  }
  if (req.body.useVideoConference === true) {
    meeting.meetingProvider = 'PEERJS';
    if (!meeting.externalMeetingId) {
      meeting.externalMeetingId = `futurx-${String(meeting.meetingCode || 'mtg').toLowerCase()}-${String(meeting._id).slice(-6)}`;
    }
    meeting.meetingJoinUrl = `${getPrimaryClientBase()}/meetings/${meeting._id}?video=1`;
  } else if (req.body.useVideoConference === false && meeting.meetingProvider === 'PEERJS') {
    meeting.meetingProvider = 'INTERNAL';
    meeting.meetingJoinUrl = null;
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

exports.createFollowUpMeeting = asyncHandler(async (req, res) => {
  const prevMeeting = await Meeting.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!prevMeeting) throw new AppError('Source meeting not found', 404);

  const { date, startTime, endTime, title, carryMode = 'ALL' } = req.body;
  if (!date) throw new AppError('Follow-up meeting date is required', 400);

  const count = await Meeting.countDocuments({ organizationId: req.user.organizationId });
  const meetingCode = `MTG-${String(count + 1).padStart(4, '0')}`;

  const followUpMeeting = await Meeting.create({
    organizationId: req.user.organizationId,
    meetingCode,
    title: (title && title.trim()) || `Follow-Up: ${prevMeeting.title}`,
    description: prevMeeting.description || '',
    meetingType: prevMeeting.meetingType,
    meetingLevel: prevMeeting.meetingLevel || 'DEPARTMENT_LEVEL',
    taskReviewPolicy: prevMeeting.taskReviewPolicy || 'MEETING_OWNER',
    defaultReviewerId: prevMeeting.defaultReviewerId || null,
    date: new Date(date),
    startTime: startTime || prevMeeting.startTime || '10:00',
    endTime: endTime || prevMeeting.endTime || '11:30',
    durationMinutes: prevMeeting.durationMinutes || 90,
    isRecurring: false,
    followUpFromMeetingId: prevMeeting._id,
    ownerId: req.user._id,
    departmentIds: prevMeeting.departmentIds || [],
    associatedObjectives: prevMeeting.associatedObjectives || [],
    meetingProvider: prevMeeting.meetingProvider || 'INTERNAL',
  });

  // Copy participants
  const prevParticipants = await MeetingParticipant.find({ meetingId: prevMeeting._id });
  const participantIds = new Set(prevParticipants.map((p) => String(p.userId)));
  participantIds.add(String(req.user._id));
  await MeetingParticipant.insertMany(
    Array.from(participantIds).map((uid) => ({
      organizationId: req.user.organizationId,
      meetingId: followUpMeeting._id,
      userId: uid,
      role: uid === String(req.user._id) ? 'OWNER' : 'PARTICIPANT',
    }))
  );

  // Copy agendas (all or unresolved) + their minutes + decisions
  const agendaFilter = { meetingId: prevMeeting._id, suggestionStatus: { $ne: 'REJECTED' } };
  if (carryMode === 'UNRESOLVED') {
    agendaFilter.status = { $ne: 'CLOSED' };
  }
  const prevAgendas = await Agenda.find(agendaFilter).sort({ order: 1, createdAt: 1 });
  const createdAgendas = [];
  let decCount = await Decision.countDocuments({ organizationId: req.user.organizationId });

  for (let i = 0; i < prevAgendas.length; i += 1) {
    const srcAgenda = prevAgendas[i];
    const newAgenda = await Agenda.create({
      organizationId: req.user.organizationId,
      meetingId: followUpMeeting._id,
      title: srcAgenda.title,
      description: srcAgenda.description,
      responsibleUserId: srcAgenda.responsibleUserId,
      departmentId: srcAgenda.departmentId,
      carriedFromAgendaId: srcAgenda._id,
      carriedFromMeetingId: prevMeeting._id,
      expectedOutcome: srcAgenda.expectedOutcome,
      priority: srcAgenda.priority,
      order: i + 1,
      pdcaStage: srcAgenda.pdcaStage,
      status: 'CARRIED_FORWARD',
      suggestionStatus: 'APPROVED',
    });
    createdAgendas.push(newAgenda);

    const prevMinutes = await Minute.find({ meetingId: prevMeeting._id, agendaId: srcAgenda._id });
    for (const srcMin of prevMinutes) {
      const newMin = await Minute.create({
        organizationId: req.user.organizationId,
        meetingId: followUpMeeting._id,
        agendaId: newAgenda._id,
        discussionSummary: srcMin.discussionSummary,
        issues: srcMin.issues || [],
        observations: srcMin.observations || [],
        performanceObservations: srcMin.performanceObservations || '',
        followUpRequired: true,
        createdBy: req.user._id,
        approvalStatus: 'DRAFT',
      });

      const prevDecisions = await Decision.find({ meetingId: prevMeeting._id, minuteId: srcMin._id });
      for (const srcDec of prevDecisions) {
        decCount += 1;
        await Decision.create({
          organizationId: req.user.organizationId,
          decisionCode: `DEC-${String(decCount).padStart(4, '0')}`,
          meetingId: followUpMeeting._id,
          agendaId: newAgenda._id,
          minuteId: newMin._id,
          title: srcDec.title,
          description: srcDec.description,
          responsibleUserId: srcDec.responsibleUserId,
          departmentId: srcDec.departmentId,
          pdcaStage: srcDec.pdcaStage,
          informationalOnly: srcDec.informationalOnly,
          status: 'ACTIVE',
          createdBy: req.user._id,
        });
      }
    }
  }

  // Link all action plan tasks from the source meeting (or its follow-ups) to this follow-up meeting
  const linkedTasksResult = await Task.updateMany(
    {
      organizationId: req.user.organizationId,
      $or: [{ sourceMeetingId: prevMeeting._id }, { followUpMeetingIds: prevMeeting._id }],
    },
    { $addToSet: { followUpMeetingIds: followUpMeeting._id } }
  );

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'FOLLOW_UP_MEETING_CREATED',
    entityType: 'Meeting',
    entityId: followUpMeeting._id,
    newValue: {
      meetingCode: followUpMeeting.meetingCode,
      followUpFromMeetingId: prevMeeting._id,
      copiedAgendas: createdAgendas.length,
      linkedTasks: linkedTasksResult.modifiedCount || 0,
    },
  });

  const baseUrl = String(env.clientUrl || '').replace(/\/+$/, '');
  const suggestUrl = baseUrl ? `${baseUrl}/meetings/${followUpMeeting._id}` : '';
  eventBus.emit(DOMAIN_EVENTS.MEETING_SCHEDULED, {
    organizationId: req.user.organizationId,
    meetingId: followUpMeeting._id,
    meetingCode: followUpMeeting.meetingCode,
    title: followUpMeeting.title,
    meetingLevel: followUpMeeting.meetingLevel,
    date: followUpMeeting.date,
    startTime: followUpMeeting.startTime,
    endTime: followUpMeeting.endTime,
    agendas: createdAgendas.map((a) => ({
      order: a.order,
      title: a.title,
      pdcaStage: a.pdcaStage,
      priority: a.priority,
    })),
    suggestUrl,
    participantIds: Array.from(participantIds),
  });

  res.status(201).json({
    success: true,
    meeting: followUpMeeting,
    copiedAgendasCount: createdAgendas.length,
  });
});

exports.deleteMeeting = asyncHandler(async (req, res) => {
  const meeting = await Meeting.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!meeting) throw new AppError('Meeting not found', 404);

  await Promise.all([
    MeetingParticipant.deleteMany({ meetingId: meeting._id }),
    Agenda.deleteMany({ meetingId: meeting._id }),
    Minute.deleteMany({ meetingId: meeting._id }),
    Decision.deleteMany({ meetingId: meeting._id }),
    Task.updateMany({ followUpMeetingIds: meeting._id }, { $pull: { followUpMeetingIds: meeting._id } }),
  ]);

  await Meeting.deleteOne({ _id: meeting._id, organizationId: req.user.organizationId });

  await recordAudit({
    organizationId: req.user.organizationId,
    actorId: req.user._id,
    action: 'MEETING_DELETED',
    entityType: 'Meeting',
    entityId: meeting._id,
    oldValue: { meetingCode: meeting.meetingCode, title: meeting.title },
  });

  res.json({ success: true, message: 'Meeting deleted' });
});

// In-memory PeerJS room registry (meetingId -> Map<peerId, peerMeta>)
const videoRooms = new Map();
const PEER_TTL_MS = 45 * 1000;

function getActiveRoomPeers(meetingId) {
  const key = String(meetingId);
  const room = videoRooms.get(key);
  if (!room) return [];
  const now = Date.now();
  for (const [pid, meta] of room.entries()) {
    if (now - meta.lastSeenAt > PEER_TTL_MS) {
      room.delete(pid);
    }
  }
  return Array.from(room.values());
}

exports.getVideoRoomConfig = asyncHandler(async (req, res) => {
  const Organization = require('../models/Organization');
  const org = await Organization.findById(req.user.organizationId).select('settings.videoConfig').lean();
  const vc = org?.settings?.videoConfig || {};

  const iceServers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];

  const rawUrls = String(vc.turnUrls || env.turn?.urls || '').trim();
  const username = String(vc.turnUsername || env.turn?.username || '').trim();
  const credential = String(vc.turnCredential || env.turn?.credential || '').trim();

  if (rawUrls) {
    const urls = rawUrls.split(',').map((u) => u.trim()).filter(Boolean);
    if (urls.length > 0) {
      iceServers.push({
        urls,
        ...(username ? { username } : {}),
        ...(credential ? { credential } : {}),
      });
    }
  }

  res.json({ success: true, iceServers, hasTurn: Boolean(rawUrls) });
});

exports.joinVideoRoom = asyncHandler(async (req, res) => {
  const meeting = await Meeting.findOne({ _id: req.params.id, organizationId: req.user.organizationId })
    .select('_id meetingCode title meetingProvider externalMeetingId meetingJoinUrl')
    .lean();
  if (!meeting) throw new AppError('Meeting not found', 404);

  const peerId = String(req.body.peerId || '').trim();
  if (!peerId) throw new AppError('peerId is required', 400);

  const key = String(meeting._id);
  if (!videoRooms.has(key)) videoRooms.set(key, new Map());
  const room = videoRooms.get(key);

  room.set(peerId, {
    peerId,
    userId: String(req.user._id),
    name: req.user.name || 'Participant',
    designation: req.user.designation || '',
    lastSeenAt: Date.now(),
  });

  const peers = getActiveRoomPeers(key).filter((p) => p.peerId !== peerId);
  res.json({
    success: true,
    roomCode: meeting.externalMeetingId || `futurx-${meeting.meetingCode}`,
    joinUrl: meeting.meetingJoinUrl || `${getPrimaryClientBase()}/meetings/${meeting._id}?video=1`,
    peers,
  });
});

exports.getVideoRoomPeers = asyncHandler(async (req, res) => {
  const meeting = await Meeting.findOne({ _id: req.params.id, organizationId: req.user.organizationId })
    .select('_id')
    .lean();
  if (!meeting) throw new AppError('Meeting not found', 404);

  const myPeerId = String(req.query.peerId || '');
  if (myPeerId) {
    const room = videoRooms.get(String(meeting._id));
    if (room?.has(myPeerId)) {
      room.get(myPeerId).lastSeenAt = Date.now();
    }
  }
  const peers = getActiveRoomPeers(meeting._id).filter((p) => !myPeerId || p.peerId !== myPeerId);
  res.json({ success: true, peers });
});

exports.leaveVideoRoom = asyncHandler(async (req, res) => {
  const key = String(req.params.id);
  const peerId = String(req.body.peerId || '').trim();
  if (peerId && videoRooms.has(key)) {
    videoRooms.get(key).delete(peerId);
  }
  res.json({ success: true });
});
