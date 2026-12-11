# Brand accent everywhere — 2026-12-11

Branch `claude/brand-accent-everywhere` (cut from `origin/master` f7694ea87). Not pushed.
Model: Claude Opus 5.5 (Claude Code, agent session).

## Situation

Owner: "Branding gets a main color and an accent color. I don't see the accent color anywhere in the whole site. We want this to feel like their own website."

## Evidence: how the brand reaches the dashboard

- `components/branding/BrandStyleInjector.tsx` paints `cssVarsFromPalette()` (`lib/branding.ts`) onto `:root` as inline custom properties. The SSR path uses `paletteToCssVars()`.
- `app/globals.css` (Tailwind v4, no `tailwind.config`) remaps the `indigo-*` / `sky-*` / `blue-*` scales to `--brand-primary-*`, and the `violet-*` scale to `--brand-accent-*`.
- **Accent was effectively unused in the chrome.** `grep -rn "brand-accent" apps/web/src --include=*.ts --include=*.tsx` (excluding tests and `lib/branding.ts`) finds only the template builder, the widgets, `KioskSplash`, `ConnectScreenCard`, the colour picker, the app registry and the broadcast banner colour option. No layout, navigation, `components/ui` primitive or dashboard page reads it. The only route into the chrome was the `violet-*` remap: 59 files use `violet-*` classes, mostly as a scattered decorative tone (quick-link tiles, an onramp gradient stop). By comparison, `--brand-primary` is read 261 times across 50+ chrome files.
- There is no dashboard dark mode today. A `.dark` token block exists in `globals.css`, but `grep` for `classList.*'dark'`, `next-themes` and `prefers-color-scheme` under `apps/web/src` finds nothing that sets it. The accent tokens below are dark-ready and tested, but no viewer sees dark mode yet.

## What changed

**Contrast maths** (`lib/brand-contrast.ts`, a pure module with zero imports):
- `ensureReadableOn(hex, bg, target)` moves lightness only, along the colour's own hue: darker on a light background, lighter on a dark one. A colour that already passes comes back unchanged.
- `readableInk(bg)` returns white or slate-900. For the few mid-luminance fills where neither reaches 4.5:1, it returns black, which reaches at least 4.58:1 on any colour.
- `deriveAccentFromPrimary(primary)` returns the complementary hue (+180°) at lively saturation and L48. A grey or invalid primary gets an amber-gold. It never returns empty.
- `DARK_SURFACE` (#232a3a) is the lightest dark card, so it is the worst case for light text.

**`lib/branding.ts` `accentVars(palette)`** builds the whole accent family. `cssVarsFromPalette` and `paletteToCssVars` both use it, so a palette without an accent still gets one. The roles are:
- `--brand-accent`: the tenant's raw colour, kept for fills and decoration.
- `--brand-accent-ink`: at least 4.5:1 on the raw fill. A stored `accentInk` that fails this is replaced.
- `--brand-accent-text`: at least 4.5:1 on both the accent wash and white.
- `--brand-accent-ui`: at least 3:1 on white (WCAG 1.4.11), for bars, rings and underlines.
- `--brand-accent-on-dark`, `--brand-accent-ui-on-dark`, `--brand-accent-wash-dark`: the dark-mode versions of text, line and wash.
- A stored `accentSoft` that is not actually near-white (luminance below 0.70) is replaced with a derived wash.

**`globals.css`**:
- New role tokens `--tenant-accent-{fill,on-fill,text,line,wash}`, with a `.dark` override.
- Tailwind colours `tenant-accent`, `tenant-accent-ink`, `tenant-accent-text`, `tenant-accent-line` and `tenant-accent-wash`. They are named so they cannot collide with shadcn's neutral `accent`.
- `--ring` and `--sidebar-ring` now use the accent line, so focus rings are the accent in every block, including the `@supports` fallbacks. `--chart-1` is now primary and `--chart-2` is accent. No component reads the `--chart-*` tokens yet.

**Where the accent now appears.** Every item is reachable from a route: `[schoolId]/layout.tsx` → `DashboardLayout` → `Sidebar`; the dashboard page → `DashboardOnramp` / `FleetCommandCenter`; the screens page → `Segmented` / `TabRow` / `FilterMenu` / `SelectionToolbar` / `PageToolbar`.
- Sidebar: the active indicator bar. The icon stays primary, so the active row carries both brand colours.
- `TabRow`: the active underline, the focus ring and the "More" menu check.
- `Segmented`: the active segment's ring and the focus ring.
- `FilterMenu`: the active chip (accent wash and accent text), the count bubble (accent fill with its ink), the focus ring and "Clear".
- `SelectionToolbar`: the "Select all" link.
- `Button`: the `secondary` and `link` variants. `Badge`: the `secondary` and `link` variants. The primary `default` variant is unchanged.
- Dashboard home:
  - Branded hero: an accent ribbon along the bottom edge and a second, warm accent glow.
  - Unbranded header: an accent kicker bar.
  - Links ("View all", "Manage →"), KPI-card hover border and arrows, and the Sites section icon.
- Progress fills: the getting-started onramp bar and the content-push "acknowledged" bar.

Primary still carries the primary actions ("Pair screen", the default button, the onramp step badge). Status colours are untouched: the site health bars, Offline and needs-attention all keep their fixed emerald, amber and rose.

## Validation (all run locally in the worktree)

| Gate | Result |
|---|---|
| Workspace packages build (api-types, scoreboard-cts, signage-design) | pass |
| `tsc --noEmit -p apps/web` (`NODE_OPTIONS=--max-old-space-size=4096`) | pass, 0 errors |
| jest, new: `lib/__tests__/brand-accent.test.ts`, `brand-accent-scope.test.ts` | 21/21 pass |
| jest, touched or related: pill primitives, ScreenOperationsV3, ScreensPageSwitch, DashboardOnramp, FleetCommandCenter, FleetLiveSummary, BrandMark, branding-tenant-switch, fleetMapParity, all of `components/layout/__tests__` | 31 suites, 491 tests pass |
| `node apps/web/tools/check-brand-contrast.cjs` | pass. The gate's textual check moved from `cssVarsFromPalette` to `accentVars` because the accent derivation moved there, and a second check now confirms `cssVarsFromPalette` spreads `accentVars`. |
| i18n parity | pass. No new strings. |
| `pnpm mobile-perf-guard` | pass |
| `node scripts/check-rulebook.cjs` | pass |
| pre-commit hooks | ran on commit, passed (no `--no-verify`) |

`brand-accent-scope.test.ts` is the guard for the owner's rule. It fails if any file under `app/[schoolId]/emergency`, `app/[schoolId]/settings/emergency`, `app/panic`, `app/player`, `components/emergency` or `PanicContentEditor.tsx` reads a `tenant-accent` token.

**Screenshots.** These were taken with Playwright (Chromium) against `next dev`. The API was mocked by route interception with sample brand primary #0A3D91 and accent #F2A900, and a fake session. They live in the scratchpad, which is not durable:
`/tmp/claude-0/s/668378419442/scratchpad/accent-before.png`, `accent-after.png` (dashboard home), `accent-before-list.png`, `accent-after-list.png` (Screens list).
The measured after-values on `:root`: `--tenant-accent-line` is #c58900 (3.02:1 on white), `--tenant-accent-text` is #966800 (4.5:1 or better), `--ring` is #c58900.
One pitfall: Next's dev cache in `apps/web/.next` kept serving the newer `globals.css` after the files were reverted. Delete `.next` before taking a "before" shot.

## Unverified

- The authenticated dashboard was not tested in WebKit. Screenshots are Chromium only, against a mocked API, not a deployed build.
- The dark-mode output is verified by unit tests only. No route turns `.dark` on today.
- Nothing is pushed, so there is no CI run and no deploy.

## Findings outside this change (not edited; they touch life-safety surfaces)

1. `components/settings/PanicContentEditor.tsx` maps its `violet` accent to `bg-violet-500`, and `app/[schoolId]/settings/emergency/page.tsx` gives the **weather** alert `accent: 'violet'`. Because the `violet-*` scale is remapped to `--brand-accent-*`, that weather chip already paints in the tenant's accent. Suggested fix (emergency CHANGE class, needs the owner's go): use a fixed hex such as `bg-[#8b5cf6]` there.
2. The dashboard **drill** card (`app/[schoolId]/dashboard/page.tsx`, `dashboard-drill-card`) uses `from-indigo-700 to-indigo-500`, which is the tenant **primary** through the remap. Same class of issue.
3. Focus rings now follow the accent through `--ring` and the base `outline-ring/50`. Emergency buttons set their own `focus:ring-red-*`, but any emergency element that relies on the default outline will show a focus outline in the tenant accent. That is a focus cue, not a status colour, but the Lead should know.

## Rollback

Revert the single commit. The change is CSS and client only, with no schema, API or player change.

## Decision

Owner: merge as is, or ask for the accent to be used more or less widely. Findings 1 and 2 need a separate life-safety change if wanted.
