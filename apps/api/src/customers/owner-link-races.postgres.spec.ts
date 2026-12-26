/**
 * The owner link and the first sign-in at the same moment, against a REAL PostgreSQL: which of two
 * writes wins, that the other one waits for it, and that no two of them ever wait for each other,
 * only the database can show. `customer-console.service.spec.ts` covers the same rules on a double
 * that runs transactions one after another.
 *
 * Only runs against an explicitly supplied LOCAL scratch database, like the other *.postgres specs
 * (schema loaded with `prisma migrate deploy`):
 *   CUSTOMER_DOMAIN_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/scratch \
 *     pnpm --filter api exec jest src/customers/owner-link-races.postgres
 */
import { randomUUID } from 'crypto';
import { HttpException } from '@nestjs/common';
import { AppRole, PrismaClient } from '@cms/database';
import { AuthController } from '../auth/auth.controller';
import { LicenseService } from '../license/license.service';
import { assertStillUnclaimed } from './claimed-organisation.policy';
import { CustomerConsoleService } from './customer-console.service';

const url = process.env.CUSTOMER_DOMAIN_TEST_DATABASE_URL;
if (url && !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
  throw new Error('Customer tests require an isolated local scratch database.');
const suite = url ? describe : describe.skip;

jest.setTimeout(120_000);

suite('the owner link and the first sign-in — real Postgres', () => {
  let db: PrismaClient;
  let svc: CustomerConsoleService;
  let signedIn: AuthController;
  let staff: string;

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    const prisma = { client: db } as any;
    const redis = { publisher: null, markUserTokensInvalid: async () => undefined } as any;
    svc = new CustomerConsoleService(
      prisma,
      { hashPassword: async () => 'scratch-only-placeholder', login: async () => ({ access_token: 'session' }) } as any,
      new LicenseService(prisma),
      { invalidate() {} } as any,
      undefined, undefined, undefined, undefined,
      redis,
      { revokeAllForUser: async () => undefined } as any,
    );
    signedIn = new AuthController(
      {
        hashPassword: async (p: string) => `new:${p}`, verifyPassword: async () => false,
        requiredEnrollmentEnvelope: async () => null, signSessionToken: () => 'session',
      } as any,
      redis, prisma,
    );
    const slug = `owner-link-staff-${randomUUID()}`;
    const home = await db.tenant.create({ data: { name: slug, slug } as any });
    staff = (await db.user.create({
      data: { tenantId: home.id, email: `${slug}@example.test`, passwordHash: 'x', role: AppRole.SUPER_ADMIN, status: 'ACTIVE' } as any,
    })).id;
  });
  afterAll(() => db?.$disconnect());

  /** A new customer whose owner link was opened a minute ago. */
  async function openedLink() {
    const out = await svc.createCustomer(
      { name: `Race ${randomUUID()}`, vertical: 'k12', seatLimit: 5, plan: 'ANNUAL', billingMode: 'INVOICE' } as any,
      staff,
    );
    const owner = await db.user.findFirstOrThrow({ where: { tenantId: out.id } });
    const token = out.starterLink.url.split('/claim-account/')[1];
    // Made two minutes ago: opening a link in the second it was made waits for the next one.
    await db.userInvite.updateMany({ where: { userId: owner.id }, data: { createdAt: new Date(Date.now() - 120_000) } });
    await svc.claim(token);
    const tokenIat = Math.floor(Date.now() / 1000) - 60;
    const finish = (email: string) =>
      signedIn.completeSetup({ email, password: 'my-own-password-1' } as any, {
        headers: {}, ip: '203.0.113.5', user: { id: owner.id, userId: owner.id, tokenIat },
      } as any);
    return { org: out.id, ownerId: owner.id, token, finish };
  }

  const refusal = (r: PromiseSettledResult<unknown>) => {
    if (r.status === 'fulfilled') return 'ok';
    if (!(r.reason instanceof HttpException)) return `NOT A REFUSAL: ${String(r.reason).slice(0, 300)}`;
    return ((r.reason.getResponse() as any)?.code as string) ?? String(r.reason.getStatus());
  };
  const settledWithin = (p: Promise<unknown>, ms: number) =>
    Promise.race([p.then(() => true, () => true), new Promise((r) => setTimeout(() => r(false), ms))]);
  const gate = () => {
    let open!: () => void;
    const opened = new Promise<void>((r) => (open = r));
    return { open, opened };
  };

  it('staff who write while the owner is finishing wait for the owner, and are refused', async () => {
    const c = await openedLink();
    const written = gate();
    const commit = gate();
    const owner = db.$transaction(async (tx) => {
      await tx.user.updateMany({
        where: { id: c.ownerId, mustSetupCredentials: true },
        data: { email: `first-${randomUUID()}@person.example`, mustSetupCredentials: false },
      });
      written.open();
      await commit.opened;
    });
    await written.opened;
    const staffWrite = db.$transaction((tx) => assertStillUnclaimed(tx, c.org));
    expect(await settledWithin(staffWrite, 400)).toBe(false);
    commit.open();
    await owner;
    await expect(staffWrite).rejects.toMatchObject({ status: 403 });
  });

  it('an owner who finishes while staff are writing waits for them, and then finishes', async () => {
    const c = await openedLink();
    const held = gate();
    const commit = gate();
    const staffWrite = db.$transaction(async (tx) => {
      await assertStillUnclaimed(tx, c.org);
      held.open();
      await commit.opened;
    });
    await held.opened;
    const owner = c.finish(`second-${randomUUID()}@person.example`);
    expect(await settledWithin(owner, 400)).toBe(false);
    commit.open();
    await staffWrite;
    await expect(owner).resolves.toMatchObject({ success: true });
    await expect(db.$transaction((tx) => assertStillUnclaimed(tx, c.org))).rejects.toMatchObject({ status: 403 });
  });

  it('two people finishing, the link opened again and replaced, all at once: one outcome, every time', async () => {
    const seen = new Set<string>();
    for (let round = 0; round < 39; round++) {
      const c = await openedLink();
      const one = `one-${randomUUID()}@person.example`;
      const two = `two-${randomUUID()}@person.example`;
      // Making a link reads more first, so from round to round the owner starts a little later:
      // sometimes the account is finished first, sometimes the new link is made first.
      const later = () => new Promise((r) => setTimeout(r, (round % 13) * 3));
      const race: Array<() => Promise<unknown>> = [
        () => later().then(() => c.finish(one)),
        () => later().then(() => c.finish(two)),
        () => svc.issueStarterLink(c.org, staff),
        () => svc.claim(c.token),
      ];
      const [first, second, replaced, opened] = (await Promise.allSettled(race.map((run) => run()))).map(refusal);

      const owner = await db.user.findUniqueOrThrow({ where: { id: c.ownerId } });
      const links = await db.userInvite.count({ where: { userId: c.ownerId } });
      const finishedBy = [first, second].filter((r) => r === 'ok').length;
      if (replaced === 'ok') {
        // The new link was made: nobody finished over the old one, and it is the only link.
        expect([first, second]).toEqual(['SETUP_LINK_REPLACED', 'SETUP_LINK_REPLACED']);
        expect(owner.mustSetupCredentials).toBe(true);
      } else {
        expect(replaced).toBe('SUPPORT_ACCESS_REQUIRED');
        expect(finishedBy).toBe(1);
        expect(owner).toMatchObject({ email: first === 'ok' ? one : two, mustSetupCredentials: false });
        expect([first, second]).toContain('SETUP_NOT_REQUIRED');
      }
      expect(links).toBe(1);
      expect(['ok', 'CLAIM_LINK_INVALID']).toContain(opened);
      seen.add(replaced);
    }
    // Both orders really happened.
    expect([...seen].sort()).toEqual(['SUPPORT_ACCESS_REQUIRED', 'ok']);
  });
});
