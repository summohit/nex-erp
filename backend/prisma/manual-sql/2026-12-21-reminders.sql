-- Personal reminders (21 Dec 2026): private to each person; renewals, repeats, early warnings.
CREATE TABLE IF NOT EXISTS "Reminder" (
  "id"           SERIAL PRIMARY KEY,
  "companyId"    INTEGER NOT NULL REFERENCES "Company"("id") ON DELETE CASCADE,
  "userId"       INTEGER NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "title"        TEXT NOT NULL,
  "notes"        TEXT,
  "category"     TEXT NOT NULL DEFAULT 'OTHER',
  "dueAt"        TIMESTAMP(3) NOT NULL,
  "repeat"       TEXT NOT NULL DEFAULT 'NONE',
  "repeatEvery"  INTEGER,
  "weekDays"     TEXT,
  "warnDays"     TEXT,
  "workdaysOnly" BOOLEAN NOT NULL DEFAULT false,
  "emailOn"      BOOLEAN NOT NULL DEFAULT true,
  "status"       TEXT NOT NULL DEFAULT 'ACTIVE',
  "nextAlertAt"  TIMESTAMP(3),
  "sentKeys"     TEXT NOT NULL DEFAULT '',
  "snoozedUntil" TIMESTAMP(3),
  "lastDoneAt"   TIMESTAMP(3),
  "doneCount"    INTEGER NOT NULL DEFAULT 0,
  "deletedAt"    TIMESTAMP(3),
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "Reminder_userId_status_idx" ON "Reminder"("userId", "status");
CREATE INDEX IF NOT EXISTS "Reminder_nextAlertAt_idx" ON "Reminder"("nextAlertAt");
