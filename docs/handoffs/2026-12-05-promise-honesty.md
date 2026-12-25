# 2026-12-05 — Copy that matches what the product does

Branch `claude/promise-honesty`, cut from `origin/master` (`bad67762a`). One commit per change, local only. Model: Claude Opus 5.5 (Claude Code, isolated worktree).

Each change makes the product or its help say what the code actually does. Behaviour changes are limited to: an extra flag in `GET /pos/providers`, a status code and message on the POS authorize route, two response headers on the audit CSV export, and a removed hint on the pairing splash.

## What changed

| Commit | Area | Change |
|---|---|---|
| `e324afbc9` | Pairing | The pairing splash showed "Or scan to pair from your phone" with a QR icon but drew no QR code. The hint, its CSS, the legacy-engine CSS rows and the unused `pairDeepLinkUrl` prop are gone. The help article no longer says the screen shows a QR code. The Connect-a-screen phone card now says to type the code on the phone (en/es/zh). The `/pair` intro and the `ConnectScreenCard` header comment now match. |
| `4c91f208f` | Pairing help | "Pairing codes are short-lived" is replaced by the truth: a code stays valid until the screen is paired and changes only when the player registers again. The help now advises pairing a new screen promptly. |
| `5decda706` | POS | `GET /pos/providers` adds `oauthConfigured` (the same check the authorize route makes) and `oauthSandbox` (Square, Clover). The tile shows "Not available yet" or "Test mode" instead of "Set up yourself", and the connect panel explains instead of offering a sign-in that cannot finish. The authorize route now answers 409 with a customer sentence, and the variable names go only to the server log. Before, it answered 503, which the web client retries behind its "reconnecting" banner. Spec: `apps/api/src/pos/pos-providers-oauth-ready.spec.ts`, red before the change and green after. |
| `113d783fd` | POS help | The help article splits the connect step by provider. Square, Clover, Lightspeed and Shopify use a sign-in window. Toast needs API credentials that Toast issues on request. The Toast connect form says where the credentials come from (en/es/zh). |
| `769bd155c` | Live video | Checked in code: the Live Stream widget plays YouTube links, including live and channel-live links (`streaming-url-parse.ts`). It plays Vimeo, including live events, and Twitch/Kick through the embed engine (`stream-source.ts`). The Settings → Live video "Add custom stream" form accepts only `.m3u8`. The page now leads with what it saves. It tells the reader to paste YouTube, Vimeo or Twitch links into the Live Stream widget, and its empty state no longer points to "below" (en/es/zh). |
| `8451fd64e`, then the follow-up commit after the handoff | Problem reports | The dialog said only "our team" would read a report. It now carries a separate notice, `bugReporter.processingNote`, saying the report and the reporter's email and organization are read first by an AI service that sorts it, then by our team (en/es/zh). The first commit put that sentence in `intro`, and `success-panel.test.tsx` failed: it bars internal vocabulary, including "AI", from the intro and success copy. The test was not changed. The notice moved to its own key and the intro went back to plain words. Behaviour is unchanged. |
| `04032d31b` | Activity export | The export still caps at 10,000 rows. The API reads one row past the cap, so it knows when the file was cut, and sets `X-Export-Truncated` and `X-Export-Row-Limit`. The Activity page treats the export as truncated when that header says so or when the list's own total for the same filters is over the cap. In that case it names the file `…-newest-10000.csv` and tells the user to narrow the dates (en/es/zh). The header is readable by the page only on a same-origin response, because CORS `exposedHeaders` was left unchanged, so the list total is the page's main signal. Spec added to `audit.controller.spec.ts`, red before the change and green after. |
| `dca02502d` | AI copy | Seven strings named one AI vendor: the sparkle button title, its dialog subtitle, three builder hints and the guided-form subtitle. They now say "AI", because the vendor depends on routing and on the tenant's own key, and board design never uses that vendor by default. The strings moved into `aiBoards.sparkle` and `aiBoards.guidedSubtitle` (en/es/zh). |
| `c5591d80f` | AI copy | The hourly-limit message offered "upgrade for a higher cap", which no plan provides, and said "this tenant". It now says the limit was reached and to try again in a few minutes (en/es/zh). Two misleading code comments are fixed. The first said design falls back to an Anthropic model; it routes to OpenAI and then Google. The second gave an old dollar default and board formula in the allowance header. |

## Choices made

- **No QR code on the splash.** The `qrcode` package is already a web dependency, so drawing one would have been possible. It would still not keep the promise: `/pair` does not read `?code=` from a link, so a scan would open an empty form. That fix belongs with the follow-up below. Adding a lazy chunk to the pre-register path on Chromium-83 panels was also not worth it for a promise that would still be broken. The dashboard's "Scan instead with phone" QR does work, because its URL is decoded by the `/pair` scanner, and it is left as it was.
- **POS state comes from the deploy, not a guess.** `oauthConfigured` reuses the authorize route's own function (`posOAuthConfigured` in `providers/registry.ts`), so the tile and the route cannot disagree.

## Follow-ups (not done here)

1. **Pairing codes should expire.** This needs an issue time on the code, rotation on the device's pairing poll, and a refusal in `POST /screens/pair`. It is an auth and schema change and needs the owner's go.
2. **`/pair` should work from a link and when signed out.** It should read `?code=` and prefill, redirect a signed-out phone to `/login` with a return URL, and move its strings into en/es/zh; today it is English-only. After that, a real QR code on the splash becomes worth adding.
3. **POS configuration in production.** Confirm, for each provider, that the production OAuth app exists and that `SQUARE_ENV` / `CLOVER_ENV` are `production`. Consider showing deploy-level `oauthConfigured` in `GET /api/v1/health/integrations`.
4. **Clover sold-out.** The Clover connector maps `hidden` / `available` on every hourly sync. `POS_LIVE_FACTS` and the help article still say Clover reports no sold-out items. Reconcile them after a test against a real Clover account. The help was left on the side that promises less.
5. **Translate offers Arabic with no right-to-left handling.** Either set `dir="rtl"` on translated text zones or remove Arabic. Either one changes behaviour, so it was not done here.
6. **Trial AI allowance.** Two boards for the whole trial, at the default of two per request, gives one attempt. This is a cost decision for the owner.
7. **Activity export.** Expose `X-Export-Truncated` through CORS if the export is ever served cross-origin without a matching list total, or stream the export in pages.
8. **Problem-report data.** Consider dropping the email and user id from the analyzer prompt, and aligning the privacy page and the DPA annex "when" text. That is a legal-copy change.

## Checks run

- API: `tsc -p tsconfig.build.json --noEmit`; jest `src/pos/*` and `src/audit/audit.controller.spec.ts`.
- Web: `tsc --noEmit`; jest suites that touch the changed files (listed in the session report).
- Guards: `check-i18n-parity`, `check-tenant-isolation`, `check-mobile-perf`, `check-rulebook`, `check-inset-serialization`, `check-taurus-safety`, `check-env-declared`.
- Not run: `next build`, WebKit e2e and an on-glass check of the pairing splash.
