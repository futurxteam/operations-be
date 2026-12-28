// Phase 1 default internal meeting provider + Phase 3 Zoom / Google Meet extension hooks
async function createMeetingSession(provider = 'INTERNAL') {
  if (provider === 'INTERNAL') {
    return { meetingProvider: 'INTERNAL', externalMeetingId: null, meetingJoinUrl: null };
  }
  throw new Error(`${provider} integration is scheduled for Phase 3.`);
}

module.exports = { createMeetingSession };
