/**
 * POST /playlists names the template revision the operator reviewed.
 *
 * "Put on a screen" creates a template-backed playlist. When the editor (or
 * the gallery) sends `expectedTemplateUpdatedAt` — the template revision that
 * was on the canvas / in the row — and the template has been saved since, the
 * API must create nothing and answer 409 PLAYLIST_TEMPLATE_CHANGED with the
 * current revision, so the operator is never shown publishing a design they
 * did not see. Without the field, today's behaviour holds (older bundles).
 *
 * Driven against the real controller with an in-memory Prisma stub (the check
 * is one read of the template's own row and a comparison; no transaction
 * semantics to prove).
 */
import 'reflect-metadata';
import { HttpException } from '@nestjs/common';
import { PlaylistCreateSchema } from '@cms/api-types';
import { PlaylistsController } from './playlists.controller';

const REVIEWED = new Date('2026-12-14T08:00:00.000Z');
const NEWER = new Date('2026-12-14T08:05:00.000Z');

function make(template: { id: string; tenantId: string | null; isSystem: boolean; updatedAt: Date } | null) {
  const auditRows: any[] = [];
  const client: any = {
    template: {
      findFirst: jest.fn(async ({ where }: any) => {
        if (!template || where.id !== template.id) return null;
        const owned = (where.OR as any[]).some((arm) => (arm.tenantId && arm.tenantId === template.tenantId) || (arm.isSystem && template.isSystem));
        return owned ? template : null;
      }),
    },
    playlist: { create: jest.fn(async ({ data }: any) => ({ id: 'pl-new', ...data })) },
    auditLog: { create: jest.fn(async ({ data }: any) => { auditRows.push(data); return data; }) },
  };
  const prisma = { client, ensurePlaylistMetadataColumns: jest.fn(async () => undefined) } as any;
  const controller = new PlaylistsController(prisma, {} as any, {} as any, {} as any);
  (controller as any).notifySync = jest.fn();
  return { controller, client, auditRows };
}

const req = { user: { id: 'u1', tenantId: 't1' } };
const tpl = { id: 'tpl1', tenantId: 't1', isSystem: false, updatedAt: NEWER };

async function statusOf(p: Promise<unknown>): Promise<{ status: number; body: any } | null> {
  try { await p; return null; } catch (e) {
    if (e instanceof HttpException) return { status: e.getStatus(), body: e.getResponse() };
    throw e;
  }
}

describe('POST /playlists — the reviewed template revision', () => {
  it('the create schema accepts the optional revision and keeps old bodies valid', () => {
    expect(PlaylistCreateSchema.safeParse({ name: 'X', templateId: 'tpl1', expectedTemplateUpdatedAt: REVIEWED.toISOString() }).success).toBe(true);
    expect(PlaylistCreateSchema.safeParse({ name: 'X', templateId: 'tpl1' }).success).toBe(true);
    expect(PlaylistCreateSchema.safeParse({ name: 'X', templateId: 'tpl1', expectedTemplateUpdatedAt: 42 }).success).toBe(false);
  });

  it('creates nothing and answers 409 with the current revision when the template changed since it was reviewed', async () => {
    const { controller, client, auditRows } = make(tpl);
    const res = await statusOf(controller.create(req as any, { name: 'Lobby', templateId: 'tpl1', expectedTemplateUpdatedAt: REVIEWED.toISOString() } as any));
    expect(res).toEqual({ status: 409, body: expect.objectContaining({ code: 'PLAYLIST_TEMPLATE_CHANGED', updatedAt: NEWER.toISOString() }) });
    expect(client.playlist.create).not.toHaveBeenCalled();
    expect(auditRows).toHaveLength(0);
  });

  it('an OLDER current revision than the one reviewed is a change too (a restore, a clock step)', async () => {
    const { controller, client } = make({ ...tpl, updatedAt: new Date(REVIEWED.getTime() - 1) });
    const res = await statusOf(controller.create(req as any, { name: 'Lobby', templateId: 'tpl1', expectedTemplateUpdatedAt: REVIEWED.toISOString() } as any));
    expect(res?.status).toBe(409);
    expect(client.playlist.create).not.toHaveBeenCalled();
  });

  it('a value that is not a date never matches: 409, nothing created', async () => {
    const { controller, client } = make(tpl);
    const res = await statusOf(controller.create(req as any, { name: 'Lobby', templateId: 'tpl1', expectedTemplateUpdatedAt: 'yesterday-ish' } as any));
    expect(res?.status).toBe(409);
    expect(client.playlist.create).not.toHaveBeenCalled();
  });

  it('creates the playlist and keeps the audit row when the revision is the current one (any ISO spelling of it)', async () => {
    const { controller, client, auditRows } = make(tpl);
    const spelled = NEWER.toISOString().replace('Z', '+00:00');
    const created: any = await controller.create(req as any, { name: 'Lobby', templateId: 'tpl1', expectedTemplateUpdatedAt: spelled } as any);
    expect(created.id).toBe('pl-new');
    expect(client.playlist.create).toHaveBeenCalledTimes(1);
    expect(client.playlist.create.mock.calls[0][0].data).toEqual(expect.objectContaining({ tenantId: 't1', templateId: 'tpl1', name: 'Lobby' }));
    // The revision is a precondition, not a column: nothing new is written.
    expect(client.playlist.create.mock.calls[0][0].data).not.toHaveProperty('expectedTemplateUpdatedAt');
    const row = auditRows.find((a) => a.action === 'PLAYLIST_CREATED');
    expect(row).toBeDefined();
    expect(JSON.parse(row.details)).toEqual(expect.objectContaining({ templateId: 'tpl1', templateUpdatedAt: NEWER.toISOString() }));
  });

  it('without the field: today\'s behaviour (an older bundle still publishes)', async () => {
    const { controller, client } = make(tpl);
    const created: any = await controller.create(req as any, { name: 'Lobby', templateId: 'tpl1' } as any);
    expect(created.id).toBe('pl-new');
    expect(client.playlist.create).toHaveBeenCalledTimes(1);
  });

  it('tenancy first: another tenant\'s template is 404 whatever revision is named (no revision leaks)', async () => {
    const { controller, client } = make({ ...tpl, tenantId: 't2' });
    const res = await statusOf(controller.create(req as any, { name: 'Lobby', templateId: 'tpl1', expectedTemplateUpdatedAt: REVIEWED.toISOString() } as any));
    expect(res).toEqual({ status: 404, body: expect.objectContaining({ code: 'PLAYLIST_TEMPLATE_NOT_FOUND' }) });
    expect(JSON.stringify(res?.body)).not.toContain(NEWER.toISOString());
    expect(client.playlist.create).not.toHaveBeenCalled();
  });

  it('a system template is checked the same way', async () => {
    const { controller, client } = make({ id: 'tpl1', tenantId: null, isSystem: true, updatedAt: NEWER });
    const res = await statusOf(controller.create(req as any, { name: 'Lobby', templateId: 'tpl1', expectedTemplateUpdatedAt: REVIEWED.toISOString() } as any));
    expect(res?.status).toBe(409);
    expect(client.playlist.create).not.toHaveBeenCalled();
  });

  it('a revision without a template is ignored (a plain playlist has no design to review)', async () => {
    const { controller, client } = make(null);
    const created: any = await controller.create(req as any, { name: 'Plain', expectedTemplateUpdatedAt: REVIEWED.toISOString() } as any);
    expect(created.id).toBe('pl-new');
    expect(client.template.findFirst).not.toHaveBeenCalled();
    expect(client.playlist.create).toHaveBeenCalledTimes(1);
  });
});
