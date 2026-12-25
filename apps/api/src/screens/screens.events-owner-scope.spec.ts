/**
 * A screen's history is read by organisation, not by screen id alone
 * (2026-12-02).
 *
 * `GET /screens/:id/events` proves the caller owns the SCREEN, then reads the
 * screen's events. An event row carries the organisation the screen was in
 * when it happened, so for a screen that has changed hands the two differ:
 * both reads (the timeline and the 24 h / 72 h ledger window) now also carry
 * the caller's readable organisations.
 *
 * Also here: the reset list in `screen-ownership-reset.ts` is checked against
 * the schema, so a new per-screen alert column cannot be left out of it.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { ScreensController } from './screens.controller';
import { ScreenEventsService } from './events/screen-events.service';
import { LEDGER_KIND_LIST } from './events/screen-events';
import { SCREEN_ALERT_CONTENT_FIELDS, SCREEN_PLACEMENT_FIELDS } from './screen-ownership-reset';

jest.mock('../security/required-secret', () => ({
  requireSecret: (_name: string, opts?: { devFallback?: string }) =>
    opts?.devFallback ?? 'test_secret_32_chars_padded_here_ok',
}));

const ORG_A = 'org-a';
const ORG_B = 'org-b';
const SCREEN = 'screen-moved';
const NOW = Date.now();

type Row = Record<string, any>;

/** Enough of Prisma's `where` for these two reads. */
function matches(row: Row, where: Row): boolean {
  for (const [k, cond] of Object.entries(where)) {
    const v = row[k];
    if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
      if ('in' in cond && !(cond.in as any[]).includes(v)) return false;
      if ('notIn' in cond && (cond.notIn as any[]).includes(v)) return false;
      if ('gte' in cond && !(v >= cond.gte)) return false;
      if ('path' in cond) return false; // the drill count; not under test
    } else if (v !== cond) {
      return false;
    }
  }
  return true;
}

function harness(screenTenantId: string) {
  const ledgerKind = LEDGER_KIND_LIST[0];
  const events: Row[] = [
    { id: 'e-a-timeline', screenId: SCREEN, tenantId: ORG_A, kind: 'paired', detail: { note: 'under A' }, createdAt: new Date(NOW - 60_000) },
    { id: 'e-a-ledger', screenId: SCREEN, tenantId: ORG_A, kind: ledgerKind, cause: 'a-cause', source: 'operator', detail: null, createdAt: new Date(NOW - 50_000) },
    { id: 'e-b-timeline', screenId: SCREEN, tenantId: ORG_B, kind: 'paired', detail: { note: 'under B' }, createdAt: new Date(NOW - 40_000) },
    { id: 'e-b-ledger', screenId: SCREEN, tenantId: ORG_B, kind: ledgerKind, cause: 'b-cause', source: 'operator', detail: null, createdAt: new Date(NOW - 30_000) },
  ];
  const client: Row = {
    tenant: { findMany: jest.fn(async () => []) }, // no child organisations
    screen: {
      findFirst: jest.fn(async (args: any) =>
        args.where.id === SCREEN && args.where.tenantId.in.includes(screenTenantId) ? { id: SCREEN } : null,
      ),
    },
    screenEvent: {
      findMany: jest.fn(async (args: any) => events.filter((e) => matches(e, args.where))),
      count: jest.fn(async (args: any) => events.filter((e) => matches(e, args.where)).length),
      groupBy: jest.fn(async (args: any) => {
        const groups = new Map<string, Row>();
        for (const e of events.filter((x) => matches(x, args.where))) {
          const key = `${e.kind}|${e.cause ?? ''}`;
          const g = groups.get(key) ?? { kind: e.kind, cause: e.cause ?? null, _count: { _all: 0 } };
          g._count._all++;
          groups.set(key, g);
        }
        return [...groups.values()];
      }),
    },
  };
  const prisma = { client } as any;
  const controller = new ScreensController(prisma, {} as any, {} as any, {} as any, {} as any, {} as any);
  // The ledger read goes through the real service over the same database.
  (controller as any).ledger = new ScreenEventsService(prisma, undefined as any);
  return { controller, client };
}

const as = (tenantId: string) => ({ user: { id: `admin-${tenantId}`, tenantId } }) as any;

describe('GET /screens/:id/events for a screen that changed organisation', () => {
  it('timeline: the current owner sees what happened under it and nothing from before', async () => {
    const h = harness(ORG_B);
    const out: any = await h.controller.screenEvents(as(ORG_B), SCREEN);
    expect(out.events.map((e: any) => e.id)).toEqual(['e-b-timeline']);
    expect(JSON.stringify(out)).not.toContain('under A');
  });

  it('ledger window: counts and rows are the current owner\'s only', async () => {
    const h = harness(ORG_B);
    const out: any = await h.controller.screenEvents(as(ORG_B), SCREEN, undefined, '72');
    const text = JSON.stringify(out);
    expect(text).toContain('b-cause');
    expect(text).not.toContain('a-cause');
    for (const call of [
      ...h.client.screenEvent.findMany.mock.calls,
      ...h.client.screenEvent.groupBy.mock.calls,
      ...h.client.screenEvent.count.mock.calls,
    ]) {
      expect(call[0].where.tenantId).toEqual({ in: [ORG_B] });
    }
  });

  it('the previous owner cannot read the screen at all', async () => {
    const h = harness(ORG_B);
    await expect(h.controller.screenEvents(as(ORG_A), SCREEN)).rejects.toMatchObject({ status: 404 });
    expect(h.client.screenEvent.findMany).not.toHaveBeenCalled();
  });

  it('a screen that never moved reads exactly its own history', async () => {
    const h = harness(ORG_A);
    const out: any = await h.controller.screenEvents(as(ORG_A), SCREEN);
    expect(out.events.map((e: any) => e.id)).toEqual(['e-a-timeline']);
  });
});

describe('the reset list covers the schema', () => {
  const schema = readFileSync(join(__dirname, '../../../../packages/database/prisma/schema.prisma'), 'utf8');
  const model = schema.slice(schema.indexOf('\nmodel Screen {'), schema.indexOf('\n}', schema.indexOf('\nmodel Screen {')));
  const columns = [...model.matchAll(/^\s+([a-zA-Z0-9]+)\s+\S+/gm)].map((m) => m[1]);

  it('every per-screen emergency / drill playlist and single-file column of Screen is reset', () => {
    const inSchema = columns.filter((c) => /^(emergency|drill)[A-Z].*(PlaylistId|AssetUrl)$/.test(c)).sort();
    expect(inSchema.length).toBeGreaterThanOrEqual(48);
    expect([...SCREEN_ALERT_CONTENT_FIELDS].sort()).toEqual(inSchema);
  });

  it('every reset field is a real Screen column', () => {
    for (const f of [...SCREEN_ALERT_CONTENT_FIELDS, ...SCREEN_PLACEMENT_FIELDS]) expect(columns).toContain(f);
  });
});
