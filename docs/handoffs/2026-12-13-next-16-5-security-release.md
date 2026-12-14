# Next.js 16.5 ahead of the 2026-12-15 security release

**Date:** 2026-12-13 · **Author:** Claude Fable 5.2 (Lead, Claude Code cloud session) · **Owner request:** "get Venue OS to 16.5.x now, install the patched 16.5.x on Dec. 15."

## What is known, and from where

- Next.js published a notice on 2026-12-01 (nextjs.org blog, "Upcoming Next.js security release"): a scheduled security release on **Tuesday 2026-12-15** addressing eight high, one medium and one low severity issue in Next.js, plus one medium issue in Vercel's Next.js integration. Full advisories, affected versions and upgrade instructions are published with the release. The notice says the fix "will be on the 16.5.x line". It names no patched version number, no affected feature and no interim mitigation.
- The notice does not say whether 16.4 or 15.x get a backport. The support policy lists 16.x as Active LTS and 15.x as Maintenance LTS. "16.5 only" is how two news sites read it; treat a 16.4 backport as not promised.
- npm on 2026-12-13: `latest` is 16.5.1 (16.5.0 published 2026-12-02, 16.5.1 on 2026-12-07). No December advisory is published yet.
- These pages were read through a read-only fetch agent and treated as data.

## What this change does

- `apps/web/package.json`: `next` 16.4.5 → 16.5.1, `eslint-config-next` 16.4.2 → 16.5.1. Nothing else in the workspace depends on Next.
- `pnpm-lock.yaml`: 13 package versions out, 53 in, all inside Next's own dependency set — `next`, `@next/env`, `@next/swc-*`, the lint plugin and config, `@swc/helpers` 0.5.23 → 0.5.24, and two things Next 16.5 newly lists as optional: `sharp` 0.35.6 (with its per-platform binaries) and `@next/safe-image-optimization` 0.0.5 (the opt-in `experimental.imgOptSafeMode`; not enabled here). No other package moved.
- `apps/web/AGENTS.md`: `next dev` 16.5 writes a second managed block on every start (a note about upgrade reminders). It is committed so a dev run leaves the tree clean, the same treatment the first block got.
- No change to `next.config.ts`. The only flag 16.5 removes, `experimental.lockDistDir`, is not set here.

## What 16.5 changes for this app (read from the docs shipped in the package, `apps/web/node_modules/next/dist/docs/`)

There is no 16.4 → 16.5 upgrade guide and the release lists no breaking change. Three defaults moved:

1. **Turbopack minifies each module before it decides chunk boundaries** (`experimental.turbopackMinifyBeforeChunking`, on by default from 16.5). Chunk boundaries move, so the bundle numbers move. Measured on this tree: see the pull request. If a later change needs the old boundaries, the option can be set to `false` — that is a config change with its own measurement, not a way to get under the bundle ceiling.
2. **Turbopack garbage collection is on by default** (`experimental.turbopackGc`). It affects memory during `next dev` and `next build`, not output.
3. **`next dev` synchronises its managed blocks in `AGENTS.md` on every start** (above).

Not adopted, all opt-in: `experimental.requestInsights`, `experimental.goRoutes`, `experimental.imgOptSafeMode`, `<Link prefetch="navigation">`, `next build --analyze`.

### One thing the docs do not say, found by the local gate

**The build's client-reference manifest changed form.** Up to 16.4, `.next/server/app/<route>/page_client-reference-manifest.js` was one assignment of a JSON literal. From 16.5 it is a small program — a string table and two helpers — that rebuilds the same object and assigns it with `??=`. `apps/web/tools/check-client-sentry.cjs` (the check that the browser Sentry init is in the bundle and that the chunks `/player` loads first parse at ES2020, the Chromium 83 floor) read the old form with a regular expression and stopped with "cannot read the /player client-reference manifest (format changed?)". It runs inside the required "Web typecheck + build" job, so the upgrade would have failed CI there. It failed closed, which is what a gate that cannot measure should do.

The check now runs the manifest in an empty `vm` context and reads what it leaves on `__RSC_MANIFEST` — it depends on the result, not on how the file spells it. Measured:

- On the 16.4.5 build the new reader gives the same answer as the old one (25 first-load chunks, 3163 KiB, the init in one root chunk).
- On the 16.5.1 build: 26 first-load chunks, 3162 KiB, all parse at ES2020, the init in one root chunk.
- Negative controls on a copy of the 16.5.1 build: `??=` appended to a first-load chunk → exit 1; the init string removed from the root chunks → exit 1; a manifest that is not a script → exit 2; a manifest that leaves nothing → exit 2.
- The whole build, not only the first-load chunks (a one-off measurement, not a gate): every client chunk parsed at the lowest edition that accepts it. 16.4.5: 2,223 chunks — 1,851 at ES2017, 372 at ES2018. 16.5.1: 2,237 chunks — 1,875 at ES2017, 362 at ES2018. None needs more than ES2018 in either build, so the app's own browser list (`Chrome >= 60` in `apps/web/package.json`) is still what the build compiles for.

Anything else that reads a file under `.next/` is exposed to the same kind of change on a minor release. The other readers (`git grep` over `apps/web/tools`, `apps/web/scripts`, `apps/web/tests`, `scripts` and the workflows) are `check-bundle-budget.cjs` (chunk sizes), `check-csp-prerender.cjs` (`prerender-manifest.json`), `check-help-prerender.cjs` (the prerendered help pages) and `tests/e2e-webserver.cjs` (`BUILD_ID` and the static folder). All four pass on the 16.5.1 build.

## The upgrade reminder — know this before 2026-12-15

Next ships a reminder (`experimental.agentUpgrade`, default `security`; it is already in 16.4.5, so this is not new behaviour). When `next dev` or `next build` is started **by a coding agent** it asks the npm registry whether the installed version has a known security advisory with a ready fix. If so, the command **stops once with exit code 1** and prints the recommendation; running the same command again within five minutes continues with a warning. A `next build` that no agent started returns before any network call (`build/index.js` passes no prompt signal; `nudge.js` returns on that), and `next dev` skips the lookup when it detects CI (`router-server.js`), so GitHub Actions and Vercel builds are not affected. A developer's own `next dev` does make the registry lookup, to show the notice in the dev tools.

So on 2026-12-15, after the advisories are published and until the patched release is installed, an agent's first local build stops. That is the signal, not a failure of the tree: retry once, then install the patched release.

## On 2026-12-15

1. `npm view next dist-tags` — the patched 16.5.x is the new `latest`. Confirm the number against the advisory on `github.com/vercel/next.js/security/advisories` (read through a read-only fetch agent).
2. Bump `next` and `eslint-config-next` to it, `pnpm install --no-frozen-lockfile`, and check the lockfile diff is again confined to Next's packages.
3. Read the advisory for anything beyond the version: a config change, a React version, a cache purge, and whether the item in "Vercel's Next.js integration" needs anything done on the Vercel project. A Vercel project setting is the owner's to change.
4. Whole gate, one push, one pull request, merge on green, then verify the Vercel deployment is READY and built from the merge commit.

A scheduled check in the Lead's session fires on 2026-12-15 at 14:05 UTC and repeats hourly until the release appears.

## The other two notices from the same message

- **GitLab's hidden block for AI agents on work-item pages** (GitLab 19.2 onward; reported 2026-12-10). Confirmed from GitLab's own merge requests: GitLab places a hidden block in the HTML of project and group work-item pages, and group and project "custom instructions" are rendered inside it, so people with those permissions can steer what an agent reading the page is told. This repository has no GitLab remote, pipeline or integration (`git grep -il gitlab` on master: a font licence text and an archived 2026-04 design note). Nothing to change. The rule that covers the class is already in `CLAUDE.md` §11: a session that reads untrusted pages holds no write, deploy or secret-bearing tool.
- **OpenAI ends self-serve fine-tuning on 2026-12-15** (moved up from 2027-01-06; confirmed on OpenAI's deprecations page: new jobs stop, the dashboard tab goes, `/v1/fine_tuning/jobs` and related paths shut down; existing fine-tuned models keep serving until their base model retires). The product does not fine-tune: no call to those endpoints and no fine-tuned model id anywhere (`git grep -niE "fine_tuning|fine-tun|finetun|ft:"` on master returns only the English word in interface copy).
- Read on the same OpenAI page, for the next pass over the model catalog (no change made here): `gpt-image-1` was retired on 2026-12-01 and `gpt-image-2` is listed for 2027-02-10, with `gpt-image-2.6-sunburst` / `gpt-image-2.6-flare` named as replacements. `DEFAULT_IMAGE_MODELS` in `apps/api/src/ai/ai-model-catalog.ts` is `gpt-image-2.5-sunburst → gpt-image-2 → gpt-image-1`; the chain falls through on a missing model, so pictures keep generating on the first entry, but its last entry is dead and its second has a date. `gpt-4o-mini` and `gpt-4.1` are listed for 2027-01-14; the catalog stops routing to a model two weeks before its shutdown date when the daily feed carries the date (`ai-model-catalog.ts`, `ai-model-sync.ts`) — worth one look in early January that the feed did carry it.
