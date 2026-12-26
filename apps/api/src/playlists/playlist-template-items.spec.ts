/**
 * PUT /playlists/:id/items with TEMPLATE SLIDES — templates mixed into
 * playlists (2026-12-11). Owner: "templates should be able to be mixed in — a
 * template mixed in with images and videos".
 *
 * What these pin:
 *   • a mixed list (image, template, video) is written in the sent order, each
 *     row naming exactly one of assetId / templateId;
 *   • reordering a template slide is just another replace-all with new orders;
 *   • a template of ANOTHER tenant is refused (404, nothing written) — only the
 *     caller's own templates and system presets can be a slide;
 *   • emergency (protected) content never takes a slide (its boards are files);
 *   • the schema refuses a row with both ids, or neither;
 *   • the audit row records the slide's template id in place.
 */

import 'reflect-metadata';
import { HttpException } from '@nestjs/common';
import { PlaylistReorderItemsSchema } from '@cms/api-types';
import { PlaylistsController } from './playlists.controller';

const req = { user: { id: 'u1', tenantId: 't1', role: 'SCHOOL_ADMIN' } };

function makeController(over: Record<string, unknown> = {}) {
  const auditRows: any[] = [];
  const created: any[] = [];
  const deleted: any[] = [];
  const playlist = { id: 'pl1', tenantId: 't1', name: 'Lobby', isProtected: false, ...over };
  const templates = [
    { id: 'tpl-own', tenantId: 't1', isSystem: false },
    { id: 'tpl-sys', tenantId: null, isSystem: true },
    { id: 'tpl-other', tenantId: 't2', isSystem: false },
  ];
  const assets = [{ id: 'img', tenantId: 't1' }, { id: 'vid', tenantId: 't1' }];
  const matchesTemplateWhere = (tpl: any, where: any) =>
    where.id.in.includes(tpl.id) &&
    where.OR.some((arm: any) => (arm.isSystem === true && tpl.isSystem) || (arm.tenantId !== undefined && arm.tenantId === tpl.tenantId));

  const client: any = {
    playlist: {
      findFirst: jest.fn(async ({ where }: any) => (where.id === playlist.id && where.tenantId === playlist.tenantId ? playlist : null)),
      findUnique: jest.fn(async () => ({ ...playlist, items: created })),
      update: jest.fn(async () => playlist),
    },
    asset: {
      count: jest.fn(async ({ where }: any) => assets.filter((a) => where.id.in.includes(a.id) && a.tenantId === where.tenantId).length),
    },
    template: {
      count: jest.fn(async ({ where }: any) => templates.filter((tpl) => matchesTemplateWhere(tpl, where)).length),
    },
    playlistItem: {
      deleteMany: jest.fn(async (args: any) => { deleted.push(args); return { count: 0 }; }),
      create: jest.fn(async ({ data }: any) => { created.push(data); return data; }),
      createMany: jest.fn(async ({ data }: any) => { for (const row of data) await client.playlistItem.create({ data: row }); return { count: data.length }; }),
    },
    // The replace-all runs in one interactive transaction (2026-12-26).
    $transaction: jest.fn(async (run: any) => run(client)),
    auditLog: { create: jest.fn(async ({ data }: any) => { auditRows.push(data); return data; }) },
  };
  const prisma = { client, ensurePlaylistMetadataColumns: jest.fn(async () => undefined) } as any;
  const controller = new PlaylistsController(prisma, {} as any, {} as any, {} as any);
  (controller as any).notifySync = jest.fn();
  return { controller, client, created, deleted, auditRows };
}

const row = (over: Record<string, unknown>, i: number) => ({ durationMs: 10_000, sequenceOrder: i, transitionType: 'FADE', ...over });
const parse = (items: any[]) => PlaylistReorderItemsSchema.parse({ items });

describe('a template slide among images and videos', () => {
  it('writes image → template → video in order, one id each', async () => {
    const h = makeController();
    await h.controller.reorderItems(req as any, 'pl1', parse([
      row({ assetId: 'img' }, 0),
      row({ templateId: 'tpl-own', durationMs: 15_000 }, 1),
      row({ assetId: 'vid' }, 2),
    ]) as any);
    expect(h.deleted).toEqual([{ where: { playlistId: 'pl1' } }]);
    expect(h.created.map((c) => [c.sequenceOrder, c.assetId, c.templateId, c.durationMs])).toEqual([
      [0, 'img', null, 10_000],
      [1, null, 'tpl-own', 15_000],
      [2, 'vid', null, 10_000],
    ]);
  });

  it('a system preset can be a slide too', async () => {
    const h = makeController();
    await h.controller.reorderItems(req as any, 'pl1', parse([row({ templateId: 'tpl-sys' }, 0)]) as any);
    expect(h.created).toHaveLength(1);
    expect(h.created[0]).toMatchObject({ templateId: 'tpl-sys', assetId: null });
  });

  it('reordering moves the slide: the replace-all writes the new order', async () => {
    const h = makeController();
    await h.controller.reorderItems(req as any, 'pl1', parse([
      row({ templateId: 'tpl-own' }, 0),
      row({ assetId: 'img' }, 1),
    ]) as any);
    expect(h.created.map((c) => c.templateId ?? c.assetId)).toEqual(['tpl-own', 'img']);
  });

  it('the audit row names the slide in place', async () => {
    const h = makeController();
    await h.controller.reorderItems(req as any, 'pl1', parse([row({ assetId: 'img' }, 0), row({ templateId: 'tpl-own' }, 1)]) as any);
    const audit = h.auditRows.find((a) => a.action === 'PLAYLIST_ITEMS_REPLACED');
    const details = JSON.parse(audit.details);
    expect(details.assetIds).toEqual(['img', null]);
    expect(details.templateIds).toEqual([null, 'tpl-own']);
  });
});

describe('refusals', () => {
  it("another tenant's template is refused before any write", async () => {
    const h = makeController();
    const err = await h.controller
      .reorderItems(req as any, 'pl1', parse([row({ assetId: 'img' }, 0), row({ templateId: 'tpl-other' }, 1)]) as any)
      .catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(404);
    expect(err.getResponse()).toMatchObject({ code: 'PLAYLIST_TEMPLATE_NOT_FOUND' });
    expect(h.client.playlistItem.deleteMany).not.toHaveBeenCalled();
    expect(h.client.playlistItem.create).not.toHaveBeenCalled();
    // The ownership query is tenant-scoped (own tenant or a system preset).
    expect(h.client.template.count.mock.calls[0][0].where.OR).toEqual([{ tenantId: 't1' }, { isSystem: true }]);
  });

  it('emergency (protected) content never takes a slide', async () => {
    const h = makeController({ isProtected: true });
    const err = await h.controller
      .reorderItems(req as any, 'pl1', parse([row({ templateId: 'tpl-own' }, 0)]) as any)
      .catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getResponse()).toMatchObject({ code: 'PLAYLIST_TEMPLATE_ITEM_PROTECTED' });
    expect(h.client.playlistItem.create).not.toHaveBeenCalled();
  });

  it('the schema refuses a row with both ids or with neither', () => {
    expect(() => parse([row({ assetId: 'img', templateId: 'tpl-own' }, 0)])).toThrow();
    expect(() => parse([row({}, 0)])).toThrow();
    expect(() => parse([row({ assetId: 'img' }, 0)])).not.toThrow();
    expect(() => parse([row({ templateId: 'tpl-own' }, 0)])).not.toThrow();
  });
});
