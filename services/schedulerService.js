const cron = require('node-cron');
const RecurrenceConfig = require('../models/RecurrenceConfig');
const Meeting = require('../models/Meeting');
const MeetingParticipant = require('../models/MeetingParticipant');
const Task = require('../models/Task');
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
  const configs = await RecurrenceConfig.find({ isActive: true, nextOccurrenceDate: { $lte: now } });

  for (const cfg of configs) {
    if (cfg.endDate && now > cfg.endDate) {
      cfg.isActive = false;
      await cfg.save();
      continue;
    }

    const template = await Meeting.findOne({ recurrenceConfigId: cfg._id }).sort({ createdAt: 1 });
    if (!template) continue;

    const count = await Meeting.countDocuments({ organizationId: cfg.organizationId });
    const nextMeeting = await Meeting.create({
      organizationId: template.organizationId,
      meetingCode: `MTG-${String(count + 1).padStart(4, '0')}`,
      title: template.title,
      description: template.description,
      meetingType: template.meetingType,
      date: cfg.nextOccurrenceDate,
      startTime: template.startTime,
      endTime: template.endTime,
      durationMinutes: template.durationMinutes,
      isRecurring: true,
      recurrenceConfigId: cfg._id,
      seriesParentId: template._id,
      ownerId: template.ownerId,
      departmentIds: template.departmentIds,
      meetingProvider: template.meetingProvider,
    });

    const baseParticipants = await MeetingParticipant.find({ meetingId: template._id });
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
