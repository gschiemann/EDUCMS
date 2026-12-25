-- 2026-12-11 — templates mixed into playlists.
--
-- WHY. Owner: "templates should be able to be mixed in — a template mixed in
-- with images and videos". Until now a template was the WHOLE playlist
-- (playlists.template_id) and the player ignored the playlist's items. A
-- playlist item may now be a template slide: it references a template instead
-- of an asset, and plays for its duration between the images and videos.
--
-- SQL generated with:
--   prisma migrate diff --from-schema-datamodel <base schema> \
--                       --to-schema-datamodel prisma/schema.prisma --script
-- then made idempotent per packages/database/CLAUDE.md, because dev databases
-- take the same shape through `pnpm db:push`.
--
-- WHAT CHANGES (no data is rewritten, nothing is dropped or renamed):
--   * playlist_items.asset_id becomes NULLABLE — catalogue-only, no rewrite.
--     Every existing row keeps its asset; DROP NOT NULL is idempotent.
--   * playlist_items.template_id — a NULLABLE column, no default
--     (catalogue-only, instant at any row count), its index, and a foreign key
--     to templates (ON DELETE CASCADE: deleting a template removes its slides).
--   * a CHECK constraint holds "an item is a file OR a template slide":
--     at least one of the two is set. Every existing row satisfies it (they all
--     carry asset_id), so it is added NOT VALID and then VALIDATEd — the
--     validation takes only a SHARE UPDATE EXCLUSIVE lock.
--
-- ROLLBACK. The previous build runs against this database, and its manifest
-- query drops a template slide (its `asset: { status: 'PUBLISHED' }` filter
-- excludes an item with no asset). But its dashboard reads `include: { asset }`
-- on a relation it believes is required, so a playlist that HOLDS a template
-- slide fails to load in the previous build's editor. Before redeploying the
-- previous build, remove the slides:
--   DELETE FROM "playlist_items" WHERE "asset_id" IS NULL;
-- (the rest of each playlist is untouched).
--
-- `lock_timeout`: playlist_items is read by every manifest rebuild. If a long
-- transaction holds it, fail fast and let the deploy retry rather than queue
-- the fleet behind the ALTER's lock.

SET lock_timeout = '5s';

ALTER TABLE "playlist_items" ALTER COLUMN "asset_id" DROP NOT NULL;

ALTER TABLE "playlist_items" ADD COLUMN IF NOT EXISTS "template_id" TEXT;

CREATE INDEX IF NOT EXISTS "playlist_items_template_id_idx" ON "playlist_items"("template_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'playlist_items_template_id_fkey'
  ) THEN
    ALTER TABLE "playlist_items"
      ADD CONSTRAINT "playlist_items_template_id_fkey"
      FOREIGN KEY ("template_id") REFERENCES "templates"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'playlist_items_asset_or_template_check'
  ) THEN
    ALTER TABLE "playlist_items"
      ADD CONSTRAINT "playlist_items_asset_or_template_check"
      CHECK ("asset_id" IS NOT NULL OR "template_id" IS NOT NULL) NOT VALID;
  END IF;
END $$;

ALTER TABLE "playlist_items" VALIDATE CONSTRAINT "playlist_items_asset_or_template_check";
