-- Phase 23.228: e-mail delivery state on the durable notification outbox.
-- Additive only; existing rows keep NULL status and are decided by the worker.
ALTER TABLE "NotificationOutbox"
    ADD COLUMN "emailAttemptCount" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "emailSentAt" TIMESTAMP(3),
    ADD COLUMN "emailStatus" TEXT;
