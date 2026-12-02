# Public copy says only what the product is shown to do (2026-11-30)

Branch `claude/public-copy-claims`, cut from `origin/master` `2cd91e258`. Written by Claude Fable 5.2 in Claude Code. Published marketing and help content is a consequential class: **the owner approves the wording and merges.** Nothing here is pushed.

## Situation

Three groups of sentences on the landing page, sign-up, pricing, the printable guide and the help center said more than the code and the hardware record support:

1. **Clever.** The pages promised "Clever rostering", and the help article described classroom, bell-schedule, school and live-notification sync. The connection in the code creates and updates staff accounts on a nightly run or on demand, and nothing else. The Settings label read "Student rosters" although no student record is requested.
2. **Alert delivery.** Wording such as "in seconds", "instantly", "doesn't miss", "logged forever", "one-tap" and "keeps running even if the network goes down" stated outcomes that are not measured across a fleet, or that differ from the product (the phone trigger is a 3-second hold).
3. **Devices.** Help listed Apple TV, Roku and smart-TV browsers as supported. The player app is an Android app, and the hardware record (`apps/player/HARDWARE-QUALIFICATION.md`) lists specific Android display classes.

## What changed

Copy only, plus one guard test. No pricing, trial length, Terms, Privacy or other legal page was touched. No behaviour, route, schema, environment variable or workflow file changed.

| Area | Files |
|---|---|
| Landing | `apps/web/src/app/page.tsx`, `apps/web/src/components/marketing/IndustryShowcase.tsx` |
| Default page description (search-result text) | `apps/web/src/app/layout.tsx` |
| Pricing (device copy only) | `apps/web/src/app/pricing/page.tsx` |
| Printable guide | `apps/web/src/app/guide/getting-started/page.tsx` |
| Help center | `apps/web/src/content/help/` — `clever`, `pair-a-screen`, `getting-started`, `kiosk-hardening`, `emergency-system`, `emergency-broadcast` (en, es, zh), `playlists-and-schedules`, `menu-boards-pos`, `invite-users` |
| Catalogs (en + es + zh) | `apps/web/src/i18n/messages/en.json`, `es.json`, `zh.json` — 17 keys each, plus one Spanish-only correction |
| Settings label default | `apps/web/src/components/settings/integrations/catalog.ts` (fallback row name) |
| API message naming the Settings page | `apps/api/src/integrations/clever/clever.controller.ts` (one fixed string) |
| Guard | `scripts/__tests__/public-copy-claims.test.cjs` |

Decision taken on the Clever Settings entry: it is **renamed** to "Staff sync (Clever)" in all three languages rather than hidden. Hiding would have needed new behaviour. Note for the owner's decision: the page does **not** tell "Clever is not configured on this deployment" apart from "this account has not connected yet" — both show the same "Not set up" pill, and the status field that would distinguish them (`configured`) is returned by the API but not read by the page. A deployment without a Clever client only shows itself when **Connect to Clever** is pressed and the request is refused with a "not configured" message. Hiding the entry when `configured` is false would be a small page change; it was not built.

### Every changed sentence — English source pages

**`apps/web/src/app/page.tsx` (landing)**

| # | Before | After |
|---|---|---|
| L1 | Emergency alerts in a tap | Emergency alerts, hold to trigger |
| L2 | Every screen flips to a lockdown, fire / evacuation, or weather message in seconds — signed, audited, and hold-to-trigger so nothing fires by accident. | A lockdown, fire / evacuation, or weather alert goes to every connected screen as a signed push, with an automatic polling backup — audited, and hold-to-trigger so nothing fires by accident. |
| L3 | Runs on any screen | No proprietary hardware |
| L4 | Smart TVs, Android players, LED controllers, kiosks. No proprietary hardware to buy or maintain. | Supported Android displays, media players and LED controllers, plus desktop and ChromeOS browsers on a best-effort basis. |
| L5 | Google, Microsoft, SSO — sign-in works out of the box. K-12 districts get Clever rostering with staff sync built in. | Single sign-on with Google and Microsoft — staff sign in with the accounts they already use. |
| L6 | When seconds matter, it doesn't miss. | Built for the moment that matters. |
| L7 | Every action logged forever, viewable by admins | Every action logged for the life of your account, viewable by admins |
| L8 | Keeps running even if the network goes down | A screen already showing an alert keeps it through a network drop |
| L9 | Start from a polished template, change the text, recolor it to your brand — then drop it on any screen. | Start from a polished template, change the text, recolor it to your brand — then drop it on your screens. |
| L10 | *(closing headline)* Put it on every screen. | Put it on your screens. |

**`apps/web/src/app/layout.tsx` (default page description)**

| # | Before | After |
|---|---|---|
| M1 | Operating system for venues — content, screens, and emergency response on every display. | Operating system for venues — content, screens, and emergency alerts on your screens. |

**`apps/web/src/components/marketing/IndustryShowcase.tsx` (landing, industry picker)**

| # | Before | After |
|---|---|---|
| I1 | Every hallway, lobby, and classroom screen — plus the lockdown alert that flips all of them in seconds. | Every hallway, lobby, and classroom screen — plus a lockdown alert sent to every connected screen as a signed push. |
| I2 | One-tap lockdown, fire / evacuate, and weather alerts on every screen | Hold-to-trigger lockdown, fire / evacuate, and weather alerts on every connected screen |
| I3 | Clever rostering + SSO — staff sign in with what they already use | Google and Microsoft sign-in — staff sign in with what they already use |
| I4 | Drop new arrivals to every boutique instantly | Drop new arrivals to every boutique from one dashboard |
| I5 | Fitting-room and window displays from one dashboard | Fitting-room and window displays managed in one place *(reworded only so I4 and I5 do not end the same way)* |
| I6 | *(code comment)* reads "expensive" instantly | reads "expensive" at a glance |

**`apps/web/src/app/pricing/page.tsx` (device copy only)**

| # | Before | After |
|---|---|---|
| P1 | Runs on smart TVs, Android players & LED controllers | Runs on supported Android displays, media players & LED controllers |
| P2 | Any modern smart TV, Android player, Chromebox, or LED controller with a browser. There's no proprietary hardware to buy. | Supported Android displays, media players and LED controllers run the VenueOS player app. Desktop and ChromeOS browsers also work on a best-effort basis, without standby wake or remote app updates. For anything else, ask us before you buy — the full list is in the help center under "How to pair a new screen". |

**`apps/web/src/app/guide/getting-started/page.tsx` (printable guide)**

| # | Before | After |
|---|---|---|
| G1 | One screen with a browser (any Smart TV, Chromebook, or kiosk) | One screen: a supported Android display or media player, or a Chromebook or PC with a browser |
| G2 | Any web browser becomes a VenueOS display. You don't need special hardware — Smart TVs, Chromebooks on a wheeled cart, and existing wall-mounted kiosks all work the same way. | VenueOS runs as an app on supported Android displays, media players and LED controllers, and in a desktop or ChromeOS browser on a best-effort basis (a browser screen cannot be woken from standby or updated remotely). The Pair a screen help article has the full list. |
| G3 | *(step title)* Open the player URL on the screen — On your TV or Chromebook, open venue-os.app/player. | Start the player on the screen — On a supported Android display, open the VenueOS player app; on a Chromebook or PC, open venue-os.app/player. |
| G4 | …exactly like you would on a TV. | …exactly like you would on a Chromebook. |
| G5 | VenueOS can flash a lockdown, weather, or fire / evacuation message across every screen in your venue within seconds. | VenueOS sends a lockdown, weather, or fire / evacuation message to every connected screen in your venue as a signed push, with an automatic polling backup. |
| G6 | …banner within seconds, and the drill is recorded… | …banner, and the drill is recorded… |
| G7 | *(contents, chapter 1)* Pair a TV, media player, Chromebook, or kiosk in a few minutes. | Pair a supported Android display, media player or Chromebook in a few minutes. |
| G8 | *(contents, chapter 5)* Lockdown, weather, fire / evacuation — wired to every screen. | Lockdown, weather, fire / evacuation — sent to every connected screen. |

### Every changed sentence — help center

**`pair-a-screen.md`**

| # | Before | After |
|---|---|---|
| H1 | *(excerpt)* Turn an Android display, media player, Chromebook, or any browser-capable screen into a VenueOS display in a few minutes. | Turn a supported Android display, media player or LED controller, or a Chromebook or PC browser, into a VenueOS display in a few minutes. |
| H2 | VenueOS doesn't require special hardware. Any device with a modern web browser can become a signage display. | VenueOS has no proprietary hardware to buy. It runs as an app on the Android display classes listed below, and in a desktop or ChromeOS browser on a best-effort basis. |
| H3 | *(list)* Chromebooks and Chromeboxes in kiosk mode · Fire TV sticks, Roku (with web browser), Apple TV · Smart TVs with built-in Chromium browsers (Samsung, LG, Sony) · Raspberry Pi 4+ running Chromium in kiosk mode · Any Windows, macOS, or Linux computer in full-screen browser mode | Three tiers. **Supported — Android displays running the VenueOS player app.** "The player app is built for these display classes:" Goodview commercial displays: G43, GUQ55, GUQ65 and M86 (Android 11), M43 (Android 13), and one Goodview LCD model on Android 9 · Goodview DH43 double-sided display (Rockchip rk3288, Android 7.1) · MAXHUB L55VEC (Android 13) · Specific Rockchip-based media players and all-in-one displays: the rk3288 models on Android 7.1 and one rk3328 media player on Android 11. Other Rockchip devices are not covered — ask us for the model list · NovaStar Taurus LED controllers (Android 11). **Best effort — desktop and ChromeOS browsers:** Chromebooks and Chromeboxes in kiosk mode · Windows, macOS or Linux computers in full-screen browser mode, including a Raspberry Pi 4 or newer. "A browser screen plays the same content and receives the same alerts while its page is open. The main limits are that VenueOS cannot wake it from standby, and that there is no player app on it for us to update remotely — keeping the browser open and up to date is up to you. Other features that depend on the player app are not available in a browser either." **Anything else — ask us first:** "If your display is not on these lists, contact support before you buy or mount it and we will tell you whether it can run the player." |
| H4 | On a Chromebook, PC or smart TV with a browser, open `https://venue-os.app/player`. | On a Chromebook or PC, open `https://venue-os.app/player` in the browser. |

**`getting-started.md`**

| # | Before | After |
|---|---|---|
| H5 | …on a Chromebook, PC, smart TV browser or Raspberry Pi, open `venue-os.app/player`. | …on a Chromebook, PC or Raspberry Pi, open `venue-os.app/player` in the browser. |
| H6 | Your screens pick up the change within seconds over their live connection — no need to restart a display. | Connected screens pick up the change over their live connection — no need to restart a display. |

**`playlists-and-schedules.md`**

| # | Before | After |
|---|---|---|
| H7 | Screens pick up the change within seconds over their live connection — no need to restart a display. | Connected screens pick up the change over their live connection — no need to restart a display. |

**`kiosk-hardening.md`**

| # | Before | After |
|---|---|---|
| H8 | *(excerpt)* Lock down Chromeboxes, Fire TVs, and Raspberry Pi displays so the public can't escape to the browser or OS. | Lock down Chromeboxes, Raspberry Pi and touch displays so the public can't escape to the browser or OS. |
| H9 | Here are the configurations we recommend for each supported device. | Here are the configurations we recommend for browser-based screens. For the list of supported displays, see How to pair a new screen. |
| H10 | *(section "Amazon Fire TV", four steps: install a browser, open the player page, lock the home button with a kiosk app, disable the voice button)* | *(removed — Fire TV is not in the hardware record; it now falls under "ask us first")* |

**`emergency-system.md`**

| # | Before | After |
|---|---|---|
| H11 | A triggered alert instantly replaces whatever is showing on the targeted screens with the full-screen content you set up for that alert type. | A triggered alert replaces whatever is showing on the targeted screens with the full-screen content you set up for that alert type. It goes to every connected screen as a signed push, with an automatic polling backup (see **Redundancy** below). |

**`emergency-broadcast.md` and its `es` / `zh` translations**

| # | Before | After |
|---|---|---|
| H12 en | Screens receive the message within seconds over their live connection; … | Connected screens receive the message over their live connection; … |
| H12 es | Las pantallas reciben el mensaje en segundos por su conexión en vivo; … | Las pantallas conectadas reciben el mensaje por su conexión en vivo; … |
| H12 zh | 屏幕会通过实时连接在几秒内收到消息；… | 已连接的屏幕会通过实时连接收到消息；… |
| H13 en | Every send and every clear adds a permanent entry to the audit log. | Every send and every clear adds an entry to the audit log, kept for the life of your account. |
| H13 es | Cada envío y cada finalización agregan una entrada permanente al registro de auditoría. | Cada envío y cada finalización agregan una entrada al registro de auditoría, que se conserva mientras exista su cuenta. |
| H13 zh | 每次发送和每次解除都会在审计日志中留下一条永久记录。 | 每次发送和每次解除都会在审计日志中留下一条记录，并在您的账户存续期间一直保留。 |

**`menu-boards-pos.md`**

| # | Before | After |
|---|---|---|
| H14 | …you still have a beautiful, instantly updatable menu. | …you still have a beautiful menu you can update from the panel at any time. |

**`invite-users.md`**

| # | Before | After |
|---|---|---|
| H15 | If you use SSO, de-provisioning from your identity provider (Google Workspace, Entra, Clever) blocks login. | If you use SSO, de-provisioning from your identity provider (Google Workspace, Entra) blocks login. |

**`clever.md` — rewritten in full; please read the file.** What each old statement became:

| # | Before | After |
|---|---|---|
| C1 | *(title)* Connecting Clever for rostering | Staff sync with Clever |
| C2 | *(excerpt)* Auto-sync staff, classrooms, and bell schedules from your SIS via Clever's secure data API. | Keep staff accounts in VenueOS in step with your district's Clever directory. What the sync does, what it does not do, and how to connect it. |
| C3 | VenueOS uses Clever to keep staff accounts, classrooms, and bell schedules in sync — so you don't have to re-enter them every August. | VenueOS can use a district's Clever connection to create and update **staff accounts**, so you don't have to invite every person by hand. |
| C4 | *(none)* | This connection is in early access and may not be switched on for your account. Contact support before planning around it. If pressing **Connect to Clever** reports that Clever is not configured, it is not switched on for your account yet. |
| C5 | "What we sync": staff users; schools become child locations; sections / classrooms; bell schedules; terms / grading periods | "What the sync does": staff accounts; role updates on the next sync; leavers are counted as flagged and are **not** turned off automatically. "What it does not do": no classrooms, sections, bell schedules or terms; no locations from Clever schools; no live change notifications; no student records. |
| C6 | Settings → Connections → Student rosters; "Connect via Clever OAuth"; "the first sync kicks off automatically. Initial syncs for a 10-school district take about 5 minutes." | Settings → Connections → Staff sync (Clever); "Connect to Clever" (the button's real label); after connecting, press **Preview changes**, then **Sync now**. |
| C7 | Clever pushes deltas to us via webhook as changes happen, plus a full reconciliation nightly. | A sync runs once a night. You can also press **Sync now**… and **Preview changes** shows what a sync would do before you run it. |
| C8 | You can override individual users after they're created — the sync won't overwrite manual role changes. | The sync sets each synced person's role from Clever every time it runs. If you change a synced person's role by hand in VenueOS, the next sync sets it back to the mapped role — change the role in Clever instead. Every role change the sync makes is recorded in your audit log. |
| C9 | Existing users and classrooms stay put; … a full sync will reconcile any changes. | Existing accounts stay as they are; they just stop receiving updates. You can connect again later. |
| C11 | *(none)* | New section "Before your first sync": **Set up single sign-on first.** An account the sync creates has no VenueOS password and cannot set one through password reset, so that person can sign in only through single sign-on. **Existing accounts are matched by email.** If someone already has a VenueOS account with the same email address as their Clever record, the sync links that account to Clever and sets its role from the table below — including the account of the person who connects Clever. Press **Preview changes** first to see how many accounts would be updated. |
| C10 | Your Clever access tokens are encrypted… | …and it is removed when you disconnect *(added; the rest of the security list is unchanged apart from "roster records" → "staff records" and "never redistribute" → "do not pass … on")* |

**`apps/api/src/integrations/clever/clever.controller.ts`**

| # | Before | After |
|---|---|---|
| A1 | Clever connect failed. Start the connection again from Settings → Connections → Student rosters. | Clever connect failed. Start the connection again from Settings → Connections → Staff sync (Clever). |

### Every changed string — message catalogs (en, es, zh)

| Key (language) | Before | After |
|---|---|---|
| `settings.clever.subtitle` (en) | Connect your district’s Clever account to roster-sync users into VenueOS. | Connect your district’s Clever account to sync staff accounts into VenueOS. |
| `settings.clever.rosterSyncHeading` (en) | Roster sync | Staff sync |
| `settings.shell.tabs.rosters` (en) | Student rosters | Staff sync (Clever) |
| `settings.shell.jobs.clever.label` (en) | Sync student rosters (Clever) | Sync staff accounts (Clever) |
| `settings.shell.jobs.clever.keywords` (en) | clever, roster, students | clever, staff, sync, roster |
| `settings.cc.integrations.families.clever` (en) | Student rosters | Staff sync (Clever) |
| `settings.cc.integrations.pages.clever.title` (en) | Student rosters | Staff sync (Clever) |
| `settings.cc.integrations.pages.clever.description` (en) | Bring staff and student rosters in from Clever. | Bring staff accounts in from Clever. |
| `settings.cc.integrations.rows.clever` (en) | Clever roster sync | Clever staff sync |
| `settings.cc.integrations.blurbs.roster` (en) | Bring staff and student rosters in from Clever. | Bring staff accounts in from Clever. |
| `publicSite.help.categories.clever.description` (en) | Auto-sync staff and schedules from your SIS. | Sync staff accounts from Clever. |
| `publicSite.status.realtimeOk` (en) | Instant push active | Live push active |
| `signup.lead` (en) | Set up VenueOS for your {where} in under three minutes — then schedule every screen, and trigger an emergency alert across all of them in seconds. | Set up VenueOS for your {where} in under three minutes — then schedule every screen, and send an emergency alert to every connected screen with a hold-to-trigger button. |
| `signup.panel.alertsTitle` (en) | Emergency alerts in a tap | Emergency alerts, hold to trigger |
| `signup.panel.alertsDesc` (en) | Lockdown, fire / evacuate, and weather messages flip every screen in seconds. | Lockdown, fire / evacuate, and weather alerts go to every connected screen as a signed push, with an automatic polling backup. |
| `signup.panel.screensTitle` (en) | Runs on any screen | No proprietary hardware |
| `signup.panel.screensDesc` (en) | Smart TVs, Android players, LED controllers, kiosks — no special hardware. | Supported Android displays, media players and LED controllers, plus desktop and ChromeOS browsers on a best-effort basis. |
| `settings.clever.subtitle` (es) | Conecta la cuenta de Clever de tu distrito para sincronizar usuarios en VenueOS. | Conecta la cuenta de Clever de tu distrito para sincronizar las cuentas del personal en VenueOS. |
| `settings.clever.rosterSyncHeading` (es) | Sincronización de nombres | Sincronización del personal |
| `settings.shell.tabs.rosters` (es) | Listas de estudiantes | Sincronización del personal (Clever) |
| `settings.shell.jobs.clever.label` (es) | Sincronizar listas de estudiantes (Clever) | Sincronizar cuentas del personal (Clever) |
| `settings.shell.jobs.clever.keywords` (es) | clever, lista, estudiantes | clever, personal, sincronizar, lista |
| `settings.cc.integrations.families.clever` (es) | Listas de estudiantes | Sincronización del personal (Clever) |
| `settings.cc.integrations.pages.clever.title` (es) | Listas de estudiantes | Sincronización del personal (Clever) |
| `settings.cc.integrations.pages.clever.description` (es) | Trae las listas de personal y estudiantes desde Clever. | Trae las cuentas del personal desde Clever. |
| `settings.cc.integrations.rows.clever` (es) | Sincronización de listas con Clever | Sincronización del personal con Clever |
| `settings.cc.integrations.blurbs.roster` (es) | Trae las listas de personal y estudiantes desde Clever. | Trae las cuentas del personal desde Clever. |
| `publicSite.help.categories.clever.description` (es) | Sincronice automáticamente personal y horarios desde su SIS. | Sincronice las cuentas del personal desde Clever. |
| `publicSite.status.realtimeOk` (es) | Envío instantáneo activo | Envío en vivo activo |
| `signup.lead` (es) | Configura VenueOS para {where} en menos de tres minutos — luego programa cada pantalla y activa una alerta de emergencia en todas ellas en segundos. | Configura VenueOS para {where} en menos de tres minutos — luego programa cada pantalla y envía una alerta de emergencia a todas las pantallas conectadas manteniendo pulsado un botón. |
| `signup.panel.alertsTitle` (es) | Alertas de emergencia con un toque | Alertas de emergencia: mantén pulsado para activar |
| `signup.panel.alertsDesc` (es) | Los mensajes de confinamiento, incendio / evacuación y clima cambian todas las pantallas en segundos. | Las alertas de confinamiento, incendio / evacuación y clima llegan a todas las pantallas conectadas mediante un envío firmado, con una consulta automática de respaldo. |
| `signup.panel.screensTitle` (es) | Funciona en cualquier pantalla | Sin hardware propietario |
| `signup.panel.screensDesc` (es) | Smart TV, reproductores Android, controladores LED, quioscos: sin hardware especial. | Pantallas Android, reproductores multimedia y controladores LED compatibles y, con soporte limitado, navegadores de escritorio y ChromeOS. |
| `signup.panel.templatesDesc` (es only; en and zh already said "a screen") | Totalmente editables, con los colores de tu marca y listas para cualquier pantalla. | Totalmente editables, con los colores de tu marca y listas para tus pantallas. |
| `settings.clever.subtitle` (zh) | 连接你所在区域的 Clever 账户，将名册用户同步到 VenueOS。 | 连接你所在区域的 Clever 账户，将教职员工账户同步到 VenueOS。 |
| `settings.clever.rosterSyncHeading` (zh) | 名册同步 | 教职员工同步 |
| `settings.shell.tabs.rosters` (zh) | 学生名册 | 教职员工同步（Clever） |
| `settings.shell.jobs.clever.label` (zh) | 同步学生名册（Clever） | 同步教职员工账户（Clever） |
| `settings.shell.jobs.clever.keywords` (zh) | Clever, 名册, 学生 | Clever, 教职员工, 同步, 名册 |
| `settings.cc.integrations.families.clever` (zh) | 学生名册 | 教职员工同步（Clever） |
| `settings.cc.integrations.pages.clever.title` (zh) | 学生名册 | 教职员工同步（Clever） |
| `settings.cc.integrations.pages.clever.description` (zh) | 从 Clever 导入教职员工和学生名册。 | 从 Clever 导入教职员工账户。 |
| `settings.cc.integrations.rows.clever` (zh) | Clever 名册同步 | Clever 教职员工同步 |
| `settings.cc.integrations.blurbs.roster` (zh) | 从 Clever 导入教职员工和学生名册。 | 从 Clever 导入教职员工账户。 |
| `publicSite.help.categories.clever.description` (zh) | 从学生信息系统自动同步员工和课表。 | 从 Clever 同步教职员工账户。 |
| `publicSite.status.realtimeOk` (zh) | 即时推送已启用 | 实时推送已启用 |
| `signup.lead` (zh) | 三分钟内为{where}设置好 VenueOS——然后为每块屏幕排期，并在几秒内向所有屏幕发出紧急警报。 | 三分钟内为{where}设置好 VenueOS——然后为每块屏幕排期，并通过长按触发的按钮向所有已连接的屏幕发出紧急警报。 |
| `signup.panel.alertsTitle` (zh) | 一键发出紧急警报 | 长按触发紧急警报 |
| `signup.panel.alertsDesc` (zh) | 封锁、火警 / 疏散和天气消息可在几秒内切换所有屏幕。 | 封锁、火警 / 疏散和天气警报通过签名推送发送到所有已连接的屏幕，并有自动轮询作为备份。 |
| `signup.panel.screensTitle` (zh) | 任何屏幕都能运行 | 无需专用硬件 |
| `signup.panel.screensDesc` (zh) | 智能电视、Android 播放器、LED 控制器、自助终端——无需专用硬件。 | 支持指定的 Android 显示屏、媒体播放器和 LED 控制器；桌面和 ChromeOS 浏览器提供尽力而为的支持。 |

## Evidence

What each replacement sentence rests on:

| Sentence family | Where the product shows it |
|---|---|
| "signed push to every connected screen" | `apps/api/src/realtime/redis.service.ts` (`verifyWsHmac`) — the fan-out is signed and verified at the gate |
| "automatic polling backup" | the device-authenticated manifest carries the `emergency` field (root `CLAUDE.md`, Emergency section; `apps/api/src/emergency/CLAUDE.md`) |
| "a screen already showing an alert keeps it through a network drop" | `apps/web/src/app/player/emergencyInterlock.ts` and its tests — a cached manifest may raise an alert, never release one |
| "hold to trigger" | `apps/web/src/app/panic/page.tsx`, `HOLD_DURATION_MS = 3000` |
| "for the life of your account" | the audit table is append-only (migrations `audit_logs_immutable`, `audit_logs_block_truncate`); no retention job deletes audit rows (searched `apps/api/src` for `auditLog.deleteMany` and an audit retention setting: none) |
| "sign-in with Google and Microsoft" | `apps/api/src/sso/`, `apps/web/src/components/settings/people/SsoSettingsEditor.tsx`, help article `sso.md` |
| Clever: staff accounts only, nightly or on demand, preview first, role set on every run, leavers flagged only, token encrypted and removed on disconnect, role changes audited | `apps/api/src/integrations/clever/` — `clever.service.ts` (`mapCleverRole`, `syncTenant`, `previewSync`, `disconnect`, `recordRoleChange`), `clever-sync.cron.ts` (02:00 daily), `clever-http.client.ts` (requests admins, teachers and staff only), `clever-crypto.ts` (AES-256-GCM) |
| Device tiers | `apps/player/HARDWARE-QUALIFICATION.md`, "Hardware classes" table. The help says "supported" and "built for", not "certified" or "qualified": the qualification matrix in that file is not yet filled in |

Test evidence (all run in this worktree on 2026-11-30):

- **Guard, red:** with only the copy reverted to `origin/master` (`git checkout origin/master -- apps/web/src apps/api/src`, test file kept), `node scripts/__tests__/public-copy-claims.test.cjs` exits 1: 8 tests, 2 pass, 6 fail. The two scans report 31 offending passages (19 in pages and help, 12 in the catalogs): Apple TV 1, Roku 1, any smart TV 2, any screen 3 (+ es 2, zh 1), Clever rostering 2, Student rosters 2, instantly 3, doesn't miss 1, logged forever 1, one-tap 1 (+ es 1, zh 1), an alert "in seconds" 5 (+ es 2, zh 2). The four pinned-wording tests (Clever labels, Clever names outside the catalogs, Clever help scope, device tiers) fail too. A passage is a paragraph, counted once per phrase.
- **Guard, green:** with the copy restored (`git checkout HEAD -- apps/web/src apps/api/src`), the same command exits 0: 8 tests, 8 pass.
- **Negative control:** the red run above *is* the control — the fix (the copy) is reverted and nothing else; the guard goes red again, and green when the copy returns. The first test in the file also feeds the scanner a sample of every banned phrase, including wrapped and entity-spelled forms, and fails if any is not detected.
- **Wrapped text (repair round):** the guard first matched one source line at a time, so a phrase wrapped over two lines passed. It now collapses each paragraph to one line before matching. Shown with the guide's earlier two-line sentence ("…message / across every screen in your venue within seconds.") restored as the only offence: previous guard 6 of 6 pass (missed), current guard 7 pass, 1 fail. One-at-a-time reintroductions that each turn the guard red (7 pass, 1 fail), then restored: "Apple / TV", "Clever / rostering" and "alert reaches / every screen in seconds" wrapped over two lines; "doesn&#39;t miss"; a webhook sentence in the Clever article; the fallback name back to "roster sync"; `publicSite` removed from the scanned namespaces; "Fire TV" in the device list.
- `node --test scripts/__tests__/*.test.cjs` is the command the "Gate-script unit tests" step of the Build, Lint & Test job already runs, so the guard is picked up with no workflow change.
- `npx jest src/content/help src/components/marketing "src/app/\[schoolId\]/settings/integrations" src/app/signup src/app/pricing src/app/guide src/i18n` (in `apps/web`): 7 suites, 121 tests, all pass (re-run after the repair round). `node --test scripts/__tests__/*.test.cjs`: 135 of 135 pass.
- `node apps/web/tools/check-i18n-parity.cjs`: en, es, zh agree on 7691 keys. `node scripts/check-rulebook.cjs`: PASS. `node apps/web/tools/check-inset-serialization.cjs`: clean. `node apps/api/tools/check-env-declared.cjs`: 0 errors.
- Screenshots (WebKit 2272, 1280 px and 390 px wide, full page) of the landing page, sign-up, pricing, the printable guide and the four most-changed help articles were taken from a local development server and kept outside the repository for the owner's review. After the repair round the landing page, sign-up (with the form open), the guide and the pair-a-screen and Clever articles were taken again; the new device list, the "Before your first sync" section, the guide contents line and the closing headline were each found in the rendered page text at both widths.

## Investigation 1 — why the product copy was wrong

The sentences were written ahead of the features, as intent: the Clever article described a planned design (classrooms, bell schedules, live notifications) rather than the shipped connection; the device list was written when the player was a web page only and never revisited when the Android app became the product; delivery wording ("in seconds", "instantly") came from bench experience on one network, not from a fleet measurement.

## Investigation 2 — why our system let it ship

One gate did compare published copy with a record, and it passed the Clever claim: `scripts/check-capability-registry.cjs` (TRUTH-001, run by `capability-registry.yml`) scans the landing, sign-up and help surfaces, but it accepts any capability in a CONFIGURED state as claimable, and the registry listed `clever-rostering` as CONFIGURED with exactly the sentence this branch removes as its `publicClaim`. It has no phrases for device support or delivery wording. Apart from that gate, nothing compared published copy with the code or the hardware record. The help-content test checked structure and a few facts, the i18n gate checks key parity, not meaning, and marketing pages had no test at all. The rule "copy claims only what the evidence proves" was prose with no mechanism. The guard added here is a first mechanism: a fixed phrase list over the public pages, help center and public catalog namespaces. It catches the phrases named above coming back, including when they wrap over two lines inside a paragraph or spell the apostrophe as an entity. Its limits: it reads source text, not the rendered page, so a phrase assembled at run time from separate variables is not seen; a phrase split by a blank line is treated as two paragraphs; and it cannot judge a new overstatement in new words. Wording review by the owner stays part of the release of any public page.

## Risk

- Copy only; no route, schema, environment variable, workflow or emergency-path file changed. One API string (a redirect error message naming a Settings page) changed.
- The guard can fail a future pull request that uses a listed phrase in an innocent sense on a public page (for example "instantly" about a preview). The remedy is to reword, or to narrow the pattern with a stated reason in the same pull request.
- The landing page, pricing page and help articles are English-only today (only sign-up, the status page and three help articles have es/zh text); this change keeps that as it was.

## Rollback

Revert the pull request. There is no data, migration or configuration to undo.

## Unverified

- Not deployed; nothing here is on `master`. The pages were viewed on a local development server only, not on a production build or the live site.
- Sign-up: the English lead and panel strings have been seen rendered (WebKit, form opened with the public sign-up flag on a local server). The Spanish and Chinese sign-up and help strings were reviewed from source only — the locale switch did not apply on the local development server — and are otherwise covered by the catalog test and the parity check.
- Screenshots are WebKit only; Chromium was not run for this copy-only change.
- Spanish and Chinese wording was written by the model and not read by a native speaker.
- Other public surfaces were not rewritten and are outside the guard's scan: `apps/web/src/app/demo/branding/page.tsx` (page description says "we instantly re-skin the CMS"), the security page, the status page body, emails, and in-product (signed-in) strings such as the streaming setup text that names Roku and Fire TV as third-party devices.
- Signed-in strings outside this item still differ from the public device tiers and alert wording and are a named follow-up: in `screens.connect`, `pathAndroidHint` ("…or Android TV that runs apps itself"), `pathBrowserHint` ("anything with a web browser") and `browserStep1Body` ("Works on a smart panel"); `emergencyReadiness.detail` ("Instant delivery…"); `settings.cc.emergency.history.desc` ("recorded permanently").
- Taglines that say "every screen" in a general sense were left and are listed for the owner (decision 7): the hero "The operating system for every screen you run" (also the landing page title) and the strip "Built for every screen in".
- The Clever article's "Before your first sync" section was written from the sync and password-reset code; it was not exercised end to end.
- That the Clever connection behaves as the rewritten article says against a real district: the article now describes what the code does, which has been exercised against a test double only.

## Owner decisions

1. Approve or edit each sentence in the tables above (L1–L10, M1, I1–I6, P1–P2, G1–G8, H1–H15, C1–C11, A1 and the catalog rows).
2. Clever: keep the help article and the Settings entry (renamed "Staff sync (Clever)") with the "early access" note, or hide both until the connection has run against a real district. The page today cannot tell a deployment without Clever from an account that has not connected yet (see the decision note under "What changed"); hiding the entry when the API reports `configured: false` is a small page change that was not built.
3. "For the life of your account": confirm this is the retention promise you want published (today nothing deletes audit rows; a stated retention period would be a Terms/Privacy matter and was not touched).
4. "Built for the moment that matters." replaces the previous headline of the alert section — a wording choice, not a factual one.
5. Whether the demo branding page description should also lose "instantly" (left as is; outside this item's pages).
6. Whether Spanish and Chinese versions of the landing, pricing and the English-only help articles are wanted.
7. "Every screen" as a tagline: the hero line and page title "the operating system for every screen you run" and the strip "Built for every screen in" were left as brand lines. The closing headline (L10) and the default page description (M1) were changed to "your screens". Say if the two taglines should change too.
8. Single sign-on wording: L5 and I3 name Google and Microsoft only, as this item asked. The product also connects any OpenID Connect provider (the single sign-on help article names several), and the pricing page still says "Google, Microsoft & SSO sign-in". If you want the pages to agree, the candidate line is "Single sign-on with Google, Microsoft or any OpenID Connect provider".
9. The alert section on the landing page now reads "Built for safety" (pill) directly above "Built for the moment that matters." and uses "hold to trigger" four times across the card and the callout. An alternative headline that avoids the repeat: "Ready for the moment that matters."
10. The Spanish Settings tab label "Sincronización del personal (Clever)" is long for a tab; "Personal (Clever)" is the shorter candidate. Left as is pending a native reader.

## Review

### Author's own pass (before any verifier)

| Finding | Disposition |
|---|---|
| Device help said the listed classes are ones "every player release is checked against" — more than the hardware record shows | Fixed: now "The player app is built for these display classes" |
| Clever article said the connection "is switched on per district" — the switch is per deployment | Fixed: "may not be switched on for your account" |
| Landing still said "drop it on any screen"; Spanish sign-up panel said "listas para cualquier pantalla" | Fixed (L9 and the es row); the guard now also lists "on/to any screen" and its es/zh forms, allowing "any screen resolution" |

### Verifier round 1 — copy accuracy

| Finding | Disposition |
|---|---|
| Must fix: the device list put the DH43 under Goodview on Android 9/11/13 (the record has it in the rk3288 / Android 7.1 class) and read as covering any Rockchip player | Fixed (H3): models are listed per class, the DH43 has its own line, and the Rockchip line says other Rockchip devices are not covered and to ask for the model list. No customer or site is named |
| Must fix: the Clever early-access sentence pointed at a page state that does not exist, and this handoff gave the same wrong reason for renaming instead of hiding | Fixed (C4): the sentence now describes what pressing **Connect to Clever** reports. The decision paragraph under "What changed" and owner decision 2 are corrected |
| Must fix: the guide's contents list kept "wired to every screen" and "Pair a TV…" | Fixed (G7, G8) |
| Should fix: the single sign-on line drops the true generic claim | Not changed — the item named Google and Microsoft only. Raised as owner decision 8 with a candidate line |
| Should fix: remaining "every screen" variants | The closing headline (L10) and the default page description (M1) are reworded; the two taglines are owner decision 7 |
| Should fix: Clever article omits email matching and that synced accounts sign in only through single sign-on | Fixed (C11, "Before your first sync") |
| Should fix: "with two limits" in the browser tier implies parity elsewhere | Fixed (H3): "The main limits are…", plus one sentence that other app-dependent features are not available in a browser. The suggested extra line about a media player on any HDMI display was not added: it would be a new claim |
| Should fix: Spanish and Chinese wording | Fixed: es `signup.lead`, es and zh `signup.panel.screensDesc`. The es tab label is owner decision 10. A native read is still outstanding (Unverified) |
| Should fix: repeated "Built for" and "hold to trigger" in the landing alert section | Not changed; owner decision 9 offers an alternative |
| Should fix: signed-in strings contradict the public tiers | Outside this item; recorded as a named follow-up under Unverified |
| Should fix: record the findings, and that the English sign-up panel has been seen rendered | Done (this section; Unverified) |

### Verifier round 1 — test integrity

| Finding | Disposition |
|---|---|
| Must fix: the guard matched one source line at a time, so a phrase wrapped over two lines passed; the red count missed the guide sentence | Fixed: paragraphs are collapsed to one line before matching, with wrapped samples in the self-check. Red, green and the wrap control re-run (Evidence). The guide sentence is now reported |
| Should fix: other apostrophe spellings pass | Fixed: numeric and left-quote entities, the typographic left quote and the JSX `{"'"}` form are normalised, with samples |
| Should fix: removing `publicSite` from the scanned namespaces fails no test | Fixed: asserted in the scope test |
| Should fix: nothing guards the classroom / bell-schedule / webhook promise in the Clever article | Fixed: a test pins the "What it does not do" lines and fails if those words appear anywhere else in the article |
| Should fix: the Clever fallback name and the API message are unguarded | Fixed: a test reads both |
| Should fix: pin the rename positively | Fixed: the Settings tab label is matched in en, es and zh |
| Optional: "Fire TV" is not banned | Pinned in the device-list test only (the article must not name it); not added to the global list, so other articles may still mention third-party devices |
| A phrase split across a string concatenation passes | Fixed for the `'…' + '…'` form; a phrase assembled from separate variables is a stated limit (Investigation 2) |
| Handoff: state the guard's limits; list the code-comment edit as guard-driven | Done: Investigation 2 states the limits. Row I6 is a code comment changed only so the guard's scan of that file is clean; it is not visible copy |

### Round 2 must-fix items, fixed by the Lead (2026-12-02)

| Finding | Disposition |
|---|---|
| Several removed sentences could be restored with the guard green: an alert "in a tap", "message … within seconds" (en), "mensaje … en segundos" (es), "几秒内 … 消息" (zh), the es/zh "instantly" words, and a Clever/roster pair in either order | Fixed: rules added for each (bare English "instant" stays allowed: it is used truthfully in `IndustryShowcase.tsx` and `playlists-and-schedules.md`). The guard passes 8/8 on current copy. |
| Formatting between words (`**Clever** rostering`, `<strong>`, `It *doesn't* miss.`, `Apple{' '}TV`) got past `normalize()` | Fixed: tags are stripped, JSX space expressions become a space, markdown emphasis markers are removed. |
| Investigation 2 named the wrong cause; `capability-registry.ts` still carried the removed Clever sentence as `publicClaim`, so two gates disagreed | Fixed: Investigation 2 names `check-capability-registry.cjs` and why it passed. The `clever-rostering` entry's `publicClaim` is now `null`. Owner decision (follow-up): whether a CONFIGURED capability should count as publicly claimable at all. |

