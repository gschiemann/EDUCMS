/**
 * MFA enforcement — does THIS tenant enforce the derived two-factor policy?
 *
 * THE DECISION THIS ENCODES. Two owner decisions, in order:
 *
 *   - 2026-09-11: *"i want people to have the options but for my riot
 *     accounts, leave it turned on"* — enforcement became a per-organization
 *     setting, and every tenant that existed that day was written `true` by
 *     the migration.
 *   - 2026-12-20: after a signage vendor's screens were taken over through
 *     its own backend, the owner asked for the secure setting to be the one
 *     nobody has to choose. An organization that never stated a preference
 *     now ENFORCES. The option is still the customer's: an admin can switch
 *     it off in Settings, which writes an explicit `false` and an audit row.
 *
 *   So: `true` and "never stated" enforce; only an explicit `false` is
 *   optional. A passkey or an authenticator app both satisfy it, and a
 *   covered user without one is taken through enrollment at sign-in, never
 *   locked out.
 *
 * The column is a NULLABLE TRI-STATE, the same shape as
 * `Tenant.emergencyEnabled`:
 *
 *   true   → this organization enforces the derived MFA policy
 *   false  → optional: only a per-user `mfaRequired` override still blocks
 *   null   → never stated; use {@link DEFAULT_MFA_ENFORCED} (enforced)
 *
 * WHAT "ENFORCED" COVERS, PRECISELY. This flag gates the DERIVED half of
 * `evaluateMfaPolicy` — the privileged-role and panic-capable requirements
 * that SEC-008 added. It does NOT sweep every member of the organization into
 * mandatory TOTP, and it does NOT touch the per-user `mfaRequired` override,
 * which stays unconditional and immediately blocking in every tenant. So:
 *
 *   - Turning it OFF can only ever REMOVE the derived requirement. An admin
 *     who deliberately forced 2FA onto one account keeps it (ACC-03).
 *   - Turning it ON adds exactly what the platform policy already described:
 *     SUPER_ADMIN / DISTRICT_ADMIN / SCHOOL_ADMIN and anyone who can fire a
 *     panic must hold a second factor. It does not newly conscript
 *     CONTRIBUTOR / RESTRICTED_VIEWER, because "sweeping a whole district's
 *     content staff into mandatory TOTP is the kind of unrequested friction
 *     that gets a security control switched off" (mfa-policy.ts) — and
 *     because the migration backfills every existing tenant to `true`, any
 *     wider reading would have silently locked out every contributor in the
 *     product on one deploy.
 *
 * NO VERTICAL OVERRIDE, unlike `effectiveEmergencyEnabled`. Emergency is
 * locked ON for K–12 because a school must never be one mis-click from a
 * fleet that ignores a lockdown. MFA enforcement is a sign-in policy, the
 * operator asked for it to be the customer's choice, and the existing-tenant
 * protection is carried by the backfill rather than by a vertical rule. If
 * that call is ever revisited, it is one line here plus a spec — deliberately.
 *
 * PURE — no React, no Prisma, no network. Shared by the API (authority) and
 * the web dashboard (presentation) so the two can never disagree, which is
 * the whole reason `emergency-enablement.ts` next door exists.
 */

/**
 * What a tenant that has never stated a preference gets: ENFORCED.
 *
 * ⚠️ Read the header before changing this. Lowering it makes the admin
 * password of every organization that never chose a single factor for its
 * screens. Raising it (2026-12-20) moved the two tenants created after the
 * 2026-09-11 backfill, and every future signup, to enrollment at their
 * admins' next sign-in; nothing with an explicit `false` moved.
 */
export const DEFAULT_MFA_ENFORCED = true;

/**
 * Resolve the EFFECTIVE enforcement from the stored tri-state column.
 *
 * `undefined` is treated the same as `null` HERE because this function's only
 * input is the column value itself. The dangerous case — a caller that never
 * LOADED the column, so `row.mfaEnforced` is `undefined` — is caught one layer
 * up by `tenantMfaEnforced()` in the API, which fails CLOSED for it. Do not
 * "simplify" by calling this function with a raw row property; call the API
 * helper, which knows the difference between "never stated" and "never read".
 */
export function effectiveMfaEnforced(stored: boolean | null | undefined): boolean {
  if (stored === true) return true;
  if (stored === false) return false;
  return DEFAULT_MFA_ENFORCED;
}
