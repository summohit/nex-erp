-- Biometric attendance (24 Nov 2026): device enrolment code per employee.
-- Same as what `prisma db push` adds on the next deploy. Safe to run twice.
ALTER TABLE "Employee" ADD COLUMN IF NOT EXISTS "biometricCode" TEXT;
