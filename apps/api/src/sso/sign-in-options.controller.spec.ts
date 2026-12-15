/**
 * POST /api/v1/auth/sign-in-options — the identifier-first sign-in lookup.
 *
 * Two answers, two rules:
 *  • `sso` is a function of the email's DOMAIN and nothing else (unchanged
 *    since 2026-10-04): two addresses at one domain get the same `sso`.
 *  • `passkey` (owner decision, 2026-12-15) says whether the address belongs
 *    to an account that may sign in AND holds at least one passkey. It is the
 *    one account-dependent field, it is the same `false` for every other case
 *    (unknown, no passkey, disabled, invited, deleted, archived organization,
 *    no password of its own), and every request does the same single user
 *    query, so the time taken says no more than the field.
 *    `SIGN_IN_PASSKEY_LOOKUP_DISABLED` removes the field and the query.
 */
import * as fs from 'fs';
import * as path from 'path';
import { HttpException } from '@nestjs/common';
import {
  SignInOptionsController,
  SignInOptionsSchema,
  providerLabelFor,
} from './sign-in-options.controller';
import { ZodValidationPipe } from '../security/zod-validation.pipe';
import { AuthController } from '../auth/auth.controller';
import type { PrismaService } from '../prisma/prisma.service';

interface ConfigRow {
  enabled: boolean;
  provider: string;
  allowedEmailDomain: string | null;
  oidcIssuer: string | null;
  domainVerifiedAt?: Date | null;
  tenant: { slug: string; archivedAt: Date | null };
}

/** A `users` row as the lookup can see it. Emails are stored lowercase. */
interface UserRow {
  email: string;
  status: string;
  deletedAt: Date | null;
  passwordHash: string;
  tenant: { archivedAt: Date | null } | null;
  passkeys: number;
}

/**
 * A fake Prisma that APPLIES the where clause, so a query that forgot
 * `enabled: true` or the archived filter fails here rather than passing
 * against a stub that returns whatever it was told to.
 *
 * Only `tenantSSOConfig` and `user` exist; every other model is a Proxy that
 * throws: touching `passkey` directly (or anything else) from this handler is
 * the bug. `user.findUnique` answers only an exact-email where and only the
 * columns the select asked for.
 */
interface FindManyArgs {
  where: {
    enabled?: boolean;
    allowedEmailDomain: { equals: string; mode?: 'insensitive' };
    domainVerifiedAt?: { not: null };
    tenant?: { archivedAt?: null };
  };
  take?: number;
}

interface UserFindUniqueArgs {
  where: { email: string };
  select: Record<string, unknown>;
}

function makePrisma(
  rows: ConfigRow[],
  users: UserRow[] = [],
  opts: { userLookupFails?: boolean } = {},
) {
  const findMany = jest.fn((args: FindManyArgs) => {
    const w = args.where;
    const wanted = w.allowedEmailDomain.equals;
    const insensitive = w.allowedEmailDomain.mode === 'insensitive';
    const hits = rows.filter((r) => {
      if (w.enabled !== undefined && r.enabled !== w.enabled) return false;
      if (
        w.tenant &&
        'archivedAt' in w.tenant &&
        w.tenant.archivedAt === null &&
        r.tenant.archivedAt !== null
      ) {
        return false;
      }
      if (w.domainVerifiedAt && !r.domainVerifiedAt) return false;
      if (r.allowedEmailDomain === null) return false;
      return insensitive
        ? r.allowedEmailDomain.toLowerCase() === wanted.toLowerCase()
        : r.allowedEmailDomain === wanted;
    });
    return Promise.resolve(hits.slice(0, args.take ?? hits.length));
  });
  const userFindUnique = jest.fn((args: UserFindUniqueArgs) => {
    if (opts.userLookupFails) return Promise.reject(new Error('connection reset'));
    const keys = Object.keys(args.where);
    if (keys.length !== 1 || keys[0] !== 'email') {
      throw new Error(`unexpected user where: ${JSON.stringify(args.where)}`);
    }
    // Exact match, as the unique index does: the caller normalises first.
    const hit = users.find((u) => u.email === args.where.email);
    if (!hit) return Promise.resolve(null);
    const out: Record<string, unknown> = {};
    for (const [key, want] of Object.entries(args.select)) {
      if (!want) continue;
      if (key === '_count') out._count = { passkeys: hit.passkeys };
      else if (key in hit) out[key] = (hit as unknown as Record<string, unknown>)[key];
      else throw new Error(`the fake has no user column ${key}`);
    }
    return Promise.resolve(out);
  });
  const models: Record<string, unknown> = {
    tenantSSOConfig: { findMany },
    user: { findUnique: userFindUnique },
  };
  const client = new Proxy(models, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      throw new Error(`sign-in-options must not touch prisma.${String(prop)}`);
    },
  });
  return {
    prisma: { client } as unknown as PrismaService,
    findMany,
    userFindUnique,
  };
}

const row = (over: Partial<ConfigRow> = {}): ConfigRow => ({
  enabled: true,
  provider: 'OIDC',
  allowedEmailDomain: 'northfield.example',
  oidcIssuer: 'https://accounts.google.com',
  domainVerifiedAt: new Date('2026-10-01T00:00:00Z'),
  tenant: { slug: 'northfield', archivedAt: null },
  ...over,
});

const ARGON = '$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo';
const user = (over: Partial<UserRow> = {}): UserRow => ({
  email: 'pat@lincoln.example',
  status: 'ACTIVE',
  deletedAt: null,
  passwordHash: ARGON,
  tenant: { archivedAt: null },
  passkeys: 1,
  ...over,
});

const pipe = new ZodValidationPipe(SignInOptionsSchema);
const parse = (body: unknown) => pipe.transform(body, { type: 'body' });

async function ask(
  rows: ConfigRow[],
  email: string,
  users: UserRow[] = [],
  opts: { userLookupFails?: boolean } = {},
) {
  const { prisma, findMany, userFindUnique } = makePrisma(rows, users, opts);
  const controller = new SignInOptionsController(prisma);
  const out = await controller.signInOptions(parse({ email }));
  return { out, findMany, userFindUnique };
}

const SWITCH = 'SIGN_IN_PASSKEY_LOOKUP_DISABLED';
const savedSwitch = process.env[SWITCH];
afterEach(() => {
  if (savedSwitch === undefined) delete process.env[SWITCH];
  else process.env[SWITCH] = savedSwitch;
});

describe('POST /auth/sign-in-options', () => {
  it('answers a non-SSO domain with password only (and no passkey for an address with no account)', async () => {
    const { out } = await ask([row()], 'someone@elsewhere.example');
    expect(out).toEqual({ password: true, sso: null, passkey: false });
  });

  it('SSO IS STILL THE DOMAIN\'S ANSWER — any two addresses at one domain without a passkey get identical bytes from an identical single SSO query', async () => {
    const a = await ask([row()], 'real.person@elsewhere.example');
    const b = await ask([row()], 'nobody-at-all-000@elsewhere.example');
    expect(JSON.stringify(a.out)).toBe(JSON.stringify(b.out));
    expect(a.findMany).toHaveBeenCalledTimes(1);
    expect(b.findMany).toHaveBeenCalledTimes(1);
    // The query itself carries nothing from the local part.
    expect(JSON.stringify(a.findMany.mock.calls[0][0])).toBe(
      JSON.stringify(b.findMany.mock.calls[0][0]),
    );
    expect(JSON.stringify(a.findMany.mock.calls[0][0])).not.toContain(
      'real.person',
    );

    // Same at an SSO domain.
    const c = await ask([row()], 'real.person@northfield.example');
    const d = await ask([row()], 'nobody-at-all-000@northfield.example');
    expect(JSON.stringify(c.out)).toBe(JSON.stringify(d.out));
    expect(JSON.stringify(c.findMany.mock.calls[0][0])).toBe(
      JSON.stringify(d.findMany.mock.calls[0][0]),
    );
  });

  it('reads only the SSO configs and ONE user row (source check — no other model is named)', () => {
    const src = fs.readFileSync(
      path.join(__dirname, 'sign-in-options.controller.ts'),
      'utf8',
    );
    const models = [...src.matchAll(/prisma\.client\.(\w+)/g)].map((m) => m[1]);
    expect(models.sort()).toEqual(['tenantSSOConfig', 'user']);
    // The response type has exactly these keys — a new one must be argued for here.
    const { prisma } = makePrisma([row()]);
    return new SignInOptionsController(prisma)
      .signInOptions(parse({ email: 'a@northfield.example' }))
      .then((out) => {
        expect(Object.keys(out).sort()).toEqual(['passkey', 'password', 'sso']);
        expect(Object.keys(out.sso!).sort()).toEqual([
          'label',
          'provider',
          'tenantSlug',
        ]);
      });
  });

  it('answers a configured domain with what the page needs to start single sign-on', async () => {
    const { out } = await ask([row()], 'teacher@northfield.example');
    expect(out).toEqual({
      password: true,
      sso: { tenantSlug: 'northfield', provider: 'oidc', label: 'Google' },
      passkey: false,
    });
  });

  it('uses the login normalisation — case and surrounding space do not change the answer', async () => {
    const { out, findMany } = await ask(
      [row({ allowedEmailDomain: 'Northfield.Example' })],
      '  Teacher@NORTHFIELD.example ',
    );
    expect(out.sso?.tenantSlug).toBe('northfield');
    expect(findMany.mock.calls[0][0].where.allowedEmailDomain).toEqual({
      equals: 'northfield.example',
      mode: 'insensitive',
    });
  });

  it('ignores a config that is not enabled', async () => {
    const { out } = await ask(
      [row({ enabled: false })],
      'teacher@northfield.example',
    );
    expect(out).toEqual({ password: true, sso: null, passkey: false });
  });

  it('ignores an archived organization', async () => {
    const { out } = await ask(
      [
        row({
          tenant: {
            slug: 'northfield',
            archivedAt: new Date('2026-08-01T00:00:00Z'),
          },
        }),
      ],
      'teacher@northfield.example',
    );
    expect(out).toEqual({ password: true, sso: null, passkey: false });
  });

  it('an AMBIGUOUS claim picks no winner — two enabled configs for one domain answer "no single sign-on"', async () => {
    const { out } = await ask(
      [row(), row({ tenant: { slug: 'squatter', archivedAt: null } })],
      'teacher@northfield.example',
    );
    expect(out).toEqual({ password: true, sso: null, passkey: false });
  });

  it('does not match a look-alike domain', async () => {
    for (const email of [
      'x@evil-northfield.example',
      'x@northfield.example.evil.example',
      'x@sub.northfield.example',
    ]) {
      const { out } = await ask([row()], email);
      expect(out.sso).toBeNull();
    }
  });

  it('SAML answers with no provider label; an unknown stored provider answers no SSO', async () => {
    const saml = await ask(
      [row({ provider: 'SAML', oidcIssuer: null })],
      'a@northfield.example',
    );
    expect(saml.out.sso).toEqual({
      tenantSlug: 'northfield',
      provider: 'saml',
      label: null,
    });
    const odd = await ask([row({ provider: 'LDAP' })], 'a@northfield.example');
    expect(odd.out).toEqual({ password: true, sso: null, passkey: false });
  });

  it('password stays allowed even when single sign-on applies (an unverified domain claim must never remove it)', async () => {
    const { out } = await ask([row()], 'teacher@northfield.example');
    expect(out.password).toBe(true);
  });
});

describe('input validation → 400', () => {
  it.each([
    ['missing email', {}],
    ['not an email', { email: 'not an email' }],
    ['no TLD', { email: 'a@b' }],
    ['over 254 chars', { email: `${'a'.repeat(250)}@northfield.example` }],
    ['non-string', { email: 42 }],
    ['unknown extra key', { email: 'a@northfield.example', password: 'x' }],
  ])('%s', (_name, body) => {
    let thrown: unknown;
    try {
      parse(body);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(HttpException);
    expect((thrown as HttpException).getStatus()).toBe(400);
  });
});

describe('route shape', () => {
  /** The method object the decorators wrote their metadata on — read, never called. */
  const methodOf = (proto: object, name: string): object =>
    Object.getOwnPropertyDescriptor(proto, name)?.value as object;
  const handler = methodOf(SignInOptionsController.prototype, 'signInOptions');

  it('is throttled per IP: 20 a minute — twice the /auth/login cap it sits in front of', () => {
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBe(20);
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', handler)).toBe(60_000);
    // The comparison the number is defined by. If the login cap moves, look
    // at this one again.
    expect(
      Reflect.getMetadata(
        'THROTTLER:LIMITdefault',
        methodOf(AuthController.prototype, 'login'),
      ),
    ).toBe(10);
  });

  it('is POST /api/v1/auth/sign-in-options and answers 200', () => {
    expect(Reflect.getMetadata('path', SignInOptionsController)).toBe(
      'api/v1/auth',
    );
    expect(Reflect.getMetadata('path', handler)).toBe('sign-in-options');
    expect(Reflect.getMetadata('__httpCode__', handler)).toBe(200);
  });

  it('is public on purpose: no guard, no principal read, nothing logged (route-guard-inventory.spec scans this file too)', () => {
    const src = fs.readFileSync(
      path.join(__dirname, 'sign-in-options.controller.ts'),
      'utf8',
    );
    expect(Reflect.getMetadata('__guards__', handler)).toBeUndefined();
    expect(
      Reflect.getMetadata('__guards__', SignInOptionsController),
    ).toBeUndefined();
    expect(src).not.toMatch(/\breq(uest)?\.user\b/);
    expect(src).not.toMatch(/Logger|console\./);
  });
});

describe('providerLabelFor', () => {
  it.each([
    ['https://accounts.google.com', 'Google'],
    ['https://login.microsoftonline.com/abc/v2.0', 'Microsoft'],
    ['https://northfield.okta.com', 'Okta'],
    ['https://idp.northfield.example', null],
    // Dot-boundary only: a look-alike host gets no trusted name.
    ['https://evilokta.com', null],
    ['https://okta.com.evil.example', null],
    ['not a url', null],
    [null, null],
  ])('%s -> %s', (issuer, label) => {
    expect(providerLabelFor(issuer)).toBe(label);
  });
});

describe('V-2 — only a VERIFIED domain claim routes (2026-10-11)', () => {
  it('an unverified claim answers sso: null', async () => {
    const { out } = await ask([row({ domainVerifiedAt: null })], 'a@northfield.example');
    expect(out).toEqual({ password: true, sso: null, passkey: false });
  });

  it('two tenants claim one domain: only the verified one routes, the squatter cannot switch it off', async () => {
    const { out } = await ask(
      [
        row({ domainVerifiedAt: null, oidcIssuer: 'https://sso-northfield.evil', tenant: { slug: 'squatter', archivedAt: null } }),
        row({ tenant: { slug: 'northfield', archivedAt: null } }),
      ],
      'a@northfield.example',
    );
    expect(out.sso?.tenantSlug).toBe('northfield');
  });

  it('the query itself requires domainVerifiedAt', async () => {
    const { findMany } = await ask([row()], 'a@northfield.example');
    expect(findMany.mock.calls[0][0].where.domainVerifiedAt).toEqual({ not: null });
  });
});

// ───────────────────────────────────────────────────────────────────────
// 2026-12-15 — the owner: "if you had a passkey it skipped password and just
// asked for passkey". The page shows the passkey step when this field is true.
describe('passkey — does this address belong to an account that can sign in with a passkey?', () => {
  it('true for an active account, in a live organization, with a passkey', async () => {
    const { out } = await ask([], 'pat@lincoln.example', [user()]);
    expect(out).toEqual({ password: true, sso: null, passkey: true });
  });

  it('false for an address with no account', async () => {
    const { out } = await ask([], 'nobody@lincoln.example', [user()]);
    expect(out).toEqual({ password: true, sso: null, passkey: false });
  });

  it('false for an account with no passkey', async () => {
    const { out } = await ask([], 'pat@lincoln.example', [user({ passkeys: 0 })]);
    expect(out.passkey).toBe(false);
  });

  it.each([
    ['a disabled account', { status: 'DISABLED' }],
    ['an invited account that has not finished setting up', { status: 'INVITED' }],
    ['a deleted account', { deletedAt: new Date('2026-11-01T00:00:00Z') }],
    ['an account of an archived (retired) organization', { tenant: { archivedAt: new Date('2026-11-01T00:00:00Z') } }],
    ['an account with no password of its own (provisioned by single sign-on)', { passwordHash: 'sso:abc123' }],
    ['an account provisioned by the roster sync', { passwordHash: 'clever-sso-no-password' }],
  ])('false for %s, even though it holds a passkey (the same gates as passkey sign-in)', async (_name, over) => {
    const { out } = await ask([], 'pat@lincoln.example', [user(over as Partial<UserRow>)]);
    expect(out).toEqual({ password: true, sso: null, passkey: false });
  });

  it('every request does the SAME single user query, known or unknown — no early return for timing to reveal', async () => {
    const known = await ask([], 'pat@lincoln.example', [user()]);
    const unknown = await ask([], 'nobody-at-all-000@lincoln.example', [user()]);
    for (const r of [known, unknown]) {
      expect(r.userFindUnique).toHaveBeenCalledTimes(1);
      expect(r.findMany).toHaveBeenCalledTimes(1);
    }
    const shape = (r: typeof known) => {
      const args = r.userFindUnique.mock.calls[0][0] as UserFindUniqueArgs;
      return JSON.stringify({ ...args, where: { email: '<EMAIL>' } });
    };
    expect(shape(known)).toBe(shape(unknown));
    // The SSO query still carries nothing from the local part.
    expect(JSON.stringify(known.findMany.mock.calls[0][0])).toBe(
      JSON.stringify(unknown.findMany.mock.calls[0][0]),
    );
  });

  it('every "no" is the same bytes: unknown, no passkey, disabled and archived answer identically', async () => {
    const answers = await Promise.all([
      ask([], 'nobody@lincoln.example', [user()]),
      ask([], 'pat@lincoln.example', [user({ passkeys: 0 })]),
      ask([], 'pat@lincoln.example', [user({ status: 'DISABLED' })]),
      ask([], 'pat@lincoln.example', [user({ tenant: { archivedAt: new Date() } })]),
    ]);
    const bytes = new Set(answers.map((a) => JSON.stringify(a.out)));
    expect([...bytes]).toEqual([JSON.stringify({ password: true, sso: null, passkey: false })]);
  });

  it('uses the login normalisation — case and surrounding space find the same account', async () => {
    const { out, userFindUnique } = await ask([], '  Pat@LINCOLN.Example ', [user()]);
    expect(out.passkey).toBe(true);
    expect((userFindUnique.mock.calls[0][0] as UserFindUniqueArgs).where).toEqual({ email: 'pat@lincoln.example' });
  });

  it('selects nothing it does not need: no hash leaves the handler, no secret column is read beyond the eligibility gates', async () => {
    const { userFindUnique } = await ask([], 'pat@lincoln.example', [user()]);
    const select = (userFindUnique.mock.calls[0][0] as UserFindUniqueArgs).select;
    expect(Object.keys(select).sort()).toEqual(['_count', 'deletedAt', 'passwordHash', 'status', 'tenant']);
    expect(select._count).toEqual({ select: { passkeys: true } });
    expect(select.tenant).toEqual({ select: { archivedAt: true } });
  });

  it('single sign-on still wins: an SSO domain\'s `sso` answer is unchanged, whatever the account holds', async () => {
    const { out } = await ask([row()], 'pat@northfield.example', [user({ email: 'pat@northfield.example' })]);
    expect(out.sso).toEqual({ tenantSlug: 'northfield', provider: 'oidc', label: 'Google' });
    expect(out.password).toBe(true);
  });

  it('a failed user lookup withholds the field — never a guess — and the SSO answer is still served', async () => {
    const { out } = await ask([row()], 'pat@northfield.example', [], { userLookupFails: true });
    expect(out).toEqual({
      password: true,
      sso: { tenantSlug: 'northfield', provider: 'oidc', label: 'Google' },
    });
    expect('passkey' in out).toBe(false);
  });

  describe('the switch SIGN_IN_PASSKEY_LOOKUP_DISABLED', () => {
    it.each(['1', 'true', 'TRUE', 'yes', ' Yes '])('%j: the field is absent and the users table is never read', async (value) => {
      process.env[SWITCH] = value;
      const { out, userFindUnique } = await ask([], 'pat@lincoln.example', [user()]);
      expect(out).toEqual({ password: true, sso: null });
      expect('passkey' in out).toBe(false);
      expect(userFindUnique).not.toHaveBeenCalled();
    });

    it.each(['', '0', 'false', 'no', 'off', 'disabled'])('%j: not set — the lookup runs', async (value) => {
      process.env[SWITCH] = value;
      const { out } = await ask([], 'pat@lincoln.example', [user()]);
      expect(out.passkey).toBe(true);
    });

    it('set, an SSO domain answers exactly as it did before the field existed', async () => {
      process.env[SWITCH] = '1';
      const { out } = await ask([row()], 'teacher@northfield.example', [user({ email: 'teacher@northfield.example' })]);
      expect(out).toEqual({
        password: true,
        sso: { tenantSlug: 'northfield', provider: 'oidc', label: 'Google' },
      });
    });
  });
});
