/**
 * PATCH /api/v1/tenants/me — an organisation that stops being K-12 keeps student
 * privacy on until an administrator turns it off on purpose.
 *
 * The three real pieces run together over one in-memory database: the route
 * that changes the industry, the student-privacy settings service, and the
 * public board every screen and share link reads. The school's own choices are
 * made through the settings service, so the rows are the ones it writes.
 */
import { AppRole } from '@cms/database';
import { STUDENT_PRIVACY_ATTESTATION_VERSION, VERTICALS } from '@cms/api-types';
import { newGame, setup, TENANT } from '../sports/sports-test-harness';
import { StudentPrivacyService, type PrivacyCaller } from '../sports/student-privacy.service';
import { TenantsController } from './tenants.controller';

const ADMIN: PrivacyCaller = { userId: 'admin-1', role: AppRole.DISTRICT_ADMIN };
const LOCATION = 'location-1';

function world(vertical: string) {
  const h = setup({ vertical, playerStats: true });
  // A database hands back a copy of the columns asked for, never the stored row.
  const stored = h.tables.tenant.findUnique;
  h.tables.tenant.findUnique = async (args: any) => {
    const row = await stored(args);
    if (!row) return null;
    const columns = args.select ? Object.keys(args.select).filter((k) => args.select[k]) : Object.keys(row);
    return Object.fromEntries(columns.map((k) => [k, row[k]]));
  };
  const controller = new TenantsController({ client: h.client } as any, {} as any, {} as any);
  const req = { user: { id: 'admin-1', userId: 'admin-1', tenantId: TENANT, role: AppRole.DISTRICT_ADMIN } };
  const privacy = new StudentPrivacyService({ client: h.client } as any);
  return {
    ...h,
    privacy,
    industry: () => h.tables.tenant.rows.find((t) => t.id === TENANT)!.vertical,
    policies: () => h.tables.studentPrivacyPolicy.rows,
    save: (body: Record<string, unknown>) => controller.updateMyTenant(req, body as any),
    /** What the audit row of the last save says. */
    recorded: () => {
      const row = h.auditLog.rows.filter((a) => a.action === 'TENANT_UPDATED').at(-1)!;
      return JSON.parse(row.details);
    },
  };
}

/** The student's name as the public board of a game at `tenantId` gives it. */
async function nameOnTheBoard(w: ReturnType<typeof world>, gameId: string): Promise<string> {
  (w.service as any).boardCache.delete(gameId);
  return (await w.service.getBoardWithMeta(gameId)).payload.roster[0].name;
}

async function gameWithJordan(w: ReturnType<typeof world>, tenantId = TENANT): Promise<string> {
  const game = await newGame(w.service, 'basketball');
  w.game.rows.find((g) => g.id === game.id)!.tenantId = tenantId;
  w.rosterPlayer.rows.push({
    id: 'p-jordan', tenantId, gameId: game.id, team: 'home', sortOrder: 0, name: 'Jordan Lee', number: '3',
  });
  return game.id;
}

const OTHERS = VERTICALS.filter((v) => v !== 'K12');

describe('an organisation leaves K-12', () => {
  it.each(OTHERS)('to %s: student names stay hidden', async (vertical) => {
    const w = world('K12');
    const game = await gameWithJordan(w);
    expect(await nameOnTheBoard(w, game)).toBe('');

    await w.save({ vertical });

    expect(w.industry()).toBe(vertical);
    expect(await nameOnTheBoard(w, game)).toBe('');
    expect(await w.privacy.getSettings(TENANT, ADMIN)).toMatchObject({
      applies: true, appliesBecause: 'serves-minors', servesMinors: true, canChange: true,
    });
  });

  it('the audit row holds both industries, and that student privacy stayed on', async () => {
    const w = world('K12');
    await w.save({ vertical: 'sports' });
    expect(w.recorded()).toMatchObject({ vertical: 'SPORTS', previousVertical: 'K12', studentPrivacyKeptOn: true });
  });

  it('an administrator turns it off on purpose, and only then do names show', async () => {
    const w = world('K12');
    const game = await gameWithJordan(w);
    await w.save({ vertical: 'SPORTS' });
    expect(await nameOnTheBoard(w, game)).toBe('');

    await w.privacy.setServesMinors(TENANT, ADMIN, false);
    expect(await nameOnTheBoard(w, game)).toBe('Jordan Lee');

    // Later saves leave that decision alone.
    await w.save({ vertical: 'GYM' });
    await w.save({ address: '12 Quay Road' });
    expect(await nameOnTheBoard(w, game)).toBe('Jordan Lee');
    expect(w.policies()).toEqual([expect.objectContaining({ tenantId: TENANT, servesMinors: false })]);
  });

  it("the school's own choices carry over: a hide still hides, a confirmation still shows", async () => {
    const hidden = world('K12');
    const quiet = await gameWithJordan(hidden);
    await hidden.privacy.setCategory(TENANT, ADMIN, 'names', 'hide');
    await hidden.save({ vertical: 'SPORTS' });
    expect(await nameOnTheBoard(hidden, quiet)).toBe('');
    expect(hidden.policies()).toEqual([expect.objectContaining({ namesState: 'HIDE', servesMinors: true })]);

    const confirmed = world('K12');
    const shown = await gameWithJordan(confirmed);
    await confirmed.privacy.setCategory(TENANT, ADMIN, 'names', 'confirm', STUDENT_PRIVACY_ATTESTATION_VERSION);
    expect(await nameOnTheBoard(confirmed, shown)).toBe('Jordan Lee');
    await confirmed.save({ vertical: 'SPORTS' });
    expect(await nameOnTheBoard(confirmed, shown)).toBe('Jordan Lee');
    expect(confirmed.policies()).toEqual([expect.objectContaining({ namesState: 'ALLOW', servesMinors: true })]);
  });

  it('an answer given before the organisation was a school does not count after it', async () => {
    const w = world('SPORTS');
    const game = await gameWithJordan(w);
    await w.privacy.setServesMinors(TENANT, ADMIN, false);
    await w.save({ vertical: 'K12' });
    expect(await nameOnTheBoard(w, game)).toBe('');

    await w.save({ vertical: 'SPORTS' });
    expect(await nameOnTheBoard(w, game)).toBe('');
  });

  it('a location that was protected through its organisation stays protected', async () => {
    const w = world('K12');
    w.tables.tenant.rows.push({ id: LOCATION, name: 'Rink', vertical: 'SPORTS', parentId: TENANT });
    const game = await gameWithJordan(w, LOCATION);
    expect(await nameOnTheBoard(w, game)).toBe('');

    await w.save({ vertical: 'CORPORATE' });
    expect(await nameOnTheBoard(w, game)).toBe('');
  });

  it('the industry, the privacy setting and the audit row are saved together or not at all', async () => {
    const w = world('K12');
    const game = await gameWithJordan(w);
    w.auditLog.create = async () => { throw new Error('audit unavailable'); };
    await expect(w.save({ vertical: 'SPORTS' })).rejects.toThrow('audit unavailable');

    expect(w.industry()).toBe('K12');
    expect(w.policies()).toEqual([]);
    expect(await nameOnTheBoard(w, game)).toBe('');
  });
});

describe('every other save leaves the student-privacy setting alone', () => {
  it.each([
    ['one non-school industry to another', 'SPORTS', { vertical: 'CORPORATE' }],
    ['a non-school industry to K-12', 'GYM', { vertical: 'K12' }],
    ['K-12 sent back unchanged', 'K12', { vertical: 'K12' }],
  ])('%s: no setting is written, and the audit row holds both industries', async (_label, from, body) => {
    const w = world(from);
    await w.save(body);
    expect(w.policies()).toEqual([]);
    expect(w.recorded()).toMatchObject({ vertical: body.vertical, previousVertical: from });
    expect(w.recorded()).not.toHaveProperty('studentPrivacyKeptOn');
  });

  it('a venue that never was a school shows names exactly as before', async () => {
    const w = world('SPORTS');
    const game = await gameWithJordan(w);
    await w.save({ vertical: 'HOSPITALITY' });
    expect(await nameOnTheBoard(w, game)).toBe('Jordan Lee');
  });

  it('a save that does not touch the industry says nothing about it', async () => {
    const w = world('K12');
    await w.save({ address: '12 Quay Road' });
    expect(w.policies()).toEqual([]);
    expect(w.recorded()).not.toHaveProperty('previousVertical');
    expect(w.recorded()).not.toHaveProperty('studentPrivacyKeptOn');
  });
});
