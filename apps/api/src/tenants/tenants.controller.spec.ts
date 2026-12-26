/**
 * Regression guard for the 2026-06-01 "account switch reverts the industry
 * to School" incident — and the operator's hard requirement that follows:
 *
 *   "the only way to switch an industry is by going to settings and
 *    purposely doing it."
 *
 * Two invariants the catastrophic scenario (a support user switching INTO a
 * customer and silently changing their industry / losing their templates)
 * depends on:
 *
 *   1. POST /tenants/switch RETURNS the target tenant's vertical on the
 *      user object (so the dashboard shows the right industry — the missing
 *      field was the bug), AND
 *   2. POST /tenants/switch NEVER WRITES tenant.vertical (it's read-only on
 *      the stored industry — switching can't mutate a customer's data).
 *
 * Unit-level: the controller is constructed directly with mocked Prisma +
 * Jwt (no Nest DI / guards needed since we call the method).
 */

import { TenantArchiveHasScreens, TenantArchiveHasScreensFilter } from './archive-has-screens';
import { TenantsController } from './tenants.controller';

function makeController() {
  const tenant = {
    findUnique: jest.fn(), update: jest.fn(), findMany: jest.fn().mockResolvedValue([]),
    count: jest.fn().mockResolvedValue(0), delete: jest.fn().mockResolvedValue({}),
  };
  const user = { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) };
  const screen = { count: jest.fn().mockResolvedValue(0), groupBy: jest.fn().mockResolvedValue([]) };
  const auditLog = { create: jest.fn().mockResolvedValue({}) };
  const prisma: any = {
    client: {
      tenant, user, screen, auditLog,
      $transaction: jest.fn(async (cb: any) => cb({ auditLog, tenant })),
    },
  };
  const jwt: any = { sign: jest.fn().mockReturnValue('signed.jwt.token') };
  // ACC-05 (2026-08-01): archiving a tenant now revokes its users' live
  // sessions, so the controller takes RedisService.
  const redis: any = { markUserTokensInvalid: jest.fn().mockResolvedValue(undefined) };
  const controller = new TenantsController(prisma, jwt, redis);
  return { controller, tenant, user, screen, auditLog, jwt, redis, prisma };
}

describe('TenantsController.switchTenant — industry safety', () => {
  it('returns the TARGET tenant vertical on the user (so the switch shows the right industry)', async () => {
    const { controller, tenant, user } = makeController();
    // Target = a QSR (restaurant) tenant — NOT a school.
    tenant.findUnique.mockResolvedValue({
      id: 't2', name: 'Pizza Co', slug: 'pizza', parentId: null, vertical: 'QSR',
    });
    user.findUnique.mockResolvedValue({
      id: 'u1', email: 'admin@venueos.app', role: 'SUPER_ADMIN', canTriggerPanic: false,
      // 2026-09-11 — switchTenant now evaluates the MFA policy against the
      // TARGET tenant. A SUPER_ADMIN who already holds the session that
      // authorizes a switch is, in an enforcing world, an ENROLLED one; these
      // cases are about vertical + lifetime, so give them a real factor rather
      // than softening the tenant fixture (which must stay fail-closed).
      mfaRequired: false, mfaTotpVerifiedAt: new Date('2026-08-01'),
    });

    const req = { user: { id: 'u1', userId: 'u1', role: 'SUPER_ADMIN', tenantId: 't1' } };
    const res: any = await controller.switchTenant(req as any, { tenantId: 't2' });

    expect(res.user.tenantVertical).toBe('QSR');
    expect(res.user.tenantName).toBe('Pizza Co');
    expect(res.user.tenantId).toBe('t2');
    // NOT the K12/"school" default that the pre-fix bug produced.
    expect(res.user.tenantVertical).not.toBe('K12');
  });

  it('NEVER writes tenant.vertical — switching is read-only on the stored industry', async () => {
    const { controller, tenant, user } = makeController();
    tenant.findUnique.mockResolvedValue({
      id: 't2', name: 'Iron Gym', slug: 'iron', parentId: null, vertical: 'GYM',
    });
    user.findUnique.mockResolvedValue({
      id: 'u1', email: 'admin@venueos.app', role: 'SUPER_ADMIN', canTriggerPanic: false,
      // 2026-09-11 — switchTenant now evaluates the MFA policy against the
      // TARGET tenant. A SUPER_ADMIN who already holds the session that
      // authorizes a switch is, in an enforcing world, an ENROLLED one; these
      // cases are about vertical + lifetime, so give them a real factor rather
      // than softening the tenant fixture (which must stay fail-closed).
      mfaRequired: false, mfaTotpVerifiedAt: new Date('2026-08-01'),
    });

    const req = { user: { id: 'u1', userId: 'u1', role: 'SUPER_ADMIN', tenantId: 't1' } };
    await controller.switchTenant(req as any, { tenantId: 't2' });

    // The whole point: a switch must not mutate the customer's tenant row.
    expect(tenant.update).not.toHaveBeenCalled();
  });
});

/**
 * ACC-07 (2026-08-01) — a tenant switch silently upgraded a 1-hour session to
 * a 30-day one.
 *
 * `switchTenant` signed `{ expiresIn: '30d' }` unconditionally. A user who
 * logged in WITHOUT "remember me" holds a 1-hour session (auth.module
 * signOptions); one click of the workspace switcher — a navigation action,
 * not an authentication one — handed them the rememberMe ceiling. On a shared
 * district workstation that turns "I closed the tab" into a month-long live
 * credential, and it made the rememberMe policy trivially bypassable.
 *
 * The rule now: switching changes SCOPE, never LIFETIME.
 */
describe('TenantsController.switchTenant — session lifetime (ACC-07)', () => {
  function switchReq(tokenExp: number | undefined) {
    return {
      user: { id: 'u1', userId: 'u1', role: 'SUPER_ADMIN', tenantId: 't1', tokenExp },
    } as any;
  }

  async function doSwitch(tokenExp: number | undefined) {
    const { controller, tenant, user, jwt } = makeController();
    tenant.findUnique.mockResolvedValue({
      id: 't2', name: 'Pizza Co', slug: 'pizza', parentId: null, vertical: 'QSR',
    });
    user.findUnique.mockResolvedValue({
      id: 'u1', email: 'a@b.c', role: 'SUPER_ADMIN', canTriggerPanic: false,
      // See the note in the industry-safety block: enrolled, so these
      // lifetime assertions are not fighting the 2026-09-11 MFA gate.
      mfaRequired: false, mfaTotpVerifiedAt: new Date('2026-08-01'),
    });
    await controller.switchTenant(switchReq(tokenExp), { tenantId: 't2' });
    return jwt.sign.mock.calls[0][1];
  }

  it('does NOT extend a short (1-hour) session to 30 days', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const opts = await doSwitch(nowSec + 3600); // ~1h left

    expect(opts.expiresIn).toBeLessThanOrEqual(3600);
    expect(opts.expiresIn).toBeGreaterThan(3500);
    // The old behavior, pinned so it can't come back.
    expect(opts.expiresIn).not.toBe('30d');
    expect(opts.expiresIn).toBeLessThan(30 * 24 * 3600);
  });

  it('preserves a genuine rememberMe session (no downgrade either)', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const thirtyDays = 30 * 24 * 3600;
    const opts = await doSwitch(nowSec + thirtyDays);
    expect(opts.expiresIn).toBeGreaterThan(thirtyDays - 60);
    expect(opts.expiresIn).toBeLessThanOrEqual(thirtyDays);
  });

  it('never hands back an already-dead token (60s floor at the very end of a session)', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const opts = await doSwitch(nowSec + 1); // 1 second left
    expect(opts.expiresIn).toBe(60);
  });

  it('falls back to the module default (not 30 days) when the token carries no exp', async () => {
    const opts = await doSwitch(undefined);
    expect(opts).toBeUndefined(); // → JwtModule signOptions (1h)
  });
});

/**
 * FAIL-OPEN #5 (recon 2026-09-11) — switchTenant was the ONE user-session mint
 * that never consulted the MFA policy at all.
 *
 * Harmless while the policy was purely per-user: the caller had already
 * satisfied their own requirement to hold the token that authorizes this call.
 * A real CROSS-TENANT BYPASS the moment the policy became per-TENANT — a
 * DISTRICT_ADMIN signed into a child that opted out could switch into a
 * sibling that enforces and be handed a session scoped there having never
 * satisfied that organization's policy. The gate is evaluated against the
 * TARGET tenant, which is the whole point.
 */
describe('TenantsController.switchTenant — per-tenant MFA (fail-open #5)', () => {
  function setup(target: any, actor: any) {
    const made = makeController();
    made.tenant.findUnique.mockResolvedValue({
      id: 't2', name: 'Pizza Co', slug: 'pizza', parentId: null, vertical: 'QSR', ...target,
    });
    made.user.findUnique.mockResolvedValue({
      id: 'u1', email: 'a@b.c', role: 'SUPER_ADMIN', canTriggerPanic: false,
      mfaRequired: false, mfaTotpVerifiedAt: null, ...actor,
    });
    const req = {
      user: { id: 'u1', userId: 'u1', role: actor?.role ?? 'SUPER_ADMIN', tenantId: 't1' },
    } as any;
    return { ...made, run: () => made.controller.switchTenant(req, { tenantId: 't2' }) };
  }

  it('REFUSES a switch into an ENFORCING tenant by an unenrolled admin', async () => {
    const { run, jwt } = setup({ mfaEnforced: true }, {});
    await expect(run()).rejects.toMatchObject({
      response: { code: 'TENANT_SWITCH_MFA_REQUIRED' },
    });
    // No token minted — the bypass is the mint, so that is what must not happen.
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it('ALLOWS the switch when the TARGET tenant has opted out', async () => {
    const { run, jwt } = setup({ mfaEnforced: false }, {});
    const res: any = await run();
    expect(res.user.tenantId).toBe('t2');
    expect(jwt.sign).toHaveBeenCalled();
  });

  it('ALLOWS an ENROLLED admin into an enforcing tenant', async () => {
    const { run } = setup({ mfaEnforced: true }, { mfaTotpVerifiedAt: new Date('2026-08-01') });
    const res: any = await run();
    expect(res.user.tenantId).toBe('t2');
  });

  it('reads the TARGET tenant policy, not the caller’s home tenant', async () => {
    // The cross-tenant case, spelled out: the caller's own workspace is
    // irrelevant here — only `target.mfaEnforced` is consulted.
    const { run } = setup({ mfaEnforced: true }, {});
    await expect(run()).rejects.toMatchObject({
      response: { code: 'TENANT_SWITCH_MFA_REQUIRED' },
    });
  });

  it('FAILS CLOSED when the target select does not carry the column', async () => {
    const { run } = setup({}, {});
    await expect(run()).rejects.toMatchObject({
      response: { code: 'TENANT_SWITCH_MFA_REQUIRED' },
    });
  });

  it('honours the PER-USER override even into an opted-out tenant', async () => {
    // DISTRICT_ADMIN rather than CONTRIBUTOR because a CONTRIBUTOR cannot
    // reach this endpoint at all (the tree check 403s first). The tenant here
    // has opted out, so the DERIVED half is off and the only thing still
    // blocking is the explicit per-account decision — which is the assertion.
    const { run } = setup({ mfaEnforced: false }, { role: 'DISTRICT_ADMIN', mfaRequired: true });
    await expect(run()).rejects.toMatchObject({
      response: { code: 'TENANT_SWITCH_MFA_REQUIRED' },
    });
  });
});

/**
 * PUT /tenants/me/mfa-enforced — the operator-facing control.
 */
describe('TenantsController.setMfaEnforced', () => {
  it('turns enforcement ON and returns the server’s own resolved answer', async () => {
    const { controller, tenant } = makeController();
    tenant.findUnique.mockResolvedValue({ mfaEnforced: null });
    tenant.update.mockResolvedValue({ mfaEnforced: true });
    const req = { user: { userId: 'u1', tenantId: 't1', role: 'DISTRICT_ADMIN' } } as any;

    const res: any = await controller.setMfaEnforced(req, { enabled: true });
    expect(res).toEqual({ ok: true, mfaEnforced: true, mfaEnforcedEffective: true });
    expect(tenant.update.mock.calls[0][0].data).toEqual({ mfaEnforced: true });
  });

  it('turns it OFF, and the resolver agrees', async () => {
    const { controller, tenant } = makeController();
    tenant.findUnique.mockResolvedValue({ mfaEnforced: true });
    tenant.update.mockResolvedValue({ mfaEnforced: false });
    const req = { user: { userId: 'u1', tenantId: 't1', role: 'DISTRICT_ADMIN' } } as any;

    const res: any = await controller.setMfaEnforced(req, { enabled: false });
    expect(res.mfaEnforcedEffective).toBe(false);
  });

  it('writes the audit row INSIDE the same transaction as the update', async () => {
    const { controller, tenant, auditLog, prisma } = makeController();
    tenant.findUnique.mockResolvedValue({ mfaEnforced: null });
    tenant.update.mockResolvedValue({ mfaEnforced: true });
    const req = { user: { userId: 'u7', tenantId: 't1', role: 'SUPER_ADMIN' } } as any;

    await controller.setMfaEnforced(req, { enabled: true });

    expect(prisma.client.$transaction).toHaveBeenCalledTimes(1);
    const row = auditLog.create.mock.calls[0][0].data;
    expect(row.action).toBe('TENANT_MFA_POLICY_CHANGED');
    expect(row.targetType).toBe('Tenant');
    expect(row.targetId).toBe('t1');
    expect(row.userId).toBe('u7');
    const details = JSON.parse(row.details);
    expect(details.changedFields).toEqual(['mfaEnforced']);
    // Before/after BOTH raw and effective — "null → true" and "optional →
    // enforced" are different sentences and a reader needs both.
    expect(details.previous).toEqual({ mfaEnforced: null, effective: true });
    expect(details.next).toEqual({ mfaEnforced: true, effective: true });
  });

  it('404s on a missing tenant rather than writing a policy for nobody', async () => {
    const { controller, tenant } = makeController();
    tenant.findUnique.mockResolvedValue(null);
    const req = { user: { userId: 'u1', tenantId: 'gone', role: 'DISTRICT_ADMIN' } } as any;
    await expect(controller.setMfaEnforced(req, { enabled: true })).rejects.toMatchObject({
      response: { code: 'TENANT_NOT_FOUND' },
    });
    expect(tenant.update).not.toHaveBeenCalled();
  });

  it('a missing body is treated as OFF, never as a silent no-op', async () => {
    const { controller, tenant } = makeController();
    tenant.findUnique.mockResolvedValue({ mfaEnforced: true });
    tenant.update.mockResolvedValue({ mfaEnforced: false });
    const req = { user: { userId: 'u1', tenantId: 't1', role: 'DISTRICT_ADMIN' } } as any;
    const res: any = await controller.setMfaEnforced(req, {} as any);
    expect(res.mfaEnforced).toBe(false);
  });

  it('is restricted to SUPER_ADMIN / DISTRICT_ADMIN — a SCHOOL_ADMIN may not repeal it', () => {
    // DELIBERATE DEVIATION from me/emergency-enabled, which also allows
    // SCHOOL_ADMIN: a SCHOOL_ADMIN is INSIDE the set of accounts this policy
    // covers, so letting one flip it is letting the governed party repeal the
    // rule. Asserted on the route metadata because RbacGuard is what enforces
    // it, and a decorator quietly widened later would otherwise go unnoticed.
    const roles = Reflect.getMetadata('roles', TenantsController.prototype.setMfaEnforced);
    expect([...roles].sort()).toEqual(['DISTRICT_ADMIN', 'SUPER_ADMIN']);
  });
});

/**
 * ACC-05 (2026-08-01) — archiving a tenant used to be a DISPLAY-layer change
 * only: it dropped out of lists and maps while every one of its users kept
 * logging in normally, and an admin among them could still fire
 * /emergency/trigger at real screens belonging to a "retired" location.
 * Blocking login closes the front door; a token already issued stays valid for
 * up to 30 days, so archiving must also burn the live sessions.
 */
describe('TenantsController archive — revokes the tenant users\' sessions (ACC-05)', () => {
  const req = { user: { userId: 'admin-1', role: 'SUPER_ADMIN', tenantId: 'other' } } as any;

  function seedCalmTenant(tenant: any) {
    tenant.findUnique.mockResolvedValue({
      id: 'kid-1', name: 'Retired Site', slug: 'retired',
      parentId: 'parent-1', emergencyStatus: 'INACTIVE', archivedAt: null,
    });
  }

  it('revokes every member session on archive', async () => {
    const { controller, tenant, user, redis } = makeController();
    seedCalmTenant(tenant);
    user.findMany.mockResolvedValue([{ id: 'u1' }, { id: 'u2' }, { id: 'u3' }]);

    const res: any = await controller.archiveTenant(req, 'kid-1');

    expect(redis.markUserTokensInvalid).toHaveBeenCalledTimes(3);
    expect(redis.markUserTokensInvalid.mock.calls.map((c: any[]) => c[0])).toEqual([
      'u1', 'u2', 'u3',
    ]);
    expect(res.sessionsRevoked).toBe(3);
    expect(res.sessionRevocationFailures).toBe(0);
  });

  it('reports a PARTIAL outcome instead of failing the archive', async () => {
    const { controller, tenant, user, redis } = makeController();
    seedCalmTenant(tenant);
    user.findMany.mockResolvedValue([{ id: 'u1' }, { id: 'u2' }]);
    redis.markUserTokensInvalid.mockRejectedValueOnce(new Error('redis down'));

    const res: any = await controller.archiveTenant(req, 'kid-1');
    expect(res.success).toBe(true);
    expect(res.sessionsRevoked).toBe(1);
    expect(res.sessionRevocationFailures).toBe(1);
  });

  it('does NOT revoke on UNarchive (restoring a tenant must not sign everyone out)', async () => {
    const { controller, tenant, user, redis } = makeController();
    tenant.findUnique.mockResolvedValue({
      id: 'kid-1', name: 'Restored', slug: 'restored',
      parentId: 'parent-1', emergencyStatus: 'INACTIVE', archivedAt: new Date(),
    });
    user.findMany.mockResolvedValue([{ id: 'u1' }]);

    await controller.unarchiveTenant(req, 'kid-1');
    expect(redis.markUserTokensInvalid).not.toHaveBeenCalled();
  });
});

/**
 * 2026-12-25 — the screens of a removed location stop receiving alerts, so a
 * location that still has paired screens, in it or anywhere below it, is not
 * removed: the person unpairs or moves them first.
 */
describe('TenantsController archive — a location with paired screens stays', () => {
  const TREE: Record<string, { parentId: string | null; paired: number; unpaired?: number }> = {
    high: { parentId: 'district', paired: 0 },
    annex: { parentId: 'high', paired: 0 },
    gym: { parentId: 'annex', paired: 0 },
    cedar: { parentId: 'district', paired: 4 },
  };

  function world(paired: Partial<Record<string, number>>, unpaired: Partial<Record<string, number>> = {}) {
    const made = makeController();
    const row = (id: string) => ({
      id, name: id, slug: id, parentId: TREE[id].parentId, emergencyStatus: 'INACTIVE', archivedAt: null, license: null, allocatedSeats: null,
    });
    made.tenant.findUnique.mockImplementation(async ({ where }: any) => (TREE[where.id] ? row(where.id) : null));
    made.tenant.findMany.mockImplementation(async ({ where }: any) =>
      Object.keys(TREE).filter((id) => where.parentId.in.includes(TREE[id].parentId)).map(row));
    // Screens by location: with a device paired, and rows nothing is paired to.
    const screens = Object.keys(TREE).flatMap((tenantId) => [
      ...Array.from({ length: paired[tenantId] ?? TREE[tenantId].paired }, () => ({ tenantId, pairedAt: new Date() as Date | null })),
      ...Array.from({ length: unpaired[tenantId] ?? 0 }, () => ({ tenantId, pairedAt: null })),
    ]);
    made.screen.groupBy.mockImplementation(async ({ where }: any) => {
      const hit = screens.filter((s) => where.tenantId.in.includes(s.tenantId) && (!where.pairedAt || s.pairedAt !== null));
      return [...new Set(hit.map((s) => s.tenantId))].map((tenantId) => ({
        tenantId, _count: { _all: hit.filter((s) => s.tenantId === tenantId).length },
      }));
    });
    return made;
  }
  const district = { user: { userId: 'dana', role: 'DISTRICT_ADMIN', tenantId: 'district' } } as any;
  const owner = { user: { userId: 'staff', role: 'SUPER_ADMIN', tenantId: 'venueos' } } as any;

  const nothingWritten = (w: ReturnType<typeof world>) => {
    expect(w.prisma.client.$transaction).not.toHaveBeenCalled();
    expect(w.auditLog.create).not.toHaveBeenCalled();
    expect(w.tenant.update).not.toHaveBeenCalled();
    expect(w.redis.markUserTokensInvalid).not.toHaveBeenCalled();
  };

  it.each([
    ['in the location', { high: 1 }, 1],
    ['in locations below it', { annex: 2, gym: 1 }, 3],
  ])('refuses with the count when screens are paired %s, for every role, and writes nothing', async (_where, paired, count) => {
    for (const req of [district, owner]) {
      const w = world(paired);
      const err: any = await w.controller.archiveTenant(req, 'high').catch((e) => e);
      expect(err.getStatus?.()).toBe(409);
      expect(err.getResponse()).toMatchObject({ code: 'TENANT_ARCHIVE_HAS_SCREENS', count, message: expect.stringContaining('stop receiving alerts') });
      nothingWritten(w);
    }
  });

  it('the count reaches the browser: the route sends the whole refusal, not only code and message', () => {
    expect(Reflect.getMetadata('__exceptionFilters__', TenantsController.prototype.archiveTenant)).toContain(TenantArchiveHasScreensFilter);
    const json = jest.fn();
    const status = jest.fn(() => ({ json }));
    const http = { getResponse: () => ({ headersSent: false, status }), getRequest: () => ({ requestId: 'r1' }) };
    new TenantArchiveHasScreensFilter().catch(new TenantArchiveHasScreens(4), { switchToHttp: () => http } as any);
    expect(status).toHaveBeenCalledWith(409);
    expect(json).toHaveBeenCalledWith({
      error: true, code: 'TENANT_ARCHIVE_HAS_SCREENS', count: 4, message: expect.stringContaining('4 paired screens'), requestId: 'r1',
    });
  });

  it('removes a location with no paired screen; a sibling\'s screens and unpaired rows do not count', async () => {
    const w = world({}, { high: 2 });
    expect(await w.controller.archiveTenant(district, 'high')).toMatchObject({ success: true, archived: true });
    expect(w.auditLog.create.mock.calls[0][0].data.action).toBe('TENANT_ARCHIVED');
    expect(w.tenant.update).toHaveBeenCalledWith({ where: { id: 'high' }, data: { archivedAt: expect.any(Date) } });
  });

  it('restoring a location is never refused for its screens', async () => {
    const w = world({ high: 3 });
    expect(await w.controller.unarchiveTenant(district, 'high')).toMatchObject({ success: true, archived: false });
    expect(w.screen.groupBy).not.toHaveBeenCalled();
  });

  it('the bulk route names the refusal per location and removes the others', async () => {
    const w = world({ high: 0 });
    expect(await w.controller.archiveBulk(owner, { ids: ['cedar', 'high'] })).toMatchObject({
      archived: ['high'], skipped: [{ id: 'cedar', code: 'TENANT_ARCHIVE_HAS_SCREENS' }],
    });
  });
});

/**
 * 2026-07-21 functional-depth-audit regression — the delete guard treated
 * anything except 'NORMAL'/'' as an active emergency, but the fleet's at-rest
 * value is 'INACTIVE' (all-clear writes it), so EVERY tenant 409'd as
 * "active emergency" and location deletion NEVER worked. Caught live on prod
 * trying to remove the audit's disposable vertical-test tenants.
 */
describe('TenantsController.deleteChild — emergency-status calm set', () => {
  const req = { user: { userId: 'u1', role: 'SUPER_ADMIN', tenantId: 'parent-1' } };

  it("deletes a calm tenant whose status is 'INACTIVE' (the fleet's at-rest value — the exact false-409 bug)", async () => {
    const { controller, tenant } = makeController();
    tenant.findUnique.mockResolvedValue({
      id: 'kid-1', name: 'Audit QSR', slug: 'audit-qsr', parentId: 'parent-1', emergencyStatus: 'INACTIVE',
    });
    const res: any = await controller.deleteChild(req as any, 'kid-1');
    expect(res.success).toBe(true);
    expect(tenant.delete).toHaveBeenCalledWith({ where: { id: 'kid-1' } });
  });

  it("still BLOCKS deletion during a real active emergency (severity string, e.g. 'CRITICAL')", async () => {
    const { controller, tenant } = makeController();
    tenant.findUnique.mockResolvedValue({
      id: 'kid-2', name: 'Hot Tenant', slug: 'hot', parentId: 'parent-1', emergencyStatus: 'CRITICAL',
    });
    await expect(controller.deleteChild(req as any, 'kid-2')).rejects.toMatchObject({
      response: { code: 'TENANT_DELETE_ACTIVE_EMERGENCY' },
    });
    expect(tenant.delete).not.toHaveBeenCalled();
  });

  it('maps the FK-restrict failure (immutable audit rows) to an honest 409, not a 500', async () => {
    const { controller, tenant } = makeController();
    tenant.findUnique.mockResolvedValue({
      id: 'kid-4', name: 'Has History', slug: 'hist', parentId: 'parent-1', emergencyStatus: 'INACTIVE',
    });
    tenant.delete.mockRejectedValue(Object.assign(new Error('FK violation'), { code: 'P2003' }));
    await expect(controller.deleteChild(req as any, 'kid-4')).rejects.toMatchObject({
      response: { code: 'TENANT_DELETE_HAS_HISTORY' },
    });
  });

  it("treats 'NORMAL', '' and null as calm too (legacy vocabulary keeps working)", async () => {
    for (const calm of ['NORMAL', '', null]) {
      const { controller, tenant } = makeController();
      tenant.findUnique.mockResolvedValue({
        id: 'kid-3', name: 'Calm', slug: 'calm', parentId: 'parent-1', emergencyStatus: calm,
      });
      const res: any = await controller.deleteChild(req as any, 'kid-3');
      expect(res.success).toBe(true);
    }
  });
});

/**
 * Standard LED poster size (2026-09-01).
 *
 * A NovaStar TB poster cannot report its own LED module size, so the operator
 * states it once per tenant and every poster inherits it. Four things are
 * pinned here because each is a way this setting could quietly go wrong:
 *
 *   1. NULL/NULL is a REAL value — "use the built-in 320×1080", not "unset".
 *   2. A HALF-set pair is refused. Accepting `{w:360,h:null}` would pair a
 *      1.56 mm width with a 1.86 mm height on every poster in the org.
 *   3. Another tenant's id is a 404, never a write. This is a tenant setting,
 *      written from INSIDE that tenant (the panic-settings rule).
 *   4. Every change writes an immutable AuditLog row carrying from → to.
 */
describe('TenantsController.setPosterStandard', () => {
  const req = { user: { userId: 'u1', role: 'SCHOOL_ADMIN', tenantId: 't1' } } as any;

  function seed(tenant: any, current: { w: number | null; h: number | null }) {
    tenant.findUnique.mockResolvedValue({
      posterStandardW: current.w, posterStandardH: current.h,
    });
    tenant.update.mockImplementation(async ({ data }: any) => ({
      posterStandardW: data.posterStandardW, posterStandardH: data.posterStandardH,
    }));
  }

  it('stores a custom pitch (the 1.56 mm poster = 360×1200)', async () => {
    const { controller, tenant } = makeController();
    seed(tenant, { w: null, h: null });

    const res: any = await controller.setPosterStandard(req, 't1', { w: 360, h: 1200 });

    expect(tenant.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 't1' },
      data: { posterStandardW: 360, posterStandardH: 1200 },
    }));
    expect(res).toEqual({ success: true, posterStandardW: 360, posterStandardH: 1200 });
  });

  it('both null CLEARS to the default — it is a value, not a validation failure', async () => {
    const { controller, tenant } = makeController();
    seed(tenant, { w: 360, h: 1200 });

    const res: any = await controller.setPosterStandard(req, 't1', { w: null, h: null });

    expect(tenant.update).toHaveBeenCalledWith(expect.objectContaining({
      data: { posterStandardW: null, posterStandardH: null },
    }));
    expect(res).toEqual({ success: true, posterStandardW: null, posterStandardH: null });
  });

  it("accepts `me` as an alias for the caller's own tenant", async () => {
    const { controller, tenant } = makeController();
    seed(tenant, { w: null, h: null });

    await controller.setPosterStandard(req, 'me', { w: 320, h: 1080 });

    expect(tenant.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 't1' } }));
  });

  it('refuses a HALF-set pair (a width alone would inherit a mismatched height)', async () => {
    const { controller, tenant } = makeController();
    seed(tenant, { w: null, h: null });

    await expect(controller.setPosterStandard(req, 't1', { w: 360, h: null }))
      .rejects.toMatchObject({ status: 400 });
    await expect(controller.setPosterStandard(req, 't1', { w: null, h: 1200 }))
      .rejects.toMatchObject({ status: 400 });
    expect(tenant.update).not.toHaveBeenCalled();
  });

  it('refuses out-of-range, fractional and non-numeric sizes', async () => {
    const { controller, tenant } = makeController();
    seed(tenant, { w: null, h: null });

    const bad: Array<{ w: unknown; h: unknown }> = [
      { w: 31, h: 1080 },      // below the 32 floor
      { w: 320, h: 8193 },     // above the 8192 ceiling
      { w: 320.5, h: 1080 },   // not an integer
      { w: '320', h: 1080 },   // a string that would coerce
      { w: NaN, h: 1080 },
    ];
    for (const body of bad) {
      await expect(controller.setPosterStandard(req, 't1', body as any))
        .rejects.toMatchObject({ status: 400 });
    }
    expect(tenant.update).not.toHaveBeenCalled();
  });

  it("404s on ANOTHER tenant's id — and never reads or writes that tenant", async () => {
    const { controller, tenant } = makeController();
    seed(tenant, { w: null, h: null });

    await expect(controller.setPosterStandard(req, 'someone-else', { w: 320, h: 1080 }))
      .rejects.toMatchObject({ status: 404 });
    expect(tenant.findUnique).not.toHaveBeenCalled();
    expect(tenant.update).not.toHaveBeenCalled();
  });

  it('404s for a SUPER_ADMIN too — this is not a cross-tenant super-admin write', async () => {
    const { controller, tenant } = makeController();
    seed(tenant, { w: null, h: null });
    const superReq = { user: { userId: 'root', role: 'SUPER_ADMIN', tenantId: 't1' } } as any;

    await expect(controller.setPosterStandard(superReq, 't2', { w: 320, h: 1080 }))
      .rejects.toMatchObject({ status: 404 });
    expect(tenant.update).not.toHaveBeenCalled();
  });

  it('writes an immutable AuditLog row carrying from → to', async () => {
    const { controller, tenant, auditLog } = makeController();
    seed(tenant, { w: 320, h: 1080 });

    await controller.setPosterStandard(req, 't1', { w: 360, h: 1200 });

    expect(auditLog.create).toHaveBeenCalledTimes(1);
    const row = auditLog.create.mock.calls[0][0].data;
    expect(row).toMatchObject({
      tenantId: 't1', userId: 'u1',
      action: 'TENANT_POSTER_STANDARD_CHANGED',
      targetType: 'Tenant', targetId: 't1',
    });
    expect(JSON.parse(row.details)).toEqual({
      from: { w: 320, h: 1080 },
      to: { w: 360, h: 1200 },
    });
  });

  it('is closed to CONTRIBUTOR / RESTRICTED_VIEWER by RBAC metadata', () => {
    const roles = Reflect.getMetadata('roles', TenantsController.prototype.setPosterStandard);
    expect(roles).toEqual(['SUPER_ADMIN', 'DISTRICT_ADMIN', 'SCHOOL_ADMIN']);
  });

  it('exposes the stored standard on the tenant payload the dashboard reads', async () => {
    const { controller, tenant } = makeController();
    tenant.findUnique.mockResolvedValue({ id: 't1', posterStandardW: 360, posterStandardH: 1200 });

    const res: any = await controller.getTenantInfo(req);

    expect(tenant.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      select: expect.objectContaining({ posterStandardW: true, posterStandardH: true }),
    }));
    expect(res).toMatchObject({ posterStandardW: 360, posterStandardH: 1200 });
  });
});

// A slug is the first URL segment of the dashboard, so a word the web origin
// already serves (a route, a static folder) can never be one. The list lives in
// @cms/api-types; this proves add-a-location consults it, whether the slug was
// typed or derived from the name.
describe('TenantsController.createChild — reserved URL labels', () => {
  function childFixture() {
    const created: any[] = [];
    const tenant = {
      findUnique: jest.fn(async ({ where }: any) =>
        where.id ? { id: 'd1', parentId: null, name: 'Harbor District', vertical: 'K12' } : null),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: `c${created.length + 1}`, createdAt: new Date(), ...data };
        created.push(row);
        return row;
      }),
    };
    const auditLog = { create: jest.fn().mockResolvedValue({}) };
    const prisma: any = {
      client: { tenant, auditLog, $transaction: jest.fn(async (cb: any) => cb({ tenant, auditLog })) },
    };
    const controller = new TenantsController(prisma, {} as any, {} as any);
    const req: any = { user: { tenantId: 'd1', userId: 'u1', role: 'DISTRICT_ADMIN' } };
    return { controller, req, prisma, tenant, created };
  }

  it.each(['player', 'super', 'locales', 'holiday-templates'])(
    'refuses a location whose name derives the reserved slug "%s" with the same 409 a taken slug gets',
    async (word) => {
      const { controller, req, prisma, tenant } = childFixture();
      await expect(controller.createChild(req, { name: word })).rejects.toMatchObject({
        status: 409,
        response: { code: 'TENANT_SLUG_TAKEN' },
      });
      expect(prisma.client.$transaction).not.toHaveBeenCalled();
      expect(tenant.create).not.toHaveBeenCalled();
    },
  );

  it('checks an explicit slug override too, not only one derived from the name', async () => {
    const { controller, req, tenant } = childFixture();
    await expect(controller.createChild(req, { name: 'Harbor Annex', slug: 'Player' })).rejects.toMatchObject({
      status: 409,
      response: { code: 'TENANT_SLUG_TAKEN' },
    });
    expect(tenant.create).not.toHaveBeenCalled();
  });

  it('still creates an ordinary location, and one that merely starts with a reserved word', async () => {
    const { controller, req, created } = childFixture();
    await controller.createChild(req, { name: 'Harbor Annex' });
    await controller.createChild(req, { name: 'Player Development' });
    expect(created.map((row) => row.slug)).toEqual(['harbor-annex', 'player-development']);
  });

  it('folds accents, and gives a name without Latin letters a neutral label', async () => {
    const { controller, req, created } = childFixture();
    await controller.createChild(req, { name: 'Taquería La Paloma' });
    await controller.createChild(req, { name: '海港办公室' });
    // The form sends the label it derived; here that is the lone digit.
    await controller.createChild(req, { name: '第3小学', slug: '3' });
    expect(created[0].slug).toBe('taqueria-la-paloma');
    expect(created[1].slug).toMatch(/^organization-[0-9a-f]{8}$/);
    expect(created[2].slug).toMatch(/^organization-[0-9a-f]{8}$/);
  });

  it('still refuses a chosen label that is too short', async () => {
    const { controller, req, tenant } = childFixture();
    await expect(controller.createChild(req, { name: 'Harbor Annex', slug: 'x' })).rejects.toMatchObject({
      response: { code: 'TENANT_SLUG_TOO_SHORT' },
    });
    expect(tenant.create).not.toHaveBeenCalled();
  });
});
