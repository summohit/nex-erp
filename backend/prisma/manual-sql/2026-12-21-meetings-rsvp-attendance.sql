-- MIRA Meet (21 Dec 2026): RSVP answers on invites, and who joined/left each meeting.
ALTER TABLE "TeamChatMeetingInvite" ADD COLUMN IF NOT EXISTS "rsvp" TEXT NOT NULL DEFAULT 'NONE';
ALTER TABLE "TeamChatMeetingInvite" ADD COLUMN IF NOT EXISTS "rsvpNote" TEXT;
ALTER TABLE "TeamChatMeetingInvite" ADD COLUMN IF NOT EXISTS "rsvpAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "TeamChatMeetingAttendance" (
  "id" SERIAL PRIMARY KEY,
  "meetingId" INTEGER NOT NULL REFERENCES "TeamChatMeeting"("id") ON DELETE CASCADE,
  "identity" TEXT NOT NULL,
  "userId" INTEGER,
  "guestId" INTEGER,
  "name" TEXT NOT NULL,
  "joinedAt" TIMESTAMP(3) NOT NULL,
  "lastSeenAt" TIMESTAMP(3) NOT NULL,
  "leftAt" TIMESTAMP(3)
);
CREATE INDEX IF NOT EXISTS "TeamChatMeetingAttendance_meetingId_joinedAt_idx" ON "TeamChatMeetingAttendance"("meetingId", "joinedAt");
CREATE INDEX IF NOT EXISTS "TeamChatMeetingAttendance_open_idx" ON "TeamChatMeetingAttendance"("leftAt");
