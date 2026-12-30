const EventEmitter = require('events');

class DomainEventBus extends EventEmitter {}
const eventBus = new DomainEventBus();

const DOMAIN_EVENTS = {
  MEETING_SCHEDULED: 'meeting.scheduled',
  MEETING_UPDATED: 'meeting.updated',
  RECURRING_AGENDA_PROMPT: 'meeting.recurring_agenda_prompt',
  AGENDA_PUBLISHED: 'agenda.published',
  AGENDA_SUGGESTED: 'agenda.suggested',
  MINUTES_SUBMITTED: 'minutes.submitted',
  MINUTES_APPROVED: 'minutes.approved',
  MINUTES_REJECTED: 'minutes.rejected',
  DECISION_CREATED: 'decision.created',
  TASK_ASSIGNED: 'task.assigned',
  TASK_REASSIGNED: 'task.reassigned',
  TASK_PROGRESS_UPDATED: 'task.progress_updated',
  TASK_DEADLINE_APPROACHING: 'task.deadline_approaching',
  TASK_OVERDUE: 'task.overdue',
  TASK_SUBMITTED_FOR_REVIEW: 'task.submitted_for_review',
  TASK_VERIFIED: 'task.verified',
  TASK_REJECTED: 'task.rejected',
  TASK_REOPENED: 'task.reopened',
  EMPLOYEE_ONBOARDED: 'employee.onboarded',
  EMPLOYEE_HANDOVER_COMPLETED: 'employee.handover_completed',
};

module.exports = { eventBus, DOMAIN_EVENTS };
