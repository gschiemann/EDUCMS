import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { EmailString } from '@cms/api-types';
import { PrismaService } from '../prisma/prisma.service';
import { ZodValidationPipe } from '../security/zod-validation.pipe';
import { isLoginEligible } from '../auth/login-eligibility';
import { isSsoProvisionedNoPassword } from '../auth/sso-provisioned-account';

/**
 * SIGN-IN OPTIONS (2026-10-04) — the lookup behind the identifier-first
 * sign-in page.
 *
 * The page asks for the email FIRST and then shows only what applies. Two
 * things can differ between two people, and the answer carries both:
 *
 *  • `sso` — whether their organization signs in through its own identity
 *    provider. A property of the email's DOMAIN, never of an account: the
 *    local part of the address never reaches that query.
 *  • `passkey` (2026-12-15) — whether the address belongs to an account that
 *    may sign in AND holds at least one passkey, so the page can open with the
 *    passkey instead of the password.
 *
 * ── `passkey` IS AN ACCOUNT ANSWER, BY THE OWNER'S DECISION (2026-12-15) ──
 * Owner: "I thought we fixed that so that if you had a passkey it skipped
 * password and just asked for passkey" and "It should be like every other
 * passkey site in the world." Until then the page decided from a note this
 * browser kept, and a passkey synced from another device, cleared site
 * storage or another browser meant the password form. The trade-off, stated
 * plainly: whoever types an address learns whether that account has a
 * passkey (and so that it exists). What keeps it to exactly that:
 *  • ONE BIT, SAME BYTES FOR EVERY "NO". `true` only for an account that the
 *    passkey sign-in itself would admit — the shared `login-eligibility.ts`
 *    gates (not deleted, ACTIVE, organization not archived) plus the
 *    passkey door's own "has a password of its own" check — that holds a
 *    passkey. An unknown address, no passkey, a disabled or invited account,
 *    a retired organization: all the same `false`.
 *  • THE SAME WORK FOR EVERY ADDRESS. Every request runs the one user query
 *    (no early return for an unknown address, no second query for a known
 *    one) beside the domain query, so the time taken says no more than the
 *    field does.
 *  • NOTHING ELSE ABOUT THE ACCOUNT. No two-factor state, no role, no
 *    organization, no "must set up", no count; the password hash is read for
 *    the gate and never leaves this function.
 *  • PER-NETWORK-ADDRESS THROTTLE (below), unchanged. A throttled answer is a
 *    429, which the page reads as "no answer" and falls back to its own
 *    device note — never as "no passkey", never a lockout.
 *  • A SWITCH. `SIGN_IN_PASSKEY_LOOKUP_DISABLED` (1 | true | yes) removes the
 *    field and the query; the page then behaves exactly as before the field
 *    existed. A failed user query withholds the field the same way — the
 *    answer never guesses.
 * Do not add another account-dependent field here: anything else is answered
 * only AFTER a credential proves out, by /auth/login.
 *
 * What `sso` discloses: that an organization has single sign-on configured
 * for a domain, and that organization's slug + provider. The slug-keyed
 * `GET /auth/sso/:tenantSlug/config-public` already discloses enabled +
 * provider; the domain → slug mapping is what home-realm discovery is.
 *
 * ── ONLY A VERIFIED DOMAIN CLAIM ROUTES (2026-10-11, V-2) ─────────────────
 * `allowedEmailDomain` is whatever an admin typed; it is considered here only
 * once proven (DNS TXT or a logged super-admin override — see
 * sso-domain-verification.ts). Even then this answer only ROUTES;
 * it never authenticates and never removes the password form:
 *  • `password` is always `true` (the schema has no "SSO only" switch);
 *  • when MORE THAN ONE enabled config claims the domain the answer is "no
 *    single sign-on" — an ambiguous claim must not pick a winner;
 *  • an archived organization's config is ignored;
 *  • the SSO callback itself still refuses an account that belongs to another
 *    tenant (`SsoService.resolveOrProvisionUser`).
 * Single sign-on still wins on the page: when `sso` is set the page shows it,
 * whatever `passkey` says.
 *
 * Public, per-IP throttled, no log-table row (a row per "Continue" would be a
 * write amplifier) and nothing is logged — the address never leaves this
 * function.
 *
 * ── WHY 20/MIN AND NOT /auth/login's 10 ────────────────────────────────────
 * Every sign-in spends one lookup BEFORE its login attempt, and a mistyped
 * address or "Change" spends another without any login at all. At the same
 * number as the login cap, a building behind one address would run out of
 * lookups before it ran out of logins. A throttled lookup is not an error —
 * the page falls back to the password form (or this device's passkey note) —
 * but for a single-sign-on organization that fallback is the WRONG form, so
 * the lookup gets twice the login cap. It is one small read; the brute-force
 * wall is, and stays, the 10/min on /auth/login itself. The key is the client
 * IP from `ClientIpThrottlerGuard` (`security/client-ip.ts`), like every
 * other `@Throttle` in the app.
 */
export const SignInOptionsSchema = z.object({ email: EmailString }).strict();
type SignInOptionsInput = z.infer<typeof SignInOptionsSchema>;

export type SignInSsoProvider = 'oidc' | 'saml';

export interface SignInOptions {
  /** Password sign-in is available. Always true today. */
  password: true;
  /** Single sign-on configured for the email's domain, or null. */
  sso: {
    tenantSlug: string;
    provider: SignInSsoProvider;
    /** A name people recognise ("Google", "Microsoft", "Okta") when the issuer is a well-known one. */
    label: string | null;
  } | null;
  /**
   * The address belongs to an account that may sign in and holds a passkey.
   * ABSENT when `SIGN_IN_PASSKEY_LOOKUP_DISABLED` is set or the lookup failed:
   * the page then decides as it did before the field existed.
   */
  passkey?: boolean;
}

/**
 * `SIGN_IN_PASSKEY_LOOKUP_DISABLED` — 1 | true | yes (any case, surrounding
 * space ignored) removes the `passkey` field and its query. Read per request:
 * it costs nothing and a test can set it.
 */
export function signInPasskeyLookupDisabled(): boolean {
  const raw = String(process.env.SIGN_IN_PASSKEY_LOOKUP_DISABLED ?? '')
    .trim()
    .toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes';
}

/** Well-known identity providers, matched on a dot boundary of the issuer host. */
const KNOWN_ISSUERS: Array<{ host: string; label: string }> = [
  { host: 'accounts.google.com', label: 'Google' },
  { host: 'login.microsoftonline.com', label: 'Microsoft' },
  { host: 'sts.windows.net', label: 'Microsoft' },
  { host: 'okta.com', label: 'Okta' },
  { host: 'oktapreview.com', label: 'Okta' },
  { host: 'onelogin.com', label: 'OneLogin' },
  { host: 'auth0.com', label: 'Auth0' },
  { host: 'clever.com', label: 'Clever' },
  { host: 'classlink.com', label: 'ClassLink' },
];

export function providerLabelFor(
  issuer: string | null | undefined,
): string | null {
  if (!issuer) return null;
  let host: string;
  try {
    host = new URL(issuer).hostname.toLowerCase();
  } catch {
    return null;
  }
  const hit = KNOWN_ISSUERS.find(
    (k) => host === k.host || host.endsWith(`.${k.host}`),
  );
  return hit ? hit.label : null;
}

@Controller('api/v1/auth')
export class SignInOptionsController {
  constructor(private readonly prisma: PrismaService) {}

  @Post('sign-in-options')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  async signInOptions(
    @Body(new ZodValidationPipe(SignInOptionsSchema)) body: SignInOptionsInput,
  ): Promise<SignInOptions> {
    // `EmailString` has already trimmed and lowercased (the same rule login
    // uses since 2026-09-29). The DOMAIN goes to the SSO query; the whole
    // address goes only to the one user query below.
    const email = body.email;
    const domain = email.slice(email.lastIndexOf('@') + 1);

    // Both queries side by side, the same two for every address.
    const [claims, passkey] = await Promise.all([
      // One query, the same one for every address. `take: 2` — all we need
      // to know is "exactly one".
      this.prisma.client.tenantSSOConfig.findMany({
        where: {
          enabled: true,
          allowedEmailDomain: { equals: domain, mode: 'insensitive' },
          // V-2 (2026-10-11): only a VERIFIED claim routes. An unverified claim
          // can neither send people to its IdP nor (by colliding) switch off the
          // real owner's routing — verified claims are unique per domain.
          domainVerifiedAt: { not: null },
          tenant: { archivedAt: null },
        },
        select: {
          provider: true,
          oidcIssuer: true,
          tenant: { select: { slug: true } },
        },
        take: 2,
      }),
      signInPasskeyLookupDisabled()
        ? Promise.resolve(undefined)
        : this.accountHasPasskey(email),
    ]);
    // Absent, never guessed, when the switch is set or the lookup failed.
    const passkeyField = passkey === undefined ? {} : { passkey };

    if (claims.length !== 1) return { password: true, sso: null, ...passkeyField };

    const [claim] = claims;
    const provider = String(claim.provider).toLowerCase();
    if (provider !== 'oidc' && provider !== 'saml') {
      return { password: true, sso: null, ...passkeyField };
    }
    return {
      password: true,
      sso: {
        tenantSlug: claim.tenant.slug,
        provider,
        label: provider === 'oidc' ? providerLabelFor(claim.oidcIssuer) : null,
      },
      ...passkeyField,
    };
  }

  /**
   * Would the passkey sign-in admit this address's account, and does it hold
   * a passkey? The same single query for every address — a known and an
   * unknown one differ only in what comes back. `undefined` when the query
   * fails: the field is then withheld, and the page falls back to its own
   * device note.
   */
  private async accountHasPasskey(email: string): Promise<boolean | undefined> {
    try {
      // ten-ok: PRE-SESSION, by the globally unique email — there is no caller tenant yet; only one bit leaves this function
      const row = await this.prisma.client.user.findUnique({
        where: { email },
        select: {
          deletedAt: true,
          status: true,
          passwordHash: true,
          tenant: { select: { archivedAt: true } },
          _count: { select: { passkeys: true } },
        },
      });
      // The gates `passkeys/login/verify` applies: the shared account list
      // (`login-eligibility.ts`) and the "has a password of its own" check
      // that door makes explicitly. An account it would refuse is `false`.
      if (!row || !isLoginEligible(row)) return false;
      if (isSsoProvisionedNoPassword(row.passwordHash)) return false;
      return row._count.passkeys > 0;
    } catch {
      return undefined;
    }
  }
}
