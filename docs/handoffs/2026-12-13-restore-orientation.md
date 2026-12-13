# 2026-12-13 — Restoring a version brought back the size but not the orientation

Owner-reported bug (2026-12-13): restore a template version in place and the canvas size comes back, but `orientation` stays what it was. Save at 1920×1080 (LANDSCAPE), change to 1080×1920 and save (PORTRAIT), restore the first version: the row was 1920×1080 and still PORTRAIT. The reverse direction failed the same way.
Branch `claude/restore-orientation`. Author: Claude Opus 5.5 (Claude Code, agent worktree). Not pushed; the Lead reviews and merges.

## Reproduced: yes

Both new specs were written first and run against the unchanged controller.

- `apps/api/src/templates/restore-orientation.spec.ts` (mocked Prisma): 4 of 9 failed. The failures were landscape → portrait → restore, portrait → landscape → restore, the square case, and the one-side-only case. Each failed on the missing `orientation` key in the first `template.update` of the restore transaction (`- "orientation": "LANDSCAPE"` expected, absent in received).
- `apps/api/src/templates/restore-orientation.postgres.spec.ts` (real PostgreSQL 16, migrations applied with `prisma migrate deploy`): 3 of 8 failed. Example: `- "orientation": "LANDSCAPE"` expected, `+ "orientation": "PORTRAIT"` received, for a row at `screenWidth: 1920, screenHeight: 1080`.

## Cause

`restoreVersion` (`POST /templates/:id/versions/:versionId/restore`, `apps/api/src/templates/templates.controller.ts`) restores `screenWidth` / `screenHeight` from the version's meta in the first write of its transaction and never writes `orientation`. `versionMeta()` does not record orientation either. `restoreVersionAsCopy` derives it from the size, so only the in-place restore was wrong.

## Fix

Inside that same first `template.update`, `orientation` is now derived from the size the row **ends up with**, by the rule every other writer uses: `screenHeight > screenWidth ? 'PORTRAIT' : 'LANDSCAPE'` (a square is LANDSCAPE). When the meta holds a number for only one side, the other side is the live row's value, because that is the size the row ends up with. When the meta holds no numeric size, the write leaves out size and orientation, as before.

`versionMeta()` is unchanged on purpose. `snapshotMatchesLiveState` compares meta, so adding a key would make every existing newest version look different from the live row, and the first restore after deploy would spend one of the operator's five history slots. A spec checks this: no `orientation` key in the meta, `safetySnapshot: false`, and the version count stays the same.

These are unchanged: the revision guard (`revisionWhere` / `expectedUpdatedAt`; a lost race still answers 409 `TEMPLATE_STALE` and writes nothing), the safety-snapshot decision, pages and links, the immutable log row, and the response shape. No schema change.

## Every API path that writes a Template's size

| Path | Writes size | Orientation follows the size? |
|---|---|---|
| `POST /templates` (create) | body or 3840×2160 | Only if the body sends no orientation. If it does, the body's value is stored as sent. |
| `PUT /templates/:id` (update) | the body's size, if sent | **No.** The body's `orientation` is stored as sent; if the body sends a size without an orientation, the orientation stays as it was. |
| `PUT /templates/:id/document` (the editor's one-request save) | the body's size, if sent | The same as `PUT :id` (`settingsData`). The editor always sends `orientation` derived from the size it sends (BuilderShell `handleSave`), so editor saves agree. |
| `PUT /templates/:id/zones` | no | n/a |
| `POST /templates/:id/duplicate` (duplicate / adapt) | the requested size or the source's size | Yes, unless the body sends `orientation` explicitly, in which case it wins even when it contradicts the size. |
| `persistGeneratedTemplate` (generate-touch, create-designer, create-from-candidate, generate-signage) | yes | Yes, always derived. |
| `POST /templates/from-preset/:presetId`, code preset | preset size, or a default picked from `preset.orientation` | Copies `preset.orientation`. Presets are hand-written data. |
| `POST /templates/from-preset/:presetId`, database system row | `source.screenWidth/Height` | Copies `source.orientation`, so a wrong system row would be copied. |
| `POST /templates/import` | the file's size or 3840×2160 | Uses the file's `orientation` when present, otherwise derives it. `GET :id/export` writes the row's `orientation` into the file, so a wrong row survives export then import. |
| `POST /templates/:id/versions/:versionId/restore` | the version's meta | **Before: no. Now: yes** (this fix). |
| `POST /templates/:id/versions/:versionId/restore-copy` | the version's meta, else the live row | Yes, derived (unchanged). |
| `ensure-system-presets.ts` boot reconcile (EXTERNAL_HTML system boards) | the source's size | **No.** It updates `screenWidth/Height` only, on `isSystem` rows. |
| `imports/import-commit.service.ts` (PDF/PPTX import) | page size | Yes, derived. |
| `onboarding/starter-board.service.ts` | preset size or default | Copies `preset.orientation`. |

No test shows a mismatch in any path except restore, so nothing else was changed. `PUT :id` and `PUT :id/document` can store a contradicting orientation only when a client sends one, or sends a size without one. The editor does neither. Whether the server should derive orientation there instead of trusting the client is a decision for the owner, not part of this fix.

## Where `orientation` is read

The template's orientation column has few readers. The product mostly uses the size.

- `apps/web/src/components/templates/create-template-flow.ts` `presetOrientation`: the size wins. The column is used only when a size is missing.
- `apps/web/src/lib/template-relevance.ts` `isTemplateRelevant`: when `ctx.orientation` is set, the column wins over the size. A wrong row would be offered under the wrong shape. `grep -rn -A6 "isTemplateRelevant(" apps/web/src` found no caller that supplies `orientation`, so this filter is not used today.
- `GET /templates` (gallery list) and `GET :id` return the column. `GET :id/export` writes it into the file, and import trusts it (see the table).
- `POST /templates/from-preset/:id` copies a system row's column (see the table).
- Screen assignment, the manifest and the player do **not** read `Template.orientation`. The player's `manifest.orientation` and the native video `transform.orientation` come from `Screen.orientation` (`screens.controller.ts`). USB export derives orientation from the template's size. Playlist gallery orientation (`playlists/v2/galleryModel.ts`) comes from the screens.
- Not template orientation, though the name matches: `BuilderCanvas` / `snap-engine` guide lines, the touch-menu widget's `cfg.orientation`, emergency stage, panic content.

What a wrong value caused, as far as reading shows: the row's label was wrong in API responses and in export files, and it would carry into an import of that file. No screen rendering reads the column.

Separately noticed, not changed: `apps/web/src/app/[schoolId]/templates/page.tsx` `handleUsePreset(…, flipOrientation)` sends `orientation: H > W ? 'LANDSCAPE' : 'PORTRAIT'` computed from the size before the flip. That agrees with the flipped size, except a square becomes PORTRAIT.

## Read-only SQL: rows whose orientation disagrees with their size

Table `templates`, columns `orientation`, `screen_width`, `screen_height`, `is_system` (`packages/database/prisma/schema.prisma`, model `Template`).

```sql
SELECT
  is_system,
  orientation,
  CASE WHEN screen_height > screen_width THEN 'PORTRAIT' ELSE 'LANDSCAPE' END AS size_says,
  count(*) AS rows
FROM templates
WHERE orientation IS DISTINCT FROM
      CASE WHEN screen_height > screen_width THEN 'PORTRAIT' ELSE 'LANDSCAPE' END
GROUP BY 1, 2, 3
ORDER BY 1, 2, 3;
```

This query was run only on the scratch database `venueos_orient`. It found the 4 rows that the spec run before the fix had left wrong (all from that run, by `created_at`), and none from the run after the fix. Any orientation value other than `PORTRAIT`/`LANDSCAPE` (free text) also counts as a disagreement.

## Does an already-wrong row heal?

Yes, on the next ordinary save from the editor. Both save paths in `BuilderShell.tsx` (`handleSave` → `PUT :id/document`, and the older two-request fallback → `PUT :id` + `PUT :id/zones`) send `orientation` derived from the size they send, and `settingsData` writes it. The postgres spec proves this for the document save: a 1920×1080 row labelled PORTRAIT comes back LANDSCAPE after one save. Save-as-copy derives orientation as well. A plain duplicate (no explicit size or orientation) derives it from the source's size, so the copy is right. Rows nobody opens and saves stay wrong.

## Tests run (all `--maxWorkers=1`)

- Before the fix: `restore-orientation.spec.ts` 4 failed / 9; `restore-orientation.postgres.spec.ts` 3 failed / 8.
- After the fix: `restore-orientation.spec.ts` 9/9, `restore-orientation.postgres.spec.ts` 8/8, `c3-version-history.spec.ts` 20/20, `m0-6-restore-preserves-scenes.spec.ts` 17/17, `c2-staleness-guard.spec.ts` 14/14, `template-document-save.spec.ts` 10/10, `inj003-live-content-gate.spec.ts` 27/27, `template-document-save.postgres.spec.ts` 27/27, `template-pages-integrity.postgres.spec.ts` 10/10.
- `npx tsc --noEmit -p apps/api/tsconfig.build.json`: clean. `node apps/api/tools/check-tenant-isolation.cjs`: OK (no query added).

## Not verified

- Not run on production. Not checked in a browser or on a screen.
- The whole API suite was not run (machine shared).
- The SQL was not run on production; the counts there are unknown.
