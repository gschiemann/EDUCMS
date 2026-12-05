-- 2026-12-02 — a tenant keeps every tenant-wide alert aimed at it.
--
-- WHY. The tenant-wide alert lived in one set of columns on the tenant row. A
-- district alert fans out and writes every school's row, so it replaced a
-- school's own alert there, and the district's all-clear then ended that
-- school's incident; a school's own alert replaced the district's on its row
-- the same way. The row now also records which tenant raised the alert it
-- shows, the alerts it covers (ranked), and a revision that every write moves
-- (apps/api/src/emergency/tenant-alert-stack.ts).
--
-- SQL generated with:
--   prisma migrate diff --from-schema-datamodel <master schema> \
--                       --to-schema-datamodel prisma/schema.prisma --script
-- then made idempotent (IF NOT EXISTS) per packages/database/CLAUDE.md,
-- because dev databases take the same shape through `pnpm db:push`.
--
-- ADDITIVE AND NON-DESTRUCTIVE:
--   * two NULLABLE columns with no default, and one INTEGER NOT NULL DEFAULT 0
--     (a constant default is catalogue-only in Postgres 11+), so all three are
--     instant at any row count, with no table rewrite and no backfill;
--   * nothing is dropped, renamed or rewritten.
-- Every existing row reads origin NULL, covering nothing, revision 0: an alert
-- already on the glass at deploy time is shown and cleared exactly as today.
-- The previous build ignores the three columns and runs unchanged against this
-- database (rollback = redeploy the previous build; the handoff says what a
-- roll-forward after a rollback needs).
--
-- `lock_timeout`: "tenants" is read by every manifest poll. If a long
-- transaction holds it, fail fast and let the deploy retry rather than queue
-- the fleet's polls behind the ALTER's ACCESS EXCLUSIVE lock.

SET lock_timeout = '5s';

-- One ALTER for the three columns, so the ACCESS EXCLUSIVE lock on this hot
-- table is taken once (the 20261121120000_tenant_emergency_alert_identity
-- precedent).
ALTER TABLE "tenants"
  ADD COLUMN IF NOT EXISTS "emergency_origin_tenant_id" TEXT,
  ADD COLUMN IF NOT EXISTS "emergency_displaced" JSONB,
  ADD COLUMN IF NOT EXISTS "emergency_stack_rev" INTEGER NOT NULL DEFAULT 0;
