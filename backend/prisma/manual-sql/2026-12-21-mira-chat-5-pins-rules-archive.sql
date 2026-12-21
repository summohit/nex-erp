-- MIRA Chat (21 Dec 2026): pinned message, group rules, archive and mark-as-unread. Safe to run twice.
ALTER TABLE "TeamChatConversation" ADD COLUMN IF NOT EXISTS "pinnedMessageId" INTEGER;
ALTER TABLE "TeamChatConversation" ADD COLUMN IF NOT EXISTS "onlyOwnersSend" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TeamChatConversation" ADD COLUMN IF NOT EXISTS "onlyOwnersAdd" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TeamChatMember" ADD COLUMN IF NOT EXISTS "archived" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TeamChatMember" ADD COLUMN IF NOT EXISTS "markedUnread" BOOLEAN NOT NULL DEFAULT false;
