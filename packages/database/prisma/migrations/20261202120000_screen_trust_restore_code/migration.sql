-- 2026-12-02 — the restore code for a screen whose credential needs repair.
--
-- WHY. "Restore trust" on the dashboard lets the next register of a screen on
-- a temporary credential renew to a proven one. The operator's click named the
-- screen row but not the device in front of them. The screen now shows a short
-- restore code, the operator types it, and its hash is kept here; the renewal
-- is given only to the temporary credential that carries the same code.
--
-- SQL generated with:
--   prisma migrate diff --from-schema-datamodel <master schema> \
--                       --to-schema-datamodel prisma/schema.prisma --script
-- then made idempotent (IF NOT EXISTS) per packages/database/CLAUDE.md,
-- because dev databases take the same shape through `pnpm db:push`.
--
-- ADDITIVE AND NON-DESTRUCTIVE:
--   * two NULLABLE columns on "screens" with no default — catalogue-only in
--     Postgres, instant at any row count, no table rewrite, no backfill;
--   * nothing is dropped, renamed or rewritten.
-- Every existing row reads NULL = "no restore is waiting" and "never asked to
-- show its code". The previous build
-- ignores the column and runs unchanged against this database (rollback =
-- redeploy the previous build).
--
-- `lock_timeout`: "screens" is read by every manifest poll. If a long
-- transaction holds it, fail fast and let the deploy retry rather than queue
-- the fleet's polls behind the ALTER's ACCESS EXCLUSIVE lock.

SET lock_timeout = '5s';

ALTER TABLE "screens"
  ADD COLUMN IF NOT EXISTS "trust_restore_code_hash" TEXT;

-- When an operator last asked the screen to show its restore code on its
-- glass (2026-12-04). NULL = never asked.
ALTER TABLE "screens"
  ADD COLUMN IF NOT EXISTS "trust_restore_code_shown_at" TIMESTAMP(3);
