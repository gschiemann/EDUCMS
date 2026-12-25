import { Test, TestingModule } from '@nestjs/testing';
import { HttpException, HttpStatus } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { TemplatesController } from './templates.controller';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { BrandingScraperService } from '../branding/branding-scraper.service';
import { SupabaseStorageService } from '../storage/supabase-storage.service';
import { RedisService } from '../realtime/redis.service';
import { AppRole } from '@cms/database';

// See c2-staleness-guard.spec.ts's header comment for why JwtAuthGuard's
// own constructor deps need providers here even though these tests call
// controller methods directly.

/**
 * C3 drift-catcher (Wave C — "Crush Canva" safety net, 2026-07-02).
 *
 * Pre-fix: Save (both the metadata PUT and the zones replace-all PUT)
 * kept ZERO history — "one bad Save is unrecoverable"
 * (06-CRUSH-CANVA-PLAN.md Wave C). This spec covers the fix:
 *   - every successful zones-save writes a compact snapshot
 *     (snapshotVersion, called from replaceZones)
 *   - only the newest 5 snapshots per template are kept
 *   - GET .../versions returns a LIGHT list (id/createdAt/byUser only
 *     — never the zones/meta payload) and is tenant-scoped
 *   - POST .../versions/:versionId/restore snapshots the CURRENT state
 *     FIRST (so a bad restore is itself one more Restore away from
 *     undone), then applies the old zones/meta, and audits the action
 */
describe('C3 — version history (snapshot-on-save, cap-at-5, restore-snapshots-first)', () => {
  let controller: TemplatesController;
  let prismaService: any;

  // INJ-003 (2026-08-02): explicit role required — the live-bound content
  // gate is fail-CLOSED, so a role-less actor is treated as an Editor and
  // blocked from editing already-live content. These tests exercise an
  // admin's save/restore.
  const req = { user: { id: 'u1', tenantId: 't1', role: AppRole.SCHOOL_ADMIN } };

  function baseTemplate(overrides: Record<string, unknown> = {}) {
    return {
      id: 'tpl1',
      tenantId: 't1',
      isSystem: false,
      updatedAt: new Date('2026-07-02T12:00:00.000Z'),
      name: 'Lobby Board',
      description: 'd',
      screenWidth: 1920,
      screenHeight: 1080,
      bgColor: null,
      bgGradient: null,
      bgImage: null,
      isTouchEnabled: false,
      idleResetMs: 60000,
      zones: [],
      ...overrides,
    };
  }

  beforeEach(async () => {
    prismaService = {
      client: {
        template: {
          findFirst: jest.fn().mockResolvedValue(baseTemplate()),
          findUnique: jest.fn().mockResolvedValue(baseTemplate()),
          update: jest.fn().mockImplementation(({ data }: any) => Promise.resolve(baseTemplate({ ...data }))),
        },
        templateZone: {
          deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
          create: jest.fn().mockResolvedValue({}),
        },
        templateVersion: {
          create: jest.fn().mockResolvedValue({ id: 'ver-new' }),
          findMany: jest.fn().mockResolvedValue([]),
          deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
          findFirst: jest.fn().mockResolvedValue(null),
        },
        // 2026-12-12 — a version records the template's pages (snapshotVersion reads them).
        templateScene: { findMany: jest.fn().mockResolvedValue([]) },
        auditLog: { create: jest.fn().mockResolvedValue({}) },
        // snapshotVersion (C3) now runs create+findMany+deleteMany inside an
        // INTERACTIVE $transaction(async tx => ...) so the cap-eviction is
        // atomic (see snapshotVersion's doc comment); restoreVersion's own
        // apply-old-version step still uses the ARRAY form. Dispatch on
        // argument type so both shapes work against the one mock below.
        // The row lock a version write takes first (SELECT … FOR UPDATE, 2026-12-14).
        $queryRaw: jest.fn().mockResolvedValue([]),
        $transaction: jest.fn().mockImplementation((opsOrFn: any) =>
          typeof opsOrFn === 'function' ? opsOrFn(prismaService.client) : Promise.all(opsOrFn),
        ),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [TemplatesController],
      providers: [
        { provide: PrismaService, useValue: prismaService },
        { provide: AiService, useValue: {} },
        { provide: BrandingScraperService, useValue: {} },
        { provide: SupabaseStorageService, useValue: {} },
        { provide: JwtService, useValue: { sign: jest.fn(), verifyAsync: jest.fn() } },
        { provide: RedisService, useValue: { sismember: jest.fn().mockResolvedValue(false) } },
      ],
    }).compile();

    controller = module.get<TemplatesController>(TemplatesController);
  });

  describe('snapshot-on-save', () => {
    const zone = { name: 'Header', widgetType: 'CLOCK', x: 0, y: 0, width: 50, height: 20 };

    it('replaceZones writes exactly one version row per successful save', async () => {
      await controller.replaceZones(req, 'tpl1', { zones: [zone] } as any);
      expect(prismaService.client.templateVersion.create).toHaveBeenCalledTimes(1);
      const call = prismaService.client.templateVersion.create.mock.calls[0][0];
      expect(call.data.templateId).toBe('tpl1');
      expect(call.data.tenantId).toBe('t1');
      expect(call.data.byUserId).toBe('u1');
      // meta carries only the builder-editable scalar subset, not the
      // whole Template row.
      expect(call.data.meta).toMatchObject({ name: 'Lobby Board', screenWidth: 1920, screenHeight: 1080 });
    });

    it('a snapshot failure never fails the underlying save (best-effort, like audit())', async () => {
      prismaService.client.templateVersion.create.mockRejectedValueOnce(new Error('db hiccup'));
      const result = await controller.replaceZones(req, 'tpl1', { zones: [zone] } as any);
      expect(result).toBeTruthy(); // save still succeeded
    });

    // 2026-12-14 — retention reads every version id of the template (newest
    // first) and removes all but five (versionIdsToEvict, which can spare the
    // version a "Save, then restore" names); it used to read only the rows
    // past the fifth (`skip: 5`). Same rule, now also scoped to the tenant.
    it('cap-at-5: deletes rows beyond the 5 most recent for this template in the same operation', async () => {
      prismaService.client.templateVersion.findMany.mockResolvedValueOnce([
        { id: 'ver-new' }, { id: 'keep-2' }, { id: 'keep-3' }, { id: 'keep-4' }, { id: 'keep-5' },
        { id: 'stale-1' },
        { id: 'stale-2' },
      ]);
      await controller.replaceZones(req, 'tpl1', { zones: [zone] } as any);
      expect(prismaService.client.templateVersion.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { templateId: 'tpl1', tenantId: 't1' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
      );
      expect(prismaService.client.templateVersion.deleteMany).toHaveBeenCalledWith({
        where: { templateId: 'tpl1', tenantId: 't1', id: { in: ['stale-1', 'stale-2'] } },
      });
    });

    // 2026-07-03 overnight adversarial review — the doc comment on
    // snapshotVersion claimed create+findMany+deleteMany run "in the SAME
    // transaction so the cap can never observably slip," but the impl was
    // three sequential non-atomic awaits. This proves the fix: all three
    // calls go through Prisma's INTERACTIVE $transaction (a callback, not
    // an array), so they share one transaction and can't partially land.
    it('atomicity: create+findMany+deleteMany all run inside ONE interactive $transaction callback', async () => {
      // Six versions after the create (newest first): one is over the limit.
      prismaService.client.templateVersion.findMany.mockResolvedValueOnce([
        { id: 'ver-new' }, { id: 'k2' }, { id: 'k3' }, { id: 'k4' }, { id: 'k5' }, { id: 'stale-1' },
      ]);
      await controller.replaceZones(req, 'tpl1', { zones: [zone] } as any);
      // replaceZones's own zone-replace uses the ARRAY form; snapshotVersion's
      // cap-eviction must be the OTHER call — the interactive (function) form.
      const interactiveCall = prismaService.client.$transaction.mock.calls.find(
        (c: any) => typeof c[0] === 'function',
      );
      expect(interactiveCall).toBeTruthy();
      // And the three operations really did happen (proving the callback ran
      // to completion, not merely was passed to a jest mock).
      expect(prismaService.client.templateVersion.create).toHaveBeenCalledTimes(1);
      expect(prismaService.client.templateVersion.findMany).toHaveBeenCalledTimes(1);
      expect(prismaService.client.templateVersion.deleteMany).toHaveBeenCalledTimes(1);
    });

    it('atomicity: if the transaction throws partway through (e.g. deleteMany fails), snapshotVersion still swallows it — no version write escapes the transaction to corrupt state, and the underlying save is unaffected', async () => {
      prismaService.client.templateVersion.findMany.mockResolvedValueOnce([
        { id: 'ver-new' }, { id: 'k2' }, { id: 'k3' }, { id: 'k4' }, { id: 'k5' }, { id: 'stale-1' },
      ]);
      prismaService.client.templateVersion.deleteMany.mockRejectedValueOnce(new Error('cap-eviction db hiccup'));
      const result = await controller.replaceZones(req, 'tpl1', { zones: [zone] } as any);
      expect(result).toBeTruthy(); // the save itself must still succeed
    });

    it('no eviction call when there is nothing beyond the top 5', async () => {
      prismaService.client.templateVersion.findMany.mockResolvedValueOnce([]);
      await controller.replaceZones(req, 'tpl1', { zones: [zone] } as any);
      expect(prismaService.client.templateVersion.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe('GET :id/versions — light list, tenant-scoped', () => {
    it('returns only id/createdAt/byUser — never zones/meta', async () => {
      prismaService.client.templateVersion.findMany.mockResolvedValueOnce([
        { id: 'v1', createdAt: new Date('2026-07-02T11:00:00Z'), byUser: { id: 'u1', email: 'a@b.com' } },
        { id: 'v2', createdAt: new Date('2026-07-02T10:00:00Z'), byUser: null },
      ]);
      const result = await controller.listVersions(req, 'tpl1');
      expect(result).toEqual([
        { id: 'v1', createdAt: new Date('2026-07-02T11:00:00Z'), byUser: { id: 'u1', email: 'a@b.com' } },
        { id: 'v2', createdAt: new Date('2026-07-02T10:00:00Z'), byUser: null },
      ]);
      // Verify the query itself never selects zones/meta.
      const query = prismaService.client.templateVersion.findMany.mock.calls[0][0];
      expect(query.select).not.toHaveProperty('zones');
      expect(query.select).not.toHaveProperty('meta');
      expect(query.take).toBe(5);
    });

    it('404s when the template does not belong to the caller tenant', async () => {
      prismaService.client.template.findFirst.mockResolvedValueOnce(null);
      await expect(controller.listVersions(req, 'not-mine')).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
    });
  });

  describe('POST :id/versions/:versionId/restore — snapshots current state FIRST, never destructive', () => {
    const oldZones = [{ name: 'Old', widgetType: 'TEXT', x: 0, y: 0, width: 10, height: 10, zIndex: 0, sortOrder: 0 }];
    const oldMeta = { name: 'Old Name', description: 'old', screenWidth: 1280, screenHeight: 720, bgColor: '#000', bgGradient: null, bgImage: null, isTouchEnabled: false, idleResetMs: 60000 };

    beforeEach(() => {
      prismaService.client.templateVersion.findFirst.mockResolvedValue({
        id: 'ver-old', templateId: 'tpl1', zones: oldZones, meta: oldMeta,
      });
    });

    it('snapshots the CURRENT (pre-restore) state before applying the old version', async () => {
      await controller.restoreVersion(req, 'tpl1', 'ver-old');
      // First call to templateVersion.create is the pre-restore safety
      // snapshot of whatever baseTemplate() (the CURRENT row) looked
      // like — its meta.name is 'Lobby Board', not the restored 'Old Name'.
      const firstSnapshotCall = prismaService.client.templateVersion.create.mock.calls[0][0];
      expect(firstSnapshotCall.data.meta.name).toBe('Lobby Board');
    });

    it('applies the target version zones/meta via the standard transaction path', async () => {
      await controller.restoreVersion(req, 'tpl1', 'ver-old');
      // 2026-12-14 — the safety snapshot and the apply-old-version write are
      // ONE interactive transaction (a restore that fails leaves the history
      // as it was). Exactly one transaction runs, and inside it: the revision
      // write, the safety snapshot, the zone delete, one create per zone of
      // the version, and the read-back — in that order.
      expect(prismaService.client.$transaction).toHaveBeenCalledTimes(1);
      expect(typeof prismaService.client.$transaction.mock.calls[0][0]).toBe('function');
      const order = (fn: jest.Mock) => fn.mock.invocationCallOrder[0];
      expect(order(prismaService.client.template.update)).toBeLessThan(order(prismaService.client.templateVersion.create));
      expect(order(prismaService.client.templateVersion.create)).toBeLessThan(order(prismaService.client.templateZone.deleteMany));
      expect(order(prismaService.client.templateZone.deleteMany)).toBeLessThan(order(prismaService.client.templateZone.create));
      expect(order(prismaService.client.templateZone.create)).toBeLessThan(order(prismaService.client.template.findUnique));
      expect(prismaService.client.templateZone.create).toHaveBeenCalledTimes(oldZones.length);
    });

    it('404s when the version does not belong to this template', async () => {
      prismaService.client.templateVersion.findFirst.mockResolvedValueOnce(null);
      await expect(controller.restoreVersion(req, 'tpl1', 'nope')).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
    });

    it('404s when the template does not belong to the caller tenant', async () => {
      prismaService.client.template.findFirst.mockResolvedValueOnce(null);
      await expect(controller.restoreVersion(req, 'not-mine', 'ver-old')).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
    });

    it('403s on a system template', async () => {
      prismaService.client.template.findFirst.mockResolvedValueOnce(baseTemplate({ isSystem: true }));
      await expect(controller.restoreVersion(req, 'tpl1', 'ver-old')).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
    });

    it('rejects a snapshot with out-of-bounds zones (same validation as a normal save)', async () => {
      prismaService.client.templateVersion.findFirst.mockResolvedValueOnce({
        id: 'ver-bad',
        templateId: 'tpl1',
        zones: [{ name: 'Bad', widgetType: 'TEXT', x: -5, y: 0, width: 10, height: 10 }],
        meta: oldMeta,
      });
      await expect(controller.restoreVersion(req, 'tpl1', 'ver-bad')).rejects.toBeInstanceOf(HttpException);
    });

    it('writes an audit row tagged via: version-restore with the restored version id', async () => {
      await controller.restoreVersion(req, 'tpl1', 'ver-old');
      expect(prismaService.client.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'TEMPLATE_UPDATED',
            details: expect.stringContaining('version-restore'),
          }),
        }),
      );
    });
  });

  // 2026-07-03 overnight adversarial review — restore performed the SAME
  // destructive delete-all-zones-and-recreate + metadata overwrite as
  // update()/replaceZones() but was left out of the C2 staleness-guard
  // sweep: a stale tab's "Restore" could silently clobber another device's
  // fresh save with zero warning. This suite proves the fix. Uses a STATEFUL
  // mock (the row's updatedAt actually advances after a write), matching the
  // c2-staleness-guard.spec.ts "two-phase client save" regression suite's
  // approach — a STATIC mock is exactly what hid the original two-phase bug,
  // so a static mock here would be equally blind to a restore-guard bug.
  describe('POST :id/versions/:versionId/restore — C2 staleness guard', () => {
    const NOW = new Date('2026-07-02T12:00:00.000Z');
    const OLDER = new Date('2026-07-02T11:00:00.000Z'); // what a stale client loaded
    const oldZones = [{ name: 'Old', widgetType: 'TEXT', x: 0, y: 0, width: 10, height: 10, zIndex: 0, sortOrder: 0 }];
    const oldMeta = { name: 'Old Name', description: 'old', screenWidth: 1280, screenHeight: 720, bgColor: '#000', bgGradient: null, bgImage: null, isTouchEnabled: false, idleResetMs: 60000 };

    beforeEach(() => {
      // Stateful row: findFirst always reflects the CURRENT updatedAt, and
      // the restore's own template.update (inside $transaction) advances it
      // — exactly like the real DB's @updatedAt on write. A static mock
      // can't distinguish "guard never ran" from "guard ran and passed."
      let currentUpdatedAt = NOW;
      prismaService.client.template.findFirst = jest.fn().mockImplementation(() =>
        Promise.resolve(baseTemplate({ zones: [], updatedAt: currentUpdatedAt })),
      );
      prismaService.client.template.update = jest.fn().mockImplementation(({ data }: any) => {
        currentUpdatedAt = new Date(currentUpdatedAt.getTime() + 5000); // simulate @updatedAt advancing
        return Promise.resolve(baseTemplate({ ...data, zones: [], updatedAt: currentUpdatedAt }));
      });
      prismaService.client.templateVersion.findFirst.mockResolvedValue({
        id: 'ver-old', templateId: 'tpl1', zones: oldZones, meta: oldMeta,
      });
    });

    it('(1) restore with a matching expectedUpdatedAt succeeds and runs the restore transaction', async () => {
      const result = await controller.restoreVersion(req, 'tpl1', 'ver-old', { expectedUpdatedAt: NOW.toISOString() });
      expect(result).toBeTruthy();
      expect(prismaService.client.$transaction).toHaveBeenCalled();
      // 2026-12-14 — the restore (with its safety snapshot) is one
      // interactive transaction, and the guarded revision write ran in it.
      const call = prismaService.client.$transaction.mock.calls.find((c: any) => typeof c[0] === 'function');
      expect(call).toBeTruthy();
      expect(prismaService.client.template.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ id: 'tpl1', tenantId: 't1', updatedAt: NOW }) }),
      );
    });

    it('(2) restore with a STALE expectedUpdatedAt 409s TEMPLATE_STALE and NEVER runs the destructive restore transaction', async () => {
      await expect(
        controller.restoreVersion(req, 'tpl1', 'ver-old', { expectedUpdatedAt: OLDER.toISOString() }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { code: 'TEMPLATE_STALE', serverUpdatedAt: NOW.toISOString() },
      });
      // Neither the pre-restore safety snapshot NOR the destructive
      // delete-all-and-recreate transaction may run once staleness is
      // detected — the guard fires before ANY write, matching update()/
      // replaceZones()'s "conflict fires before destructive work" contract.
      expect(prismaService.client.templateVersion.create).not.toHaveBeenCalled();
      expect(prismaService.client.$transaction).not.toHaveBeenCalled();
    });

    it('(3) omitting expectedUpdatedAt preserves the pre-fix blind-restore behavior (backward compat)', async () => {
      const result = await controller.restoreVersion(req, 'tpl1', 'ver-old', {});
      expect(result).toBeTruthy();
      expect(prismaService.client.$transaction).toHaveBeenCalled();
    });

    it('backward compat: calling with NO body argument at all (pre-fix call shape) still restores', async () => {
      const result = await controller.restoreVersion(req, 'tpl1', 'ver-old', undefined as any);
      expect(result).toBeTruthy();
    });

    it('a stale restore never advances the row (no second write) — proves the guard runs BEFORE the pre-restore snapshot too', async () => {
      const before = (await prismaService.client.template.findFirst()).updatedAt.getTime();
      await expect(
        controller.restoreVersion(req, 'tpl1', 'ver-old', { expectedUpdatedAt: OLDER.toISOString() }),
      ).rejects.toBeInstanceOf(HttpException);
      const after = (await prismaService.client.template.findFirst()).updatedAt.getTime();
      expect(after).toBe(before);
    });
  });
});
