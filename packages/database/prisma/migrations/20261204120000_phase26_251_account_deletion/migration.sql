-- Phase 26.251: self-service account deletion.
-- A deleted account stays as an anonymous tombstone row so that forum posts,
-- reports and moderation history keep a valid author reference. Additive only.
ALTER TABLE "User" ADD COLUMN "deletedAt" TIMESTAMP(3);

ALTER TYPE "AuditAction" ADD VALUE 'ACCOUNT_DELETED';
