-- MIRA Chat (19 Dec 2026): Teams-style chat between employees.
CREATE TABLE IF NOT EXISTS "TeamChatConversation" (
  "id"            SERIAL PRIMARY KEY,
  "companyId"     INTEGER NOT NULL,
  "isGroup"       BOOLEAN NOT NULL DEFAULT false,
  "name"          TEXT,
  "avatarUrl"     TEXT,
  "createdById"   INTEGER NOT NULL,
  "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "TeamChatConversation_companyId_lastMessageAt_idx" ON "TeamChatConversation"("companyId", "lastMessageAt");

CREATE TABLE IF NOT EXISTS "TeamChatMember" (
  "id"                SERIAL PRIMARY KEY,
  "conversationId"    INTEGER NOT NULL REFERENCES "TeamChatConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId"            INTEGER NOT NULL,
  "role"              TEXT NOT NULL DEFAULT 'MEMBER',
  "muted"             BOOLEAN NOT NULL DEFAULT false,
  "pinned"            BOOLEAN NOT NULL DEFAULT false,
  "lastReadMessageId" INTEGER,
  "joinedAt"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "leftAt"            TIMESTAMP(3)
);
CREATE UNIQUE INDEX IF NOT EXISTS "TeamChatMember_conversationId_userId_key" ON "TeamChatMember"("conversationId", "userId");
CREATE INDEX IF NOT EXISTS "TeamChatMember_userId_idx" ON "TeamChatMember"("userId");

CREATE TABLE IF NOT EXISTS "TeamChatMessage" (
  "id"             SERIAL PRIMARY KEY,
  "conversationId" INTEGER NOT NULL REFERENCES "TeamChatConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "senderId"       INTEGER NOT NULL,
  "text"           TEXT,
  "attachmentUrl"  TEXT,
  "attachmentName" TEXT,
  "attachmentSize" INTEGER,
  "attachmentType" TEXT,
  "replyToId"      INTEGER,
  "editedAt"       TIMESTAMP(3),
  "deletedAt"      TIMESTAMP(3),
  "deletedById"    INTEGER,
  "deletedByRole"  TEXT,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "TeamChatMessage_conversationId_id_idx" ON "TeamChatMessage"("conversationId", "id");

CREATE TABLE IF NOT EXISTS "TeamChatReaction" (
  "id"        SERIAL PRIMARY KEY,
  "messageId" INTEGER NOT NULL REFERENCES "TeamChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId"    INTEGER NOT NULL,
  "emoji"     TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "TeamChatReaction_messageId_userId_emoji_key" ON "TeamChatReaction"("messageId", "userId", "emoji");
