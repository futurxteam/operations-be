const Notification = require('../models/Notification');
const NotificationPreference = require('../models/NotificationPreference');
const MeetingParticipant = require('../models/MeetingParticipant');
const User = require('../models/User');
const { eventBus, DOMAIN_EVENTS } = require('../utils/eventBus');
const { sendEmail } = require('./emailService');

const EVENT_TO_EMAIL_TRIGGER = {
  [DOMAIN_EVENTS.MEETING_SCHEDULED]: 'meetingScheduled',
  [DOMAIN_EVENTS.DECISION_CREATED]: 'decisionCreated',
  [DOMAIN_EVENTS.MINUTES_APPROVED]: 'minutesApproved',
  [DOMAIN_EVENTS.TASK_ASSIGNED]: 'taskAssigned',
  [DOMAIN_EVENTS.TASK_REASSIGNED]: 'taskAssigned',
  [DOMAIN_EVENTS.TASK_DEADLINE_APPROACHING]: 'deadlineReminders',
  [DOMAIN_EVENTS.TASK_OVERDUE]: 'deadlineReminders',
  [DOMAIN_EVENTS.TASK_SUBMITTED_FOR_REVIEW]: 'taskSubmitted',
  [DOMAIN_EVENTS.TASK_VERIFIED]: 'taskVerified',
  [DOMAIN_EVENTS.TASK_REJECTED]: 'taskVerified',
  [DOMAIN_EVENTS.EMPLOYEE_HANDOVER_COMPLETED]: 'handoverCompleted',
};

async function notifyUsers({ organizationId, userIds, eventType, title, message, entityType, entityId }) {
  const uniqueIds = [...new Set((userIds || []).filter(Boolean).map(String))];
  if (!uniqueIds.length) return;

  for (const userId of uniqueIds) {
    const pref = await NotificationPreference.findOne({ userId });
    const inApp = pref ? pref.inAppEnabled : true;
    const emailOn = pref ? pref.emailEnabled : true;

    if (inApp) {
      await Notification.create({
        organizationId,
        userId,
        eventType,
        title,
        message,
        entityType,
        entityId,
        channelsSent: ['IN_APP'],
      });
    }

    if (emailOn) {
      const user = await User.findById(userId).select('email');
      if (user?.email) {
        await sendEmail({
          organizationId,
          triggerKey: EVENT_TO_EMAIL_TRIGGER[eventType] || null,
          to: user.email,
          subject: `[PDCA] ${title}`,
          text: message,
        }).catch(() => {});
      }
    }
  }
}

function registerNotificationListeners() {
  eventBus.on(DOMAIN_EVENTS.MEETING_SCHEDULED, (p) =>
    notifyUsers({
      organizationId: p.organizationId,
      userIds: p.participantIds,
      eventType: DOMAIN_EVENTS.MEETING_SCHEDULED,
      title: 'New Meeting Scheduled',
      message: `Meeting "${p.title}" has been scheduled for ${new Date(p.date).toLocaleDateString()}.`,
      entityType: 'Meeting',
      entityId: p.meetingId,
    })
  );

  eventBus.on(DOMAIN_EVENTS.MINUTES_APPROVED, (p) =>
    notifyUsers({
      organizationId: p.organizationId,
      userIds: p.participantIds,
      eventType: DOMAIN_EVENTS.MINUTES_APPROVED,
      title: 'Meeting Minutes Approved',
      message: 'Meeting minutes have been approved and finalized.',
      entityType: 'Minute',
      entityId: p.minuteId,
    })
  );

  eventBus.on(DOMAIN_EVENTS.DECISION_CREATED, async (p) => {
    const participantIds = await MeetingParticipant.distinct('userId', { meetingId: p.meetingId });
    return notifyUsers({
      organizationId: p.organizationId,
      userIds: [...participantIds.map(String), p.ownerId].filter(Boolean),
      eventType: DOMAIN_EVENTS.DECISION_CREATED,
      title: `New Meeting Decision: ${p.decisionCode || ''}`.trim(),
      message: `Decision "${p.title || 'New decision'}" was recorded in your meeting.`,
      entityType: 'Decision',
      entityId: p.decisionId,
    });
  });

  eventBus.on(DOMAIN_EVENTS.TASK_ASSIGNED, (p) =>
    notifyUsers({
      organizationId: p.organizationId,
      userIds: [p.primaryOwnerId, ...(p.collaboratorIds || [])],
      eventType: DOMAIN_EVENTS.TASK_ASSIGNED,
      title: `Task Assigned: ${p.taskCode}`,
      message: `You have been assigned to "${p.title}".`,
      entityType: 'Task',
      entityId: p.taskId,
    })
  );

  eventBus.on(DOMAIN_EVENTS.TASK_REASSIGNED, (p) =>
    notifyUsers({
      organizationId: p.organizationId,
      userIds: [p.newOwnerId],
      eventType: DOMAIN_EVENTS.TASK_REASSIGNED,
      title: `Task Reassigned: ${p.taskCode}`,
      message: `Task "${p.title}" has been assigned to you.`,
      entityType: 'Task',
      entityId: p.taskId,
    })
  );

  eventBus.on(DOMAIN_EVENTS.TASK_SUBMITTED_FOR_REVIEW, (p) =>
    notifyUsers({
      organizationId: p.organizationId,
      userIds: [p.reviewerId],
      eventType: DOMAIN_EVENTS.TASK_SUBMITTED_FOR_REVIEW,
      title: `Verification Requested: ${p.taskCode}`,
      message: `Task "${p.title}" has been submitted for your review.`,
      entityType: 'Task',
      entityId: p.taskId,
    })
  );

  eventBus.on(DOMAIN_EVENTS.TASK_VERIFIED, (p) =>
    notifyUsers({
      organizationId: p.organizationId,
      userIds: [p.primaryOwnerId],
      eventType: DOMAIN_EVENTS.TASK_VERIFIED,
      title: `Task Approved: ${p.taskCode}`,
      message: `Your task "${p.title}" has been verified and marked completed.`,
      entityType: 'Task',
      entityId: p.taskId,
    })
  );

  eventBus.on(DOMAIN_EVENTS.TASK_REJECTED, (p) =>
    notifyUsers({
      organizationId: p.organizationId,
      userIds: [p.primaryOwnerId],
      eventType: DOMAIN_EVENTS.TASK_REJECTED,
      title: `Task Returned: ${p.taskCode}`,
      message: `Task "${p.title}" was returned by reviewer: ${p.comments}`,
      entityType: 'Task',
      entityId: p.taskId,
    })
  );

  eventBus.on(DOMAIN_EVENTS.TASK_DEADLINE_APPROACHING, (p) =>
    notifyUsers({
      organizationId: p.organizationId,
      userIds: [p.primaryOwnerId],
      eventType: DOMAIN_EVENTS.TASK_DEADLINE_APPROACHING,
      title: `Deadline Approaching: ${p.taskCode}`,
      message: `Task "${p.title}" is due soon.`,
      entityType: 'Task',
      entityId: p.taskId,
    })
  );

  eventBus.on(DOMAIN_EVENTS.TASK_OVERDUE, (p) =>
    notifyUsers({
      organizationId: p.organizationId,
      userIds: [p.primaryOwnerId, p.reviewerId],
      eventType: DOMAIN_EVENTS.TASK_OVERDUE,
      title: `Task Overdue: ${p.taskCode}`,
      message: `Task "${p.title}" has passed its deadline.`,
      entityType: 'Task',
      entityId: p.taskId,
    })
  );

  eventBus.on(DOMAIN_EVENTS.EMPLOYEE_HANDOVER_COMPLETED, (p) =>
    notifyUsers({
      organizationId: p.organizationId,
      userIds: [p.toUserId],
      eventType: DOMAIN_EVENTS.EMPLOYEE_HANDOVER_COMPLETED,
      title: 'Employee Task Handover',
      message: `${p.taskCount} tasks have been handed over to you.`,
      entityType: 'Handover',
      entityId: p.handoverId,
    })
  );
}

module.exports = { registerNotificationListeners, notifyUsers };
