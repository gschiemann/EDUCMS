/**
 * PUT /templates/:id/document and the revision rules every design write
 * shares (2026-12-12, owner-reported save bugs). The real-database proof —
 * two saves racing on one row — is template-document-save.postgres.spec.ts,
 * which runs only against a local scratch database; this file keeps the
 * branching under CI.
 */
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { AppRole } from '@cms/database';
import { TemplatesController } from './templates.controller';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { BrandingScraperService } from '../branding/branding-scraper.service';
import { SupabaseStorageService } from '../storage/supabase-storage.service';
import { RedisService } from '../realtime/redis.service';

describe('template design writes — one revision, guarded at commit', () => {
  const READ = new Date('2026-12-12T10:00:00.000Z');
  const LATER = new Date('2026-12-12T10:00:05.000Z');
  const req = { user: { id: 'u1', tenantId: 't1', role: AppRole.SCHOOL_ADMIN } };
  const zone = { name: 'Title', widgetType: 'TEXT', x: 0, y: 0, width: 50, height: 20, defaultConfig: { text: 'Hall' } };
  let ctrl: TemplatesController;
  let client: any;
  let batches: any[][];

  beforeEach(async () => {
    batches = [];
    const row = { id: 'tpl1', tenantId: 't1', isSystem: false, updatedAt: READ, name: 'Lobby', bgColor: '#fff', bgImage: null, bgGradient: null };
    client = {
      template: {
        findFirst: jest.fn().mockResolvedValue(row),
        findUnique: jest.fn().mockResolvedValue({ ...row, updatedAt: LATER, zones: [], scenes: [] }),
        update: jest.fn().mockImplementation((args: any) => ({ op: 'template.update', args })),
      },
      templateZone: {
        deleteMany: jest.fn().mockImplementation((args: any) => ({ op: 'zone.deleteMany', args })),
        create: jest.fn().mockImplementation((args: any) => ({ op: 'zone.create', args })),
      },
      templateScene: { findMany: jest.fn().mockResolvedValue([]) },
      templateVersion: {
        create: jest.fn().mockResolvedValue({ id: 'v1' }),
        // The newest version, compared before a write (2026-12-14): none yet.
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
      // Interactive form (snapshotVersion) runs against the same mock; the
      // batch form records its operations, in order. Its last op is the read-back.
      // The row lock a version write takes first (SELECT … FOR UPDATE, 2026-12-14).
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn().mockImplementation(async (opsOrFn: any) => {
        if (typeof opsOrFn === 'function') return opsOrFn(client);
        batches.push(opsOrFn);
        return Promise.all(opsOrFn);
      }),
    };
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
    ctrl = module.get(TemplatesController);
  });

  const revisionWrite = () => batches[0][0];

  it('a document save is ONE transaction: the guarded revision write first, then the layout, then the read-back', async () => {
    await ctrl.saveDocument(req, 'tpl1', { name: 'Lobby 2', description: '', zones: [zone], expectedUpdatedAt: READ.toISOString() } as any);
    expect(batches).toHaveLength(1);
    expect(batches[0].map((op: any) => op?.op ?? 'read-back')).toEqual(['template.update', 'zone.deleteMany', 'zone.create', 'read-back']);
    const { where, data } = revisionWrite().args;
    expect(where).toEqual({ id: 'tpl1', tenantId: 't1', updatedAt: READ });
    expect(data.name).toBe('Lobby 2');
    expect(data.description).toBe('');
    expect(data.updatedAt.getTime()).toBeGreaterThan(READ.getTime());
  });

  it('a lost compare-and-swap (P2025) is the same 409 TEMPLATE_STALE, with the real revision', async () => {
    client.$transaction.mockRejectedValueOnce(Object.assign(new Error('no row'), { code: 'P2025' }));
    client.template.findFirst
      .mockResolvedValueOnce({ id: 'tpl1', tenantId: 't1', isSystem: false, updatedAt: READ })
      .mockResolvedValueOnce({ updatedAt: LATER });
    await expect(
      ctrl.saveDocument(req, 'tpl1', { name: 'x', zones: [zone], expectedUpdatedAt: READ.toISOString() } as any),
    ).rejects.toMatchObject({ status: 409, response: { code: 'TEMPLATE_STALE', serverUpdatedAt: LATER.toISOString() } });
    expect(client.auditLog.create).not.toHaveBeenCalled();
    expect(client.templateVersion.create).not.toHaveBeenCalled();
  });

  it('a page deleted after the page check (the zone → page foreign key refuses the insert) is the same 400 TEMPLATE_ZONE_SCENE_MISMATCH, nothing recorded', async () => {
    client.$transaction.mockRejectedValueOnce(
      Object.assign(new Error('Foreign key constraint violated'), { code: 'P2003', meta: { field_name: 'template_zones_scene_id_fkey (index)' } }),
    );
    await expect(
      ctrl.saveDocument(req, 'tpl1', { name: 'x', zones: [zone] } as any),
    ).rejects.toMatchObject({ status: 400, response: { code: 'TEMPLATE_ZONE_SCENE_MISMATCH' } });
    expect(client.auditLog.create).not.toHaveBeenCalled();
    expect(client.templateVersion.create).not.toHaveBeenCalled();
  });

  it('a foreign key failure on anything else is not dressed up as a page mismatch', async () => {
    const other = Object.assign(new Error('Foreign key constraint violated'), { code: 'P2003', meta: { field_name: 'template_zones_template_id_fkey (index)' } });
    client.$transaction.mockRejectedValueOnce(other);
    await expect(ctrl.saveDocument(req, 'tpl1', { name: 'x', zones: [zone] } as any)).rejects.toBe(other);
  });

  it('Overwrite (no expectedUpdatedAt) writes whatever the revision, still in one transaction', async () => {
    await ctrl.saveDocument(req, 'tpl1', { name: 'Mine', zones: [zone] } as any);
    expect(revisionWrite().args.where).toEqual({ id: 'tpl1', tenantId: 't1' });
    expect(batches).toHaveLength(1);
  });

  it('an invalid layout is refused before any write', async () => {
    await expect(
      ctrl.saveDocument(req, 'tpl1', { name: 'x', zones: [{ ...zone, x: -1 }], expectedUpdatedAt: READ.toISOString() } as any),
    ).rejects.toMatchObject({ status: 400 });
    expect(client.$transaction).not.toHaveBeenCalled();
    expect(client.template.update).not.toHaveBeenCalled();
  });

  it('a stale baseline is refused before validation and before any write', async () => {
    await expect(
      ctrl.saveDocument(req, 'tpl1', { zones: [{ ...zone, x: -1 }], expectedUpdatedAt: '2026-12-12T09:00:00.000Z' } as any),
    ).rejects.toMatchObject({ status: 409, response: { code: 'TEMPLATE_STALE' } });
    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('one TEMPLATE_UPDATED audit row and one version row per document save', async () => {
    await ctrl.saveDocument(req, 'tpl1', { name: 'Lobby 2', zones: [zone] } as any);
    expect(client.auditLog.create).toHaveBeenCalledTimes(1);
    expect(JSON.parse(client.auditLog.create.mock.calls[0][0].data.details)).toMatchObject({ via: 'document', zoneCount: 1 });
    expect(client.templateVersion.create).toHaveBeenCalledTimes(1);
  });

  it('an omitted description is left alone', async () => {
    await ctrl.saveDocument(req, 'tpl1', { name: 'Lobby 2', zones: [zone] } as any);
    expect(revisionWrite().args.data).not.toHaveProperty('description');
  });

  it('the legacy layout write advances the revision and is guarded at commit', async () => {
    await ctrl.replaceZones(req, 'tpl1', { zones: [zone], expectedUpdatedAt: READ.toISOString() } as any);
    const { where, data } = revisionWrite().args;
    expect(where).toEqual({ id: 'tpl1', tenantId: 't1', updatedAt: READ });
    expect(Object.keys(data)).toEqual(['updatedAt']);
    expect(data.updatedAt.getTime()).toBeGreaterThan(READ.getTime());
  });

  it('the legacy settings write is guarded at commit', async () => {
    await ctrl.update(req, 'tpl1', { name: 'Lobby 2', expectedUpdatedAt: READ.toISOString() } as any);
    expect(client.template.update.mock.calls[0][0].where).toEqual({ id: 'tpl1', tenantId: 't1', updatedAt: READ });
  });

  it('another tenant\'s id is a 404 and nothing is written', async () => {
    client.template.findFirst.mockResolvedValueOnce(null);
    await expect(
      ctrl.saveDocument({ user: { id: 'u2', tenantId: 't2', role: AppRole.SCHOOL_ADMIN } }, 'tpl1', { zones: [zone] } as any),
    ).rejects.toMatchObject({ status: 404 });
    expect(client.template.findFirst.mock.calls[0][0].where).toEqual({ id: 'tpl1', tenantId: 't2' });
    expect(client.$transaction).not.toHaveBeenCalled();
  });
});
