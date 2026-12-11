/**
 * The Foldable LED (2026-12-11): PUT /screens/:id/canvas takes `canvasFold`,
 * and the manifest carries it only when set (a flat screen's manifest — and
 * its ETag — never moves).
 */
jest.mock('../security/required-secret', () => ({
  requireSecret: (_n: string, o?: { devFallback?: string }) => o?.devFallback ?? 'test_secret',
}));

import { ScreensController, manifestCanvasFold } from './screens.controller';

function harness(row: Record<string, unknown> = {}) {
  const screen = { id: 's1', name: 'Poster', tenantId: 't1', canvasW: 320, canvasH: 1080, repeats: 1, canvasFold: null, ...row };
  const prisma: any = {
    client: {
      screen: {
        findFirst: jest.fn(async ({ where }: any) => (where.id === screen.id && where.tenantId === screen.tenantId ? screen : null)),
        update: jest.fn(async ({ data }: any) => ({ ...screen, ...data })),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    },
  };
  prisma.client.$transaction = jest.fn((fn: any) => fn(prisma.client));
  const redis: any = { publish: jest.fn().mockResolvedValue(1) };
  const signer: any = { signMessage: jest.fn().mockReturnValue({}) };
  const controller = new ScreensController(prisma, redis, signer, {} as any, {} as any, {} as any);
  return { controller, prisma };
}
const admin = (tenantId = 't1') => ({ user: { tenantId, id: 'u1', role: 'SCHOOL_ADMIN' } });

describe('PUT /screens/:id/canvas — canvasFold', () => {
  it('stores MIRRORED, tenant-scoped, and audits the change', async () => {
    const { controller, prisma } = harness();
    await controller.setCanvas(admin(), 's1', { canvasW: 320, canvasH: 1080, canvasFold: 'MIRRORED' });
    const call = prisma.client.screen.update.mock.calls[0][0];
    expect(call.where).toEqual({ id: 's1', tenantId: 't1' });
    expect(call.data).toMatchObject({ canvasFold: 'MIRRORED' });
    const details = JSON.parse(prisma.client.auditLog.create.mock.calls[0][0].data.details);
    expect(details.from.fold).toBeNull();
    expect(details.to.fold).toBe('MIRRORED');
  });

  it('absent leaves the fold alone (every older caller); null clears it', async () => {
    const a = harness({ canvasFold: 'MIRRORED' });
    await a.controller.setCanvas(admin(), 's1', { canvasW: 640, canvasH: 1080 });
    expect(a.prisma.client.screen.update.mock.calls[0][0].data).not.toHaveProperty('canvasFold');
    const b = harness({ canvasFold: 'MIRRORED' });
    await b.controller.setCanvas(admin(), 's1', { canvasW: 320, canvasH: 1080, canvasFold: null });
    expect(b.prisma.client.screen.update.mock.calls[0][0].data.canvasFold).toBeNull();
  });

  it('refuses an unknown fold and writes nothing', async () => {
    const { controller, prisma } = harness();
    await expect(controller.setCanvas(admin(), 's1', { canvasW: 320, canvasH: 1080, canvasFold: 'SIDEWAYS' })).rejects.toMatchObject({ status: 400 });
    expect(prisma.client.screen.update).not.toHaveBeenCalled();
  });

  it('another tenant’s screen 404s', async () => {
    const { controller, prisma } = harness();
    await expect(controller.setCanvas(admin('t2'), 's1', { canvasFold: 'MIRRORED' })).rejects.toMatchObject({ status: 404 });
    expect(prisma.client.screen.update).not.toHaveBeenCalled();
  });
});

describe('manifestCanvasFold', () => {
  it('is absent for a flat canvas, so no manifest moves', () => {
    expect(manifestCanvasFold({ canvasFold: null })).toEqual({});
    expect(manifestCanvasFold({})).toEqual({});
    expect(manifestCanvasFold({ canvasFold: 'bogus' })).toEqual({});
  });
  it('carries MIRRORED', () => {
    expect(manifestCanvasFold({ canvasFold: 'MIRRORED' })).toEqual({ canvasFold: 'MIRRORED' });
  });
  it('every manifest branch that carries the canvas carries the fold — the emergency one included', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, 'screens.controller.ts'), 'utf8') as string;
    const canvasBranches = (src.match(/repeats: \(screen as any\)\.repeats \?\? 1,/g) || []).length;
    const foldBranches = (src.match(/repeats: \(screen as any\)\.repeats \?\? 1, \.\.\.manifestCanvasFold\(screen as any\),/g) || []).length;
    expect(canvasBranches).toBeGreaterThanOrEqual(4);
    expect(foldBranches).toBe(canvasBranches);
  });
});
