const cron = require('node-cron');
const RecurrenceConfig = require('../models/RecurrenceConfig');
const Organization = require('../models/Organization');
const Meeting = require('../models/Meeting');
const MeetingParticipant = require('../models/MeetingParticipant');
const Task = require('../models/Task');
const env = require('../config/environment');
const { eventBus, DOMAIN_EVENTS } = require('../utils/eventBus');

function advanceDate(date, frequency, interval = 1) {
  const next = new Date(date);
  if (frequency === 'DAILY') next.setDate(next.getDate() + interval);
  else if (frequency === 'WEEKLY') next.setDate(next.getDate() + 7 * interval);
  else if (frequency === 'BIWEEKLY') next.setDate(next.getDate() + 14 * interval);
  else if (frequency === 'MONTHLY') next.setMonth(next.getMonth() + interval);
  return next;
}

async function runRecurringMeetingsJob() {
  const now = new Date();
  const configs = await RecurrenceConfig.find({ isActive: true });

  for (const cfg of configs) {
    if (cfg.endDate && now > cfg.endDate) {
      cfg.isActive = false;
      await cfg.save();
      continue;
    }

    const org = await Organization.findById(cfg.organizationId).select('settings.recurringMeetingLeadDays').lean();
    const leadDays = Number(org?.settings?.recurringMeetingLeadDays ?? 1);
    const thresholdDate = new Date(now.getTime() + Math.max(0, leadDays) * 86400000);
    if (!cfg.nextOccurrenceDate || cfg.nextOccurrenceDate > thresholdDate) continue;

    const latestPrev = await Meeting.findOne({ recurrenceConfigId: cfg._id }).sort({ date: -1, createdAt: -1 });
    if (!latestPrev) continue;

    const count = await Meeting.countDocuments({ organizationId: cfg.organizationId });
    const nextMeeting = await Meeting.create({
      organizationId: latestPrev.organizationId,
      meetingCode: `MTG-${String(count + 1).padStart(4, '0')}`,
      title: latestPrev.title,
      description: latestPrev.description,
      meetingType: latestPrev.meetingType,
      meetingLevel: latestPrev.meetingLevel || 'DEPARTMENT_LEVEL',
      taskReviewPolicy: latestPrev.taskReviewPolicy || 'MEETING_OWNER',
      defaultReviewerId: latestPrev.defaultReviewerId || null,
      date: cfg.nextOccurrenceDate,
      startTime: latestPrev.startTime,
      endTime: latestPrev.endTime,
      durationMinutes: latestPrev.durationMinutes,
      isRecurring: true,
      recurrenceConfigId: cfg._id,
      seriesParentId: latestPrev.seriesParentId || latestPrev._id,
      followUpFromMeetingId: latestPrev._id,
      ownerId: latestPrev.ownerId,
      departmentIds: latestPrev.departmentIds,
      meetingProvider: latestPrev.meetingProvider,
    });

    const baseParticipants = await MeetingParticipant.find({ meetingId: latestPrev._id });
    if (baseParticipants.length) {
      await MeetingParticipant.insertMany(
        baseParticipants.map((p) => ({
          organizationId: p.organizationId,
          meetingId: nextMeeting._id,
          userId: p.userId,
          role: p.role,
        }))
      );
    }

    const baseUrl = String(env.clientUrl || 'https://operations.futureaceacademy.com').split(',')[0].trim().replace(/\/+$/, '');
    const meetingUrl = baseUrl ? `${baseUrl}/meetings/${nextMeeting._id}` : '';

    eventBus.emit(DOMAIN_EVENTS.MEETING_SCHEDULED, {
      organizationId: nextMeeting.organizationId,
      meetingId: nextMeeting._id,
      meetingCode: nextMeeting.meetingCode,
      title: nextMeeting.title,
      meetingLevel: nextMeeting.meetingLevel,
      date: nextMeeting.date,
      startTime: nextMeeting.startTime,
      endTime: nextMeeting.endTime,
      agendas: [],
      suggestUrl: meetingUrl,
      participantIds: baseParticipants.map((p) => p.userId),
    });

    eventBus.emit(DOMAIN_EVENTS.RECURRING_AGENDA_PROMPT, {
      organizationId: nextMeeting.organizationId,
      meetingId: nextMeeting._id,
      meetingCode: nextMeeting.meetingCode,
      title: nextMeeting.title,
      prevMeetingCode: latestPrev.meetingCode,
      date: nextMeeting.date,
      startTime: nextMeeting.startTime,
      endTime: nextMeeting.endTime,
      ownerId: nextMeeting.ownerId,
      meetingUrl,
    });

    cfg.lastGeneratedAt = now;
    cfg.nextOccurrenceDate = advanceDate(cfg.nextOccurrenceDate, cfg.frequency, cfg.interval);
    await cfg.save();
  }
}

async function runDeadlineRemindersJob() {
  const now = new Date();
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);

  const [approaching, overdue] = await Promise.all([
    Task.find({ status: { $nin: ['COMPLETED', 'SUBMITTED_FOR_REVIEW'] }, deadline: { $gte: now, $lte: tomorrow } }),
    Task.find({ status: { $nin: ['COMPLETED', 'SUBMITTED_FOR_REVIEW'] }, deadline: { $lt: now } }),
  ]);

  for (const t of approaching) {
    eventBus.emit(DOMAIN_EVENTS.TASK_DEADLINE_APPROACHING, {
      organizationId: t.organizationId,
      taskId: t._id,
      taskCode: t.taskCode,
      title: t.title,
      primaryOwnerId: t.primaryOwnerId,
    });
  }

  for (const t of overdue) {
    eventBus.emit(DOMAIN_EVENTS.TASK_OVERDUE, {
      organizationId: t.organizationId,
      taskId: t._id,
      taskCode: t.taskCode,
      title: t.title,
      primaryOwnerId: t.primaryOwnerId,
      reviewerId: t.reviewerId,
    });
  }
}

function startScheduler() {
  cron.schedule('0 8 * * *', () => {
    runRecurringMeetingsJob().catch((e) => console.error('[Cron] Recurring meetings error:', e));
    runDeadlineRemindersJob().catch((e) => console.error('[Cron] Deadline reminders error:', e));
  });
}

module.exports = { startScheduler, runRecurringMeetingsJob, runDeadlineRemindersJob };
