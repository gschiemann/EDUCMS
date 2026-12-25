/**
 * Which roles the People page offers and lists, for the signed-in caller, and
 * how it words the refusals the server can answer with.
 *
 * Pure helpers so the rules are unit-tested without rendering the editor.
 *
 * ── Offered roles (invite form, per-row role menu) ───────────────────────
 * The API lets a caller assign only roles strictly below their own rank
 * (`apps/api/src/auth/role-assignment.ts`, enforced on every invite,
 * direct-create and role change). The pickers used to list every tenant role,
 * so an organization owner could pick their own rank and get a refusal. The
 * pickers now offer exactly what the server will accept, through the client
 * mirror in `@/lib/role-assignment`. This is not a security boundary: the
 * server check is unchanged and still decides.
 *
 * ── Listed roles (role filter, "Roles and capabilities") ────────────────
 * `SUPER_ADMIN` is the platform operator's role, not a customer's. It is
 * listed only to a caller who holds it, or when a member of that role is
 * actually in the list being shown.
 */
import { tenantRoleOptions } from '@/lib/role-assignment';

/** Every role, highest rank first. */
export const ALL_ROLES = ['SUPER_ADMIN', 'DISTRICT_ADMIN', 'SCHOOL_ADMIN', 'CONTRIBUTOR', 'RESTRICTED_VIEWER'] as const;

const PLATFORM_ROLE = 'SUPER_ADMIN';

/** Roles the invite / add-user form may offer this caller. */
export function inviteRoleOptions(callerRole: string | null | undefined): string[] {
  return tenantRoleOptions(callerRole);
}

/**
 * Roles a member's row menu may offer. The row's current role is always kept
 * so the menu shows its own value, even on a row the caller cannot change
 * (that menu is disabled).
 */
export function rowRoleOptions(callerRole: string | null | undefined, rowRole: string): string[] {
  return tenantRoleOptions(callerRole, rowRole);
}

/** Roles the filter and the read-only roles list show to this caller. */
export function listedRoles(
  callerRole: string | null | undefined,
  memberRoles: Iterable<string | null | undefined>,
): string[] {
  const present = new Set(memberRoles);
  const showPlatform = callerRole === PLATFORM_ROLE || present.has(PLATFORM_ROLE);
  return ALL_ROLES.filter((r) => r !== PLATFORM_ROLE || showPlatform);
}

/**
 * True when an API error is the role-rank refusal (403 from
 * `assertCallerCanAssignRole`). Its text names internal role ids, so the page
 * shows its own translated sentence instead.
 */
export function isRoleRankRefusal(err: unknown): boolean {
  const e = err as { status?: unknown; message?: unknown } | null | undefined;
  return e?.status === 403 && typeof e.message === 'string' && /cannot assign role/i.test(e.message);
}

/** The server's machine codes the page has its own sentence for. */
const REFUSAL_KEYS: Record<string, string> = {
  // A person with more than one location is an organization admin's to change
  // (`assertNoOtherLocations`, apps/api/src/users/manageable-target.ts).
  USER_HAS_OTHER_LOCATIONS: 'hasOtherLocations',
  // How many invitations may go out (apps/api/src/onboarding/invite-limits.ts).
  INVITE_ADDRESS_LIMIT: 'inviteAddressLimit',
  INVITE_ORG_DAILY_LIMIT: 'inviteDailyLimit',
  // A route's own limit per minute. The server names it in words meant for a log.
  TOO_MANY_REQUESTS: 'adminTooMany',
};

/**
 * The page's own translated sentence for a refusal, as a key under
 * `settings.cc.people`. Null when it has none: the control then says what it
 * always said. Used by every action on a person, so one refusal reads the same
 * wherever it comes up.
 */
export function refusalKey(err: unknown): string | null {
  if (isRoleRankRefusal(err)) return 'roleRankRefused';
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' ? (REFUSAL_KEYS[code] ?? null) : null;
}
