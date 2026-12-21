-- MIRA Meet (21 Dec 2026): meeting links (anytime or scheduled, repeat), invites (people + outside emails), guest lobby.
CREATE TABLE IF NOT EXISTS "TeamChatMeeting" (
  "id"            SERIAL PRIMARY KEY,
  "companyId"     INTEGER NOT NULL REFERENCES "Company"("id") ON DELETE CASCADE,
  "hostId"        INTEGER NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "title"         TEXT NOT NULL,
  "code"          TEXT NOT NULL UNIQUE,
  "passcode"      TEXT NOT NULL,
  "roomName"      TEXT NOT NULL UNIQUE,
  "scheduled"     BOOLEAN NOT NULL DEFAULT false,
  "startAt"       TIMESTAMP(3),
  "durationMin"   INTEGER NOT NULL DEFAULT 30,
  "repeat"        TEXT NOT NULL DEFAULT 'NONE',
  "weekDays"      TEXT,
  "repeatUntil"   TIMESTAMP(3),
  "lobby"         BOOLEAN NOT NULL DEFAULT true,
  "postConversationId" INTEGER,
  "notes"         TEXT,
  "remindedFor"   TIMESTAMP(3),
  "status"        TEXT NOT NULL DEFAULT 'ACTIVE',
  "lastStartedAt" TIMESTAMP(3),
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "TeamChatMeeting_companyId_hostId_idx" ON "TeamChatMeeting"("companyId", "hostId");
CREATE INDEX IF NOT EXISTS "TeamChatMeeting_startAt_idx" ON "TeamChatMeeting"("startAt");

CREATE TABLE IF NOT EXISTS "TeamChatMeetingInvite" (
  "id"        SERIAL PRIMARY KEY,
  "meetingId" INTEGER NOT NULL REFERENCES "TeamChatMeeting"("id") ON DELETE CASCADE,
  "userId"    INTEGER,
  "email"     TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "TeamChatMeetingInvite_meetingId_idx" ON "TeamChatMeetingInvite"("meetingId");
CREATE INDEX IF NOT EXISTS "TeamChatMeetingInvite_userId_idx" ON "TeamChatMeetingInvite"("userId");

CREATE TABLE IF NOT EXISTS "TeamChatMeetingGuest" (
  "id"        SERIAL PRIMARY KEY,
  "meetingId" INTEGER NOT NULL REFERENCES "TeamChatMeeting"("id") ON DELETE CASCADE,
  "name"      TEXT NOT NULL,
  "secret"    TEXT NOT NULL UNIQUE,
  "status"    TEXT NOT NULL DEFAULT 'WAITING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decidedAt" TIMESTAMP(3)
);
CREATE INDEX IF NOT EXISTS "TeamChatMeetingGuest_meetingId_status_idx" ON "TeamChatMeetingGuest"("meetingId", "status");
