-- 2026-12-11 — how often a web-URL asset reloads while it stays on screen.
--
-- WHY. A playlist whose only item is a web page kept the page mounted for
-- days, so a dashboard, a news page or a lunch-menu document showed whatever
-- it loaded at boot. The operator now picks Never / 30 min / 2 h / 24 h on
-- the URL asset; the manifest carries it as `web_refresh_minutes` and the
-- player reloads the page on that interval.
--
-- SQL generated with:
--   prisma migrate diff --from-schema-datamodel <master schema> \
--                       --to-schema-datamodel prisma/schema.prisma --script
-- then made idempotent (IF NOT EXISTS) per packages/database/CLAUDE.md,
-- because dev databases take the same shape through `pnpm db:push`.
--
-- ADDITIVE AND NON-DESTRUCTIVE:
--   * one NULLABLE INTEGER column on "assets" with no default — catalogue-only
--     in Postgres, instant at any row count, no table rewrite, no backfill;
--   * nothing is dropped, renamed or rewritten.
-- Every existing row reads NULL = "never refresh" (today's behaviour). The
-- previous build ignores the column and runs unchanged against this database
-- (rollback = redeploy the previous build).
--
-- `lock_timeout`: "assets" is joined by every manifest build. If a long
-- transaction holds it, fail fast and let the deploy retry rather than queue
-- the fleet's polls behind the ALTER's ACCESS EXCLUSIVE lock.

SET lock_timeout = '5s';

ALTER TABLE "assets"
  ADD COLUMN IF NOT EXISTS "web_refresh_minutes" INTEGER;
