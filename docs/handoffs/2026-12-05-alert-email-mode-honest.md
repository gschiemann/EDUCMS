# The "Alert emails" switch says when alert emails are not being sent yet (2026-12-05)

**Status.** Branch `claude/alert-email-mode-honest`, cut from `origin/master` `bad67762a`. One commit (code, tests, this file). Not pushed, no pull request. Nothing under `apps/api/src/emergency/` changes and nothing about what is sent changes, so this is not life-safety CHANGE class. The owner approved the change in writing for this batch.

## Why

Account → Notifications → **Alert emails** reads "Email me when a screen goes offline, stops showing content, or an emergency alert is sent", and is ON by default for every administrator. The sender (`apps/api/src/notifications/customer-alerts/`) runs in the mode `resolveAlertMode()` reads from `CUSTOMER_ALERT_EMAILS_MODE`: `shadow` is the default and an unknown value reads as shadow; `CUSTOMER_ALERT_EMAILS_DISABLED=1` forces `off`. In `shadow` only `PLATFORM_ALERT_EMAILS` receives "[shadow] would have sent to …" copies; in `off` nobody does. Either way the administrator who sees the switch on gets no email, and the card did not say so.

## What changed

- **API, `apps/api/src/notifications/notifications.controller.ts`.** `GET /api/v1/notifications/alert-emails` (and the `PUT`, which answers with the same body) now also returns `mode` (`'off' | 'shadow' | 'on'`, from the existing `resolveAlertMode()`) and `live` (`mode === 'on'`). Read-only: no new environment variable, no change to the mode default, no change to who is emailed or when.
- **Web, `apps/web/src/components/notifications/AlertEmailSettings.tsx`.** Unless the response says `live: true`, the card shows an amber "Not active yet" note under the switch: VenueOS is not sending alert emails yet, the person's choice is saved and applies once they are turned on, and emergency alerts still reach the screens as usual. The note is tied to the switch with `aria-describedby`. A missing `live` (an API deployed before this change, since Vercel and Railway deploy separately) reads as not live, so the card never over-promises. The switch stays usable: the preference is still the person's own and takes effect the moment the mode moves to `on`.
- **`apps/web/src/hooks/use-api.ts`.** `AlertEmailPrefs` gains optional `mode` and `live`.
- **Copy, en / es / zh.** `account.alertEmails.notLiveTitle` and `account.alertEmails.notLive`.
- **`docs/ENVIRONMENT.md`.** The hand-kept customer-alert-emails row names the two new response fields and the card's behaviour (outside the generated block).

The card is mounted by `apps/web/src/app/[schoolId]/account/page.tsx` (`<AlertEmailSettings />`), unchanged.

## Evidence

- `apps/api/src/notifications/notifications.alert-emails.spec.ts`: default (unset → `shadow`, `live: false`), `on` → live, `shadow`, `off`, an unknown value (`onn`) → shadow, the kill switch over `on` → `off`, and a `PUT` answering with the live state. Against the previous controller: 8 failed, 4 passed. With the change: all pass.
- `apps/web/src/components/notifications/__tests__/AlertEmailSettings.test.tsx`: live → no note and no `aria-describedby`; `shadow`, `off` and a response without the field → the note, tied to the switch; not live with the switch off → the note; not live → the switch still saves. Against the previous component: 4 failed, 7 passed. With the change: 11 passed.
- Also run, all passing: API jest `src/notifications`, `src/emergency/emergency.alert-emails.spec.ts`, `src/config/env-schema.spec.ts` (427 tests); web jest `src/components/notifications` and the account page tests (85); API `tsc -p tsconfig.build.json`; web `tsc`; `check-i18n-parity`, `check-tenant-isolation`, `check-env-declared`, `generate-env-docs --check`, `check-schema-has-migration`, `check-pill-rules`, `check-mobile-perf`, `check-rulebook`.

## Not verified

- No browser render. The note was checked in jsdom only, not in WebKit or on a phone.
- The production value of `CUSTOMER_ALERT_EMAILS_MODE` was not read. If it is already `on`, the note never shows.
- CI has not run; the branch is not pushed.

## Rollback

Revert the commit. No schema change, no migration, no new environment variable. An older web build ignores the two new fields.

## Going live later

When the owner sets `CUSTOMER_ALERT_EMAILS_MODE=on` in Railway, the note disappears for everyone on the next read of the route (the web caches it for five minutes). Nothing in this change needs to be undone for that.
