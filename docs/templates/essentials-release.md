# Guest Essentials and three redrawn boards

Owner's approval: "i say do them all" (all three designs, all four kinds of business), "make sure they are fully editable, they can have image carosels, and change up the fonts and designs", "update any remaining templates that are not fully designed", "release your templates".

The designs were first built on the branch `codex/hospitality-guest-essentials` (`c8c8bae8b`, November 2026) and never merged. This release takes the approved concepts from it and brings them to today's rules. The review pages and reports stay on that branch (`docs/design/proposals/2026-11-01-guest-essentials/`, `docs/handoffs/2026-11-02-essentials-reports/`), and so do the two Python generators, which one Node generator replaces here.

## What it adds

| Boards | Presets |
|---|---|
| The Guest Edit, Easy Days and City Guide, each written for a hotel, an office, a gym and a clinic (12 files in `apps/web/public/templates/signage/essentials/`) | 24, landscape and portrait |
| Availability (`real-estate/01`), Today at the Museum (`museum/01`) and Bar Hours (`bar/09`), redrawn in place | 3 new portrait entries beside the 3 that existed |

The counts of the whole library are in `apps/web/public/templates/CLAUDE.md`, where `scripts/check-rulebook.cjs` derives them.

Everything on a board can be changed: every text, the photo (one, or several that take turns), the logo, colours and fonts. Leasing, museum and bar rows can be added or removed. The sample text describes a venue the customer edits and claims nothing live: no ratings, no counts of people, no "open now", no working-looking code. Only the clock, the date and the highlighted day of the bar follow the time of the screen.

## How they are built

`node apps/web/scripts/build-essentials.cjs` writes all fifteen boards from `apps/web/scripts/essentials/`: one layout per design, the words of each business in `copy.cjs`, one style sheet and one engine for all. It runs the shared editing injectors itself. Change a source and build again; do not edit the boards.

- The fonts are inside each board, cut to European languages and Vietnamese, so a screen without internet draws the same board and never waits for the network.
- Text gives way before it is cut: it shrinks to a floor, takes another line, then the frame around it shrinks together. Nothing goes below 50 px on the 3840 px stage.
- Under a customer's brand colours, lettering that could not be read takes the nearest colour that can.
- No style or script needs more than Chrome 66 (Android 9), and none more than the LED controllers' Chromium 83.

## Checks

```bash
node apps/web/tests/cross-browser/essentials-cms.cjs      # every board edited, saved, reopened, given back
node apps/web/tests/cross-browser/essentials-layout.cjs   # nothing cut, covered, too small or unreadable
```

Both start their own server, run in Chromium and WebKit, and are part of `test:cross-browser`, which CI runs nightly and on pull requests. The builder's own cases are in `apps/web/tests/e2e/builder-media-editing.spec.ts`; `apps/web/src/__tests__/directory-boards-old-webview.test.ts` keeps newer syntax out of every board.

## Where the pictures and fonts come from

Every picture can be replaced in the editor, and no picture has text baked into it.

| Picture | Used by | Origin and licence |
|---|---|---|
| `signage/hospitality/assets/hospitality-lobby-grand-room-v1.jpg` | Hotel boards | Pexels photo 38197473, Pexels License. In the repository since `2f517de8e`, which records the number. |
| `signage/hospitality/assets/hospitality-lobby-goldenhour-pool-v1.jpg` | Hotel, Easy Days | Pexels photo 23696826, Pexels License. Same commit. |
| `signage/corporate/commercial-touch/assets/reference-workplace.png` | Office boards | AI-generated fictional interior, already in the repository; described in `corporate-directory-touch-install-manifest.json`. |
| `signage/gym/assets/club-floor-hero-v1.png` | Gym boards | In the repository since `8cb3edd3b`, which names no photographer or stock library. Its design handoff called it original. |
| `signage/healthcare/assets/pexels-17829429.jpg` | Clinic boards | Pexels photo 17829429 by Tessy Agbonome, Pexels License; see the README beside it. |
| `signage/bar/assets/old-fashioned.jpg` | Bar Hours | Unsplash photo 1470337458703-46ad1756a187, Unsplash License; see the README beside it. |
| `signage/refresh-assets/apartment-living-v1.jpg` (new) | Availability | Made for this board with OpenAI image generation, November 3, 2026: a fictional living room. Converted from PNG to JPEG (2.9 MB to 0.5 MB). |
| `signage/refresh-assets/museum-light-time-v1.jpg` (new) | Today at the Museum | Made for this board with OpenAI image generation, November 2, 2026: a fictional gallery with fictional paintings. Converted from PNG to JPEG (2.2 MB to 0.3 MB). |

Newsreader, Syne, Manrope, Space Mono, Cormorant Garamond and Fraunces are under the SIL Open Font License 1.1; the notices are in `apps/web/scripts/essentials/fonts/OFL.txt`, and `cut-fonts.py` beside it says how the files were cut.

## Rollback

Revert the commit. When the API starts it adds presets that are new in the source and archives presets that are gone from it (`ensure-system-presets.ts`), so the 27 new entries leave the gallery by themselves. There is no migration, no setting and no command to a screen in this release.

If a customer has already made a design from one of the 24 new presets, keep `apps/web/public/templates/signage/essentials/` when reverting: the design draws the file at that address.

Availability, Today at the Museum and Bar Hours keep their addresses, so a design that uses one of them gets the new look with its own texts, photo and colours kept. When this was prepared, no live design used them.
