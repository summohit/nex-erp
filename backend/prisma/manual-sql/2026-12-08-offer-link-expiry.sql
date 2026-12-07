-- Offer signing link expires 7 days after it was last emailed (8 Dec 2026).
-- Resend refreshes it. Existing letters keep working until they are next sent.
ALTER TABLE "OfferLetter" ADD COLUMN IF NOT EXISTS "linkSentAt" TIMESTAMP(3);
