-- MIRA Chat calls (21 Dec 2026): LiveKit rooms for 1:1 now, groups later. Only new tables; safe to run twice.
CREATE TABLE IF NOT EXISTS "TeamChatCall" (
  "id" SERIAL PRIMARY KEY,
  "companyId" INTEGER NOT NULL,
  "conversationId" INTEGER NOT NULL,
  "startedById" INTEGER NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'AUDIO',          -- AUDIO, VIDEO
  "roomName" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'RINGING',      -- RINGING, ONGOING, ENDED, MISSED, DECLINED, CANCELLED
  "messageId" INTEGER,                           -- the call line in the chat
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "answeredAt" TIMESTAMP(3),
  "endedAt" TIMESTAMP(3),
  "durationSec" INTEGER,
  CONSTRAINT "TeamChatCall_roomName_key" UNIQUE ("roomName"),
  CONSTRAINT "TeamChatCall_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "TeamChatConversation"("id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "TeamChatCall_companyId_createdAt_idx" ON "TeamChatCall"("companyId", "createdAt");
CREATE INDEX IF NOT EXISTS "TeamChatCall_conversationId_idx" ON "TeamChatCall"("conversationId");

CREATE TABLE IF NOT EXISTS "TeamChatCallParticipant" (
  "id" SERIAL PRIMARY KEY,
  "callId" INTEGER NOT NULL,
  "userId" INTEGER NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'RINGING',       -- RINGING, JOINED, LEFT, DECLINED, MISSED
  "joinedAt" TIMESTAMP(3),
  "leftAt" TIMESTAMP(3),
  CONSTRAINT "TeamChatCallParticipant_callId_userId_key" UNIQUE ("callId", "userId"),
  CONSTRAINT "TeamChatCallParticipant_callId_fkey" FOREIGN KEY ("callId") REFERENCES "TeamChatCall"("id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "TeamChatCallParticipant_userId_idx" ON "TeamChatCallParticipant"("userId");
