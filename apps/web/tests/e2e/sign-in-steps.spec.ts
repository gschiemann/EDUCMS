/**
 * IDENTIFIER-FIRST SIGN-IN in a real browser (2026-10-04) — chromium + webkit.
 *
 * Owner: "the sign in seems so confusing, so many options… can't you just show what's enabled
 * for the user". The page now asks for ONE thing first (the email) and then shows only what
 * applies to it. This spec walks every way through it in both engines:
 *
 *   • password path, end to end, to the dashboard URL
 *   • a single-sign-on domain → one button that leaves for the API's SSO entry point
 *   • the domain lookup failing / never answering → the password form (never a dead end)
 *   • EULA: first-time browser (checkbox, required) vs returning (one quiet line)
 *   • the MFA challenge is still reachable from step 2
 *   • keyboard only, start to finish
 *   • the browser's Back returns to step 1; "Forgot password?" carries the address
 *   • no horizontal scroll at phone width or at 200 % zoom
 *   • passkeys (2026-12-15): the passkey step after the email, which opens its prompt by
 *     itself — for a device note or the server's answer. As shipped (the owner's choice,
 *     2026-12-15) step 1 offers no passkey autofill and no "Sign in with a passkey" button
 *
 * Every API call is intercepted on the API origin (`http://api.invalid/api/v1`, the value the
 * e2e build inlines). Nothing here needs a database.
 *
 *   E2E_REBUILD=1 pnpm exec playwright test tests/e2e/sign-in-steps.spec.ts
 *   E2E_SHOTS=/some/dir …   also writes the review screenshots (both viewports).
 */
import { createHash, generateKeyPairSync } from 'crypto';
import { E2E_ORIGIN } from './helpers/e2e-origin';
import * as fs from 'fs';
import * as path from 'path';
import { test, expect, type Page, type Route } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';

const ORIGIN = E2E_ORIGIN;
const API_ROOT = 'http://api.invalid/api/v1';
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-csrf-token,x-requested-with',
};

const SLUG = 'e2e-school';
const EMAIL = 'pat@elsewhere.example';
const SSO_EMAIL = 'teacher@northfield.example';
const PASSWORD = 'correct horse battery staple';
const EULA_KEY = 'edu_cms_eula_accepted_v1.0';
const KEEP_KEY = 'venueos_keep_signed_in.v1';

const b64url = (s: string) => Buffer.from(s).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const FAKE_TOKEN = `${b64url('{"alg":"HS256","typ":"JWT"}')}.${b64url(JSON.stringify({ sub: 'u1', exp: 4102444800 }))}.e2e`;
const FAKE_USER = { id: 'u1', email: EMAIL, role: 'SCHOOL_ADMIN', tenantId: SLUG, tenantSlug: SLUG, canTriggerPanic: false };
const SESSION = { access_token: FAKE_TOKEN, user: FAKE_USER };

type OptionsMode = 'password' | 'passkey' | 'sso' | 'sso-unnamed' | 'fail' | 'hang' | 'error-500';
interface Api {
  options: OptionsMode;
  /** What POST /auth/login answers. */
  login: 'session' | 'mfa' | 'wrong-password';
  /** The identity provider: a page that stays put, or one that completes the round trip. */
  idp: 'page' | 'round-trip';
  /** POST /auth/passkeys/login/options: refused (the default — silent), or real options. */
  passkeyOptions: 'refuse' | 'serve';
  optionsCalls: Array<Record<string, unknown>>;
  loginCalls: Array<Record<string, unknown>>;
  mfaCalls: Array<Record<string, unknown>>;
  passkeyVerifyCalls: Array<Record<string, unknown>>;
  passkeyOptionCalls: number;
}
const api = (over: Partial<Api> = {}): Api => ({
  options: 'password',
  login: 'session',
  idp: 'page',
  passkeyOptions: 'refuse',
  optionsCalls: [],
  loginCalls: [],
  mfaCalls: [],
  passkeyVerifyCalls: [],
  passkeyOptionCalls: 0,
  ...over,
});

const at = (pathPattern: string) =>
  new RegExp(`^${API_ROOT.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}${pathPattern}(\\?.*)?$`);

async function installApiMocks(page: Page, a: Api) {
  const cors = (route: Route, respond: () => unknown) =>
    route.request().method() === 'OPTIONS' ? route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' }) : respond();
  const json = (route: Route, body: unknown, status = 200) =>
    cors(route, () => route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(body) }));
  const postBody = (route: Route) => JSON.parse(route.request().postData() || '{}') as Record<string, unknown>;

  // Broadest catch-all FIRST (Playwright matches last-registered first): whatever the dashboard
  // asks for after a sign-in gets an empty answer rather than an NXDOMAIN.
  await page.route(/^http:\/\/api\.invalid\//, (route) => cors(route, () => route.fulfill({ status: 204, headers: CORS_HEADERS, body: '' })));
  await page.route(at('/auth/me'), (route) => json(route, FAKE_USER));

  await page.route(at('/auth/sign-in-options'), (route) =>
    cors(route, () => {
      a.optionsCalls.push(postBody(route));
      switch (a.options) {
        case 'sso':
          return json(route, { password: true, sso: { tenantSlug: 'northfield', provider: 'oidc', label: 'Google' } });
        case 'sso-unnamed':
          return json(route, { password: true, sso: { tenantSlug: 'northfield', provider: 'saml', label: null } });
        case 'fail':
          return route.abort('failed');
        case 'error-500':
          return json(route, { message: 'boom' }, 500);
        case 'hang':
          return undefined; // never answered — the page's own 3 s bound has to end it
        case 'passkey':
          // 2026-12-15: the account holds a passkey (the server's one account bit).
          return json(route, { password: true, sso: null, passkey: true });
        default:
          return json(route, { password: true, sso: null });
      }
    }),
  );

  await page.route(at('/auth/login'), (route) =>
    cors(route, () => {
      a.loginCalls.push(postBody(route));
      if (a.login === 'mfa') return json(route, { mfaRequired: true, mfaToken: 'mfa-token-e2e', mfaMethods: ['totp'] });
      if (a.login === 'wrong-password') {
        return json(route, { code: 'AUTH_INVALID_CREDENTIALS', message: 'Invalid credentials' }, 401);
      }
      return json(route, SESSION);
    }),
  );
  await page.route(at('/auth/mfa/challenge'), (route) =>
    cors(route, () => {
      a.mfaCalls.push(postBody(route));
      return json(route, SESSION);
    }),
  );
  // The discoverable request the passkey step asks for (and, with the autofill switched on, the
  // one step 1 arms). Refused by default: most tests are about the typed path, and a refusal must
  // be silent.
  await page.route(at('/auth/passkeys/login/options'), (route) =>
    cors(route, () => {
      a.passkeyOptionCalls += 1;
      if (a.passkeyOptions === 'refuse') return json(route, { message: 'not in this test' }, 404);
      return json(route, {
        challengeId: 'ch-e2e',
        // What the API sends: a DISCOVERABLE request — no account named.
        options: {
          challenge: b64url('e2e-challenge-0123456789abcdef'),
          rpId: 'localhost',
          allowCredentials: [],
          userVerification: 'required',
          timeout: 60_000,
        },
      });
    }),
  );
  await page.route(at('/auth/passkeys/login/verify'), (route) =>
    cors(route, () => {
      a.passkeyVerifyCalls.push(postBody(route));
      return json(route, SESSION);
    }),
  );
  // Where single sign-on leaves to. A real deploy 302s to the identity provider, which sends
  // the browser back to the API callback, which lands on /login/sso-complete#token=…
  await page.route(at('/auth/sso/[^/]+/(oidc|saml)/login'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body:
        a.idp === 'round-trip'
          ? `<title>idp</title><script>location.replace(${JSON.stringify(
              `${ORIGIN}/login/sso-complete#token=${FAKE_TOKEN}&tenant=${SLUG}`,
            )})</script>`
          : '<title>idp</title><h1>identity provider</h1>',
    }),
  );
}

/** A browser that has / has not accepted this EULA version before. */
async function open(page: Page, a: Api, opts: { returning: boolean; search?: string } = { returning: true }) {
  await installApiMocks(page, a);
  await page.addInitScript(
    ({ key, returning }: { key: string; returning: boolean }) => {
      try {
        if (returning) localStorage.setItem(key, 'yes');
        else localStorage.removeItem(key);
      } catch {
        /* ignore */
      }
    },
    { key: EULA_KEY, returning: opts.returning },
  );
  await page.goto(`/login${opts.search ?? ''}`);
  await expect(page.locator('#login-email, #sso-slug')).toBeVisible();
}

/**
 * Type the address and press Continue. WebKit: a fill that lands before hydration is wiped by
 * React's first controlled render, so the fill is verified and repeated until it holds.
 */
async function continueWith(page: Page, email: string) {
  const field = page.locator('#login-email');
  await expect(async () => {
    await field.fill(email);
    await page.waitForTimeout(150);
    expect(await field.inputValue()).toBe(email);
  }).toPass({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
}

const card = (page: Page) => page.locator('.rounded-2xl').first();

/**
 * A platform authenticator (CDP, Chromium only) holding ONE discoverable credential for this
 * site and account, answering at once. This account also chose "Keep me signed in" on this
 * browser before. Returns the account's user handle, exactly as the API mints it: sha256(id).
 */
async function addVirtualPasskey(page: Page): Promise<Buffer> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const userHandle = createHash('sha256').update(FAKE_USER.id).digest();
  await cdp.send('WebAuthn.addCredential', {
    authenticatorId,
    credential: {
      credentialId: Buffer.from('e2e-credential-0001').toString('base64'),
      isResidentCredential: true,
      rpId: 'localhost',
      privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
      userHandle: userHandle.toString('base64'),
      signCount: 1,
    },
  });
  await page.addInitScript(
    ({ key, handle }: { key: string; handle: string }) => {
      try { localStorage.setItem(key, JSON.stringify([handle])); } catch { /* ignore */ }
    },
    { key: KEEP_KEY, handle: userHandle.toString('base64url') },
  );
  return userHandle;
}

/**
 * A SAFARI-LIKE WebAuthn (both engines), as in passkey-tap-activation.spec.ts: a modal get()
 * more than a second after the last pointer press — or with none — is refused at once
 * (NotAllowedError); inside it, the sheet opens and stays open. The email field's waiting
 * (conditional) request stays pending until it is aborted. Playwright's Linux WebKit has no
 * usable WebAuthn constructor (the page would offer no passkey at all), so where one is missing
 * a minimal stand-in is installed — with no autofill, as Safari on a Mac without a saved
 * passkey. Records every get() in `window.__gets`.
 */
async function installSafariLikeWebAuthn(page: Page) {
  await page.addInitScript(() => {
    type Get = { mediation: string | null; sinceTapMs: number | null; outcome: 'refused' | 'open' | 'waiting' };
    const w = window as unknown as { __gets: Get[]; __lastTapAt: number | null };
    w.__gets = [];
    w.__lastTapAt = null;
    window.addEventListener('pointerdown', () => { w.__lastTapAt = performance.now(); }, true);
    const fakeGet = function (opts?: CredentialRequestOptions) {
      const mediation = ((opts as { mediation?: string } | undefined)?.mediation) ?? null;
      const sinceTapMs = w.__lastTapAt === null ? null : performance.now() - w.__lastTapAt;
      if (mediation === 'conditional') {
        w.__gets.push({ mediation, sinceTapMs, outcome: 'waiting' });
        return new Promise((_resolve, reject) => {
          opts?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        });
      }
      if (sinceTapMs === null || sinceTapMs > 1_000) {
        w.__gets.push({ mediation, sinceTapMs, outcome: 'refused' });
        return Promise.reject(new DOMException('The request is not allowed by the user agent.', 'NotAllowedError'));
      }
      w.__gets.push({ mediation, sinceTapMs, outcome: 'open' });
      return new Promise((_resolve, reject) => {
        opts?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    };
    const pkcHost = window as unknown as { PublicKeyCredential?: unknown };
    if (typeof pkcHost.PublicKeyCredential !== 'function') {
      const PKC = function PublicKeyCredential() {} as unknown as Record<string, unknown>;
      PKC.isUserVerifyingPlatformAuthenticatorAvailable = () => Promise.resolve(true);
      PKC.isConditionalMediationAvailable = () => Promise.resolve(false);
      pkcHost.PublicKeyCredential = PKC;
    }
    if (typeof CredentialsContainer === 'function') {
      // On the PROTOTYPE: WebKit ignores an assignment to the instance property.
      Object.defineProperty(CredentialsContainer.prototype, 'get', { value: fakeGet, configurable: true, writable: true });
    } else {
      Object.defineProperty(navigator, 'credentials', { configurable: true, value: { get: fakeGet } });
    }
  });
}

const modalGets = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __gets: Array<{ mediation: string | null; sinceTapMs: number | null; outcome: string }> }).__gets.filter(
      (g) => g.mediation !== 'conditional',
    ),
  );

/**
 * The one verify carried the real assertion for this account, and "Keep me signed in" as the
 * step showed it: the account's remembered choice where the device note names the account,
 * unticked where nothing on this browser does yet.
 */
function expectVerifiedWith(a: Api, userHandle: Buffer, rememberMe = true) {
  const verify = a.passkeyVerifyCalls[0] as {
    challengeId?: string;
    rememberMe?: boolean;
    response?: { id?: string; type?: string; response?: { userHandle?: string } };
  };
  expect(verify.challengeId).toBe('ch-e2e');
  expect(verify.response?.type).toBe('public-key');
  expect(verify.response?.id).toBe(Buffer.from('e2e-credential-0001').toString('base64url'));
  // The assertion names the account by its opaque handle.
  expect(verify.response?.response?.userHandle).toBe(userHandle.toString('base64url'));
  expect(verify.rememberMe).toBe(rememberMe);
}

// ─────────────────────────────────────────────────────────────────────────────
test.describe('step 1 — one field', () => {
  test('the email and Continue; nothing else to decide', async ({ page }) => {
    await open(page, api());

    const email = page.locator('#login-email');
    await expect(email).toBeFocused();
    // No `webauthn` token: the field does not ask the browser to offer saved passkeys
    // (PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS = false, lib/passkey-sign-in-mode.ts — off since
    // 2026-12-11, on for some hours on 2026-12-15, off again that day by the owner's choice).
    await expect(email).toHaveAttribute('autocomplete', 'username');
    await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Request info' })).toBeVisible();

    await expect(page.locator('#login-password')).toHaveCount(0);
    await expect(card(page).locator('input[type="checkbox"]')).toHaveCount(0);
    await expect(card(page).locator('button[type="submit"]')).toHaveCount(1);
    await expect(page.getByText(/End User License Agreement/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /SSO|single sign-on/i })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /Forgot password/i })).toHaveCount(0);
  });

  // 2026-12-15 — the owner chose "email, then passkey": step 1 offers no passkey of its own
  // (PASSKEY_AUTOFILL_AND_SIGN_IN_BUTTONS = false). For some hours that day this test asserted
  // the opposite — a "Sign in with a passkey" button beside Continue and a discoverable options
  // request on load; it changed with the owner's choice, not with a regression. The switch's
  // other position is proven in jsdom (passkey-account-step.test.tsx, groups 1 and 2).
  test('passkeys as shipped: a passkey-capable browser sees only the email and Continue on step 1, and no passkey request starts', async ({ page, browserName }) => {
    // Playwright's Linux WebKit has no usable WebAuthn: there, the Safari-like stand-in.
    if (browserName === 'webkit') await installSafariLikeWebAuthn(page);
    const a = api();
    await open(page, a);
    await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in with a passkey' })).toHaveCount(0);
    // Continue is the one button on the card.
    await expect(card(page).getByRole('button')).toHaveCount(1);
    await page.waitForLoadState('networkidle');
    expect(a.passkeyOptionCalls).toBe(0);
    // (Scoped to the card: Next's own route announcer is a page-level role="alert".)
    await expect(card(page).getByRole('alert')).toHaveCount(0);
    expect(a.passkeyVerifyCalls).toHaveLength(0);
  });

  // 2026-12-15 — the passkey ways in, each with the REAL ceremony against a CDP virtual
  // authenticator (Chromium only). The authenticator holds ONE discoverable credential for this
  // site and account and answers at once (automatic presence) — so a request step 1 started by
  // itself would sign in with nothing typed. The first test proves none does; the step-2 cases
  // open the page with `?autofill=off` (the page's diagnostic switch), which changes nothing as
  // shipped and keeps them about the step if the autofill is switched back on. For some hours on
  // 2026-12-15 the first test here proved the opposite — the email field's autofill signing in
  // from step 1 (`git log -S"passkey autofill signs in from step 1"` finds it, for when the
  // switch goes back on). Until 2026-12-15 one test walked the passkey step by tapping "Use your
  // passkey"; the step now opens its prompt by itself.

  test('chromium: a passkey on this device does NOT sign in from step 1 — the email first, then the passkey step signs in, no password', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'the virtual authenticator is a CDP (Chromium) feature');
    const a = api({ options: 'passkey', passkeyOptions: 'serve' });
    const userHandle = await addVirtualPasskey(page);
    await open(page, a);
    // An authenticator that answers at once, and nothing asked it: step 1 stays.
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1_000);
    await expect(page.locator('#login-email')).toBeVisible();
    expect(a.passkeyOptionCalls).toBe(0);
    expect(a.passkeyVerifyCalls).toHaveLength(0);

    await continueWith(page, EMAIL);
    await page.waitForURL(new RegExp(`/${SLUG}/dashboard`), { timeout: 30_000 });
    expect(a.passkeyVerifyCalls).toHaveLength(1);
    expectVerifiedWith(a, userHandle);
    expect(a.optionsCalls).toEqual([{ email: EMAIL }]);
    expect(a.loginCalls).toHaveLength(0);
  });

  test('chromium: a passkey remembered on this device — the passkey step opens its prompt by itself and signs in', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'the virtual authenticator is a CDP (Chromium) feature');
    const a = api({ passkeyOptions: 'serve' });
    const userHandle = await addVirtualPasskey(page);
    // This device remembers a passkey for this email: the tag the page computes —
    // base64url(sha256("venueos-passkey-on-device:" + email)) — with the account's user handle.
    const tag = createHash('sha256').update(`venueos-passkey-on-device:${EMAIL.toLowerCase()}`).digest('base64url');
    await page.addInitScript(
      ({ key, entry }: { key: string; entry: { t: string; h: string } }) => {
        try { localStorage.setItem(key, JSON.stringify([entry])); } catch { /* ignore */ }
      },
      { key: 'venueos_passkey_on_device.v1', entry: { t: tag, h: userHandle.toString('base64url') } },
    );
    await open(page, a, { returning: true, search: '?autofill=off' });
    await continueWith(page, EMAIL);
    // No tap: Chromium lets the step open its prompt on arrival.
    await page.waitForURL(new RegExp(`/${SLUG}/dashboard`), { timeout: 30_000 });
    expect(a.passkeyVerifyCalls).toHaveLength(1);
    expectVerifiedWith(a, userHandle);
    // One domain lookup for the typed address; no password was sent.
    expect(a.optionsCalls).toEqual([{ email: EMAIL }]);
    expect(a.loginCalls).toHaveLength(0);
  });

  test('chromium: NO note on this device, the account has a passkey (synced from another device) — the passkey step, never the password form', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'the virtual authenticator is a CDP (Chromium) feature');
    // The owner's report of 2026-12-15: "the passkey workflow still asks for a password".
    const a = api({ options: 'passkey', passkeyOptions: 'serve' });
    const userHandle = await addVirtualPasskey(page);
    await open(page, a, { returning: true, search: '?autofill=off' });
    await continueWith(page, EMAIL);
    await page.waitForURL(new RegExp(`/${SLUG}/dashboard`), { timeout: 30_000 });
    expect(a.passkeyVerifyCalls).toHaveLength(1);
    // No note names this account on this browser, so the box starts unticked; but this account
    // chose "Keep me signed in" here before (`addVirtualPasskey` records it), and an untouched
    // box on a step the server alone chose leaves the choice to the account's own: kept.
    expectVerifiedWith(a, userHandle);
    expect(a.loginCalls).toHaveLength(0);
  });

  test('chromium: NO note, the account has a passkey and chose no "Keep me signed in" here — a normal session', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'the virtual authenticator is a CDP (Chromium) feature');
    const a = api({ options: 'passkey', passkeyOptions: 'serve' });
    const userHandle = await addVirtualPasskey(page);
    // Runs after the helper's own init script: this browser holds no "keep" choice.
    await page.addInitScript((key: string) => { try { localStorage.removeItem(key); } catch { /* ignore */ } }, KEEP_KEY);
    await open(page, a, { returning: true, search: '?autofill=off' });
    await continueWith(page, EMAIL);
    await page.waitForURL(new RegExp(`/${SLUG}/dashboard`), { timeout: 30_000 });
    expectVerifiedWith(a, userHandle, false);
    expect(a.loginCalls).toHaveLength(0);
  });

  test('the account has a passkey and the browser refuses a prompt nobody tapped for: no error — "Use your passkey" opens it in one tap, the password one tap away', async ({ page }) => {
    // Safari refuses a passkey prompt that no tap started. Continue is pressed with the Enter
    // key here, so the prompt the step opens by itself on arrival has no tap behind it and the
    // Safari-like WebAuthn refuses it — in both engines.
    await installSafariLikeWebAuthn(page);
    const a = api({ options: 'passkey', passkeyOptions: 'serve' });
    await open(page, a);
    const field = page.locator('#login-email');
    await expect(async () => {
      await field.fill(EMAIL);
      await page.waitForTimeout(150);
      expect(await field.inputValue()).toBe(EMAIL);
    }).toPass({ timeout: 15_000 });
    await field.press('Enter');

    const step = page.getByTestId('sign-in-step-passkey');
    await expect(step).toBeVisible({ timeout: 30_000 });
    await expect(step.getByText(`This account has a passkey. When your device asks, choose the passkey for ${EMAIL}.`)).toBeVisible();
    await expect(page.locator('#login-password')).toHaveCount(0);
    // The step tried its prompt by itself, and it was refused — quietly: no error, no note.
    await expect.poll(async () => (await modalGets(page)).map((g) => g.outcome)).toEqual(['refused']);
    await page.waitForTimeout(750);
    await expect(card(page).getByRole('alert')).toHaveCount(0);
    await expect(page.getByTestId('passkey-step-missed')).toHaveCount(0);
    // Never a loop: one prompt by itself, no more.
    expect((await modalGets(page)).length).toBe(1);

    // One tap opens it — inside the tap, with no request in front of it.
    const optionCallsBeforeTap = a.passkeyOptionCalls;
    await step.getByRole('button', { name: 'Use your passkey', exact: true }).click();
    await expect.poll(async () => (await modalGets(page)).map((g) => g.outcome)).toEqual(['refused', 'open']);
    const [, opened] = await modalGets(page);
    expect(opened.sinceTapMs!).toBeLessThan(500);
    expect(a.passkeyOptionCalls).toBe(optionCallsBeforeTap);

    // The person picks the password instead — it abandons the open sheet and signs in.
    await step.getByRole('button', { name: 'Use your password instead', exact: true }).click();
    await page.locator('#login-password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(new RegExp(`/${SLUG}/dashboard`), { timeout: 30_000 });
    expect(a.passkeyVerifyCalls).toHaveLength(0);
    expect(a.loginCalls).toHaveLength(1);
    expect(a.loginCalls[0]).toMatchObject({ email: EMAIL, password: PASSWORD });
  });

  test('a first-time browser sees the same step 1 — and no passkey way in before the EULA', async ({ page }) => {
    const a = api();
    await open(page, a, { returning: false });
    await expect(card(page).locator('input[type="checkbox"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Sign in with a passkey' })).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(a.passkeyOptionCalls).toBe(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
test.describe('step 2 — password', () => {
  test('email → Continue → password → Sign in → the dashboard', async ({ page }) => {
    const a = api();
    await open(page, a);
    await continueWith(page, EMAIL);

    const password = page.locator('#login-password');
    await expect(password).toBeFocused();
    await expect(password).toHaveAttribute('autocomplete', 'current-password');
    await expect(page.getByTestId('sign-in-email')).toHaveText(EMAIL);
    await expect(page.locator('#login-email')).toHaveCount(0);
    await expect(card(page).locator('button[type="submit"]')).toHaveCount(1);
    await expect(page.getByRole('link', { name: 'Request info' })).toHaveCount(0);
    // The lookup carried the address and nothing else.
    expect(a.optionsCalls).toEqual([{ email: EMAIL }]);
    // …and the address is not in the URL.
    expect(page.url()).not.toContain('elsewhere');

    await password.fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(new RegExp(`/${SLUG}/dashboard`));
    expect(a.loginCalls).toEqual([{ email: EMAIL, password: PASSWORD, rememberMe: false }]);
  });

  test('a wrong password is announced and stays on the password step', async ({ page }) => {
    const a = api({ login: 'wrong-password' });
    await open(page, a);
    await continueWith(page, EMAIL);
    await page.locator('#login-password').fill('not-the-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();

    await expect(card(page).getByRole('alert')).toHaveText('Invalid credentials');
    await expect(page.locator('#login-password')).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test('"Change" and the browser\'s Back both return to step 1 with the address kept', async ({ page }) => {
    await open(page, api());
    await continueWith(page, EMAIL);
    await expect(page.locator('#login-password')).toBeVisible();

    await page.getByRole('button', { name: 'Change email address' }).click();
    await expect(page.locator('#login-email')).toHaveValue(EMAIL);
    await expect(page.locator('#login-email')).toBeFocused();
    await expect(page.locator('#login-password')).toHaveCount(0);

    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.locator('#login-password')).toBeVisible();
    await page.goBack();
    await expect(page.locator('#login-email')).toHaveValue(EMAIL);
    await expect(page).toHaveURL(/\/login$/);
  });

  test('"Forgot password?" carries the address to the reset page — not through the URL', async ({ page }) => {
    await open(page, api());
    await continueWith(page, EMAIL);
    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await page.waitForURL(/\/reset-password\/request$/);
    await expect(page.locator('#reset-request-email')).toHaveValue(EMAIL);
    // Consumed on arrival.
    expect(await page.evaluate(() => sessionStorage.getItem('venueos_reset_email'))).toBeNull();
  });

  test('the MFA challenge is still reachable, and completes the sign-in', async ({ page }) => {
    const a = api({ login: 'mfa' });
    await open(page, a);
    await continueWith(page, EMAIL);
    await page.locator('#login-password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();

    await expect(page.getByRole('heading', { name: 'Two-factor verification' })).toBeVisible();
    const code = page.locator('#mfa-code');
    await expect(code).toBeFocused();
    await code.fill('123456');
    await page.getByRole('button', { name: /Verify & sign in/ }).click();
    await page.waitForURL(new RegExp(`/${SLUG}/dashboard`));
    expect(a.mfaCalls).toEqual([{ mfaToken: 'mfa-token-e2e', code: '123456' }]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
test.describe('step 2 — single sign-on, by the email\'s domain', () => {
  test('one primary button that leaves for the API\'s SSO entry point', async ({ page }) => {
    const a = api({ options: 'sso' });
    await open(page, a);
    await continueWith(page, SSO_EMAIL);

    const sso = page.getByRole('button', { name: 'Continue with Google' });
    await expect(sso).toBeFocused();
    await expect(card(page).locator('button[type="submit"]')).toHaveCount(1);
    await expect(page.locator('#login-password')).toHaveCount(0);
    await expect(page.getByTestId('sign-in-email')).toHaveText(SSO_EMAIL);

    const leaving = page.waitForRequest((r) => r.url() === `${API_ROOT}/auth/sso/northfield/oidc/login`);
    await sso.click();
    await leaving;
    await expect(page.getByRole('heading', { name: 'identity provider' })).toBeVisible();
    expect(a.loginCalls).toHaveLength(0);
  });

  test('"Use a password instead" reveals the password form, which signs in', async ({ page }) => {
    const a = api({ options: 'sso-unnamed' });
    await open(page, a);
    await continueWith(page, SSO_EMAIL);
    await expect(page.getByRole('button', { name: 'Continue with single sign-on' })).toBeVisible();

    await page.getByRole('button', { name: 'Use a password instead' }).click();
    const password = page.locator('#login-password');
    await expect(password).toBeFocused();
    await expect(page.getByRole('button', { name: /Continue with/ })).toHaveCount(0);
    await password.fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(new RegExp(`/${SLUG}/dashboard`));
    expect(a.loginCalls[0]).toMatchObject({ email: SSO_EMAIL });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
test.describe('the lookup can never block a sign-in', () => {
  for (const mode of ['fail', 'error-500'] as const) {
    test(`lookup ${mode} → the password form, and the sign-in works`, async ({ page }) => {
      const a = api({ options: mode });
      await open(page, a);
      await continueWith(page, EMAIL);
      await expect(page.locator('#login-password')).toBeFocused();
      await expect(card(page).getByRole('alert')).toHaveCount(0);
      await page.locator('#login-password').fill(PASSWORD);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await page.waitForURL(new RegExp(`/${SLUG}/dashboard`));
    });
  }

  test('a lookup that never answers gives way after about 3 seconds', async ({ page }) => {
    const a = api({ options: 'hang' });
    await open(page, a);
    const started = Date.now();
    await continueWith(page, EMAIL);
    await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled();
    await expect(page.locator('#login-password')).toBeVisible({ timeout: 8_000 });
    const waited = Date.now() - started;
    expect(waited).toBeGreaterThanOrEqual(2_500);
    expect(waited).toBeLessThan(8_000);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
test.describe('EULA', () => {
  test('FIRST TIME: the checkbox is required on step 2; ticking it lets the sign-in through', async ({ page }) => {
    const a = api();
    await open(page, a, { returning: false });
    await continueWith(page, EMAIL);
    await page.locator('#login-password').fill(PASSWORD);

    const box = page.getByRole('checkbox', { name: /End User License Agreement/ });
    await expect(box).not.toBeChecked();
    await expect(page.getByTestId('eula-accepted-note')).toHaveCount(0);

    // LOCK 1 — the element is `required`: the browser itself refuses to submit. What the person
    // sees is OUR message (translated, announced), not the browser's bubble.
    await expect(box).toHaveAttribute('required', '');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(card(page).getByRole('alert')).toHaveText(/must accept the End User License Agreement/);
    expect(a.loginCalls).toHaveLength(0);
    expect(await page.evaluate((k) => localStorage.getItem(k), EULA_KEY)).toBeNull();

    // LOCK 2 — take the browser's validation away (as a script or an extension could): the
    // submit handler still refuses.
    await page.getByTestId('sign-in-step-password').evaluate((form) => { (form as HTMLFormElement).noValidate = true; });
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(card(page).getByRole('alert')).toHaveText(/must accept the End User License Agreement/);
    await page.waitForTimeout(300);
    expect(a.loginCalls).toHaveLength(0);

    await box.check();
    await expect(card(page).getByRole('alert')).toHaveCount(0);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(new RegExp(`/${SLUG}/dashboard`));
    expect(a.loginCalls).toHaveLength(1);
    expect(await page.evaluate((k) => localStorage.getItem(k), EULA_KEY)).toBe('yes');
  });

  test('FIRST TIME, single sign-on: the same checkbox gates leaving for the provider', async ({ page }) => {
    await open(page, api({ options: 'sso' }), { returning: false });
    await continueWith(page, SSO_EMAIL);
    const box = page.getByRole('checkbox', { name: /End User License Agreement/ });
    // The step's first field — there is nothing to type here.
    await expect(box).toBeFocused();
    await page.getByRole('button', { name: 'Continue with Google' }).click();
    await expect(card(page).getByRole('alert')).toHaveText(/must accept the End User License Agreement/);
    await expect(page).toHaveURL(/\/login/);
  });

  test('FIRST TIME, single sign-on: the acceptance is recorded only when the round trip ends in a session', async ({ page }) => {
    const a = api({ options: 'sso', idp: 'round-trip' });
    await open(page, a, { returning: false });
    await continueWith(page, SSO_EMAIL);
    await page.getByRole('checkbox', { name: /End User License Agreement/ }).check();
    // Ticked, not yet signed in: nothing recorded.
    expect(await page.evaluate((k) => localStorage.getItem(k), EULA_KEY)).toBeNull();

    await page.getByRole('button', { name: 'Continue with Google' }).click();
    // → identity provider → /login/sso-complete#token=… → the dashboard.
    await page.waitForURL(new RegExp(`/${SLUG}/dashboard`));
    expect(await page.evaluate((k) => localStorage.getItem(k), EULA_KEY)).toBe('yes');
    // …by the address that actually signed in, not the one that was typed.
    expect(await page.evaluate((k) => localStorage.getItem(`${k}_by`), EULA_KEY)).toBe(EMAIL);
    expect(a.loginCalls).toHaveLength(0);
  });

  test('RETURNING: no checkbox — one quiet line with the link, under the button', async ({ page }) => {
    await open(page, api());
    await continueWith(page, EMAIL);
    await expect(page.locator('#login-password')).toBeVisible();

    await expect(page.getByRole('checkbox', { name: /End User License Agreement/ })).toHaveCount(0);
    const note = page.getByTestId('eula-accepted-note');
    await expect(note).toHaveText('You agreed to the End User License Agreement on this device.');
    await expect(note.getByRole('link', { name: 'End User License Agreement' })).toHaveAttribute('href', '/terms/eula');
    const button = await page.getByRole('button', { name: 'Sign in', exact: true }).boundingBox();
    const line = await note.boundingBox();
    expect(line!.y).toBeGreaterThan(button!.y + button!.height - 1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
test.describe('keyboard only', () => {
  test('returning browser: type, Enter, type, Enter — signed in without touching the mouse', async ({ page }) => {
    const a = api();
    await open(page, a);
    await expect(page.locator('#login-email')).toBeFocused();
    await expect(async () => {
      await page.locator('#login-email').fill('');
      await page.keyboard.type(EMAIL);
      expect(await page.locator('#login-email').inputValue()).toBe(EMAIL);
    }).toPass({ timeout: 15_000 });
    await page.keyboard.press('Enter');

    await expect(page.locator('#login-password')).toBeFocused();
    await page.keyboard.type(PASSWORD);
    await page.keyboard.press('Enter');
    await page.waitForURL(new RegExp(`/${SLUG}/dashboard`));
    expect(a.loginCalls).toEqual([{ email: EMAIL, password: PASSWORD, rememberMe: false }]);
  });

  test('first-time browser: the EULA checkbox is reachable and tickable from the keyboard', async ({ page }) => {
    const a = api();
    await open(page, a, { returning: false });
    await continueWith(page, EMAIL);
    await expect(page.locator('#login-password')).toBeFocused();
    await page.keyboard.type(PASSWORD);

    const box = page.getByRole('checkbox', { name: /End User License Agreement/ });
    await box.focus();
    await expect(box).toBeFocused();
    await page.keyboard.press('Space');
    await expect(box).toBeChecked();
    await page.keyboard.press('Enter');
    await page.waitForURL(new RegExp(`/${SLUG}/dashboard`));
    expect(a.loginCalls).toHaveLength(1);
  });

  test('"Change" works from the keyboard and focus follows to the email field', async ({ page }) => {
    await open(page, api());
    await continueWith(page, EMAIL);
    await expect(page.locator('#login-password')).toBeFocused();
    const change = page.getByRole('button', { name: 'Change email address' });
    await change.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#login-email')).toBeFocused();
    await expect(page.locator('#login-email')).toHaveValue(EMAIL);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
test.describe('layout', () => {
  /** No element may push the page wider than the viewport. */
  const noHorizontalScroll = (page: Page) =>
    page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

  for (const size of [
    { name: 'phone 390×844', width: 390, height: 844 },
    // 1325×758 at 200 % zoom lays out as a 662-px-wide viewport; 390 at 200 % as 195.
    { name: '200 % zoom of 1325×758', width: 662, height: 379 },
    { name: '200 % zoom of a phone (reflow floor, 320 px)', width: 320, height: 420 },
  ]) {
    test(`${size.name}: both steps fit with no horizontal scroll`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await open(page, api(), { returning: false });
      expect(await noHorizontalScroll(page)).toBe(true);
      await continueWith(page, 'a.rather.long.address.for.a.narrow.screen@elsewhere.example');
      await expect(page.locator('#login-password')).toBeVisible();
      expect(await noHorizontalScroll(page)).toBe(true);
      // The primary action is reachable (scrolls into view) and not clipped.
      const button = page.getByRole('button', { name: 'Sign in', exact: true });
      await button.scrollIntoViewIfNeeded();
      const box = await button.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(size.width + 0.5);
    });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
test.describe('accessibility — axe, the same rule set the a11y CI audit runs (WCAG 2.1 A + AA)', () => {
  /** Zero violations of ANY impact: /login is clean in the CI baseline and must stay that way. */
  const scan = async (page: Page, what: string) => {
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(
      results.violations.map((v) => `${what}: ${v.id} (${v.impact}) — ${v.help} ×${v.nodes.length}`),
    ).toEqual([]);
  };

  test('step 1, and step 2 for a first-time browser (checkbox, then the error)', async ({ page }) => {
    await open(page, api(), { returning: false });
    await scan(page, 'step 1');
    await continueWith(page, EMAIL);
    await expect(page.locator('#login-password')).toBeVisible();
    await scan(page, 'step 2 password, first time');
    await page.locator('#login-password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(card(page).getByRole('alert')).toBeVisible();
    await scan(page, 'step 2 password, EULA error');
  });

  test('step 2 for a returning browser, and the wrong-password error', async ({ page }) => {
    await open(page, api({ login: 'wrong-password' }));
    await continueWith(page, EMAIL);
    await expect(page.getByTestId('eula-accepted-note')).toBeVisible();
    await scan(page, 'step 2 password, returning');
    await page.locator('#login-password').fill('not-the-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(card(page).getByRole('alert')).toBeVisible();
    await scan(page, 'step 2 password, wrong password');
  });

  test('step 2, single sign-on — returning and first-time', async ({ page }) => {
    await open(page, api({ options: 'sso' }));
    await continueWith(page, SSO_EMAIL);
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
    await scan(page, 'step 2 SSO, returning');

    await open(page, api({ options: 'sso' }), { returning: false });
    await continueWith(page, SSO_EMAIL);
    await expect(page.getByRole('checkbox', { name: /End User License Agreement/ })).toBeVisible();
    await scan(page, 'step 2 SSO, first time');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
test.describe('the manual single sign-on entry is reachable by URL only', () => {
  test('/login?sso=1 shows the organization entry; the normal page has no way to it', async ({ page }) => {
    await open(page, api());
    await expect(page.locator('#sso-slug')).toHaveCount(0);
    await expect(page.locator('a[href*="sso"]')).toHaveCount(0);

    await page.goto('/login?sso=1');
    await expect(page.locator('#sso-slug')).toBeVisible();
    await expect(page.locator('#login-email')).toHaveCount(0);
    await expect(card(page).locator('button[type="submit"]')).toHaveCount(1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Review screenshots — only when E2E_SHOTS names a directory. Both viewports, per engine.
test.describe('screenshots for review', () => {
  test.skip(!process.env.E2E_SHOTS, 'set E2E_SHOTS=<dir> to write the review screenshots');

  const VIEWPORTS = [
    { tag: '390x844', width: 390, height: 844 },
    { tag: '1325x758', width: 1325, height: 758 },
  ];

  for (const vp of VIEWPORTS) {
    test(`all states at ${vp.tag}`, async ({ page }, info) => {
      test.setTimeout(120_000);
      const dir = process.env.E2E_SHOTS as string;
      fs.mkdirSync(dir, { recursive: true });
      const shot = async (name: string) => {
        // Let the focus ring / fonts settle so the picture is what a person sees.
        await page.waitForTimeout(250);
        await page.screenshot({ path: path.join(dir, `${info.project.name}-${vp.tag}-${name}.png`) });
      };
      await page.setViewportSize({ width: vp.width, height: vp.height });

      // 1b — step 1 in a browser WITHOUT passkey autofill (this engine as Playwright ships it):
      //      the one quiet link.
      await open(page, api());
      const hasFallbackLink = await page.getByRole('button', { name: 'Sign in with a passkey' }).isVisible().catch(() => false);
      if (hasFallbackLink) await shot('1b-step1-email-browser-without-passkey-autofill');

      // 1 — step 1 as Safari 16+, Chrome/Edge 108+ and Firefox 119+ show it: passkeys come from
      //     the email field's own autofill, so the page has no passkey control at all. Playwright's
      //     engines do not report that capability, so it is switched on for the picture.
      await page.addInitScript(() => {
        type Probe = (() => void) & { isConditionalMediationAvailable?: () => Promise<boolean> };
        const pkc = (globalThis as unknown as { PublicKeyCredential?: Probe }).PublicKeyCredential;
        if (typeof pkc === 'function') pkc.isConditionalMediationAvailable = () => Promise.resolve(true);
      });
      await open(page, api());
      await expect(page.getByRole('button', { name: 'Sign in with a passkey' })).toHaveCount(0);
      await shot('1-step1-email');

      // 2 — step 2, password, FIRST-TIME browser (EULA checkbox)
      await page.context().clearCookies();
      await open(page, api(), { returning: false });
      await continueWith(page, EMAIL);
      await expect(page.locator('#login-password')).toBeVisible();
      await shot('2-step2-password-first-time-eula');

      // 5a — error: the EULA was not accepted (our message, not the browser's bubble)
      await page.locator('#login-password').fill(PASSWORD);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(card(page).getByRole('alert')).toBeVisible();
      await shot('5a-error-eula-required');

      // 3 — step 2, password, RETURNING browser (one quiet line)
      await open(page, api({ login: 'wrong-password' }));
      await continueWith(page, EMAIL);
      await expect(page.getByTestId('eula-accepted-note')).toBeVisible();
      await shot('3-step2-password-returning');

      // 5b — error: wrong password
      await page.locator('#login-password').fill('not-the-password');
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(card(page).getByRole('alert')).toBeVisible();
      await shot('5b-error-wrong-password');

      // 4 — step 2, single sign-on domain (returning, then first-time)
      await open(page, api({ options: 'sso' }));
      await continueWith(page, SSO_EMAIL);
      await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
      await shot('4-step2-sso-domain');

      await open(page, api({ options: 'sso-unnamed' }), { returning: false });
      await continueWith(page, SSO_EMAIL);
      await expect(page.getByRole('button', { name: 'Continue with single sign-on' })).toBeVisible();
      await shot('4b-step2-sso-domain-first-time-eula');
    });
  }
});
