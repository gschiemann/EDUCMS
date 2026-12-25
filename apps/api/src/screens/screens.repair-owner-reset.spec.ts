/**
 * A screen that changes organisation starts clean (2026-12-02).
 *
 * The world here is a small in-memory database driven through the REAL
 * `ScreensController.pair`: organisation A configures a screen (per-screen
 * alert boards, a single-file board, a drill board, a per-screen alert row,
 * a name, a place), the device is unpaired (its row keeps everything but the
 * owner), and organisation B claims it with the pairing code.
 *
 * Claims proven:
 *   1. after B's claim no per-screen alert column, alert row, name,
 *      placement, game pointer or inventory report of A's is left, and one
 *      audit row says so;
 *   2. the alert row and the inventory report are removed in the SAME
 *      transaction as the claim;
 *   3. a same-organisation re-pair keeps every one of those;
 *   4. a brand-new screen pairs exactly as before (nothing to clear);
 *   5. a claim never ends the claiming organisation's own live alert (or one
 *      raised above it): a screen unpaired at the device and claimed again by
 *      the organisation that raised the alert comes back in alert.
 */
import { ScreensController } from './screens.controller';
import { SCREEN_ALERT_CONTENT_FIELDS, SCREEN_GAME_BOARD_FIELDS, SCREEN_PLACEMENT_FIELDS } from './screen-ownership-reset';
import { invalidateAncestorTenantIds } from '../emergency/tenant-ancestors';

jest.mock('../security/required-secret', () => ({
  requireSecret: (_name: string, opts?: { devFallback?: string }) =>
    opts?.devFallback ?? 'test_secret_32_chars_padded_here_ok',
}));

const ORG_A = 'org-a';
const ORG_B = 'org-b';
const SCREEN = 'screen-moved';
const CODE = 'MOVE42';

type Row = Record<string, any>;

function configuredByA(over: Row = {}): Row {
  return {
    id: SCREEN,
    tenantId: null, // the device was unpaired: owner cleared, everything else kept
    name: 'A - Front office',
    pairingCode: CODE,
    status: 'PENDING',
    screenGroupId: null,
    location: 'Building 1, room 12',
    address: '1 Old Road',
    latitude: 40.1,
    longitude: -75.2,
    timezone: 'America/New_York',
    photoUrl: 'https://cdn.invalid/a/photo.jpg',
    floorPlanId: 'floor-a',
    floorX: 0.4,
    floorY: 0.6,
    posLocationId: 'pos-a',
    activeBoardGameId: 'game-a',
    activeBoardSurface: 'BOARD',
    emergencyLockdownPlaylistId: 'pl-a-lockdown',
    emergencyLockdownPortraitPlaylistId: 'pl-a-lockdown-portrait',
    emergencyEvacuateAssetUrl: 'https://cdn.invalid/a/evacuate.png',
    emergencyMedicalPortraitAssetUrl: 'https://cdn.invalid/a/medical-portrait.png',
    drillLockdownPlaylistId: 'pl-a-drill',
    drillWeatherPortraitAssetUrl: 'https://cdn.invalid/a/drill-weather.png',
    credentialEpoch: 3,
    ...over,
  };
}

/** Organisation tree: a district above org-a; org-b stands alone. */
const PARENTS: Record<string, string | null> = { [ORG_A]: 'district-d', 'district-d': null, [ORG_B]: null };

beforeEach(() => invalidateAncestorTenantIds());

function world(screen: Row, overrides: Row[] = [], inventory: Row[] = []) {
  const db = {
    screen: { ...screen } as Row,
    overrides: overrides.map((o) => ({ ...o })),
    inventory: inventory.map((r) => ({ ...r })),
    audit: [] as Row[],
  };
  const txLog: string[] = [];
  let inTx = false;
  const applyUpdate = (data: Row) => {
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && !(v instanceof Date) && 'increment' in v) {
        db.screen[k] = (db.screen[k] ?? 0) + (v as any).increment;
      } else {
        db.screen[k] = v;
      }
    }
  };
  const tx = {
    screen: {
      update: jest.fn(async (args: any) => {
        txLog.push(`screen.update:${inTx}`);
        applyUpdate(args.data);
        return { ...db.screen, screenGroup: null };
      }),
    },
    screenEmergencyOverride: {
      deleteMany: jest.fn(async (args: any) => {
        txLog.push(`override.deleteMany:${inTx}`);
        const before = db.overrides.length;
        const keep: string[] | undefined = args.where.tenantId?.notIn;
        db.overrides = db.overrides.filter(
          (o) => o.screenId !== args.where.screenId || (keep !== undefined && keep.includes(o.tenantId)),
        );
        return { count: before - db.overrides.length };
      }),
    },
    screenDeviceInventory: {
      deleteMany: jest.fn(async (args: any) => {
        txLog.push(`inventory.deleteMany:${inTx}`);
        const before = db.inventory.length;
        db.inventory = db.inventory.filter((r) => r.screenId !== args.where.screenId);
        return { count: before - db.inventory.length };
      }),
    },
    auditLog: {
      create: jest.fn(async (args: any) => {
        txLog.push(`audit.create:${inTx}`);
        db.audit.push(args.data);
        return args.data;
      }),
    },
  };
  const client: Row = {
    screen: {
      findUnique: jest.fn(async (args: any) =>
        args?.where?.pairingCode === db.screen.pairingCode ? { ...db.screen } : null,
      ),
    },
    screenGroup: { findFirst: jest.fn(async () => null) },
    tenant: {
      findUnique: jest.fn(async (args: any) =>
        args.where.id in PARENTS ? { parentId: PARENTS[args.where.id] } : null,
      ),
    },
    $transaction: jest.fn(async (fn: any) => {
      inTx = true;
      try {
        return await fn(tx);
      } finally {
        inTx = false;
      }
    }),
  };
  const controller = new ScreensController(
    { client } as any,
    { publish: jest.fn(async () => undefined) } as any,
    { signMessage: jest.fn((type: string, payload: any) => ({ type, payload, signature: 'sig' })) } as any,
    { assertSeatAvailable: jest.fn(async () => undefined) } as any,
    { syncSubscriptionQuantity: jest.fn(() => Promise.resolve()) } as any,
    {} as any,
  );
  return { db, tx, txLog, controller, client };
}

const inventoryOf = (tenantId: string): Row => ({
  screenId: SCREEN,
  tenantId,
  report: { app: { sdkInt: 30 } },
  reportedAt: new Date('2026-11-30T10:00:00Z'),
});

const admin = (tenantId: string) => ({ user: { id: `admin-${tenantId}`, tenantId } }) as any;

const alertRowOfA = (): Row => ({
  id: 'ovr-a',
  screenId: SCREEN,
  tenantId: ORG_A,
  type: 'LOCKDOWN',
  severity: 'CRITICAL',
  playlistId: 'pl-a-lockdown',
  expiresAt: null,
});

describe('a screen claimed by another organisation', () => {
  it('keeps no per-screen alert content, alert row, name, placement, game or inventory report of the previous owner', async () => {
    const w = world(configuredByA(), [alertRowOfA()], [inventoryOf(ORG_A)]);
    await w.controller.pair(admin(ORG_B), { pairingCode: CODE });

    expect(w.db.screen.tenantId).toBe(ORG_B);
    const leftAlertContent = SCREEN_ALERT_CONTENT_FIELDS.filter((f) => w.db.screen[f] != null);
    expect(leftAlertContent).toEqual([]);
    const leftPlacement = SCREEN_PLACEMENT_FIELDS.filter((f) => w.db.screen[f] != null);
    expect(leftPlacement).toEqual([]);
    const leftGame = SCREEN_GAME_BOARD_FIELDS.filter((f) => w.db.screen[f] != null);
    expect(leftGame).toEqual([]);
    expect(w.db.overrides).toEqual([]);
    expect(w.db.inventory).toEqual([]);
    expect(w.db.screen.name).not.toContain('A - Front office');
    expect(w.db.screen.name).toBe('Screen-NMOVED');
  });

  it('writes every one of the 48 alert content columns as null, not only the ones that were set', async () => {
    const w = world(configuredByA());
    await w.controller.pair(admin(ORG_B), { pairingCode: CODE });
    const data = w.tx.screen.update.mock.calls[0][0].data;
    expect(SCREEN_ALERT_CONTENT_FIELDS).toHaveLength(48);
    for (const f of SCREEN_ALERT_CONTENT_FIELDS) expect(data[f]).toBeNull();
    for (const f of SCREEN_PLACEMENT_FIELDS) expect(data[f]).toBeNull();
    for (const f of SCREEN_GAME_BOARD_FIELDS) expect(data[f]).toBeNull();
  });

  it('uses the name the claiming admin typed', async () => {
    const w = world(configuredByA());
    await w.controller.pair(admin(ORG_B), { pairingCode: CODE, name: '  B - Gym  ' });
    expect(w.db.screen.name).toBe('B - Gym');
  });

  it('removes the alert row and the inventory report inside the claim transaction, then writes the audit rows', async () => {
    const w = world(configuredByA(), [alertRowOfA()], [inventoryOf(ORG_A)]);
    await w.controller.pair(admin(ORG_B), { pairingCode: CODE });
    expect(w.txLog).toEqual([
      'screen.update:true',
      'override.deleteMany:true',
      'inventory.deleteMany:true',
      'audit.create:true',
      'audit.create:true',
    ]);
    expect(w.tx.screenEmergencyOverride.deleteMany).toHaveBeenCalledWith({
      where: { screenId: SCREEN, tenantId: { notIn: [ORG_B] } },
    });
    expect(w.tx.screenDeviceInventory.deleteMany).toHaveBeenCalledWith({ where: { screenId: SCREEN } });
  });

  it('records the reset in an audit row under the claiming organisation, with counts and never the old values', async () => {
    const w = world(configuredByA(), [alertRowOfA()], [inventoryOf(ORG_A)]);
    await w.controller.pair(admin(ORG_B), { pairingCode: CODE });
    const row = w.db.audit.find((a) => a.action === 'SCREEN_OWNER_STATE_RESET');
    expect(row).toBeDefined();
    expect(row!.tenantId).toBe(ORG_B);
    expect(row!.userId).toBe(`admin-${ORG_B}`);
    expect(row!.targetType).toBe('Screen');
    expect(row!.targetId).toBe(SCREEN);
    expect(JSON.parse(row!.details)).toEqual({
      alertContentFieldsCleared: 6,
      placementFieldsCleared: 10,
      gameBoardFieldsCleared: 2,
      alertRowsRemoved: 1,
      inventoryRowsRemoved: 1,
      nameReset: true,
    });
    const text = JSON.stringify(w.db.audit);
    expect(text).not.toContain('pl-a-');
    expect(text).not.toContain('cdn.invalid');
    expect(text).not.toContain('Front office');
    expect(text).not.toContain('Old Road');
    expect(text).not.toContain('game-a');
    expect(text).not.toContain('sdkInt');
    // The pairing row is still written, as before.
    expect(w.db.audit.some((a) => a.action === 'SCREEN_PAIRED')).toBe(true);
  });

  it('fails the claim when the alert row cannot be removed (nothing half-done)', async () => {
    const w = world(configuredByA(), [alertRowOfA()]);
    w.tx.screenEmergencyOverride.deleteMany.mockRejectedValueOnce(new Error('db down'));
    await expect(w.controller.pair(admin(ORG_B), { pairingCode: CODE })).rejects.toThrow('db down');
    expect(w.db.audit).toEqual([]);
  });

  it('fails the claim when the inventory report cannot be removed (nothing half-done)', async () => {
    const w = world(configuredByA(), [alertRowOfA()], [inventoryOf(ORG_A)]);
    w.tx.screenDeviceInventory.deleteMany.mockRejectedValueOnce(new Error('db down'));
    await expect(w.controller.pair(admin(ORG_B), { pairingCode: CODE })).rejects.toThrow('db down');
    expect(w.db.audit).toEqual([]);
  });
});

describe('a claim is never an all-clear for the claiming organisation', () => {
  // The device was unpaired at the screen (owner cleared, A's alert row left
  // in place) and A claims its own screen again.
  const registered = () => ({
    id: SCREEN,
    tenantId: null,
    name: `Screen-${CODE}`,
    pairingCode: CODE,
    status: 'PENDING',
    credentialEpoch: 1,
  });

  it("keeps the claiming organisation's own live alert row, and writes no reset row when nothing else changed", async () => {
    const w = world(registered(), [alertRowOfA()]);
    await w.controller.pair(admin(ORG_A), { pairingCode: CODE });
    expect(w.db.screen.tenantId).toBe(ORG_A);
    expect(w.db.overrides).toEqual([alertRowOfA()]);
    expect(w.db.audit.map((a) => a.action)).toEqual(['SCREEN_PAIRED']);
  });

  it("keeps it on a configured screen too; the reset row counts no alert row removed", async () => {
    const w = world(configuredByA(), [alertRowOfA()], [inventoryOf(ORG_A)]);
    await w.controller.pair(admin(ORG_A), { pairingCode: CODE });
    expect(w.db.overrides).toEqual([alertRowOfA()]);
    const row = w.db.audit.find((a) => a.action === 'SCREEN_OWNER_STATE_RESET');
    expect(JSON.parse(row!.details).alertRowsRemoved).toBe(0);
  });

  it('keeps an alert row raised by an organisation above the claimer', async () => {
    const districtRow = { ...alertRowOfA(), id: 'ovr-d', tenantId: 'district-d' };
    const w = world(registered(), [districtRow]);
    await w.controller.pair(admin(ORG_A), { pairingCode: CODE });
    expect(w.db.overrides).toEqual([districtRow]);
    expect(w.tx.screenEmergencyOverride.deleteMany).toHaveBeenCalledWith({
      where: { screenId: SCREEN, tenantId: { notIn: [ORG_A, 'district-d'] } },
    });
  });

  it('removes no alert row when the organisation tree cannot be read (the alert stays)', async () => {
    const w = world(configuredByA(), [alertRowOfA()]);
    (w as any).client.tenant.findUnique.mockRejectedValue(new Error('db down'));
    await w.controller.pair(admin(ORG_B), { pairingCode: CODE });
    expect(w.db.screen.tenantId).toBe(ORG_B);
    expect(w.db.overrides).toEqual([alertRowOfA()]);
    expect(w.tx.screenEmergencyOverride.deleteMany).not.toHaveBeenCalled();
  });
});

describe('a screen re-paired inside the organisation that already owns it', () => {
  const owned = () => configuredByA({ tenantId: ORG_A, status: 'ONLINE' });

  it('keeps its per-screen alert content, alert row, name, placement, game and inventory report', async () => {
    const before = owned();
    const w = world(before, [alertRowOfA()], [inventoryOf(ORG_A)]);
    await w.controller.pair(admin(ORG_A), { pairingCode: CODE });

    expect(w.db.screen.tenantId).toBe(ORG_A);
    for (const f of [...SCREEN_ALERT_CONTENT_FIELDS, ...SCREEN_PLACEMENT_FIELDS, ...SCREEN_GAME_BOARD_FIELDS]) {
      expect(w.db.screen[f]).toEqual(before[f]);
    }
    expect(w.db.screen.name).toBe('A - Front office');
    expect(w.db.overrides).toEqual([alertRowOfA()]);
    expect(w.db.inventory).toEqual([inventoryOf(ORG_A)]);
    expect(w.tx.screenEmergencyOverride.deleteMany).not.toHaveBeenCalled();
    expect(w.tx.screenDeviceInventory.deleteMany).not.toHaveBeenCalled();
    expect(w.db.audit.map((a) => a.action)).toEqual(['SCREEN_PAIRED']);
  });

  it('sends no alert content column in the update at all', async () => {
    const w = world(owned());
    await w.controller.pair(admin(ORG_A), { pairingCode: CODE });
    const data = w.tx.screen.update.mock.calls[0][0].data;
    for (const f of [...SCREEN_ALERT_CONTENT_FIELDS, ...SCREEN_PLACEMENT_FIELDS, ...SCREEN_GAME_BOARD_FIELDS]) {
      expect(f in data).toBe(false);
    }
  });
});

describe('a brand-new screen', () => {
  const fresh = () => ({
    id: SCREEN,
    tenantId: null,
    name: `Screen-${CODE}`,
    pairingCode: CODE,
    status: 'PENDING',
    credentialEpoch: 0,
  });

  it('pairs as before: the registered name is kept and no reset row is written', async () => {
    const w = world(fresh());
    await w.controller.pair(admin(ORG_B), { pairingCode: CODE });
    expect(w.db.screen.tenantId).toBe(ORG_B);
    expect(w.db.screen.name).toBe(`Screen-${CODE}`);
    expect(w.db.screen.status).toBe('ONLINE');
    expect(w.db.audit.map((a) => a.action)).toEqual(['SCREEN_PAIRED']);
  });

  it('takes the name the admin typed, still with no reset row', async () => {
    const w = world(fresh());
    await w.controller.pair(admin(ORG_B), { pairingCode: CODE, name: 'Cafeteria' });
    expect(w.db.screen.name).toBe('Cafeteria');
    expect(w.db.audit.map((a) => a.action)).toEqual(['SCREEN_PAIRED']);
  });
});
