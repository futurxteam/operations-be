const bcrypt = require('bcryptjs');
const { connectDatabase } = require('./config/database');
const Organization = require('./models/Organization');
const Department = require('./models/Department');
const Role = require('./models/Role');
const User = require('./models/User');
const Meeting = require('./models/Meeting');
const MeetingParticipant = require('./models/MeetingParticipant');
const Agenda = require('./models/Agenda');
const Minute = require('./models/Minute');
const Decision = require('./models/Decision');
const Task = require('./models/Task');
const { DEFAULT_ROLES } = require('./utils/permissions');

async function seed() {
  await connectDatabase();

  const existing = await Organization.findOne({ code: 'FUTURX' });
  if (existing) {
    console.log('[Seed] Sample organization FUTURX already exists. Skipping.');
    process.exit(0);
  }

  const org = await Organization.create({
    name: 'FutuRx Healthcare Academy',
    code: 'FUTURX',
    industry: 'Healthcare & Education',
  });

  const roles = await Role.insertMany(DEFAULT_ROLES.map((r) => ({ ...r, organizationId: org._id })));
  const roleBySlug = Object.fromEntries(roles.map((r) => [r.slug, r]));

  const [admissionsDept, opsDept] = await Department.insertMany([
    { organizationId: org._id, name: 'Admissions', code: 'ADM', description: 'Student admissions & lead conversion' },
    { organizationId: org._id, name: 'Operations', code: 'OPS', description: 'Academic & campus operations' },
    { organizationId: org._id, name: 'Human Resources', code: 'HR', description: 'People & onboarding' },
  ]);

  const pw = await bcrypt.hash('Demo@123', 10);
  const [adminUser, headUser, empUser, reviewerUser] = await User.insertMany([
    {
      organizationId: org._id,
      employeeId: 'EMP-001',
      name: 'Arjun Menon (Admin)',
      email: 'admin@pdca.local',
      passwordHash: pw,
      designation: 'Organization Administrator',
      roleIds: [roleBySlug.super_admin._id],
      isSystemAdmin: true,
    },
    {
      organizationId: org._id,
      employeeId: 'EMP-002',
      name: 'Priya Nair (Dept Head)',
      email: 'head@pdca.local',
      passwordHash: pw,
      designation: 'Head of Admissions',
      departmentId: admissionsDept._id,
      roleIds: [roleBySlug.department_head._id],
    },
    {
      organizationId: org._id,
      employeeId: 'EMP-003',
      name: 'Rahul Sharma (Employee)',
      email: 'employee@pdca.local',
      passwordHash: pw,
      designation: 'Admissions Executive',
      departmentId: admissionsDept._id,
      roleIds: [roleBySlug.employee._id],
    },
    {
      organizationId: org._id,
      employeeId: 'EMP-004',
      name: 'Sneha Iyer (Reviewer)',
      email: 'reviewer@pdca.local',
      passwordHash: pw,
      designation: 'Quality & Review Lead',
      departmentId: admissionsDept._id,
      roleIds: [roleBySlug.reviewer._id],
    },
  ]);

  admissionsDept.headUserId = headUser._id;
  await admissionsDept.save();

  const meeting = await Meeting.create({
    organizationId: org._id,
    meetingCode: 'MTG-0001',
    title: 'Weekly PDCA — Admissions & Operations Review',
    description: 'Weekly review of pending leads, operational blockers, and corrective actions.',
    meetingType: 'WEEKLY_PDCA',
    date: new Date(),
    startTime: '10:00',
    endTime: '11:30',
    durationMinutes: 90,
    ownerId: adminUser._id,
    departmentIds: [admissionsDept._id, opsDept._id],
    status: 'IN_PROGRESS',
  });

  await MeetingParticipant.insertMany([
    { organizationId: org._id, meetingId: meeting._id, userId: adminUser._id, role: 'OWNER', attendanceStatus: 'ATTENDED' },
    { organizationId: org._id, meetingId: meeting._id, userId: headUser._id, role: 'PARTICIPANT', attendanceStatus: 'ATTENDED' },
    { organizationId: org._id, meetingId: meeting._id, userId: empUser._id, role: 'PARTICIPANT', attendanceStatus: 'ATTENDED' },
  ]);

  const agenda = await Agenda.create({
    organizationId: org._id,
    meetingId: meeting._id,
    title: 'Review Lead Follow-up Turnaround Time',
    description: 'Evaluate pending admission leads not contacted within 48 hours.',
    responsibleUserId: headUser._id,
    departmentId: admissionsDept._id,
    expectedOutcome: 'Action plan to clear pending lead backlog',
    priority: 'HIGH',
    order: 1,
    pdcaStage: 'CHECK',
    status: 'DISCUSSED',
  });

  const minute = await Minute.create({
    organizationId: org._id,
    meetingId: meeting._id,
    agendaId: agenda._id,
    discussionSummary: 'Admissions lead follow-up rate dropped to 65%. Backlog of 40 leads requires immediate outreach.',
    issues: ['Delayed first-call response on weekend leads'],
    observations: ['Counselors need structured daily follow-up slots'],
    followUpRequired: true,
    createdBy: adminUser._id,
    approvalStatus: 'APPROVED',
    approvedBy: adminUser._id,
    approvedAt: new Date(),
  });

  const decision = await Decision.create({
    organizationId: org._id,
    decisionCode: 'DEC-0001',
    meetingId: meeting._id,
    agendaId: agenda._id,
    minuteId: minute._id,
    title: 'Contact all pending admission leads within 48 hours',
    description: 'Assign backlog leads to admissions executives with mandatory status logging.',
    pdcaStage: 'ACT',
    ownerId: headUser._id,
    departmentId: admissionsDept._id,
    status: 'ACTIONED',
    createdBy: adminUser._id,
  });

  const inTwoDays = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);

  await Task.insertMany([
    {
      organizationId: org._id,
      taskCode: 'ACT-0001',
      title: 'Complete follow-up calls for 40 pending leads',
      description: 'Call all pending leads and log call outcomes.',
      sourceType: 'MEETING_DECISION',
      sourceMeetingId: meeting._id,
      sourceDecisionId: decision._id,
      primaryOwnerId: empUser._id,
      originalOwnerId: empUser._id,
      departmentId: admissionsDept._id,
      reviewerId: reviewerUser._id,
      deadline: inTwoDays,
      pdcaStage: 'DO',
      eisenhowerQuadrant: 'Q1',
      taskCategory: 'CORRECTIVE',
      status: 'IN_PROGRESS',
      progressPercent: 45,
      createdBy: adminUser._id,
    },
    {
      organizationId: org._id,
      taskCode: 'ACT-0002',
      title: 'Standardize 24-hour lead SLA SOP',
      description: 'Draft and circulate updated SLA guidelines for admissions team.',
      sourceType: 'MEETING_DECISION',
      sourceMeetingId: meeting._id,
      sourceDecisionId: decision._id,
      primaryOwnerId: headUser._id,
      originalOwnerId: headUser._id,
      departmentId: admissionsDept._id,
      reviewerId: adminUser._id,
      deadline: yesterday,
      pdcaStage: 'ACT',
      eisenhowerQuadrant: 'Q2',
      taskCategory: 'PREVENTIVE',
      status: 'SUBMITTED_FOR_REVIEW',
      progressPercent: 100,
      submittedAt: new Date(),
      createdBy: adminUser._id,
    },
  ]);

  console.log('[Seed] Seeded FUTURX successfully. Demo password for all accounts: Demo@123');
  process.exit(0);
}

seed().catch((err) => {
  console.error('[Seed] Failed:', err);
  process.exit(1);
});
