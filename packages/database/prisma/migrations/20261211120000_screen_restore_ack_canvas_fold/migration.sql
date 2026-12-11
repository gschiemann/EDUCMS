-- 2026-12-11 — two nullable columns on "screens".
--
--   trust_restore_code_shown_ack — the `trust_restore_code_shown_at` VALUE the
--     screen reported it painted its restore code for ("Show code on screen"
--     acknowledged by value). NULL = never acknowledged.
--   canvas_fold — how the LED canvas is folded. NULL = flat (every screen
--     today); 'MIRRORED' = a Foldable LED drawn as two faces, the bottom one
--     rotated 180°.
--
-- ADDITIVE AND NON-DESTRUCTIVE: nullable, no default, catalogue-only in
-- Postgres (instant at any row count, no rewrite, no backfill). Nothing is
-- dropped or renamed. The previous build ignores both columns (rollback =
-- redeploy the previous build). Idempotent (IF NOT EXISTS) per
-- packages/database/CLAUDE.md, because dev databases take the shape through
-- `pnpm db:push`.
--
-- `lock_timeout`: "screens" is read by every manifest poll; fail fast and let
-- the deploy retry rather than queue the fleet behind the ALTER's lock.

SET lock_timeout = '5s';

ALTER TABLE "screens"
  ADD COLUMN IF NOT EXISTS "trust_restore_code_shown_ack" TIMESTAMP(3);

ALTER TABLE "screens"
  ADD COLUMN IF NOT EXISTS "canvas_fold" TEXT;
