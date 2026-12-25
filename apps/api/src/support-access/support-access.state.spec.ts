import { SupportAccessController } from './support-access.controller';
import { SupportAccessService } from './support-access.service';
import { SupportFakeDb } from './support-access.fakedb-spec';

/**
 * GET /api/v1/support-access, controller and service together over the in-memory
 * database. Everyone in the organisation is told that VenueOS has or asked for
 * access; the reasons, the locations and the history are for those who decide.
 */

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const NORTH = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const SOUTH = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const HOME = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const HOUR = 60 * 60_000;
const at = (offset: number) => new Date(Date.now() + offset);

const person = (role: string, tenantId: string) => ({ id: `${role}@${tenantId}`, userId: `${role}@${tenantId}`, email: 'someone@acme.test', role, tenantId });

const READERS: Array<[string, ReturnType<typeof person>]> = [
  ['a location admin of a location', person('SCHOOL_ADMIN', NORTH)],
  ['an editor of a location', person('CONTRIBUTOR', NORTH)],
  ['a viewer of a location', person('RESTRICTED_VIEWER', NORTH)],
  ['an editor of the organisation', person('CONTRIBUTOR', ORG)],
  ['a viewer of the organisation', person('RESTRICTED_VIEWER', ORG)],
];
const DECIDERS: Array<[string, ReturnType<typeof person>]> = [
  ['an organisation admin', person('DISTRICT_ADMIN', ORG)],
  ['an organisation admin working in a location', person('DISTRICT_ADMIN', NORTH)],
  ['the admin of a single-location customer', person('SCHOOL_ADMIN', ORG)],
];

function setup() {
  const db = new SupportFakeDb();
  db.addTenant({ id: ORG, name: 'Acme', slug: 'acme' });
  db.addTenant({ id: NORTH, name: 'Acme North', slug: 'acme-north', parentId: ORG });
  db.addTenant({ id: SOUTH, name: 'Acme South', slug: 'acme-south', parentId: ORG });
  db.addTenant({ id: HOME, name: 'Home', slug: 'home' });
  const service = new SupportAccessService({ client: db.client } as any, {} as any, {} as any);
  const controller = new SupportAccessController(service);
  const state = (user: ReturnType<typeof person>): Promise<any> => controller.state({ user });
  return { db, state };
}

/** One grant that ended, one that is open for the south location, one request. */
function withGrants(db: SupportFakeDb) {
  const ended = db.addGrant({
    tenantId: ORG, status: 'REVOKED', reason: 'reason-of-the-first', decidedByEmail: 'first-owner@acme.test', revokedByEmail: 'first-owner@acme.test',
    requestedByEmail: 'support@venueos.test', scopeTenantIds: [NORTH], startsAt: at(-30 * HOUR), expiresAt: at(-20 * HOUR), revokedAt: at(-25 * HOUR), createdAt: at(-31 * HOUR),
  });
  const open = db.addGrant({
    tenantId: ORG, status: 'ACTIVE', reason: 'reason-of-the-open', note: 'note-of-the-open', decidedByEmail: 'second-owner@acme.test',
    requestedByEmail: 'support@venueos.test', scopeTenantIds: [SOUTH], startsAt: at(-HOUR), expiresAt: at(HOUR), createdAt: at(-2 * HOUR),
  });
  const asked = db.addGrant({
    tenantId: ORG, status: 'REQUESTED', reason: 'reason-of-the-request', requestedByEmail: 'support@venueos.test',
    requestedDurationMinutes: 1440, scopeTenantIds: [SOUTH], createdAt: at(-HOUR / 2),
  });
  return { ended, open, asked };
}

describe('GET /support-access: who reads what', () => {
  it.each(READERS)('%s reads that access is open or asked for, and until when', async (_who, user) => {
    const { db, state } = setup();
    const { open, asked } = withGrants(db);
    const answer = await state(user);
    expect(answer.canDecide).toBe(false);
    expect(answer.active).toMatchObject({ id: open.id, kind: 'REQUEST', status: 'ACTIVE', active: true, expiresAt: open.expiresAt, requestedByEmail: 'support@venueos.test' });
    expect(answer.pending).toHaveLength(1);
    expect(answer.pending[0]).toMatchObject({ id: asked.id, kind: 'REQUEST', status: 'REQUESTED', active: false, requestedByEmail: 'support@venueos.test' });
  });

  it.each(READERS)('%s reads no location, reason, note, deciding person or history', async (_who, user) => {
    const { db, state } = setup();
    withGrants(db);
    const answer = await state(user);
    expect(answer.locations).toEqual([]);
    expect(answer.history).toEqual([]);
    const text = JSON.stringify(answer);
    for (const kept of [NORTH, SOUTH, 'Acme North', 'Acme South', 'acme-south', 'reason-of-', 'note-of-', 'owner@acme.test']) {
      expect(text).not.toContain(kept);
    }
  });

  it('the short answer has the shape of the full one, so every web build can read it', async () => {
    const { db, state } = setup();
    withGrants(db);
    const full = await state(DECIDERS[0][1]);
    const short = await state(READERS[0][1]);
    expect(Object.keys(short).sort()).toEqual(Object.keys(full).sort());
    expect(Object.keys(short.active).sort()).toEqual(Object.keys(full.active).sort());
    expect(Array.isArray(short.active.scopeTenantIds)).toBe(true);
  });

  it.each(DECIDERS)('%s reads all of it and may decide', async (_who, user) => {
    const { db, state } = setup();
    const { ended, open, asked } = withGrants(db);
    const answer = await state(user);
    expect(answer.canDecide).toBe(true);
    expect(answer.active).toMatchObject({ id: open.id, reason: 'reason-of-the-open', note: 'note-of-the-open', scopeTenantIds: [SOUTH], decidedByEmail: 'second-owner@acme.test' });
    expect(answer.pending[0]).toMatchObject({ id: asked.id, reason: 'reason-of-the-request', requestedDurationMinutes: 1440, scopeTenantIds: [SOUTH] });
    expect(answer.history.map((g: any) => g.id).sort()).toEqual([open.id, ended.id].sort());
    expect(answer.locations.map((l: any) => l.name)).toEqual(['Acme North', 'Acme South']);
  });

  it('VenueOS reads all of it and may not decide', async () => {
    const { db, state } = setup();
    withGrants(db);
    const answer = await state(person('SUPER_ADMIN', ORG));
    expect(answer.canDecide).toBe(false);
    expect(answer.history).toHaveLength(2);
    expect(answer.locations).toHaveLength(2);
  });

  it.each([...READERS, ...DECIDERS])('with nothing open or asked for, %s reads exactly that', async (_who, user) => {
    const { state } = setup();
    expect(await state(user)).toMatchObject({ active: null, pending: [], history: [] });
  });
});
