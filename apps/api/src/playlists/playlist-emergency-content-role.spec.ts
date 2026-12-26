/**
 * PUT /playlists/:id/items on a playlist an admin chose as emergency content.
 *
 * A defect found in review: the items route is open to the lowest editing
 * role, and its gate recognised emergency content only by `isProtected`. An
 * ORDINARY playlist picked as the organization's panic content
 * (`PUT /tenants/panic-settings`), as one screen's emergency or drill content
 * (`PUT /screens/:id/emergency-content`) or named by a live override carries
 * no such flag — so that role could empty or rewrite what screens show during
 * a real alert.
 *
 * What these pin: every way the alert pipeline can reference a playlist
 * refuses the lowest editing role (403 REQUIRES_APPROVAL, reason emergency,
 * nothing written, the refusal recorded); a check that cannot run refuses
 * too; the admin roles still save; and that role still edits a playlist
 * nothing references.
 */
import 'reflect-metadata';
import { HttpStatus } from '@nestjs/common';
import { AppRole } from '@cms/database';
import { PlaylistReorderItemsSchema } from '@cms/api-types';
import { PlaylistsController } from './playlists.controller';

type Refs = {
  tenantField?: string;
  screenField?: string;
  override?: boolean;
  tenantLookupFails?: boolean;
};

function make(refs: Refs = {}) {
  const playlist = { id: 'pl1', tenantId: 't1', name: 'Front office loop', isProtected: false };
  const names = (where: any, field: string) =>
    (where.OR as any[]).some((arm) => arm[field]?.in?.includes(playlist.id));
  const client: any = {
    playlist: {
      findFirst: jest.fn(async ({ where }: any) => {
        if (where.isProtected === true) return null; // not a protected playlist
        return where.id === playlist.id && where.tenantId === playlist.tenantId ? playlist : null;
      }),
      findUnique: jest.fn(async () => ({ ...playlist, items: [] })),
      update: jest.fn(async () => playlist),
    },
    tenant: {
      findFirst: jest.fn(async ({ where }: any) => {
        if (refs.tenantLookupFails) throw new Error('db down');
        return refs.tenantField && names(where, refs.tenantField) ? { id: 't1' } : null;
      }),
    },
    screen: {
      findFirst: jest.fn(async ({ where }: any) =>
        refs.screenField && names(where, refs.screenField) ? { id: 's1' } : null),
    },
    screenEmergencyOverride: {
      findFirst: jest.fn(async ({ where }: any) =>
        refs.override && where.playlistId.in.includes(playlist.id) ? { id: 'ov1' } : null),
    },
    schedule: { findFirst: jest.fn(async () => null) }, // not on any schedule
    asset: { count: jest.fn(async () => 1) },
    playlistItem: {
      deleteMany: jest.fn(async () => ({ count: 1 })),
      create: jest.fn(async ({ data }: any) => data),
      createMany: jest.fn(async ({ data }: any) => { for (const row of data) await client.playlistItem.create({ data: row }); return { count: data.length }; }),
    },
    // The replace-all runs in one interactive transaction (2026-12-26).
    $transaction: jest.fn(async (run: any) => run(client)),
    auditLog: { create: jest.fn(async ({ data }: any) => data) },
  };
  const prisma = { client, ensurePlaylistMetadataColumns: jest.fn(async () => undefined) } as any;
  const controller = new PlaylistsController(prisma, {} as any, {} as any, {} as any);
  (controller as any).notifySync = jest.fn();
  return { controller, client };
}

const as = (role: string) => ({ user: { id: 'u1', tenantId: 't1', role } });
const empty = PlaylistReorderItemsSchema.parse({ items: [] });
const oneItem = PlaylistReorderItemsSchema.parse({
  items: [{ assetId: 'a1', durationMs: 10_000, sequenceOrder: 0, transitionType: 'FADE' }],
});
const REFUSED = {
  status: HttpStatus.FORBIDDEN,
  response: { code: 'REQUIRES_APPROVAL', kind: 'playlist', reason: 'emergency' },
};
const ADMINS = [AppRole.SCHOOL_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SUPER_ADMIN];

const REFERENCES: Array<[string, Refs]> = [
  ['the organization lockdown playlist', { tenantField: 'panicLockdownPlaylistId' }],
  ['the organization default emergency playlist', { tenantField: 'emergencyPlaylistId' }],
  ['an organization drill playlist', { tenantField: 'drillEvacuatePlaylistId' }],
  ['one screen\'s lockdown playlist', { screenField: 'emergencyLockdownPlaylistId' }],
  ['one screen\'s portrait weather playlist', { screenField: 'emergencyWeatherPortraitPlaylistId' }],
  ['one screen\'s drill playlist', { screenField: 'drillHoldPlaylistId' }],
  ['a live screen override', { override: true }],
];

describe('an ordinary playlist chosen as emergency content', () => {
  it.each(REFERENCES)('refuses the lowest editing role emptying %s', async (_label, refs) => {
    const { controller, client } = make(refs);
    await expect(controller.reorderItems(as(AppRole.CONTRIBUTOR) as any, 'pl1', empty as any)).rejects.toMatchObject(REFUSED);
    expect(client.playlistItem.deleteMany).not.toHaveBeenCalled();
    expect(client.playlistItem.create).not.toHaveBeenCalled();
    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a rewrite of its items too, and records the refusal', async () => {
    const { controller, client } = make({ tenantField: 'panicLockdownPlaylistId' });
    await expect(controller.reorderItems(as(AppRole.CONTRIBUTOR) as any, 'pl1', oneItem as any)).rejects.toMatchObject(REFUSED);
    expect(client.playlistItem.create).not.toHaveBeenCalled();
    expect(client.auditLog.create).toHaveBeenCalledTimes(1);
    expect(client.auditLog.create.mock.calls[0][0].data).toMatchObject({
      tenantId: 't1',
      action: 'CONTENT_EDIT_BLOCKED_REQUIRES_APPROVAL',
      targetType: 'Playlist',
      targetId: 'pl1',
    });
  });

  it('refuses when the emergency check cannot run', async () => {
    const { controller, client } = make({ tenantLookupFails: true });
    await expect(controller.reorderItems(as(AppRole.CONTRIBUTOR) as any, 'pl1', empty as any)).rejects.toMatchObject(REFUSED);
    expect(client.playlistItem.deleteMany).not.toHaveBeenCalled();
  });

  it.each(ADMINS)('%s still changes it', async (role) => {
    const { controller, client } = make({ tenantField: 'panicLockdownPlaylistId', screenField: 'emergencyLockdownPlaylistId' });
    await controller.reorderItems(as(role) as any, 'pl1', oneItem as any);
    expect(client.playlistItem.deleteMany).toHaveBeenCalledWith({ where: { playlistId: 'pl1' } });
    expect(client.playlistItem.create).toHaveBeenCalledTimes(1);
  });

  it('the lowest editing role still edits a playlist nothing references', async () => {
    const { controller, client } = make();
    await controller.reorderItems(as(AppRole.CONTRIBUTOR) as any, 'pl1', oneItem as any);
    expect(client.playlistItem.create).toHaveBeenCalledTimes(1);
    expect(client.auditLog.create.mock.calls.map((c: any) => c[0].data.action)).toEqual(['PLAYLIST_ITEMS_REPLACED']);
  });
});
