/**
 * A backup code is spent once, against a REAL PostgreSQL: the conditional
 * write in `MfaController.challenge` compares a JSON column, and only the
 * database can show that the comparison matches what was read, and that two
 * requests at the same moment are put one after the other.
 *
 * Only runs against an explicitly supplied LOCAL scratch database, like the
 * other *.postgres specs (schema loaded with `prisma migrate deploy`):
 *   TEMPLATE_COPY_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/scratch \
 *     pnpm --filter api exec jest src/auth/backup-code-once.postgres
 * Skipped everywhere else, CI included; `second-step-once.spec.ts` runs there.
 */
import { randomUUID } from 'crypto';
import { AppRole, PrismaClient } from '@cms/database';
import { JwtService } from '@nestjs/jwt';
import { issueBackupCodes } from './mfa-backup-codes';
import { issueMfaChallengeToken } from './mfa-challenge-token';
import { MfaController } from './mfa.controller';
import { MfaRateLimiter } from './mfa-rate-limiter';
import { sealMfaSecret } from './mfa-secret-cipher';
import { generateTotpSecret } from './totp';

const url = process.env.TEMPLATE_COPY_TEST_DATABASE_URL;
if (url && !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
  throw new Error('Backup code tests require an isolated local scratch database.');
const suite = url ? describe : describe.skip;

jest.setTimeout(120_000);

suite('a backup code is spent once — real Postgres', () => {
  let db: PrismaClient;
  let userId: string;
  const jwt = new JwtService({ secret: process.env.JWT_SECRET ?? 'dev_only_jwt_secret_CHANGE_ME' });

  /** All at once, on a server that was just started: only the row knows what was spent. */
  const outcome = async (codes: string[]) => {
    const auth = { login: jest.fn().mockResolvedValue({ access_token: 'final-jwt' }) };
    const ctrl = new MfaController({ client: db } as any, auth as any, jwt, new MfaRateLimiter(), { publisher: null } as any);
    const signIn = (backupCode: string) =>
      ctrl.challenge({ mfaToken: issueMfaChallengeToken(jwt, userId, false), backupCode });
    return (await Promise.allSettled(codes.map(signIn)))
      .map((r) => (r.status === 'fulfilled' ? 'in' : ((r.reason.getResponse?.() as any)?.code ?? String(r.reason))))
      .sort();
  };
  const left = async () =>
    ((await db.user.findUniqueOrThrow({ where: { id: userId } })).mfaBackupCodes as unknown[]).length;

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    const slug = `backup-code-${randomUUID()}`;
    const tenant = await db.tenant.create({ data: { name: slug, slug } as any });
    const user = await db.user.create({
      data: {
        tenantId: tenant.id,
        email: `${slug}@example.test`,
        passwordHash: 'x',
        role: AppRole.SCHOOL_ADMIN,
        status: 'ACTIVE',
        mfaTotpSecret: sealMfaSecret(generateTotpSecret().secretBase32),
        mfaTotpVerifiedAt: new Date(),
      } as any,
    });
    userId = user.id;
  });
  afterAll(() => db?.$disconnect());

  it('the same code four times at once signs in once; different codes at once are all spent', async () => {
    for (let round = 0; round < 5; round++) {
      const { plain, stored } = await issueBackupCodes(5);
      await db.user.update({ where: { id: userId }, data: { mfaBackupCodes: stored as any } });

      expect(await outcome(Array<string>(4).fill(plain[0]))).toEqual([...Array(3).fill('MFA_INVALID_CODE'), 'in']);
      expect(await left()).toBe(4);

      expect(await outcome(plain.slice(1, 4))).toEqual(['in', 'in', 'in']);
      expect(await left()).toBe(1);

      expect(await outcome([plain[0], plain[2]])).toEqual(['MFA_INVALID_CODE', 'MFA_INVALID_CODE']);
      expect(await outcome([plain[4]])).toEqual(['in']);
      expect(await left()).toBe(0);
    }
  });
});
