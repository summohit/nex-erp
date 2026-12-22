-- MIRA notes (22 Dec 2026): AI notetaker for MIRA Meet. Safe to run more than once.
CREATE TABLE IF NOT EXISTS "TeamChatMeetingNote" (
  "id"             SERIAL PRIMARY KEY,
  "meetingId"      INTEGER NOT NULL REFERENCES "TeamChatMeeting"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "companyId"      INTEGER NOT NULL,
  "startedById"    INTEGER NOT NULL,
  "startedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "endedAt"        TIMESTAMP(3),
  "status"         TEXT NOT NULL DEFAULT 'RECORDING',
  "audioPath"      TEXT,
  "audioBytes"     INTEGER,
  "audioDeletedAt" TIMESTAMP(3),
  "summary"        JSONB,
  "attendeeIds"    TEXT NOT NULL DEFAULT '',
  "error"          TEXT,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "TeamChatMeetingNote_meetingId_idx" ON "TeamChatMeetingNote"("meetingId");
CREATE INDEX IF NOT EXISTS "TeamChatMeetingNote_companyId_startedAt_idx" ON "TeamChatMeetingNote"("companyId", "startedAt");

CREATE TABLE IF NOT EXISTS "TeamChatMeetingNoteLine" (
  "id"            SERIAL PRIMARY KEY,
  "noteId"        INTEGER NOT NULL REFERENCES "TeamChatMeetingNote"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "atMs"          INTEGER NOT NULL,
  "speakerUserId" INTEGER,
  "speakerName"   TEXT NOT NULL,
  "text"          TEXT NOT NULL,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "TeamChatMeetingNoteLine_noteId_atMs_idx" ON "TeamChatMeetingNoteLine"("noteId", "atMs");
