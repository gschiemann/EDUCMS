/**
 * SELF-SERVE SIGN-UP SWITCH (server side).
 *
 * The web app has its own switch (`NEXT_PUBLIC_SIGNUP_OPEN`, apps/web/src/lib/signup-gate.ts) that
 * decides whether the public site shows the sign-up form. That switch is a page setting; this one
 * is the API's. With `SIGNUP_DISABLED=1` every self-serve route that creates an organisation, its
 * first owner or a trial answers 403 `SIGNUP_DISABLED` before it reads the request body.
 *
 * Subtractive: unset (or any value but `1`) = the route behaves exactly as before.
 * Failure direction: closed while set — a new customer is then created from the owner console
 * (`/api/v1/super/customers`), which this switch never touches. Invitations, claim links, password
 * resets, SSO and every existing account keep working.
 *
 * THE ROUTES THIS COVERS — today exactly one: `POST /api/v1/signup` (OnboardingController.signup →
 * OnboardingService.signup, the only self-serve writer of a Tenant, its first DISTRICT_ADMIN and a
 * FREE_TRIAL License). A new self-serve route that creates any of those must take
 * `SignupOpenGuard`; signup-switch.spec.ts lists the tenant / first-owner / trial writers in the
 * API source and fails when one appears that is not accounted for.
 */
import { CanActivate, ForbiddenException, Injectable, Logger } from '@nestjs/common';

export const SIGNUP_DISABLED_CODE = 'SIGNUP_DISABLED';

/** True when the API refuses self-serve sign-up on this deploy. */
export function signupDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.SIGNUP_DISABLED === '1';
}

/**
 * The switch follows the repository's convention: only `1` turns it on. A value that is set but
 * is not `1` (`true`, `yes`, …) therefore leaves sign-up OPEN; this returns the sentence to log
 * for that case, or `null`. It names the variable, never the value.
 */
export function signupSwitchWarning(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = env.SIGNUP_DISABLED;
  if (raw === undefined || raw === '' || raw === '1') return null;
  return 'SIGNUP_DISABLED is set to a value other than "1", so it is ignored and self-serve sign-up is OPEN. Set it to exactly 1 to close sign-up.';
}

/** Throws the one stable refusal when sign-up is switched off; otherwise does nothing. */
export function assertSignupOpen(env: NodeJS.ProcessEnv = process.env): void {
  if (!signupDisabled(env)) return;
  throw new ForbiddenException({
    code: SIGNUP_DISABLED_CODE,
    message: 'Sign-up is not open right now. Contact us to get started.',
  });
}

/** Route guard: answers 403 `SIGNUP_DISABLED` before the body is validated. */
@Injectable()
export class SignupOpenGuard implements CanActivate {
  private readonly logger = new Logger(SignupOpenGuard.name);
  private warned = false;

  canActivate(): boolean {
    assertSignupOpen();
    // Said once per process, on the first sign-up request it lets through (signupSwitchWarning).
    if (!this.warned) {
      const warning = signupSwitchWarning();
      if (warning) {
        this.warned = true;
        this.logger.warn(warning);
      }
    }
    return true;
  }
}
