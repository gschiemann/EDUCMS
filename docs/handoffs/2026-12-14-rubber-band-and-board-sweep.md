# 2026-12-14 — Rubber-band selection on the template canvas, and the board text sweep in WebKit

Branch `claude/selection-band-and-board-sweep`, cut from `origin/master` at `818767d25`. Web only: one product file (`apps/web/src/components/template-builder/BuilderCanvas.tsx`), two browser specs and the web rulebook. No API, schema, migration, CI definition, emergency-path or auth change, and no new user-facing string. Written and tested by the Lead (Claude Fable 5.2, Claude Code cloud session).

**Mounted (rule 9):** `src/app/[schoolId]/templates/builder/[id]/page.tsx → BuilderShell.tsx → BuilderCanvas.tsx` (the module-graph walk is in `2026-12-13-canvas-drag-precision.md`); every test below drives the mounted canvas in a browser.

## 1. Rubber-band selection (found by reading the code after the quick-drag fix; no report)

**Reproduced: yes**, both engines, each case red before its fix.

| Case | Before | After |
|---|---|---|
| The band's only move and its release are handled back to back | nothing selected | both photos under the band selected |
| The pointer is cancelled (a browser takes a touch for its own gesture) | the band stayed open on the canvas; a later release closed it and selected what it then covered | the band closes, nothing selected |
| Right-button press and drag on empty canvas | selection cleared, a band drawn | no band, selection kept |
| A second finger lands while a band is open | the band restarted under the second finger, followed it, and its release closed the band and selected | the second finger is ignored; the first finger's release selects |

**Cause.** The band's rectangle lived only in React state, and the release handler read it from the closure of the effect that attached it. React renders a `pointermove` in a later task, so a release handled before that render saw the band as it was one move earlier. The press handler checked neither the button nor the pointer, the move and release handlers took any pointer, and nothing listened for `pointercancel`.

**Fix.** The live rectangle is kept in a ref written by the event itself (the state copy only paints the band); the release point is the band's last corner. A band starts only on the primary button of the primary pointer, follows only the pointer that drew it, and closes on `pointercancel`. An ordinary mouse band behaves as before: the release of a real mouse is at its last move.

**Tests.** `apps/web/tests/e2e/builder-canvas-selection.spec.ts` — five rubber-band cases added (an ordinary mouse band over both photos and over one, plus the four above). Chromium and WebKit: 12 of 12 pass; the four cases in the table each failed on the code before the fix. Template-builder Jest: 137 suites, 1,452 tests pass. Lint on `BuilderCanvas.tsx`: the same 16 findings before and after (all in the baseline).

**Not proven here:** the cancelled-pointer and second-finger cases use synthetic pointer events; no real tablet was touched.

## 2. The board text sweep in WebKit (found by reading the CI browser runs after a merge; no report)

**What CI showed.** `board-text-click-sweep.spec.ts › templates/kiosk/real-estate.html` failed three attempts of three in CI's WebKit — on the commit before the editor batch too. It stayed hidden because that browser shard is cancelled at its 30-minute limit before it prints a failure, and the merge watcher tolerated the browser shards.

**It is a defect of the test, not of the board.** On every board, in both engines, the board reported the text field that was under the press. Three layers:

1. WebKit runs no init script in a sandboxed frame, so the spec's click recorder was never in the board frame there. Every click took the spec's fallback — judged by a point measured before the press — and waited a second for a recorder that was not there.
2. With the fonts CI has, the centre of one label on the real-estate kiosk sits on the line between the label and a field nested in it. The measured point named the nested field; the whole-pixel press landed on the label; the board, correctly, reported the label. Reproduced locally by hiding the fonts CI lacks (`FONTCONFIG_FILE` with a reject list).
3. Installed after the board had loaded (the first fix tried), the recorder sat behind a board's own capture listener on `window`. The 32 directory boards have one and it stops the click, so those boards still took the fallback: 24 of them failed the new guard before the run was stopped.

**Fix.** The recorder is the board frame's first listener in each engine: an init script in Chromium; in WebKit the board document is served through a route that writes the recorder in ahead of the board's own scripts. That route is not used in Chromium — a document the test fulfils has no network address, and Chromium then refuses its requests to the loopback server, so the kiosk boards never loaded `_edit-shim.js` (tried, measured, dropped). The spec now fails if the recorder is not in the frame, and names every click it could not judge by its real target.

**Evidence.** Whole corpus (`BOARD_TEXT_SWEEP=all`), fonts as in CI, two workers:

| Engine | Boards | Clicks asserted, all judged by the real target | Misses | Fields skipped as covered or moving | Time |
|---|---|---|---|---|---|
| WebKit | 330 | 11,139 | 0 | 131 on 50 boards | 5.8 min |
| Chromium | 330 | 11,168 | 0 | 106 on 37 boards | 3.6 min |

Before the fix the same WebKit run took over an hour and was stopped with 24 boards failing.

**Not known until CI runs it:** whether the WebKit shard that hits its 30-minute limit now finishes inside it. The sampled sweep it runs is faster by about a second per click; the shard's other specs are unchanged.

**Why the local gate missed it:** the gate ran the builder, review and player specs with this machine's fonts; it did not run the `board-*` specs and CI has fewer fonts. The sweep and a CI-like font set are now part of the Lead's gate run.

## Owed

- A different vendor's review of the `BuilderCanvas.tsx` change.
- A touch check of the band on a real tablet (two fingers; a touch the browser cancels).
- The owner's decision on the browser-shard time limit stays open (a CI definition change).
