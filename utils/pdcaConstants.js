const PDCA_STAGES = ['PLAN', 'DO', 'CHECK', 'ACT'];

const EISENHOWER_QUADRANTS = {
  Q1: { code: 'Q1', label: 'Urgent & Important', action: 'Do First' },
  Q2: { code: 'Q2', label: 'Not Urgent & Important', action: 'Schedule' },
  Q3: { code: 'Q3', label: 'Urgent & Not Important', action: 'Delegate' },
  Q4: { code: 'Q4', label: 'Neither Urgent nor Important', action: 'Eliminate' },
};

const DEFAULT_EISENHOWER_TARGETS = { Q1: 20, Q2: 60, Q3: 15, Q4: 5 };

const TASK_STATUSES = [
  'NOT_STARTED',
  'IN_PROGRESS',
  'ON_HOLD',
  'SUBMITTED_FOR_REVIEW',
  'COMPLETED',
  'REOPENED',
];

const MEETING_TYPES = [
  'WEEKLY_PDCA',
  'DEPARTMENT_REVIEW',
  'MANAGEMENT_REVIEW',
  'OPERATIONAL_REVIEW',
  'GENERAL',
];

module.exports = {
  PDCA_STAGES,
  EISENHOWER_QUADRANTS,
  DEFAULT_EISENHOWER_TARGETS,
  TASK_STATUSES,
  MEETING_TYPES,
};
