/**
 * WHY an alert was refused (2026-12-25). /panic showed every HTTP 403 as "your
 * account no longer has emergency-trigger authority", also to a person whose
 * account was only not set up yet. The page-level proof is section 12 of
 * `app/panic/__tests__/panic-page.test.tsx`.
 */
import fs from 'fs';
import path from 'path';
import en from '../../i18n/messages/en.json';
import es from '../../i18n/messages/es.json';
import zh from '../../i18n/messages/zh.json';
import { PANIC_PHONE_UNAVAILABLE, ROLE_REFUSAL_MESSAGE, emergencyRefusalOf, type EmergencyRefusal } from '../emergency-refusal';

/** Every kind there is; a new one without a line here does not compile. */
const KINDS: Record<EmergencyRefusal['kind'], true> = {
  setup: true,
  email: true,
  location: true,
  phone: true,
  authority: true,
  server: true,
  unexplained: true,
};

/** A refused trigger, as `broadcastEmergency` returns it. */
const trigger = (message?: string, code?: string) => ({
  success: false,
  error: `Emergency broadcast failed: 403${message ? ` — ${message}` : ''}`,
  ...(code ? { code } : {}),
});
/** A refused all-clear, as `allClearEmergency` returns it: a code, no sentence. */
const allClear = (code?: string) => ({ success: false, error: 'All clear failed: 403', ...(code ? { code } : {}) });

describe('emergencyRefusalOf', () => {
  it.each<[string, { error?: string; code?: string }, EmergencyRefusal]>([
    ['setup is not finished', trigger('Finish setting up your account before using VenueOS.', 'SETUP_REQUIRED'), { kind: 'setup' }],
    ['the email is not confirmed', trigger('Confirm your email address.', 'EMAIL_VERIFICATION_REQUIRED'), { kind: 'email' }],
    ['the location is no longer theirs', trigger('You no longer have access to this location.', 'LOCATION_ACCESS_REVOKED'), { kind: 'location' }],
    ['panic phones are switched off', trigger(undefined, PANIC_PHONE_UNAVAILABLE), { kind: 'phone' }],
    ['the role check', trigger(ROLE_REFUSAL_MESSAGE, 'FORBIDDEN'), { kind: 'authority' }],
    ['an all-clear before setup', allClear('SETUP_REQUIRED'), { kind: 'setup' }],
    ['an all-clear without authority', allClear('FORBIDDEN'), { kind: 'authority' }],
  ])('%s', (_name, result, expected) => {
    expect(emergencyRefusalOf(result)).toEqual(expected);
  });

  it('a reason it does not know is handed on in the server’s words, never turned into "no authority"', () => {
    const archived = 'This workspace is archived. Restore it before triggering emergency actions.';
    expect(emergencyRefusalOf(trigger(archived, 'FORBIDDEN'))).toEqual({ kind: 'server', message: archived });
    expect(emergencyRefusalOf(trigger('Support access is needed here.', 'SUPPORT_ACCESS_REQUIRED'))).toEqual({
      kind: 'server',
      message: 'Support access is needed here.',
    });
    // The sentence may hold a dash, or a status, of its own.
    expect(emergencyRefusalOf(trigger('Upstream failed: 500 — try again', 'X'))).toEqual({
      kind: 'server',
      message: 'Upstream failed: 500 — try again',
    });
    expect(emergencyRefusalOf(allClear('SOMETHING_NEW'))).toEqual({ kind: 'server', message: 'SOMETHING_NEW' });
  });

  it('no reason at all (a web filter in between) is called unexplained', () => {
    expect(emergencyRefusalOf(trigger())).toEqual({ kind: 'unexplained' });
    expect(emergencyRefusalOf(allClear())).toEqual({ kind: 'unexplained' });
  });

  it.each([
    [{ success: true }],
    [{ error: 'Emergency broadcast failed: 401 — Unauthorized', code: 'SETUP_REQUIRED' }],
    [{ error: 'Emergency broadcast failed: 500 — code 403 inside a sentence' }],
    [{ error: 'Network error reaching the server (fetch): offline' }],
    [null],
    [undefined],
  ])('%j is not a refusal', (result) => {
    expect(emergencyRefusalOf(result as Parameters<typeof emergencyRefusalOf>[0])).toBeNull();
  });
});

describe('in step with the API and the messages', () => {
  const api = (file: string) => fs.readFileSync(path.resolve(__dirname, '../../../../api/src', file), 'utf8');

  it('the codes and the role check’s sentence are the ones the API answers', () => {
    const guard = api('auth/jwt-auth.guard.ts');
    expect(guard).toContain("code: 'SETUP_REQUIRED'");
    expect(guard).toContain("code: 'EMAIL_VERIFICATION_REQUIRED'");
    expect(api('user-scope/user-scope.policy.ts')).toContain("export const LOCATION_ACCESS_REVOKED = 'LOCATION_ACCESS_REVOKED';");
    expect(api('auth/rbac.guard.ts')).toContain(JSON.stringify(ROLE_REFUSAL_MESSAGE));
  });

  it.each([
    ['en', en],
    ['es', es],
    ['zh', zh],
  ])('%s: every kind has a sentence, and a refused alert still says it was not sent', (_locale, messages) => {
    const { refused, errRefused } = messages.emergency.panic;
    expect(Object.keys(refused).sort()).toEqual(Object.keys(KINDS).sort());
    for (const sentence of Object.values(refused)) expect(sentence.trim()).not.toBe('');
    expect(refused.server).toContain('{reason}');
    expect(errRefused).toMatch(/^\{reason\}.*(NOTIFY SECURITY MANUALLY|AVISE A SEGURIDAD MANUALMENTE|人工通知安保人员)/);
  });
});
