/**
 * assets-folder-touch.controller.spec.ts — 2026-12-11. The Media Library lists
 * folders most recently touched first; content arriving in a folder (a file
 * moved in, a URL added) bumps that folder's `updatedAt`, tenant-scoped and
 * best-effort.
 */
import { AssetsController } from './assets.controller';

function makeController(opts: { folderUpdateFails?: boolean } = {}) {
  const updateMany = jest.fn(() =>
    opts.folderUpdateFails
      ? Promise.reject(new Error('db down'))
      : Promise.resolve({ count: 1 }),
  );
  const asset = {
    findFirst: jest.fn(() =>
      Promise.resolve({ id: 'a1', tenantId: 't1', folderId: null }),
    ),
    update: jest.fn((args: { data: { folderId: string | null } }) =>
      Promise.resolve({
        id: 'a1',
        tenantId: 't1',
        folderId: args.data.folderId,
      }),
    ),
    create: jest.fn((args: { data: Record<string, unknown> }) =>
      Promise.resolve({ id: 'u1', status: 'PUBLISHED', ...args.data }),
    ),
  };
  const assetFolder = {
    findFirst: jest.fn((args: { where: { id: string; tenantId: string } }) =>
      Promise.resolve(
        args.where.tenantId === 't1' ? { id: args.where.id } : null,
      ),
    ),
    updateMany,
  };
  const auditLog = { create: jest.fn(() => Promise.resolve({})) };
  const prisma = { client: { asset, assetFolder, auditLog } } as never;
  const controller = new AssetsController(
    prisma,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { controller, updateMany, asset };
}

const req = { user: { tenantId: 't1', id: 'user-1', role: 'SCHOOL_ADMIN' } };

describe('folder touch on content arriving', () => {
  it('moving a file into a folder bumps THAT folder, within the caller tenant', async () => {
    const { controller, updateMany } = makeController();
    const before = Date.now();
    await controller.moveAsset(req, 'a1', { folderId: 'f9' });
    expect(updateMany).toHaveBeenCalledTimes(1);
    const args = (
      updateMany.mock.calls[0] as unknown as [
        { where: unknown; data: { updatedAt: Date } },
      ]
    )[0];
    expect(args.where).toEqual({ id: 'f9', tenantId: 't1' });
    expect(args.data.updatedAt.getTime()).toBeGreaterThanOrEqual(before);
  });

  it('moving a file to the root touches nothing', async () => {
    const { controller, updateMany } = makeController();
    await controller.moveAsset(req, 'a1', { folderId: null });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('a failed bump never fails the move', async () => {
    const { controller, asset } = makeController({ folderUpdateFails: true });
    await expect(
      controller.moveAsset(req, 'a1', { folderId: 'f9' }),
    ).resolves.toMatchObject({ folderId: 'f9' });
    expect(asset.update).toHaveBeenCalled();
  });

  it('adding a URL into a folder bumps that folder', async () => {
    const { controller, updateMany } = makeController();
    await controller.addUrl(req, { url: 'example.com', folderId: 'f3' });
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'f3', tenantId: 't1' } }),
    );
  });
});
