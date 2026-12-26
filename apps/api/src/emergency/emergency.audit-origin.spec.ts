/**
 * "From where", on the audit row of every trigger, all-clear, drill and
 * refused attempt (2026-12-25). The rows named who and which organisation, and
 * nothing said which address or which browser the request came from.
 */
import { invalidateTenantState, resetManifestCacheForTests } from '../screens/manifest-hot-cache';
import { resetEmergencyRevForTests } from '../screens/emergency-rev';
import { requestOriginAuditFields } from './request-origin-audit';
import { DISTRICT, SCHOOL, clear, districtAdmin, makeWorld, schoolAdmin } from './emergency.targeting.world';

jest.mock('../security/required-secret', () => ({
  requireSecret: (_name: string, opts?: { devFallback?: string }) =>
    opts?.devFallback ?? 'test_secret_32_chars_padded_here_ok',
}));

const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)';
/** As it arrives behind the hosting proxies: the client, the edge; `ip` = a changing inner hop. */
const from = (who: any) => ({
  ...who,
  ip: '10.0.0.7',
  headers: { 'x-forwarded-for': '203.0.113.9, 152.233.76.9', 'user-agent': PHONE },
});
const FROM = { ip: '203.0.113.9', ua: PHONE };
const body = (scopeType: string, scopeId: string, isDrill = false) =>
  ({ scopeType, scopeId, overridePayload: { type: 'lockdown', severity: 'CRITICAL', ...(isDrill ? { isDrill } : {}) } }) as any;

beforeEach(() => {
  resetManifestCacheForTests();
  resetEmergencyRevForTests('origin-audit');
  for (const id of [DISTRICT, SCHOOL]) invalidateTenantState(id);
});

it.each([
  ['the whole school', 'tenant', SCHOOL, false],
  ['a drill for the whole school', 'tenant', SCHOOL, true],
  ['one screen', 'device', 'lobby', false],
])('%s: the trigger row and the all-clear row say where the request came from', async (_n, scopeType, scopeId, isDrill) => {
  const w = makeWorld();
  const sent: any = await w.emergency.triggerEmergency(body(scopeType, scopeId, isDrill), from(schoolAdmin));
  await w.emergency.clearEmergency(sent.overrideId, clear(scopeType as never, scopeId), from(schoolAdmin));
  expect(w.auditLogs).toHaveLength(2);
  for (const row of w.auditLogs) expect(JSON.parse(row.details)).toMatchObject(FROM);
});

it('a refused all-clear says it too, with the client’s address and not the inner hop’s', async () => {
  const w = makeWorld();
  const raised: any = await w.emergency.triggerEmergency(body('tenant', DISTRICT), from(districtAdmin));
  await expect(
    w.emergency.clearEmergency(raised.overrideId, clear('tenant', SCHOOL), from(schoolAdmin)),
  ).rejects.toMatchObject({ status: 403 });
  expect(JSON.parse(w.auditLogs.at(-1)!.details)).toMatchObject(FROM);

  const own: any = await w.emergency.triggerEmergency(body('tenant', SCHOOL), from(schoolAdmin));
  await expect(
    w.emergency.clearEmergency('ovr_older', clear('tenant', SCHOOL), from(schoolAdmin)),
  ).rejects.toMatchObject({ status: 409 });
  expect(JSON.parse(w.auditLogs.at(-1)!.details)).toMatchObject({ ...FROM, currentAlertId: own.overrideId });
});

describe('requestOriginAuditFields', () => {
  it('a panic phone: its own address, as its credential recorded it, never the web server’s in between', () => {
    expect(
      requestOriginAuditFields({
        ...from({ user: { kind: 'panic-device', panicDeviceId: 'p1', panicDeviceIp: '198.51.100.4' } }),
      }),
    ).toEqual({ ip: '198.51.100.4' });
  });
  it('an in-process caller with no request behind it adds nothing, and nothing makes it throw', () => {
    for (const req of [undefined, null, {}, { user: {} }, { headers: { 'user-agent': 7 } }]) {
      expect(requestOriginAuditFields(req)).toEqual({});
    }
  });
  it('a browser name is stored up to 256 characters', () => {
    expect(requestOriginAuditFields({ headers: { 'user-agent': 'x'.repeat(900) } }).ua).toHaveLength(256);
  });
});
