/**
 * One design revision per Save, guarded at commit, against a REAL database.
 *
 * Owner-reported bugs in the template editor's Save (2026-12-12):
 *
 *  1. A second editor who opened the template while the first editor's save
 *     was half-way (settings written, layout not yet) could save a DIFFERENT
 *     change and silently undo the first editor's layout edit. The layout
 *     write replaced the zone rows without advancing the template's revision,
 *     so the second editor's baseline still matched the server's; and the
 *     revision check was a read-then-compare, not a check at commit.
 *  2./3. A save whose settings write landed and whose layout write failed left
 *     the template half-saved, and "Try again" then reported a competing
 *     editor that did not exist (the server had moved on this session's own
 *     settings write).
 *  4. Clearing a template's description could not be saved.
 *
 * The unit specs prove the controller's branching against mocks. What they
 * cannot prove is the part the fix leans on: that Postgres serialises two
 * saves of the same template on the row, that the loser's compare-and-swap
 * sees the winner's revision, and that a refused save leaves nothing behind.
 *
 * Same opt-in as template-copy-idempotency.postgres.spec.ts — only against an
 * explicitly supplied LOCAL scratch database:
 *   TEMPLATE_COPY_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/scratch \
 *     pnpm --filter api exec jest src/templates/template-document-save.postgres
 * (schema loaded with `prisma db push`). Skipped everywhere else, CI included.
 */
import { randomUUID } from 'crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { PrismaClient, AppRole } from '@cms/database';
import { TemplatesController } from './templates.controller';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { BrandingScraperService } from '../branding/branding-scraper.service';
import { SupabaseStorageService } from '../storage/supabase-storage.service';
import { RedisService } from '../realtime/redis.service';
import { currentManifestContentRev } from '../screens/manifest-hot-cache';
import { planVersionRestore } from './version-snapshot';

const url = process.env.TEMPLATE_COPY_TEST_DATABASE_URL;
if (url && !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
  throw new Error('Template save tests require an isolated local scratch database.');
const suite = url ? describe : describe.skip;

type Zone = {
  name: string;
  widgetType: string;
  x: number;
  y: number;
  width: number;
  height: number;
  sortOrder?: number;
  defaultConfig?: unknown;
  sceneId?: string | null;
  locked?: boolean;
};

const textZone = (name: string, text: string, x: number): Zone => ({
  name,
  widgetType: 'TEXT',
  x,
  y: 0,
  width: 40,
  height: 20,
  defaultConfig: { text },
});

async function compile(client: unknown): Promise<TemplatesController> {
  const module: TestingModule = await Test.createTestingModule({
    controllers: [TemplatesController],
    providers: [
      { provide: PrismaService, useValue: { client } },
      { provide: AiService, useValue: {} },
      { provide: BrandingScraperService, useValue: {} },
      { provide: SupabaseStorageService, useValue: {} },
      { provide: JwtService, useValue: { sign: jest.fn(), verifyAsync: jest.fn() } },
      { provide: RedisService, useValue: { sismember: jest.fn().mockResolvedValue(false) } },
    ],
  }).compile();
  return module.get(TemplatesController);
}

const iso = (v: unknown) => new Date(v as string).toISOString();

suite('template document save — real Postgres', () => {
  let db: PrismaClient;
  let ctrl: any;
  let tenantId: string;
  let otherTenantId: string;
  let userId: string;
  let templateId: string;
  const reqOf = (tenant: string, user: string) => ({
    user: { id: user, tenantId: tenant, role: AppRole.SCHOOL_ADMIN },
  });
  let req: ReturnType<typeof reqOf>;

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    ctrl = await compile(db);
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    otherTenantId = randomUUID();
    userId = randomUUID();
    for (const id of [tenantId, otherTenantId]) {
      await db.tenant.create({ data: { id, name: `Save test ${id}`, slug: `save-${id}` } });
    }
    await db.user.create({
      data: {
        id: userId,
        tenantId,
        email: `${userId}@example.test`,
        passwordHash: 'scratch-only-placeholder',
        role: AppRole.SCHOOL_ADMIN,
      },
    });
    req = reqOf(tenantId, userId);
    const tpl = await db.template.create({
      data: {
        tenantId,
        name: 'Lobby',
        description: 'Front entrance',
        category: 'CUSTOM',
        orientation: 'LANDSCAPE',
        screenWidth: 1920,
        screenHeight: 1080,
      },
    });
    templateId = tpl.id;
    await db.templateZone.createMany({
      data: [
        { templateId, ...textZone('Box 1', 'Hall', 0), sortOrder: 0, defaultConfig: JSON.stringify({ text: 'Hall' }) },
        { templateId, ...textZone('Box 2', 'Friday', 50), sortOrder: 1, defaultConfig: JSON.stringify({ text: 'Friday' }) },
      ],
    });
  });

  /** What an editor sees when it opens the template (GET /templates/:id). */
  const open = async (r = req) => {
    const t: any = await ctrl.get(r, templateId);
    return {
      updatedAt: iso(t.updatedAt),
      name: t.name as string,
      description: (t.description ?? '') as string,
      zones: (t.zones as any[]).map((z) => ({
        name: z.name,
        widgetType: z.widgetType,
        x: z.x,
        y: z.y,
        width: z.width,
        height: z.height,
        sortOrder: z.sortOrder,
        defaultConfig: z.defaultConfig,
        sceneId: z.sceneId ?? null,
        locked: !!z.locked,
      })) as Zone[],
    };
  };
  const withText = (zones: Zone[], from: string, to: string): Zone[] =>
    zones.map((z) => ((z.defaultConfig as any)?.text === from ? { ...z, defaultConfig: { text: to } } : z));
  const storedTexts = async () =>
    (await db.templateZone.findMany({ where: { templateId }, orderBy: { sortOrder: 'asc' } })).map(
      (z) => JSON.parse(z.defaultConfig ?? '{}').text,
    );
  const stored = () => db.template.findFirst({ where: { id: templateId, tenantId } });
  const audits = () =>
    db.auditLog.count({ where: { tenantId, action: 'TEMPLATE_UPDATED', targetId: templateId } });
  const versions = () => db.templateVersion.count({ where: { templateId } });

  describe('the legacy two-request save (an editor tab opened before this release)', () => {
    it('owner-reported bug 1: a second editor who opened mid-save is refused instead of undoing the first editor', async () => {
      const a = await open();
      // A: "Hall" → "North hall" and a new description. The settings write lands…
      const aMeta: any = await ctrl.update(req, templateId, {
        name: a.name,
        description: 'Front entrance, north side',
        expectedUpdatedAt: a.updatedAt,
      });
      // …B opens now: the OLD layout with the NEW revision of the settings.
      const b = await open();
      expect(b.description).toBe('Front entrance, north side');
      // …and A's layout write completes.
      await ctrl.replaceZones(req, templateId, {
        zones: withText(a.zones, 'Hall', 'North hall'),
        expectedUpdatedAt: iso(aMeta.updatedAt),
      });
      expect(await storedTexts()).toEqual(['North hall', 'Friday']);

      // B changes a DIFFERENT box and saves the way the legacy client does.
      const bSave = (async () => {
        const bMeta: any = await ctrl.update(req, templateId, {
          name: b.name,
          description: b.description,
          expectedUpdatedAt: b.updatedAt,
        });
        await ctrl.replaceZones(req, templateId, {
          zones: withText(b.zones, 'Friday', 'Saturday'),
          expectedUpdatedAt: iso(bMeta.updatedAt),
        });
      })();
      await expect(bSave).rejects.toMatchObject({ status: 409, response: { code: 'TEMPLATE_STALE' } });
      expect(await storedTexts()).toEqual(['North hall', 'Friday']);
    });

    it('the layout write advances the revision, and the legacy client never trips over its own save', async () => {
      const a = await open();
      const meta: any = await ctrl.update(req, templateId, { name: 'Lobby 2', expectedUpdatedAt: a.updatedAt });
      const zonesRes: any = await ctrl.replaceZones(req, templateId, {
        zones: withText(a.zones, 'Hall', 'North hall'),
        expectedUpdatedAt: iso(meta.updatedAt),
      });
      expect(Date.parse(iso(zonesRes.updatedAt))).toBeGreaterThan(Date.parse(iso(meta.updatedAt)));
      // The next save from the same tab adopts the layout result's revision.
      const meta2: any = await ctrl.update(req, templateId, { name: 'Lobby 3', expectedUpdatedAt: iso(zonesRes.updatedAt) });
      await ctrl.replaceZones(req, templateId, {
        zones: withText(a.zones, 'Hall', 'South hall'),
        expectedUpdatedAt: iso(meta2.updatedAt),
      });
      expect(await storedTexts()).toEqual(['South hall', 'Friday']);
      expect((await stored())!.name).toBe('Lobby 3');
    });

    it('owner-reported bug 3: one writer retrying after its layout write failed is not a conflict once it adopts its own settings revision', async () => {
      const a = await open();
      const meta: any = await ctrl.update(req, templateId, { name: 'Renamed', expectedUpdatedAt: a.updatedAt });
      // The layout write fails here (503). "Try again" with the settings
      // write's revision as the baseline:
      const retryMeta: any = await ctrl.update(req, templateId, { name: 'Renamed', expectedUpdatedAt: iso(meta.updatedAt) });
      await ctrl.replaceZones(req, templateId, {
        zones: withText(a.zones, 'Hall', 'North hall'),
        expectedUpdatedAt: iso(retryMeta.updatedAt),
      });
      expect(await storedTexts()).toEqual(['North hall', 'Friday']);
      expect((await stored())!.name).toBe('Renamed');
    });

    it('a REAL writer in between still makes that retry a conflict', async () => {
      const a = await open();
      const meta: any = await ctrl.update(req, templateId, { name: 'Renamed', expectedUpdatedAt: a.updatedAt });
      const other = await open();
      await ctrl.update(req, templateId, { name: 'Someone else', expectedUpdatedAt: other.updatedAt });
      await expect(
        ctrl.update(req, templateId, { name: 'Renamed', expectedUpdatedAt: iso(meta.updatedAt) }),
      ).rejects.toMatchObject({ status: 409, response: { code: 'TEMPLATE_STALE' } });
      expect((await stored())!.name).toBe('Someone else');
    });

    it('two legacy settings writes on the same baseline: exactly one lands (guard enforced at commit)', async () => {
      for (let round = 0; round < 5; round += 1) {
        const base = await open();
        const results = await Promise.allSettled([
          ctrl.update(req, templateId, { name: `A${round}`, expectedUpdatedAt: base.updatedAt }),
          ctrl.update(req, templateId, { name: `B${round}`, expectedUpdatedAt: base.updatedAt }),
        ]);
        const won = results.filter((r) => r.status === 'fulfilled');
        const lost = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
        expect(won).toHaveLength(1);
        expect(lost).toHaveLength(1);
        expect(lost[0].reason).toMatchObject({ status: 409, response: { code: 'TEMPLATE_STALE' } });
        expect((await stored())!.name).toBe(((won[0] as PromiseFulfilledResult<any>).value).name);
      }
    });

    it('owner-reported bug 4: an update that omits the description keeps it; an explicit empty clears it', async () => {
      await ctrl.update(req, templateId, { name: 'Renamed' });
      expect((await stored())!.description).toBe('Front entrance');
      await ctrl.update(req, templateId, { description: '' });
      expect((await stored())!.description ?? '').toBe('');
    });
  });

  describe('PUT /templates/:id/document — one atomic save', () => {
    const doc = (base: Awaited<ReturnType<typeof open>>, over: Record<string, unknown> = {}) => ({
      name: base.name,
      description: base.description,
      screenWidth: 1920,
      screenHeight: 1080,
      orientation: 'LANDSCAPE',
      bgColor: null,
      bgGradient: null,
      bgImage: null,
      zones: base.zones,
      expectedUpdatedAt: base.updatedAt,
      ...over,
    });

    it('settings and layout land together under one new revision', async () => {
      const a = await open();
      const res: any = await ctrl.saveDocument(
        req,
        templateId,
        doc(a, { description: 'North side', zones: withText(a.zones, 'Hall', 'North hall') }),
      );
      expect(Date.parse(iso(res.updatedAt))).toBeGreaterThan(Date.parse(a.updatedAt));
      const row = await stored();
      expect(iso(row!.updatedAt)).toBe(iso(res.updatedAt));
      expect(row!.description).toBe('North side');
      expect(await storedTexts()).toEqual(['North hall', 'Friday']);
      expect(res.zones.map((z: any) => z.defaultConfig.text)).toEqual(['North hall', 'Friday']);
    });

    it('owner-reported bug 1, through the new route: a stale second editor is refused and nothing it sent is written', async () => {
      const a = await open();
      const b = await open();
      await ctrl.saveDocument(req, templateId, doc(a, { description: 'North side', zones: withText(a.zones, 'Hall', 'North hall') }));
      await expect(
        ctrl.saveDocument(req, templateId, doc(b, { zones: withText(b.zones, 'Friday', 'Saturday') })),
      ).rejects.toMatchObject({ status: 409, response: { code: 'TEMPLATE_STALE' } });
      expect(await storedTexts()).toEqual(['North hall', 'Friday']);
      expect((await stored())!.description).toBe('North side');
    });

    it('two concurrent saves on one baseline: exactly one wins, the other is a 409 carrying the real revision, and the stored document is wholly the winner\'s', async () => {
      for (let round = 0; round < 8; round += 1) {
        const base = await open();
        const mk = (who: string) =>
          doc(base, {
            name: `${who}-${round}`,
            description: `${who} description ${round}`,
            zones: [textZone(`${who} 1`, `${who} one ${round}`, 0), textZone(`${who} 2`, `${who} two ${round}`, 50), textZone(`${who} 3`, `${who} three`, 10)],
          });
        const results = await Promise.allSettled([
          ctrl.saveDocument(req, templateId, mk('A')),
          ctrl.saveDocument(req, templateId, mk('B')),
        ]);
        const won = results.filter((r) => r.status === 'fulfilled') as PromiseFulfilledResult<any>[];
        const lost = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
        expect(won).toHaveLength(1);
        expect(lost).toHaveLength(1);
        const row = await stored();
        expect(lost[0].reason).toMatchObject({
          status: 409,
          response: { code: 'TEMPLATE_STALE', serverUpdatedAt: iso(row!.updatedAt) },
        });
        const winner = won[0].value.name.split('-')[0];
        expect(row!.name).toBe(`${winner}-${round}`);
        expect(row!.description).toBe(`${winner} description ${round}`);
        expect(await storedTexts()).toEqual([`${winner} one ${round}`, `${winner} two ${round}`, `${winner} three`]);
      }
    });

    it('a document whose layout fails validation changes nothing (no half-applied settings)', async () => {
      const a = await open();
      const before = await stored();
      const bad = { ...textZone('Bad', 'x', 0), x: -5 };
      await expect(
        ctrl.saveDocument(req, templateId, doc(a, { name: 'Should not land', zones: [bad] })),
      ).rejects.toMatchObject({ status: 400 });
      const after = await stored();
      expect(after!.name).toBe('Lobby');
      expect(iso(after!.updatedAt)).toBe(iso(before!.updatedAt));
      expect(await storedTexts()).toEqual(['Hall', 'Friday']);
    });

    it('a document whose zones point at another template\'s page changes nothing', async () => {
      const a = await open();
      const elsewhere = await db.template.create({
        data: { tenantId, name: 'Other', category: 'CUSTOM', orientation: 'LANDSCAPE', screenWidth: 1920, screenHeight: 1080 },
      });
      const page = await db.templateScene.create({ data: { templateId: elsewhere.id, name: 'Home', sortOrder: 0, isDefault: true } });
      await expect(
        ctrl.saveDocument(req, templateId, doc(a, { name: 'Should not land', zones: [{ ...textZone('Box', 'y', 0), sceneId: page.id }] })),
      ).rejects.toMatchObject({ status: 400, response: { code: 'TEMPLATE_ZONE_SCENE_MISMATCH' } });
      expect((await stored())!.name).toBe('Lobby');
      expect(await storedTexts()).toEqual(['Hall', 'Friday']);
    });

    it('Overwrite (no expectedUpdatedAt) replaces a newer saved copy, atomically', async () => {
      const stale = await open();
      const fresh = await open();
      await ctrl.saveDocument(req, templateId, doc(fresh, { name: 'Theirs', zones: withText(fresh.zones, 'Hall', 'Theirs') }));
      await expect(ctrl.saveDocument(req, templateId, doc(stale, { name: 'Mine' }))).rejects.toMatchObject({ status: 409 });
      const res: any = await ctrl.saveDocument(
        req,
        templateId,
        doc(stale, { name: 'Mine', zones: withText(stale.zones, 'Friday', 'Mine'), expectedUpdatedAt: undefined }),
      );
      expect(res.name).toBe('Mine');
      expect(await storedTexts()).toEqual(['Hall', 'Mine']);
    });

    it('another tenant\'s template id is a 404 and nothing is written', async () => {
      const a = await open();
      const before = await stored();
      await expect(
        ctrl.saveDocument(reqOf(otherTenantId, userId), templateId, doc(a, { name: 'Hijack', zones: [] })),
      ).rejects.toMatchObject({ status: 404, response: { code: 'TEMPLATE_NOT_FOUND' } });
      const after = await stored();
      expect(after!.name).toBe('Lobby');
      expect(iso(after!.updatedAt)).toBe(iso(before!.updatedAt));
      expect(await storedTexts()).toEqual(['Hall', 'Friday']);
      expect(await db.auditLog.count({ where: { tenantId: otherTenantId } })).toBe(0);
    });

    it('a system template is refused', async () => {
      const preset = await db.template.create({
        data: { tenantId, isSystem: true, name: 'Preset', category: 'CUSTOM', orientation: 'LANDSCAPE', screenWidth: 1920, screenHeight: 1080 },
      });
      await expect(
        ctrl.saveDocument(req, preset.id, { name: 'x', zones: [] }),
      ).rejects.toMatchObject({ status: 403, response: { code: 'TEMPLATE_SYSTEM_READ_ONLY' } });
    });

    it('owner-reported bug 4: an explicit empty description is saved; reopen and both copy paths keep it empty', async () => {
      const a = await open();
      const res: any = await ctrl.saveDocument(req, templateId, doc(a, { description: '' }));
      expect(res.description ?? '').toBe('');
      expect((await open()).description).toBe('');
      const dup: any = await ctrl.duplicate(req, templateId, {} as any);
      expect(dup.description ?? '').toBe('');
      // "Save as copy" creates from the editor's state: no description sent.
      const copy: any = await ctrl.create(req, { name: 'Copy', screenWidth: 1920, screenHeight: 1080, zones: [] } as any);
      expect(copy.description ?? '').toBe('');
    });

    it('a document that omits the description keeps it', async () => {
      const a = await open();
      const body: any = doc(a);
      delete body.description;
      await ctrl.saveDocument(req, templateId, body);
      expect((await stored())!.description).toBe('Front entrance');
    });

    it('one TEMPLATE_UPDATED audit row and one version row per save; a refused save writes neither', async () => {
      const a = await open();
      await ctrl.saveDocument(req, templateId, doc(a, { name: 'Once' }));
      expect(await audits()).toBe(1);
      expect(await versions()).toBe(1);
      const v = await db.templateVersion.findFirst({ where: { templateId } });
      expect((v!.meta as any).name).toBe('Once');
      await expect(ctrl.saveDocument(req, templateId, doc(a, { name: 'Stale' }))).rejects.toMatchObject({ status: 409 });
      expect(await audits()).toBe(1);
      expect(await versions()).toBe(1);
    });

    it('keeps locks, page assignment and taps', async () => {
      const page = await db.templateScene.create({ data: { templateId, name: 'Home', sortOrder: 0, isDefault: true } });
      const a = await open();
      await ctrl.saveDocument(
        req,
        templateId,
        doc(a, { zones: [{ ...textZone('Locked', 'L', 0), locked: true, sceneId: page.id, touchAction: { type: 'goto-scene', target: page.id } }] }),
      );
      const [z] = await db.templateZone.findMany({ where: { templateId } });
      expect(z.locked).toBe(true);
      expect(z.sceneId).toBe(page.id);
      expect(z.touchAction).toEqual({ type: 'goto-scene', target: page.id });
    });
  });

  describe('pages: a document save records them, and deleting one is a design revision', () => {
    let home: { id: string };
    let menu: { id: string };
    beforeEach(async () => {
      home = await db.templateScene.create({ data: { templateId, name: 'Home', sortOrder: 0, isDefault: true } });
      menu = await db.templateScene.create({ data: { templateId, name: 'Menu', sortOrder: 1, isDefault: false } });
      await db.templateZone.updateMany({ where: { templateId, name: 'Box 2' }, data: { sceneId: menu.id } });
    });
    const save = (base: Awaited<ReturnType<typeof open>>, over: Record<string, unknown> = {}) =>
      ctrl.saveDocument(req, templateId, { name: base.name, description: base.description, zones: base.zones, expectedUpdatedAt: base.updatedAt, ...over });
    const deletePage = (pageId: string, expectZones: number, expectedUpdatedAt?: string) =>
      ctrl.deleteScene(req, templateId, pageId, 'delete', String(expectZones), expectedUpdatedAt);

    it('the version a document save writes carries the pages; after the page is deleted, restoring it passes planVersionRestore and brings the page back', async () => {
      const a = await open();
      await save(a, { name: 'With menu' });
      const version = await db.templateVersion.findFirst({ where: { templateId }, orderBy: { createdAt: 'desc' } });
      const pages = (version!.meta as any).pages as Array<{ id: string; name: string }>;
      expect(pages.map((p) => p.id)).toEqual([home.id, menu.id]);

      const b = await open();
      const del: any = await deletePage(menu.id, 1, b.updatedAt);
      expect(await db.templateScene.count({ where: { id: menu.id } })).toBe(0);

      const live = await db.templateScene.findMany({ where: { templateId } });
      const plan = planVersionRestore(version!.zones as any, version!.meta as any, live as any);
      expect(plan.kind).not.toBe('refuse');

      const restored: any = await ctrl.restoreVersion(req, templateId, version!.id, { expectedUpdatedAt: del.updatedAt });
      expect(restored.name).toBe('With menu');
      // The deleted page is made again (under a fresh id, version-snapshot.ts)
      // and its widget is back on it, not piled onto Home.
      const menuAgain = await db.templateScene.findFirst({ where: { templateId, name: 'Menu' } });
      expect(menuAgain).not.toBeNull();
      const back = await db.templateZone.findFirst({ where: { templateId, name: 'Box 2' } });
      expect(back!.sceneId).toBe(menuAgain!.id);
    });

    it('a stale editor saving after another session deleted a page gets TEMPLATE_STALE, and nothing is re-created on the page that is gone', async () => {
      const a = await open(); // still shows Menu and the widget on it
      const b = await open();
      const del: any = await deletePage(menu.id, 1, b.updatedAt);
      expect(new Date(del.updatedAt).getTime()).toBeGreaterThan(new Date(a.updatedAt).getTime());
      const revAfterDelete = iso((await stored())!.updatedAt);

      await expect(save(a, { name: 'Stale' })).rejects.toMatchObject({
        status: 409,
        response: { code: 'TEMPLATE_STALE', serverUpdatedAt: revAfterDelete },
      });
      // The legacy two-request client is refused the same way.
      await expect(
        ctrl.replaceZones(req, templateId, { zones: a.zones, expectedUpdatedAt: a.updatedAt }),
      ).rejects.toMatchObject({ status: 409, response: { code: 'TEMPLATE_STALE' } });

      expect(await db.templateScene.count({ where: { id: menu.id } })).toBe(0);
      expect(await db.templateZone.count({ where: { templateId, sceneId: menu.id } })).toBe(0);
      expect(await storedTexts()).toEqual(['Hall']);
      expect((await stored())!.name).toBe('Lobby');
      expect(iso((await stored())!.updatedAt)).toBe(revAfterDelete);
    });

    it('the editor that deleted the page adopts the revision the delete returns, and its next Save is not refused', async () => {
      const a = await open();
      const del: any = await deletePage(menu.id, 1, a.updatedAt);
      const after = await open();
      expect(after.updatedAt).toBe(iso(del.updatedAt));
      const res: any = await save({ ...after, updatedAt: del.updatedAt }, { name: 'Mine' });
      expect(res.name).toBe('Mine');
    });

    it('a delete from a stale editor is refused at the check and changes nothing', async () => {
      const a = await open();
      await save(await open(), { name: 'Theirs' });
      const before = iso((await stored())!.updatedAt);
      await expect(deletePage(menu.id, 1, a.updatedAt)).rejects.toMatchObject({
        status: 409,
        response: { code: 'TEMPLATE_STALE', serverUpdatedAt: before },
      });
      expect(await db.templateScene.count({ where: { id: menu.id } })).toBe(1);
      expect(await db.templateZone.count({ where: { templateId, sceneId: menu.id } })).toBe(1);
      expect(iso((await stored())!.updatedAt)).toBe(before);
    });

    it('a delete racing a save on the same baseline: exactly one lands, at commit', async () => {
      for (let round = 0; round < 4; round += 1) {
        const page = await db.templateScene.create({ data: { templateId, name: `Race ${round}`, sortOrder: 10 + round } });
        const base = await open();
        const results = await Promise.allSettled([
          deletePage(page.id, 0, base.updatedAt),
          save(base, { name: `save-${round}` }),
        ]);
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
        expect(lost.reason).toMatchObject({ status: 409, response: { code: 'TEMPLATE_STALE' } });
        const pageLeft = await db.templateScene.count({ where: { id: page.id } });
        expect(pageLeft).toBe(results[0].status === 'fulfilled' ? 0 : 1);
      }
    });

    it('a delete from a client that states no revision still advances it (an older editor tab)', async () => {
      const before = (await stored())!.updatedAt.getTime();
      await deletePage(menu.id, 1);
      expect((await stored())!.updatedAt.getTime()).toBeGreaterThan(before);
    });

    it('an unguarded save racing a page delete is refused as a page mismatch (400), not a server error, and writes nothing', async () => {
      // The save's page check runs before its write; the page is deleted in
      // between. Held open deterministically: another connection deletes the
      // page and takes the template row (as a page delete does) without
      // committing, the save passes its page check (the delete is not visible
      // yet) and waits on the row, then the delete commits.
      const a = await open();
      const blocker = new PrismaClient({ datasources: { db: { url } } });
      let release!: () => void;
      const released = new Promise<void>((r) => { release = r; });
      let locked!: () => void;
      const lockTaken = new Promise<void>((r) => { locked = r; });
      const deleting = blocker.$transaction(async (tx) => {
        await tx.templateScene.delete({ where: { id: menu.id } });
        await tx.template.update({ where: { id: templateId }, data: { updatedAt: new Date(Date.now() + 1000) } });
        locked();
        await released;
      }, { timeout: 30_000 });
      try {
        await lockTaken;
        const saving = save(a, { name: 'Overwrite', expectedUpdatedAt: undefined }).then(
          (v: unknown) => ({ ok: true as const, v }),
          (e: unknown) => ({ ok: false as const, e }),
        );
        // Wait until the save is queued behind the row lock.
        for (let i = 0; i < 200; i += 1) {
          const [{ n }] = await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted`;
          if (n > 0) break;
          await new Promise((r) => setTimeout(r, 25));
        }
        release();
        await deleting;
        const outcome = await saving;
        expect(outcome.ok).toBe(false);
        expect((outcome as any).e).toMatchObject({ status: 400, response: { code: 'TEMPLATE_ZONE_SCENE_MISMATCH' } });
      } finally {
        release();
        await deleting.catch(() => undefined);
        await blocker.$disconnect();
      }
      // Nothing of the save was written: the name and the widgets are what the delete left.
      expect((await stored())!.name).toBe('Lobby');
      expect(await storedTexts()).toEqual(['Hall', 'Friday']);
      expect(await db.templateZone.count({ where: { templateId, sceneId: menu.id } })).toBe(0);
    });

    it('restore as a copy leaves the original, and its revision, untouched', async () => {
      const a = await open();
      await save(a, { name: 'Versioned' });
      const version = await db.templateVersion.findFirst({ where: { templateId }, orderBy: { createdAt: 'desc' } });
      const before = iso((await stored())!.updatedAt);
      const copy: any = await ctrl.restoreVersionAsCopy(req, templateId, version!.id);
      expect(copy.id).not.toBe(templateId);
      expect(iso((await stored())!.updatedAt)).toBe(before);
    });
  });

  describe('version restore keeps its guard at commit', () => {
    it('a restore racing a save on the same baseline: exactly one lands', async () => {
      const a = await open();
      await ctrl.saveDocument(req, templateId, {
        name: 'v1', zones: a.zones, expectedUpdatedAt: a.updatedAt,
      });
      const version = await db.templateVersion.findFirst({ where: { templateId } });
      for (let round = 0; round < 4; round += 1) {
        const base = await open();
        const results = await Promise.allSettled([
          ctrl.restoreVersion(req, templateId, version!.id, { expectedUpdatedAt: base.updatedAt }),
          ctrl.saveDocument(req, templateId, { name: `save-${round}`, zones: base.zones, expectedUpdatedAt: base.updatedAt }),
        ]);
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
        expect(lost.reason).toMatchObject({ status: 409, response: { code: 'TEMPLATE_STALE' } });
      }
    });
  });
});

suite('template document save — the manifest cache still hears it', () => {
  let db: PrismaClient;
  let ctrl: any;
  let tenantId: string;
  let templateId: string;

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    // Arm the SAME hook production arms (PrismaService.onModuleInit): the
    // $use middleware and the post-commit $transaction wrapper.
    const svc = new PrismaService();
    (svc as any).client = db;
    await svc.onModuleInit();
    ctrl = await compile(db);
    tenantId = randomUUID();
    await db.tenant.create({ data: { id: tenantId, name: 'Rev test', slug: `rev-${tenantId}` } });
    const tpl = await db.template.create({
      data: { tenantId, name: 'Rev', category: 'CUSTOM', orientation: 'LANDSCAPE', screenWidth: 1920, screenHeight: 1080 },
    });
    templateId = tpl.id;
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  it('a document save and a legacy layout save each invalidate cached manifests', async () => {
    const req = { user: { id: null, tenantId, role: AppRole.SCHOOL_ADMIN } };
    const before = currentManifestContentRev();
    await ctrl.saveDocument(req, templateId, { name: 'Rev 2', zones: [textZone('A', 'a', 0)] });
    const afterDoc = currentManifestContentRev();
    expect(afterDoc).toBeGreaterThan(before);
    await ctrl.replaceZones(req, templateId, { zones: [textZone('B', 'b', 0)] });
    expect(currentManifestContentRev()).toBeGreaterThan(afterDoc);
  });
});
