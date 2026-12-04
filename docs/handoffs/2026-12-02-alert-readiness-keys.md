# API keys stay off alert configuration; readiness and delivery say only what is proven

2026-12-02 · branch `claude/alert-readiness-and-key-scope` · life-safety CHANGE class (the owner merges; different-vendor review; on-glass drill)

## Situation

Three related gaps on the alert path:

1. **API keys and alert configuration.** `/api/v1/emergency/*` refuses every API key (`API_KEY_DENIED_PATH_PREFIXES` in `apps/api/src/auth/jwt-auth.guard.ts`). The routes that decide what an alert shows and how it is wired sit in the `content` and `screens` scope families, so a key minted for a menu or POS integration (`content:write` / `screens:write`), or an unrestricted key, was not refused there: the tenant's alert boards, a screen's own emergency and drill content, GPIO relays and panic-button wiring, and floor plans with the screens placed on them.
2. **Readiness.** The readiness card printed "Ready, with gaps — an alert would be delivered today" with zero screens online, or with nobody able to send an alert, and the settings page's setup card printed "Your alerts are ready." on senders alone.
3. **Delivery.** The dashboard said "All screens are displaying the emergency override" from the trigger's own success. The "showing on N of M screens" summary (`apps/web/src/components/screens/alertDelivery.ts`, 2026-11-02) was never mounted, so an operator never saw which screens had proven the paint.

## What changed

Three commits, one per gap, a fourth for the help article, plus this note.

### 1 · `fix(api-keys): refuse API keys on alert configuration writes`

`apps/api/src/auth/api-key-alert-config.ts` (new), wired into `JwtAuthGuard` beside the emergency and identity refusals. For every API-key identity, scoped or unrestricted, **writes** (not GET / HEAD / OPTIONS) to the routes below answer 403 `API_KEY_ALERT_CONFIG_REFUSED`, before `req.user` is set, with an `API_KEY_REQUEST_DENIED` audit row (`reason: alert-config`, the key id, one row per key and route per window — the same suppression the scope denials use). A signed-in person is unaffected.

| What | Route(s) | How it is matched |
|---|---|---|
| Tenant alert boards, live and drill | `POST /api/v1/panic-content/:kind/assets`, `DELETE …/assets/:itemId` | prefix `/api/v1/panic-content` |
| Alert media upload | `POST /api/v1/assets/emergency-upload` | prefix |
| Which playlist each alert type plays | `PUT /api/v1/tenants/panic-settings` | prefix |
| Alerts on/off, location-based alerts | `PUT /api/v1/tenants/me/emergency-enabled`, `PUT /api/v1/tenants/me/location-based-emergency` | prefix |
| A screen's own emergency and drill content | `PUT /api/v1/screens/:id/emergency-content` | route pattern |
| GPIO output relays | `POST /api/v1/screens/:id/gpio-set` | route pattern |
| Panic-button (GPIO) wiring | `PUT /api/v1/screens/:id` whose body carries `config.wiring`, `config.gpioState`, `config: null`, or a `hardwareModel` field (any value) | route pattern + body keys (the handler's own allow-list keys; `hardwareModel` added in the repair round, see Review) |
| Floor plans and screen placement | `POST/PUT/DELETE /api/v1/floor-plans…` incl. `PUT/DELETE /floor-plans/:id/screens/:screenId` | prefix |
| A playlist, board or media file that **is** alert content | any write under `/api/v1/playlists/:id`, `/api/v1/templates/:id`, `/api/v1/assets/:id` | looked up: refused when `playlistEmergencyUse` / `emergencyContentUse` (`apps/api/src/emergency/emergency-content-use.ts`, the check the delete path already runs) names a use; for a playlist or board the check also covers every fleet copy made from it at any location (copies of copies, up to four generations; deeper is refused); refused when the lookup cannot run |

Paths are normalised the way the existing deny checks are (lower case, query stripped, percent-decoded, repeated slashes collapsed), so a spelling variant is refused too. The lookup runs after the scope check, so a request already refused costs no query; it reads the key's own tenant's row first (`tenantId` in the `where`), then the cross-tenant emergency-use check exactly as the delete path does. `/api/v1/assets/<route name>` (upload, presign, folders, …) is not looked up; any other segment is, so a route added later costs a lookup that finds nothing rather than skipping the check.

The developer settings page's line about API keys now says alert content, wiring and floor plans need a signed-in person too (`settings.cc.developer.apiKeysHumanOnly`, en / es / zh). After `origin/master` translated the key intro (`keysIntro`, which already says no key can trigger or clear an emergency), the line follows the intro and adds only the alert-setup sentence.

Every refused route carries `JwtAuthGuard` (class level on `TenantsController`, `AssetsController`, `FloorPlansController`, `PanicContentController`; method level on the `ScreensController` and `GpioController` handlers), so the refusal runs on each of them; the guard is not an `APP_GUARD`.

### 4 · `docs(help): the API article says alert setup is refused to every key`

The customer help article `apps/web/src/content/help/api-and-webhooks.md` ("Document only what an API key can really do") said only that emergency alerts cannot be sent with a key. It now names alert setup (alert content, GPIO and panic-button wiring, floor plans), the 403 code `API_KEY_ALERT_CONFIG_REFUSED`, the playlist case under "Replace a playlist's items", and the 403 row. English only, as the article has no es / zh copy. `help-content.test.ts` pins it: RED 1 failed / 29 before the article change, GREEN 29 / 29, negative control (403 row reverted) 1 failed.

**The search** that produced the list: every `@Controller` under `apps/api/src` whose file mentions emergency / panic / gpio / floor / drill / wiring / alert, each write route read; `grep -rn "wiring"` for every writer of `Screen.config.wiring`; `grep -rn` for writers of the tenant and screen emergency / drill playlist columns (`emergency-content-use.ts` field lists); the asset routes whose effect reaches an alert playlist (reject archives a file, and the manifest serves only `PUBLISHED` items). Added in the repair round: `hardwareModel` on `PUT /api/v1/screens/:id` (the only writer of that column besides the player's register path, which fills it only while it is unknown; the model decides whether a panic-button press may raise an alert — `hardwareCanRaiseGpioEmergency` in `screens/gpio.controller.ts` — and how the alert board is laid out, `screens/emergency-layout.ts`), found by `grep -rn hardwareModel apps/api/src`; and `POST /api/v1/playlists/:id/publish-to-fleet`, which rewrites each location's fleet copy in place (`playlist-distribution.service.ts`, `sourcePlaylistId`), found by `grep -n sourcePlaylistId` there — a location may wire its copy as an alert playlist, so the lookup follows the copies. Not alert configuration and not changed: `POST /screens/:id/gpio-event` (device-authenticated, a key is not a device credential), `/api/v1/panic-device/*` (its own cookie credential), `/api/v1/super/emergency-drill` (platform-staff only), `screens/bulk/*` (OTA / power / resync), the trigger and all-clear (already under `/api/v1/emergency`).

### 2 · `fix(emergency): readiness never says an alert would be delivered with no screen or sender`

- `apps/api/src/emergency/emergency-readiness.service.ts`: the verdict's critical items are now content, delivery, **screens** (missing = none paired or none online) and **staff** (missing = nobody able to send). Any missing → `NOT_CONFIGURED` ("Not ready"). The district rollup applies the same screens rule to each location.
- `apps/web/src/components/emergency/readinessVerdict.ts` (new): the card and the settings page read a report whose own critical items are missing as `NOT_CONFIGURED`, whatever verdict word arrives (covers the minutes between the web and API deploys).
- `apps/web/src/app/[schoolId]/settings/emergency/page.tsx`: "Your alerts are ready." only on the READY verdict. With both steps done and gaps left: "Both steps are done. See what is left in the readiness summary below." (`settings.cc.emergency.setup.stepsDone`, en / es / zh).

Display only: the verdict decides no behaviour anywhere in the API (`grep -rn NOT_CONFIGURED apps/api/src` outside the service: none for readiness).

### 3 · `fix(emergency): show what the screens proved`

- `apps/api/src/emergency/alert-delivery.ts` (new) + `GET /api/v1/emergency/active`: each alert carries `confirmedCount` — of the screens it reached, those whose current render proof is an accepted alert paint (`em:…` or `unconfirmed|em:…`, the hash the render-proof path writes with `PLAYER_EMERGENCY_PAINTED`) stamped at or after the alert was sent. `pending|em:…` (raised, not painted) never counts. Same query as before, two more columns (`lastRenderedHash`, `lastRenderedAt`).
- `apps/web/src/components/emergency/AlertDeliveryLine.tsx` (new): "Sent to N screens · X confirmed showing"; after the one-minute confirm wait, "N screens haven't confirmed — check them on the Screens page". With no count from the server, "Sent to N screens" and nothing about the glass. Mounted on:
  - the dashboard alert overlay (`EmergencyOverlay.tsx`, under each listed alert) — reads the overlay's existing list (15 s, visible-only, `refetchIntervalInBackground: false`);
  - the dashboard alert and drill banners (`ActiveAlertsDelivery.tsx`, mounted in `app/[schoolId]/dashboard/page.tsx`) — the same query key with `enabled: false` and the overlay's own query function: no request of its own;
  - `/panic` after a send (`app/panic/page.tsx`) — reads the page's existing all-clear watch, which now runs only while the page is visible and checks at once on return.
- Copy that claimed the glass now says what was done: "An emergency alert was sent to every screen." (dashboard banner), "The emergency alert was sent to every screen. Normal scheduling is suspended." (overlay), "An emergency alert was sent to some screens…", "Drill content was sent to the screens, with a DRILL banner…", en / es / zh.

No new or faster periodic call on a screen; no change to the trigger, the all-clear, the signed fan-out, `verifyWsHmac`, the manifest, the player or any audit row.

## Evidence

Machine: this sandbox (16 GB, 4 CPU). Node 22. Jest from `apps/api` / `apps/web`.

Scripted RED / GREEN / negative control (`evidence.py` in the scratch directory; every mutation restored, tree checked clean after each run). RED = the production files named put back to `origin/master` (`2f00cb001`), the new tests kept.

| Run | Files at `origin/master` / mutation | Specs | Result |
|---|---|---|---|
| RED-1 | `jwt-auth.guard.ts` | `jwt-auth.guard.api-key-alert-config.spec.ts` | **53 failed**, 37 passed / 90 — every key refusal fails; all 25 "signed-in admin still passes" and the 10 "integration writes keep working" pass |
| RED-2 | `emergency-readiness.service.ts` | readiness + district specs | **6 failed**, 40 passed / 46 |
| RED-2w | `EmergencyReadinessCard.tsx`, settings `emergency/page.tsx` | `readiness-one-source.test.tsx`, settings page test | **5 failed**, 19 passed / 24 |
| RED-3 | `emergency.controller.ts` | `emergency.targeting.spec.ts` | **2 failed**, 45 passed / 47 |
| RED-3w | `EmergencyOverlay.tsx`, `panic/page.tsx` | overlay delivery test, panic page test | **6 failed**, 33 passed / 39 |
| GREEN api | this branch | the four API specs | **183 passed** / 183 |
| GREEN web | this branch | the seven web suites | **92 passed** / 92 |
| NC1 | the route-level refusal unwired | guard spec | **36 failed** |
| NC2 | the alert-content lookup unwired | guard spec | **17 failed** |
| NC3 | the media-file lookup returns "not alert content" | guard spec | **6 failed** (the three asset routes × scoped / unrestricted) |
| NC4 | staff dropped from the critical items | readiness spec | **1 failed** (nobody can send) |
| NC5 | the web verdict helper trusts the verdict word | card + settings tests | **3 failed** |
| NC6 | `/active` counts every reached screen as confirmed | targeting spec `-t "confirmed showing"` | **1 failed** |
| NC7 | the paint proof ignores the send time | same | **1 failed** (a proof from an earlier alert) |
| NC8 | the web line ignores the server's count | overlay, panic, banner tests | **4 failed** |
| NC9 | the `/panic` watch ignores visibility | panic test `-t "hidden page"` | **1 failed** |
| RED-4 | help article before commit 4, new test kept | `help-content.test.ts -t "API docs match"` | **1 failed** / 29 |
| GREEN-4 | this branch | `src/content/help` | **29 passed** / 29 |
| NC10 | the article's 403 row loses "or alert setup" | same | **1 failed** |

Wider targeted runs on the branch: API `src/auth/jwt-auth.guard src/emergency/emergency-readiness src/emergency/emergency.targeting.spec.ts src/emergency/emergency.alert-identity.spec.ts src/api-keys` → 12 suites, **348 passed**; web `src/components/emergency src/components/screens/__tests__/alertDelivery.test.ts src/components/layout/__tests__/EmergencyOverlay src/app/[schoolId]/settings/emergency src/app/panic` → 13 suites, **217 passed**.

Gates (local): `check-i18n-parity` OK (7699 keys, en / es / zh), `check-tenant-isolation` OK (0 unscoped), `check-inset-serialization` OK, `check-mobile-perf` OK, `check-request-budget` OK, `check-rulebook` PASS, `check-env-declared` OK (no variable added).

E2E — prebuilt production server (`next build` with `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`, `E2E_PREBUILT=1`, one worker, no retries, Playwright 1.59.1). The build was made after the last change to web source; the later merge of `origin/master` (`beaf6db28`) changed one web unit test and no web source, and the built output was checked to contain this branch's strings.

| Engine | Specs | Result |
|---|---|---|
| Chromium (headless shell 1243) | the five Emergency path specs: `emergency-path`, `emergency-drill-paint-proof`, `emergency-instant-board`, `player-native-dual-video`, `player-offline-lazy-renderer` | **48 passed**, 1 skipped (the spec's own engine condition, unchanged here) |
| WebKit 2272 | the same five | **48 passed**, 1 skipped (the spec's own engine condition, unchanged here) |
| Chromium | `emergency-targeting`, `emergency-confirm-input` (both changed here) | **47 passed** |
| WebKit | the same two | **47 passed** |

After the merge: API targeted jest (`src/auth/jwt-auth.guard src/emergency/emergency-readiness src/emergency/emergency.targeting.spec.ts src/emergency/emergency.alert-identity.spec.ts src/api-keys src/player-ota/latest-release-has-apk.spec.ts`) → 13 suites, **355 passed**; API typecheck (`tsc --noEmit -p tsconfig.build.json`) clean (0 errors); the light gates above re-run, all OK.

### Repair round (2026-12-04)

Two refusals were missing (see Review). Commit `fix(api-keys): refuse a key's hardware-model write and writes that reach a location's alert copy`; RED = `apps/api/src/auth/api-key-alert-config.ts` put back to the previous branch head (`a19bd1d78`), the new tests kept. Command: `npx jest src/auth/jwt-auth.guard.api-key-alert-config` from `apps/api`.

| Run | Mutation | Result |
|---|---|---|
| RED-5 | `api-key-alert-config.ts` at `a19bd1d78` | **12 failed**, 96 passed / 108 — the two `hardwareModel` cases and the three fleet-copy cases (scoped and unrestricted key each), the `hardwareModel` matcher case, the depth cap; every "signed-in admin still passes" case and both new allowed publish-to-fleet controls pass |
| GREEN-5 | this branch | **108 passed** / 108 |
| NC11 | the `hardwareModel` body check removed | **5 failed** |
| NC12 | the fleet-copy expansion removed (source id only) | **7 failed** |
| NC13 | the depth cap answers "not alert content" instead of refusing | **1 failed** |
| RED-6 | help article at `a19bd1d78`, new assertions kept (`src/content/help/__tests__/help-content.test.ts`, from `apps/web`) | **1 failed** / 29 |
| GREEN-6 | this branch | **29 passed** / 29 |

After merging `origin/master` (`1b304d572`, 16 commits; one conflict in the developer settings page, resolved by keeping master's translated intro and adding the alert-setup sentence after it, now worded so it does not repeat the intro's emergency sentence):

- API targeted jest (`src/auth/jwt-auth.guard src/emergency/emergency-readiness src/emergency/emergency.targeting.spec.ts src/emergency/emergency.alert-identity.spec.ts src/api-keys src/playlists/playlist-distribution`): 15 suites, **374 passed**.
- API `tsc --noEmit -p tsconfig.build.json`: 0 errors. Web `tsc --noEmit`: 0 errors.
- Web targeted jest (`src/components/emergency src/components/layout/__tests__/EmergencyOverlay src/components/screens/__tests__/alertDelivery src/app/[schoolId]/settings/emergency src/app/panic src/content/help src/app/[schoolId]/settings/developer`): 14 suites, **246 passed**.
- Gates, all exit 0: `check-i18n-parity`, `check-tenant-isolation` (0 unscoped; the fleet-copy read carries a reviewed `ten-ok` note), `check-inset-serialization`, `check-request-budget`, `check-rulebook`, `check-env-declared`, `generate-env-docs --check`, `check-schema-has-migration` (schema unchanged).
- Web rebuilt (production, `NEXT_PUBLIC_API_URL=http://api.invalid/api/v1`) after the merge; E2E on that build: E2E-R2 below.

E2E-R2 — the rebuilt production build after the repair round and the merge (`E2E_PREBUILT=1`, port 3431, one worker, no retries; Playwright 1.59.1), the five Emergency path specs plus `emergency-targeting` and `emergency-confirm-input`, in one run per engine:

| Engine | Result |
|---|---|
| Chromium (headless shell 1243) | **95 passed**, 1 skipped (`emergency-drill-paint-proof.spec.ts` "a page reloaded under a persisted native hold…", the spec's own engine condition) |
| WebKit 2272 | **95 passed**, 1 skipped (`player-offline-lazy-renderer.spec.ts` "cached video loops after a cold boot without internet", the spec's own engine condition) |

None of the seven spec files' skip conditions is changed on this branch.

## Investigation 1 — why the product failed

1. **Key refusal by URL family.** The emergency refusal is a prefix on `/api/v1/emergency`, and scopes are granted per family (`content`, `screens`). Alert configuration was built inside those families (panic content under `/panic-content` in `content`, per-screen alert content and wiring under `/screens`, floor plans in `screens`), so a family grant reached it. Nothing listed "routes that change what an alert shows" as a set.
2. **Readiness graded the wrong pair as critical.** The verdict's critical set was content + delivery; screens and staff could only push it to NEEDS_ATTENTION, whose blurb promises delivery. The district spec pinned the wrong answer ("school with zero screens → NEEDS_ATTENTION"). The setup card's heading read only its own two steps.
3. **Copy from the trigger's success.** The banner and overlay sentences were written when the trigger returned, before paint proofs existed. The per-screen summary built on 2026-11-02 needs each screen's grade, which none of the three surfaces had, so it was never mounted; `/emergency/active` carried no proof counts.

## Investigation 2 — why our system let it reach a customer

1. The API-key spec pinned the emergency prefix and the identity prefixes, not the routes whose effect is on an alert; no review question asks "which routes change alert content, and who may call them".
2. A test asserted the over-claiming verdict, so the suite defended the bug.
3. No check ties a user-facing claim about screens to the evidence that proves it; and an unmounted component with a green test passes CI (the trap `apps/web/CLAUDE.md` rule 9 names — there is still no CI guard for unreachable modules).

## Risk

- **An integration that wrote alert content with a key now gets 403.** That is the intent; the code `API_KEY_ALERT_CONFIG_REFUSED` and the audit row say which key and route. A menu or POS integration's own playlists, boards and files are unaffected unless they are alert content.
- **Lookup cost:** a key's write under `/playlists/:id`, `/templates/:id` or `/assets/:id` adds 2–6 small indexed reads (the delete path's check). Keys only; signed-in traffic pays nothing.
- **Readiness reads stricter:** a new tenant with no screens and no sender now reads "Not ready" instead of "Ready, with gaps". Intended.
- **Confirmed count edge:** right after an alert replaces another on the same screens, a screen still re-posting the earlier alert's paint can count as confirmed for a few seconds (the paint identity is a page-side hash the server does not recompute). Both are alerts on the glass; the line says "confirmed showing", not which alert. The follow-up is to match the paint proof to the alert's own identity (its override id / alert id carried in the proof), not only to the send time.
- **Banner line needs the clear permission:** the dashboard banner's delivery line reads the overlay's query, which runs only for a user who may send the all-clear (`mayClear`). A viewer who cannot clear sees the banner without the line. The overlay and `/panic` are unaffected.
- **Fleet-copy lookup cost:** a key's write to a playlist or board now also reads its fleet copies (one indexed read per generation on `(tenantId, sourcePlaylistId)` / `sourcePlaylistId`, at most four). Keys only.
- **Hardware model by key:** an integration that set a screen's `hardwareModel` with a key now gets 403; the dashboard and the player's own detection are unchanged.
- **`/panic` watch while hidden:** the 5 s timer still ticks but makes no request; return to the page reads at once. The phone's own "All Clear" view appears on return rather than in the background.

## Rollback

Revert the merge commit (or any one of the three commits; they are independent). No schema change, no migration, no environment variable. The API answers `confirmedCount` additively; a web build without it ignores the field, and the web line without the field says "Sent to N screens".

## Unverified

- On-glass: not run here (no bench screens in this sandbox). The drill below is the proof that the count matches the glass.
- The district rollup does not grade senders per location (see Owner decisions).
- The `hardwareModel` and publish-to-fleet refusals are proven by the guard spec with a mocked database; no live publish-to-fleet across real locations was run. The drill's step 1 covers both.
- HTTP-level proof of the refusal against a running API with a real key: the guard spec drives `JwtAuthGuard.canActivate` with the request shape Express produces; every refused route carries `JwtAuthGuard` (checked per controller above), so this is the path, but no live request was sent.

## Drill steps (bench screens, test tenant, drill only)

Preconditions: a test tenant with three paired screens: two bench screens on the network (one APK, one browser player) and a third paired screen unplugged from the network. A SCHOOL_ADMIN who can send alerts is signed in on a desktop and on a phone. In Settings → Developer, an API key with `content:write` and `screens:write`. `/api/v1/health` reports the merge commit; `/api/v1/health/emergency-path` is OK. Drills only; no live alert at any step.

1. **Key refused, admin not.** With the key as Bearer:
   - `PUT /api/v1/screens/<bench screen>/emergency-content` with `{}` → 403, body code `API_KEY_ALERT_CONFIG_REFUSED`;
   - `POST /api/v1/panic-content/lockdown/assets` with `{}` → 403, same code;
   - `PUT /api/v1/floor-plans/<plan id>` with `{}` → 403, same code;
   - `PUT /api/v1/screens/<bench screen>` with `{"config":{"wiring":{}}}` → 403, same code;
   - `PUT /api/v1/screens/<bench screen>` with `{"hardwareModel":"<its current model>"}` → 403, same code;
   - with a district key: set a school's lockdown playlist (Settings → Emergency at the school, signed in) to the school's fleet copy of a district playlist, then `POST /api/v1/playlists/<district source id>/publish-to-fleet` with `{"screenIds":["<a school bench screen>"]}` → 403, same code. Control: publish an ordinary district playlist whose copies are not alert content → 2xx.
   Activity → All events shows `API_KEY_REQUEST_DENIED` rows naming the key, reason `alert-config`. Controls: the key's `PUT /api/v1/screens/<bench screen>` with `{"name":"<its current name>"}` → 200; `GET /api/v1/floor-plans` → 200. The signed-in admin changes the bench screen's lockdown content in the dashboard and it saves.
2. **Readiness.** Unplug both bench screens and wait 2 minutes. Settings → Emergency: the readiness card reads **Not ready**, and the setup card does **not** say "Your alerts are ready." (with both steps done it says "Both steps are done. See what is left in the readiness summary below."). Plug one bench screen back in and wait for it to check in: the card reads "Ready, with gaps" (or "Ready" if nothing else is open). Plug the second back in.
3. **Delivery on the dashboard.** From the dashboard, start a **LOCKDOWN DRILL** to all screens. Film both bench screens. The overlay lists the drill with "Sent to 3 screens · 0 confirmed showing", rising to **2** within one overlay refresh (15 s) of the two bench screens painting. In Activity, the number of distinct screens with a `PLAYER_EMERGENCY_PAINTED` row since the send equals the count. One minute after the send the line adds "1 screen hasn't confirmed — check it on the Screens page" (the unplugged screen). The drill banner on the dashboard, behind the overlay, carries the same line. Type CLEAR, **End Drill**: both bench screens return to content, a `CLEAR_EMERGENCY_DRILL` row is written, the overlay closes.
4. **Delivery on /panic.** On the phone, open `/panic`, switch to **Drill**, hold **Lockdown** to all screens. After the "Broadcasted" summary, within 5 s the page shows "Sent to 3 screens · X confirmed showing", X reaching 2 as above. Lock the phone for 30 s and unlock it: the line is current at once (the page reads on return, not while hidden). End the drill from the dashboard (CLEAR, End Drill); the phone shows its all-clear view.
5. **Copy.** During steps 3 and 4 no surface says "All screens are displaying"; the overlay says "Drill content was sent to the screens, with a DRILL banner."

## Owner decisions

1. **Unrestricted (pre-scope) keys.** This item refuses alert configuration to every key, scoped or not. Other tenant settings remain open to an unrestricted key as before. Decide whether to retire unrestricted keys on a date or to review the remaining tenant-settings routes one by one.
2. **Screen membership.** Deleting a screen, moving it to another location or regrouping it stays a `screens:write` action; this item's list covers alert content, wiring and floor plans. Decide whether those belong to a signed-in person too.
3. **District rollup senders:** per-location rows are graded on screens, not senders (district admins count as senders for every location below them, so a district viewer is one). Add a per-location sender count if wanted.
4. **`summarizeAlertDelivery`** (per-screen names, 2026-11-02) remains unmounted: none of these surfaces has per-screen grades. Keep for the Screens page, or delete.
5. **Customer help article.** Commit 4 changes `api-and-webhooks.md`, which customers read in the help centre; it ships with the merge. Approve the wording with the merge, or ask for it to be split out.
6. Merge (life-safety CHANGE class): owner's go after the different-vendor review and the drill above.

## Review

Needs a different-vendor review of all four commits, with the lenses life safety, security and integrity: the refusal list's completeness (the search above), that no refusal reaches a signed-in person or the device paths, that the lookup fails closed, that `confirmedCount` never counts an unpainted screen, and that no copy claims more than the proofs.

### Repair round (2026-12-04)

A different-model verification of `a19bd1d78` confirmed the route refusals, the readiness verdict, `confirmedCount`, the delivery line and the visible-only `/panic` watch, and found two refusals missing from item (1):

1. **`hardwareModel` on `PUT /api/v1/screens/:id`.** A key could set a known model with no GPIO inputs on a screen that has a panic button; `hardwareCanRaiseGpioEmergency` then refuses the alert from every press, and the value persists because the register path fills the model only while it is unknown. Fixed: the field (any value, including `null`) is refused with the other wiring keys (`SCREEN_ALERT_BODY_KEYS`).
2. **`POST /api/v1/playlists/:id/publish-to-fleet`.** It rewrites each location's fleet copy in place, and a location may wire that copy as an alert playlist; the lookup checked only the source id. Fixed: for a playlist or board, the lookup adds every fleet copy (`sourcePlaylistId`, copies of copies, up to four generations; a deeper chain is refused) before the emergency-use check, keeping the fail-closed catch. The source's own item writes and a board carried by the source are refused for the same reason.

Also addressed from the same review: merged `origin/master` again and re-ran the targeted suites, gates and the Emergency path specs on a rebuilt web build; the banner's `mayClear` dependency and the identity-match follow-up for the confirmed count are in Risk; the two new cases are in the search notes and the drill. Still needs the different-vendor review, the drill and the owner's go before merge.
