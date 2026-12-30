const Notification = require('../models/Notification');
const NotificationPreference = require('../models/NotificationPreference');
const MeetingParticipant = require('../models/MeetingParticipant');
const User = require('../models/User');
const { eventBus, DOMAIN_EVENTS } = require('../utils/eventBus');
const { sendEmail } = require('./emailService');

const EVENT_TO_EMAIL_TRIGGER = {
  [DOMAIN_EVENTS.MEETING_SCHEDULED]: 'meetingScheduled',
  [DOMAIN_EVENTS.RECURRING_AGENDA_PROMPT]: 'recurringMeetingReminder',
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

async function notifyUsers({ organizationId, userIds, eventType, title, message, html = null, entityType, entityId, skipEmail = false }) {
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

    if (emailOn && !skipEmail) {
      const user = await User.findById(userId).select('email');
      if (user?.email) {
        await sendEmail({
          organizationId,
          triggerKey: EVENT_TO_EMAIL_TRIGGER[eventType] || null,
          to: user.email,
          subject: `[PDCA] ${title}`,
          text: message,
          html,
        }).catch(() => {});
      }
    }
  }
}

function registerNotificationListeners() {
  eventBus.on(DOMAIN_EVENTS.MEETING_SCHEDULED, (p) => {
    const agendaLines = (p.agendas || []).length
      ? p.agendas.map((a) => `#${a.order} ${a.title} (${a.pdcaStage} • ${a.priority})`).join('\n')
      : 'No initial agendas added yet.';
    const agendaHtml = (p.agendas || []).length
      ? `<ul>${p.agendas.map((a) => `<li><strong>#${a.order} ${a.title}</strong> (${a.pdcaStage} • ${a.priority})</li>`).join('')}</ul>`
      : '<p style="color:#64748b;">No initial agendas added yet.</p>';
    const levelLabel = p.meetingLevel === 'DIRECTORS_MEETING' ? 'Directors Meeting' : p.meetingLevel === 'ORG_WIDE' ? 'Organization-Wide' : 'Department Level';
    const suggestLink = p.suggestUrl || '';

    return notifyUsers({
      organizationId: p.organizationId,
      userIds: p.participantIds,
      eventType: DOMAIN_EVENTS.MEETING_SCHEDULED,
      title: `New Meeting: ${p.meetingCode || ''} ${p.title}`.trim(),
      message: `${levelLabel} "${p.title}" scheduled for ${new Date(p.date).toLocaleDateString()} (${p.startTime || ''}–${p.endTime || ''}).\n\nAgenda List:\n${agendaLines}${suggestLink ? `\n\nSuggest Agenda (Login Required): ${suggestLink}` : ''}`,
      html: `<div style="font-family:sans-serif;line-height:1.5;color:#0f172a;">
        <h3 style="margin:0 0 8px;">${p.meetingCode ? `[${p.meetingCode}] ` : ''}${p.title}</h3>
        <p style="margin:0 0 10px;"><strong>Type:</strong> ${levelLabel} &nbsp;|&nbsp; <strong>Date:</strong> ${new Date(p.date).toLocaleDateString()} (${p.startTime || ''}–${p.endTime || ''})</p>
        <h4 style="margin:12px 0 6px;">Agenda List</h4>
        ${agendaHtml}
        ${suggestLink ? `<p style="margin-top:16px;"><a href="${suggestLink}" style="display:inline-block;padding:10px 16px;background:#2563eb;color:#fff;text-decoration:none;border-radius:6px;font-weight:600;">Suggest Agenda Item (Login Required)</a></p>` : ''}
      </div>`,
      entityType: 'Meeting',
      entityId: p.meetingId,
      skipEmail: Boolean(p.skipEmail),
    });
  });

  eventBus.on(DOMAIN_EVENTS.RECURRING_AGENDA_PROMPT, (p) =>
    notifyUsers({
      organizationId: p.organizationId,
      userIds: [p.ownerId],
      eventType: DOMAIN_EVENTS.RECURRING_AGENDA_PROMPT,
      title: `Set Agenda for Upcoming Meeting: ${p.meetingCode || ''} ${p.title}`.trim(),
      message: `Your recurring meeting ${p.meetingCode} "${p.title}" is scheduled for ${new Date(p.date).toLocaleDateString()} (${p.startTime || ''}–${p.endTime || ''}). Please review the previous meeting (${p.prevMeetingCode || 'previous'}) and set up the agenda: ${p.meetingUrl || ''}`,
      html: `<div style="font-family:sans-serif;line-height:1.5;color:#0f172a;">
        <h3 style="margin:0 0 8px;">Prepare Agenda — [${p.meetingCode}] ${p.title}</h3>
        <p style="margin:0 0 10px;">Scheduled for <strong>${new Date(p.date).toLocaleDateString()}</strong> (${p.startTime || ''}–${p.endTime || ''}).</p>
        <p style="margin:0 0 12px;">Please review unresolved items from <strong>${p.prevMeetingCode || 'the previous meeting'}</strong> and set up the agenda for participants.</p>
        ${p.meetingUrl ? `<p><a href="${p.meetingUrl}" style="display:inline-block;padding:10px 16px;background:#2563eb;color:#fff;text-decoration:none;border-radius:6px;font-weight:600;">Open Meeting &amp; Set Agenda</a></p>` : ''}
      </div>`,
      entityType: 'Meeting',
      entityId: p.meetingId,
    })
  );

  eventBus.on(DOMAIN_EVENTS.AGENDA_SUGGESTED, (p) =>
    notifyUsers({
      organizationId: p.organizationId,
      userIds: p.recipientIds,
      eventType: DOMAIN_EVENTS.AGENDA_SUGGESTED,
      title: `Agenda Suggested: ${p.meetingCode || ''}`.trim(),
      message: `${p.suggestedByName} suggested an agenda item for "${p.meetingTitle}": "${p.agendaTitle}". Review: ${p.reviewUrl}`,
      html: `<div style="font-family:sans-serif;line-height:1.5;color:#0f172a;">
        <h3 style="margin:0 0 8px;">New Agenda Suggestion — ${p.meetingCode}</h3>
        <p><strong>${p.suggestedByName}</strong> suggested: <strong>${p.agendaTitle}</strong></p>
        <p style="margin-top:12px;"><a href="${p.reviewUrl}" style="display:inline-block;padding:8px 14px;background:#2563eb;color:#fff;text-decoration:none;border-radius:6px;font-weight:600;">Review &amp; Approve in PDCA</a></p>
      </div>`,
      entityType: 'Agenda',
      entityId: p.agendaId,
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
