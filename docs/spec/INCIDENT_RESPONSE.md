# Incident Response Runbook — VenueOS (EDU CMS)

**Status:** Current / living. **Last verified:** 2026-05-29 (that date covers
the sections other than 2a; section 2a was added on 2026-11-30, written from the
source code and not yet walked by a person on a bench organisation).
**Scope:** security breaches, false / failed **emergency** fires (life-safety),
and data leaks. Reuses the existing recovery procedures rather than inventing
new ones: rollback lives in `docs/BACKUP_AND_ROLLBACK.md`; deploy/health
recovery lives in docs/DEPLOY.md ("Deploy reliability"). This runbook is the
**incident wrapper** around those tools: detect → contain → eradicate →
recover → communicate → post-mortem.

**Severity ladder:**
- **SEV-1** — life-safety (false or failed emergency alert) OR confirmed
  cross-tenant data breach OR full auth bypass. All hands, immediate.
- **SEV-2** — single-account compromise, single-tenant data exposure, payment
  integrity issue, or API down for the fleet.
- **SEV-3** — degraded feature, contained abuse, no data/safety impact.

**Roles (assign at declaration, even if one person wears all hats):** Incident
Commander (owns the call), Comms Lead (district + internal), Scribe (timeline →
becomes the post-mortem). For VenueOS today the lead engineer is IC by default.

---

## 1. Detection — how an incident surfaces

| Source | Watch for |
|---|---|
| Sentry | 5xx spike, `AllExceptionsFilter` captures, auth-error bursts |
| Railway logs | `[security] refusing to start`, CSRF_BLOCK floods, `DROPPED unverified message` on a WS channel, DB pool timeouts |
| `/api/v1/health` + `/health/ready` + `/health/emergency-path` | liveness 200 but `db`/`redis` degraded; readiness 503; emergency-path failing |
| `prod-smoke.yml` / Vercel cron `/api/cron/keepwarm` | post-deploy smoke red; keepwarm non-200 |
| Audit log (`/audit`) | unexpected `TRIGGER_EMERGENCY`, mass role changes, AI-key changes, license ops |
| District report | "the screens are showing a lockdown and there's no emergency" / "we triggered and nothing happened" |
| GitHub push protection (server-side, pre-push) + gitleaks in CI — the git hooks themselves do NOT run gitleaks | secret committed to the **public** repo |

**The `DROPPED unverified message` log line is a security signal** — it means
something published to a `tenant:*`/`group:*`/`device:*` Redis channel without a
valid HMAC (`redis.service.ts:139`). One-off can be clock skew; a sustained
stream means a compromised Redis or a forged-publish attempt → treat as SEV-1.

---

## 2. SEV-1 · False emergency fired (a lockdown/evac alert is showing and shouldn't be)

**This is life-safety. Speed beats elegance. The all-clear path is the primary
containment tool — it is faster and safer than a rollback.**

1. **CONTAIN — clear the alert.** Issue an **all-clear** for the affected scope
   via the dashboard / mobile panic page →
   `POST /api/v1/emergency/:overrideId/all-clear`. This clears
   `Tenant.emergencyStatus`, publishes a signed `ALL_CLEAR`, and screens
   reconcile within ~10 s (WS + manifest-poll backstop).
2. **VERIFY** screens returned to normal content (spot-check a few; the manifest
   poll guarantees convergence even if a WS message was missed).
3. **IDENTIFY the source** from the immutable `AuditLog`: the
   `TRIGGER_EMERGENCY` row carries `userId`, scope, severity, timestamp
   (`emergency.controller.ts:441`). Was it (a) an authorized operator mistake,
   (b) a compromised account, or (c) a forged publish (look for
   `DROPPED unverified message` — if the message was *accepted*, the HMAC was
   valid, so the secret or an operator account is the issue, not Redis)?
4. **ERADICATE per cause:**
   - Operator mistake → coach; no system change.
   - Compromised account → §3 (revoke + reset).
   - Forged-but-valid signature → the signing secret is compromised → **rotate
     `DEVICE_SECRET_KEY`** (the HMAC key, `redis.service.ts:14`) immediately;
     redeploy; treat as full SEV-1 secret-rotation (§4).
5. **DO NOT** weaken the emergency safeguards to "make it stop" — never disable
   the HMAC gate, never skip the audit write (apps/api/src/emergency/CLAUDE.md).

## 2a. VenueOS staff · clearing a stuck or false alert on a customer's screens

Use this when a customer reports an alert that should not be showing, or one that
will not go away, and asks VenueOS for help. It is the staff-side detail of step 1
above. An agent session never does any of this: a live all-clear in production is
the owner's (or a named staff member's) own action.

**Order matters. The customer clears first; VenueOS clears only when nobody at the
customer can.**

1. **Ask the customer's administrator to clear it.** They can do it faster than we
   can, and the person on site knows whether the alert is real. Stay on the phone
   and have them:
   - look at what is active before clearing (the dashboard's active-alerts panel
     in the workspace the alert was raised in, or the active-alerts sheet on
     `/panic`): which alert type, which location, live or drill. A district
     administrator in the organisation's workspace does not see a school's own
     all-screens alert in the dashboard panel; it shows in `/panic`'s
     active-alerts sheet, or in the panel after switching into that school;
   - confirm with the person who raised it, or with the school or site concerned,
     that it is safe to clear. A real alert is never cleared to tidy up a screen;
   - send the all-clear. On the dashboard: in **Active alerts**, choose the
     alert to end, type `CLEAR`, then press **Terminate Emergency (All Clear)**
     (for a drill the button reads **End Drill (All Clear)**). On `/panic`:
     open the active alerts, choose **End alert**, then press and hold **Hold to
     send all-clear** for 3 seconds.
   If the all-clear is refused with "the alert changed" (HTTP 409
   `ALERT_CHANGED`), a different alert is now the active one: have them reload,
   read the list again and clear the alert that is actually listed. If the
   district's all-clear leaves one school's alert up, that school holds its own,
   separate alert: it is cleared at that school, after phoning the school.
2. **If no administrator at the customer can be reached**, a VenueOS super
   admin clears it under break-glass, but only once the alert is confirmed false
   or stuck by a person who can see for themselves: the person on site who
   reported it and, if reachable, the person who raised it. A report passed on
   second-hand is not a confirmation. **In doubt, the alert stays up** and you
   keep trying to reach the customer.
   1. Sign in and open the **Owner console → Customers →** the customer, the
      **Setup access** tab (`/super/customers/<id>#customer-access`), card
      **Support access**. An organisation marked internal needs no grant; skip
      to step 4.
   2. Read what the card shows, because it decides the next move:
      - **Nothing open** (the request form is shown): choose **Emergency access
        (break glass)**, below the form.
      - **"Request sent … waiting for the customer's administrators"**: the
        break-glass button is not shown while a request is waiting. Choose
        **Withdraw request** first; the form and the break-glass button then
        appear.
      - **"Access granted until …"** with *Whole organization*, or with a list
        of locations that includes the one holding the alert: use that grant. A
        second one is refused (HTTP 409 `SUPPORT_ACCESS_ALREADY_ACTIVE`).
      - **"Access granted until …"** for other locations only, or for locations
        when the alert was raised on the organisation itself: that grant does
        not reach the alert (the all-clear is refused with HTTP 403
        `SUPPORT_ACCESS_REQUIRED`), and break-glass is refused while it is
        active. Choose **End our access** first, then **Emergency access (break
        glass)**.
   3. **Type the reason.** It is mandatory, the customer sees it, and it is
      written to their audit log: say what is on the screens, who reported it
      and who was tried first. Confirm with **Open emergency access**. The grant
      covers the whole organisation, lasts **60 minutes** and cannot be longer.
      The organisation's administrators (district administrators anywhere in
      the organisation, and school administrators on the organisation itself)
      are emailed at once and a banner shows in their dashboard; they can end
      the access themselves from Settings → Advanced → VenueOS support. A school
      administrator at a single location is not on that email: tell them by
      phone.
   4. With the workspace switcher, switch into the workspace **the alert was
      raised in**: the location for a location's own alert, the organisation only
      for an alert raised on the organisation. The customer's report, or the
      `TRIGGER_EMERGENCY` row's location in the audit log, says which. In the
      organisation's workspace a location's own all-screens alert neither locks
      the dashboard nor appears in **Active alerts**, so "no panel" means the
      wrong workspace, never "nothing is active". `/panic` opened in the
      organisation's workspace lists every location's alerts.
   5. **Look before clearing.** In the dashboard's **Active alerts** panel read
      every alert listed: type, location, live or drill, and when it was raised.
      Clear only the alert the customer reported.
   6. Send the **all-clear** for that alert from the same panel: choose the
      alert, type `CLEAR`, then press **Terminate Emergency (All Clear)** (for a
      drill, **End Drill (All Clear)**). Do not use any other route: no database
      edit, no restart, no rollback and no kill switch is a way to end an alert.
3. **Verify on a screen.** Ask someone on site to look at a screen, or check the
   screens' cards in the dashboard: normal content is back and no alert state is
   shown. A screen that was offline keeps its alert until it reconnects and
   receives the all-clear; it is not cleared by waiting. If a reachable screen
   still shows the alert a minute after the all-clear, treat it as a product
   failure (SEV-1) and escalate to the owner.
4. **Verify in the audit log** (Activity → All events; the break-glass row is on
   the organisation, the others on the organisation or location you worked in).
   These rows must exist, in this order:
   - `SUPPORT_ACCESS_BREAK_GLASS`: who opened access, the reason, the expiry.
     It is absent when the customer cleared the alert themselves, when the
     organisation is internal, and when staff used access the customer had
     already given; that access shows as `SUPPORT_ACCESS_APPROVED` or
     `SUPPORT_ACCESS_INVITED` instead;
   - `SUPPORT_ACCESS_ACTION`: one per change made under the grant;
   - `CLEAR_EMERGENCY` (for a drill, `CLEAR_EMERGENCY_DRILL`): the all-clear,
     carrying the grant id when staff sent it.
   The original `TRIGGER_EMERGENCY` row (for a drill, `TRIGGER_EMERGENCY_DRILL`)
   names who raised the alert and from where; that is the start of the cause
   analysis in step 3 of section 2.
5. **Close the access.** When the screens are verified, choose **End our
   access** on the same card instead of letting the hour run out
   (`SUPPORT_ACCESS_REVOKED`). A grant that lapses by itself is recorded as
   `SUPPORT_ACCESS_EXPIRED`.
6. **Tell the customer** what was cleared, by whom and when, and write the
   incident file (`docs/incidents/README.md`).

What break-glass is not: it is not a way to look around a customer's account, and
it is not for an alert the customer could have cleared. Each use is a logged event
the customer is told about; expect to explain it.

## 2b. SEV-1 · Emergency FAILED to fire (operator triggered, screens didn't change)

1. **Check `/api/v1/health/emergency-path`** — it verifies DB + WS-signer chain.
   If red, the trigger never signed/published.
2. **Confirm the trigger was recorded** (`AuditLog` `TRIGGER_EMERGENCY`). If the
   row exists but screens didn't update → fan-out/transport issue.
3. **Redis down?** The HTTP-polling backstop still carries the live
   `emergency` field in each screen's manifest — screens converge on the next
   poll. If polling is also failing, the API itself is down → §5.
4. **Re-trigger** once the path is green; verify on a screen.
5. Treat any "emergency did not reach screens" as SEV-1 even after recovery —
   it is the worst failure mode this product has.

## 3. SEV-1/2 · Account compromise / auth bypass

1. **CONTAIN — revoke the session(s):**
   - Single token: logout SADDs it to `jwt_revoked_list`; the guard denies on
     every request and **fails closed** (`jwt-auth.guard.ts:100-126`).
   - All of a user's sessions: trigger a **role/privilege change** (or a
     dedicated revoke-all) so the per-user **invalid-before epoch** rejects
     every token issued earlier (`jwt-auth.guard.ts:113-118`).
2. **Force a password reset** for the account; require MFA re-enrollment if the
   MFA secret may be exposed.
3. **Scope the blast radius** from `AuditLog`: what did the actor touch? Any
   cross-tenant access (should be impossible via app-layer scoping — if it
   happened, that's a SEV-1 isolation bug → §6).
4. **If the bypass was systemic** (e.g. a guard regression), roll back to the
   last-good tag (`docs/BACKUP_AND_ROLLBACK.md`) and patch forward.

## 4. SEV-1 · Secret exposure (committed key, leaked env)

The repo is **PUBLIC** — a committed secret is live to the world immediately.

1. **Rotate the exposed secret** (Railway/Vercel env) — for the two device secrets ONLY through a rotation window (new value as primary, old value in `DEVICE_*_PREVIOUS`, per `docs/SECRET-ROTATION.md`); a straight swap stranded 14 screens on 2026-10-23:
   - `JWT_SECRET` / `SESSION_SECRET` → invalidates all sessions (users
     re-login); acceptable cost.
   - `DEVICE_SECRET_KEY` (WS HMAC) / `DEVICE_JWT_SECRET` → windowed rotation (`docs/SECRET-ROTATION.md`, `node scripts/railway-rotation.mjs`): Resync the fleet inside the window and `finish` only when no live screen lacks a new-key token — NEVER a straight swap plus re-pair;
     this is the emergency-signing key, so prioritize it.
   - `STRIPE_*` → rotate in Stripe + env; re-point the webhook secret.
   - Provider keys (Resend / AI / Clever / Square) → rotate at the provider.
2. **Redeploy** so the boot-time `requireSecret()` picks up the new value
   (`security/required-secret.ts`).
3. **Purge the secret from git history** if committed (BFG/filter-repo) and
   force-push; confirm gitleaks is green.
4. **Review** for any use during the exposure window (provider dashboards,
   `AuditLog`).

## 5. SEV-2 · API down / fleet can't reach the server

Follow docs/DEPLOY.md "Deploy reliability":
1. `curl https://<railway-api>/api/v1/health` — if 502, the container is down
   (health always returns 200 when merely degraded).
2. **Railway → Deployments → Restart latest** (auto-restart covers most blips:
   10 retries / 300 s). Do **not** weaken the restart policy.
3. **DB errors** → Supabase pooler hiccup; confirm `DATABASE_URL` has
   `connection_limit>=10&pool_timeout>=20` (boot now refuses without it,
   `main.ts:156-178`; memory: `connection_limit=1` was the silent killer).
4. **UI "can't reach server"** → check `NEXT_PUBLIC_API_URL` in Vercel.
5. **Emergencies still work with Redis down** (HTTP-polling fallback) — don't
   panic-disable realtime.

## 6. SEV-1 · Cross-tenant data leak

Tenant isolation is **app-layer** (Prisma `tenantId` scoping), so a leak means a
missing filter or an authz regression, not a DB-policy failure.
1. **CONTAIN** — if a specific endpoint is leaking, disable/guard it (feature
   flag or hotfix) and redeploy.
2. **Quantify** via `AuditLog` + logs: which tenants' data, which records, who
   accessed.
3. **Eradicate** — add the missing `where: { tenantId }` / ownership check;
   add a regression test (`TEST_STRATEGY.md` §4 cross-tenant IDOR target).
4. **Notify** affected districts per §7 + the DPA's breach-notification clause.

## 7. Communication

- **Internal:** declare in the team channel with SEV + IC + one-line impact.
  Scribe keeps the timeline. Escalation and the on-call path are in
  [SLO_AND_ONCALL.md](../SLO_AND_ONCALL.md) §5.
- **District-facing (SEV-1/2 with safety or data impact):** Comms Lead notifies
  affected district contacts. For a **false emergency**, the message is: what
  showed, that it was cleared at HH:MM, that it was not a real threat, and the
  cause once known. For a **data incident**, follow the DPA breach clause +
  applicable state breach-notification law (`COMPLIANCE.md` §5).
- **Status:** the public status page is `/status` (`apps/web/src/app/status/page.tsx`,
  served by Vercel, so it still loads when the API is down). It shows live health
  checks only — API, database, realtime delivery, emergency path, storage — with no
  stored history and no field for an incident notice, so it reflects an outage by
  itself but cannot carry a written update. Written updates go through the Comms Lead
  as above; anything sent to a customer needs the owner's written approval
  (`AGENTS.md`, "Consequential").

## 8. Recovery & rollback

- **Roll back code:** revert the PR or redeploy the previous build, per
  `docs/BACKUP_AND_ROLLBACK.md` ("A) Roll back a bad change"). When production is
  down, redeploy the last healthy Railway deployment / promote the previous Vercel
  deployment first, then revert the PR through a pull request so `master` and
  production agree. Never `git reset --hard` or force-push `master`. Verify
  `/api/v1/health` reports the `commit` you meant to restore, then `prod-smoke`.
- **Before risky changes:** migrations stay additive so the previous build still
  runs; a `backup/*` tag is for comparison only, never for moving `master`.
- **Verify before declaring resolved** — screens normal, health green, smoke
  green, Vercel/Railway "Ready" newer than the fix (docs/governance/AUDIT-SURFACE.md §21).

## 9. Post-incident (required for every SEV-1, recommended for SEV-2)

1. Write a blameless post-mortem from the Scribe timeline: detection time,
   containment time, root cause, blast radius, what worked, what didn't.
2. **File the systemic fix** and a **regression test** so it can't recur.
3. **If it's a recurring class, add a memory + CLAUDE.md rule** — that's how the
   `inset:0`, `connection_limit=1`, and `verifyMessage()`-theater lessons became
   permanent guardrails. Sweep the whole class, not just the one instance
   (memory: `feedback_audits_must_be_exhaustive`).
4. Close any KNOWN GAP this incident exercised in `SECURITY_BASELINE.md` /
   `THREAT_MODEL.md`, and update its row in the gap register,
   [SECURITY_GAPS.md](SECURITY_GAPS.md).

---

## Quick command reference

```bash
# Health / readiness / emergency path
curl https://<railway-api>/api/v1/health
curl https://<railway-api>/api/v1/health/ready
curl https://<railway-api>/api/v1/health/emergency-path

# Roll back (see docs/BACKUP_AND_ROLLBACK.md): redeploy the previous build in
# Railway / Vercel, or revert the PR on a branch and merge it through a PR:
git revert -m 1 <merge-commit-sha>   # on <vendor>/revert-<topic>; never reset master

# After rotating a secret, redeploy so requireSecret() reloads it.
```
