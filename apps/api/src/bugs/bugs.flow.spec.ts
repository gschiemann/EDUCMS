/**
 * A problem report from the button to the owner's decision, with the real
 * controller, enrichment and analyser over an in-memory database. Only the
 * mail provider and the AI vendor are stand-ins.
 */
import { AppRole } from '@cms/database';
import { BugAnalyzerService } from './bug-analyzer.service';
import { BugEnrichmentService } from './bug-enrichment.service';
import { BugsController } from './bugs.controller';
import { SYSTEM_TENANT_ID } from '../security/system-tenant';

type Row = Record<string, any>;

/** One organisation with two locations, and one other customer. */
const TENANTS: Row[] = [
  { id: 'org', parentId: null, archivedAt: null, slug: 'org' },
  { id: 'north', parentId: 'org', archivedAt: null, slug: 'north' },
  { id: 'south', parentId: 'org', archivedAt: null, slug: 'south' },
  { id: 'other', parentId: null, archivedAt: null, slug: 'other' },
];

/** The part of Prisma's `where` these services use. */
function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, want]) => {
    if (key === 'NOT') return !matches(row, want);
    const have = row[key];
    if (want === null || typeof want !== 'object') return have === want;
    return Object.entries(want as Row).every(([op, value]) => {
      if (op === 'in') return value.includes(have);
      if (op === 'notIn') return !value.includes(have);
      if (op === 'gte') return have >= value;
      if (op === 'gt') return have > value;
      if (op === 'lte') return have <= value;
      throw new Error(`where.${key}.${op} is not modelled here`);
    });
  });
}

/** Every row is stored a millisecond after the one before it. */
let clock = Date.now();

function table(rows: Row[], name: string) {
  let next = rows.length;
  const newest = (a: Row, b: Row) => b.createdAt - a.createdAt;
  return {
    create: async ({ data }: any) => {
      const row = { id: `${name}-${++next}`, createdAt: new Date(++clock), ...data };
      rows.push(row);
      return row;
    },
    findUnique: async ({ where }: any) => rows.find((r) => matches(r, where)) ?? null,
    findMany: async ({ where, take, orderBy }: any = {}) => {
      const found = rows.filter((r) => matches(r, where));
      return (orderBy?.createdAt === 'desc' ? found.sort(newest) : found).slice(0, take);
    },
    count: async ({ where }: any = {}) => rows.filter((r) => matches(r, where)).length,
    update: async ({ where, data }: any) => {
      const row = rows.find((r) => matches(r, where));
      // What Prisma answers when no row fits the `where`.
      if (!row) throw Object.assign(new Error('No record was found for an update.'), { code: 'P2025' });
      return Object.assign(row, data);
    },
    upsert: async ({ where, create }: any) => rows.find((r) => matches(r, where)) ?? (rows.push(create), create),
  };
}

const ANSWER = {
  ok: true,
  status: 200,
  text: async () => '',
  json: async () => ({
    content: [{ type: 'tool_use', name: 'report_bug_analysis', input: { rootCause: 'A missing check.', filesAffected: [], confidence: 80 } }],
    usage: { input_tokens: 500, output_tokens: 200 },
  }),
};

let worlds = 0;

function world() {
  // The controller limits each person's reports per hour for the whole process: a new person each time.
  const reporter = `reporter-${++worlds}`;
  const bugs: Row[] = [];
  const audit: Row[] = [];
  const users: Row[] = [
    { id: 'owner', email: 'owner@platform.example', role: 'SUPER_ADMIN', status: 'ACTIVE' },
    { id: reporter, email: 'reporter@school.example', role: 'SCHOOL_ADMIN', status: 'ACTIVE' },
  ];
  const client: any = {
    bug: table(bugs, 'bug'),
    auditLog: table(audit, 'audit'),
    user: table(users, 'user'),
    tenant: table(TENANTS, 'tenant'),
    license: { findUnique: async () => null },
    screen: { count: async () => 0 },
    $queryRaw: async () => [],
  };
  const email = {
    sendBugFiled: jest.fn(async () => undefined),
    sendBugFiledOwnerAlert: jest.fn(async () => undefined),
    sendBugFixShipped: jest.fn(async () => undefined),
  };
  // Both tables are put back as they were when the work inside fails, as a transaction does.
  client.$transaction = async (work: (tx: any) => Promise<unknown>) => {
    const before = { bugs: bugs.map((b) => ({ ...b })), audit: audit.length };
    try {
      return await work(client);
    } catch (e) {
      bugs.splice(0, bugs.length, ...before.bugs);
      audit.length = before.audit;
      throw e;
    }
  };
  const prisma = { client } as any;
  const controller = new BugsController(
    prisma,
    new BugEnrichmentService(prisma, { publisher: null } as any),
    new BugAnalyzerService(prisma, email as any),
    email as any,
    {} as any,
  );
  const as = (id: string, role: AppRole, tenantId: string) => ({ user: { id, role, tenantId, email: `${id}@school.example` } });
  const file = (tenantId: string, id = reporter, role: AppRole = AppRole.SCHOOL_ADMIN) =>
    controller.create(as(id, role, tenantId), { captured: { pathname: '/screens', description: 'The page is blank' } });
  /** Analyses run in the background; wait until every report has its answer. */
  const settled = async () => {
    for (let i = 0; i < 200 && bugs.some((b) => !b.aiAnalysis || b.status === 'ANALYZING'); i++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(bugs.filter((b) => !b.aiAnalysis || b.status === 'ANALYZING')).toEqual([]);
  };
  return { controller, client, bugs, audit, email, file, settled, reporter };
}

const owner = { user: { id: 'owner', role: AppRole.SUPER_ADMIN, tenantId: 'org', email: 'owner@platform.example' } };
const analysed = (bugs: Row[]) => bugs.filter((b) => b.status === 'PROPOSED').map((b) => b.tenantId);

const saved = { fetch: global.fetch, key: process.env.ANTHROPIC_API_KEY, repo: process.env.GITHUB_REPO, token: process.env.GH_TOKEN };
let vendor: jest.Mock;
beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = 'not-a-key';
  delete process.env.GITHUB_REPO;
  delete process.env.GH_TOKEN;
  vendor = jest.fn(async () => ANSWER);
  global.fetch = vendor as any;
});
afterEach(() => {
  global.fetch = saved.fetch;
  for (const [name, value] of [['ANTHROPIC_API_KEY', saved.key], ['GITHUB_REPO', saved.repo], ['GH_TOKEN', saved.token]] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  jest.restoreAllMocks();
});

describe('what is collected with a report', () => {
  const row = (over: Row) => ({ action: 'SCREEN_UPDATED', targetType: 'Screen', targetId: 's-1', details: null, createdAt: new Date(), ...over });

  it("is the audit log of the tenant it was filed in, the reporter's own rows included", async () => {
    const { audit, bugs, file, settled, reporter } = world();
    audit.push(
      row({ tenantId: 'north', targetId: 'north-mine', userId: reporter }),
      row({ tenantId: 'south', targetId: 'south-mine', userId: reporter }),
      row({ tenantId: 'other', targetId: 'other-mine', userId: reporter }),
      row({ tenantId: 'north', targetId: 'north-colleague', userId: 'colleague' }),
      row({ tenantId: 'south', targetId: 'south-colleague', userId: 'colleague' }),
    );
    await file('north');
    await settled();
    const context = bugs[0].serverContext;
    expect(context.reporterAuditLog.map((a: Row) => a.targetId)).toEqual(['north-mine']);
    expect(context.tenantAuditLog.map((a: Row) => a.targetId)).toEqual(['north-colleague']);
  });

  it('holds no audit rows when the report belongs to no tenant', async () => {
    const audit = [row({ tenantId: 'north', userId: 'reporter' })];
    const prisma = { client: { auditLog: table(audit, 'audit'), $queryRaw: async () => [] } } as any;
    const context = await new BugEnrichmentService(prisma, { publisher: null } as any).build({ reporterUserId: 'reporter', tenantId: null });
    expect(context.reporterAuditLog).toEqual([]);
    expect(context.tenantAuditLog).toEqual([]);
  });

  it('goes to the AI vendor without the details of any audit row', async () => {
    const { audit, bugs, file, settled, reporter } = world();
    // As onboarding.service.ts writes an invitation and users.controller.ts a removed user.
    audit.push(
      row({ tenantId: 'north', action: 'USER_INVITED', targetType: 'User', targetId: 'u-new', userId: reporter, details: JSON.stringify({ email: 'new.teacher@school.example', role: 'CONTRIBUTOR' }) }),
      row({ tenantId: 'north', action: 'USER_DELETED', targetType: 'user', targetId: 'u-old', userId: 'colleague', details: JSON.stringify({ email: 'old.teacher@school.example', role: 'CONTRIBUTOR' }) }),
    );
    await file('north');
    await settled();
    const sent = vendor.mock.calls[0][1].body as string;
    expect(sent).not.toContain('teacher@school.example');
    expect(sent).toContain('USER_INVITED User:u-new');
    expect(sent).toContain('USER_DELETED user:u-old');
    // Our own record keeps them for the owner's console.
    expect(JSON.stringify(bugs[0].serverContext)).toContain('new.teacher@school.example');
  });
});

describe("an organisation's daily share of analyses", () => {
  it('covers the first five reports of the organisation, locations together; the sixth is stored', async () => {
    const { bugs, file, settled } = world();
    for (const tenant of ['org', 'north', 'south', 'north', 'south', 'north']) {
      await expect(file(tenant)).resolves.toMatchObject({ status: 'NEW' });
      await settled();
    }
    expect(bugs).toHaveLength(6);
    expect(vendor).toHaveBeenCalledTimes(5);
    const sixth = bugs[5];
    expect(sixth).toMatchObject({ tenantId: 'north', status: 'NEW', description: 'The page is blank' });
    expect(sixth.aiAnalysis).toEqual({ kind: 'org_share_reached', error: expect.stringContaining('5 automatic analyses') });
  });

  it('leaves the reports of another customer alone', async () => {
    const { bugs, file, settled } = world();
    for (let i = 0; i < 6; i++) await file('north');
    await file('other');
    await settled();
    expect(analysed(bugs)).toEqual(['north', 'north', 'north', 'north', 'north', 'other']);
  });

  it('is the first five, no more and no fewer, when reports arrive together', async () => {
    const { bugs, file, settled } = world();
    await Promise.all(['north', 'south', 'org', 'north', 'south', 'org', 'north', 'south'].map((t) => file(t)));
    await settled();
    expect(bugs.map((b) => b.status)).toEqual(['PROPOSED', 'PROPOSED', 'PROPOSED', 'PROPOSED', 'PROPOSED', 'NEW', 'NEW', 'NEW']);
    expect(vendor).toHaveBeenCalledTimes(5);
  });

  it('holds a report back when the share cannot be counted', async () => {
    const { bugs, file, settled, client } = world();
    client.bug.count = async () => {
      throw new Error('the database did not answer');
    };
    await expect(file('north')).resolves.toMatchObject({ status: 'NEW' });
    await settled();
    expect(vendor).not.toHaveBeenCalled();
    expect(bugs[0].aiAnalysis.kind).toBe('org_share_reached');
  });

  it('is fresh again a day later', async () => {
    const { bugs, file, settled } = world();
    for (let i = 0; i < 6; i++) await file('north');
    await settled();
    for (const bug of bugs) bug.createdAt = new Date(Date.now() - 25 * 3_600_000);
    await file('north');
    await settled();
    expect(bugs[6].status).toBe('PROPOSED');
  });

  it("does not hold back the platform owner's own reports, or a run the owner asks for", async () => {
    const { controller, bugs, file, settled } = world();
    for (let i = 0; i < 6; i++) await file('north');
    await settled();
    await file('north', 'owner', AppRole.SUPER_ADMIN);
    await settled();
    expect(bugs[6].status).toBe('PROPOSED');

    const held = bugs[5];
    expect(held.aiAnalysis.kind).toBe('org_share_reached');
    await controller.iterate(owner, held.id, { notes: 'Look at the screens page.' });
    await settled();
    expect(held.status).toBe('PROPOSED');
    expect(held.aiAnalysis.rootCause).toBe('A missing check.');
  });
});

describe('approving a fix', () => {
  async function approved() {
    const w = world();
    await w.file('north');
    await w.settled();
    w.email.sendBugFiled.mockClear();
    w.email.sendBugFiledOwnerAlert.mockClear();
    const answer = await w.controller.approve(owner, w.bugs[0].id, {});
    await new Promise((resolve) => setImmediate(resolve));
    return { ...w, answer };
  }

  it('records the decision and mails nobody: the fix is not live yet', async () => {
    const { bugs, email, audit, answer } = await approved();
    expect(answer).toMatchObject({ status: 'APPROVED', prUrl: null });
    expect(bugs[0]).toMatchObject({ status: 'APPROVED', approvedById: 'owner' });
    expect(bugs[0].shippedAt).toBeUndefined();
    expect(audit.some((a) => a.action === 'BUG_APPROVED' && a.userId === 'owner')).toBe(true);
    for (const send of Object.values(email)) expect(send).not.toHaveBeenCalled();
  });

  it('mails nobody when a pull request was opened either', async () => {
    process.env.GITHUB_REPO = 'owner/repo';
    process.env.GH_TOKEN = 'not-a-token';
    jest
      .spyOn(BugsController.prototype as any, 'tryCreatePr')
      .mockResolvedValue({ branchName: 'bot/bug-1', prUrl: 'https://example.test/pull/1', prNumber: 1 });
    const { email, answer } = await approved();
    expect(answer.prUrl).toBe('https://example.test/pull/1');
    for (const send of Object.values(email)) expect(send).not.toHaveBeenCalled();
  });
});

describe('closing a report without an AI analysis', () => {
  async function unanalysed() {
    delete process.env.ANTHROPIC_API_KEY;
    const w = world();
    await w.file('north');
    await w.settled();
    expect(w.bugs[0]).toMatchObject({ status: 'NEW', aiAnalysis: { kind: 'unconfigured' } });
    for (const send of Object.values(w.email)) send.mockClear();
    return w;
  }

  it('closes it as fixed with a note, writes an activity row and mails nobody', async () => {
    const { controller, bugs, audit, email } = await unanalysed();
    const answer = await controller.close(owner, 'bug-1', { note: 'The menu was renamed.' });
    expect(answer).toMatchObject({ status: 'SHIPPED', rejectedReason: 'The menu was renamed.', shippedAt: expect.any(String), fixCommitSha: null });
    expect(bugs[0].status).toBe('SHIPPED');
    const row = audit.find((a) => a.action === 'BUG_CLOSED_FIXED')!;
    expect(row).toMatchObject({ tenantId: 'north', userId: 'owner', targetId: 'bug-1' });
    expect(row.details).not.toContain('renamed');
    for (const send of Object.values(email)) expect(send).not.toHaveBeenCalled();
    await expect(controller.close(owner, 'bug-1', { note: 'again' })).rejects.toMatchObject({ status: 409 });
  });

  it('a report that belongs to no organisation still leaves an activity row, under the platform record', async () => {
    const { controller, bugs, audit } = await unanalysed();
    bugs[0].tenantId = null;
    await controller.close(owner, 'bug-1', { note: 'Done.' });
    await controller.reopen(owner, 'bug-1');
    const rows = audit.filter((a) => a.targetId === 'bug-1' && /^BUG_(CLOSED_FIXED|REOPENED)$/.test(a.action));
    expect(rows.map((a) => [a.action, a.tenantId, a.userId])).toEqual([
      ['BUG_CLOSED_FIXED', SYSTEM_TENANT_ID, 'owner'],
      ['BUG_REOPENED', SYSTEM_TENANT_ID, 'owner'],
    ]);
  });

  it('when the activity row cannot be written, the report is not closed', async () => {
    const { controller, client, bugs, audit } = await unanalysed();
    const rows = audit.length;
    client.auditLog.create = async () => {
      throw new Error('audit_logs is not reachable');
    };
    await expect(controller.close(owner, 'bug-1', { note: 'Done.' })).rejects.toThrow('audit_logs is not reachable');
    expect(bugs[0].status).toBe('NEW');
    expect(bugs[0].rejectedReason ?? null).toBeNull();
    expect(audit).toHaveLength(rows);
  });

  it('a report that changed after it was read is refused, and nothing is written', async () => {
    const { controller, bugs, audit } = await unanalysed();
    const rows = audit.length;
    // What the page read a moment ago; the report has moved on since.
    jest.spyOn(controller as any, 'loadBugWithRbac').mockResolvedValueOnce({ ...bugs[0], status: 'ANALYZING' });
    await expect(controller.close(owner, 'bug-1', { note: 'Done.' })).rejects.toMatchObject({ status: 409, response: { code: 'BUG_CHANGED' } });
    expect(bugs[0].status).toBe('NEW');
    expect(audit).toHaveLength(rows);
  });

  it('reopens a closed report, whichever way it was closed', async () => {
    const { controller, bugs, audit } = await unanalysed();
    await expect(controller.reopen(owner, 'bug-1')).rejects.toMatchObject({ status: 409 });
    await controller.close(owner, 'bug-1', { note: 'Done.' });
    await expect(controller.reopen(owner, 'bug-1')).resolves.toMatchObject({ status: 'NEW', shippedAt: null });
    expect(audit.filter((a) => a.action === 'BUG_REOPENED')).toHaveLength(1);
    await controller.reject(owner, 'bug-1', { reason: 'Not a bug.' });
    await controller.reopen(owner, 'bug-1');
    expect(bugs[0].status).toBe('NEW');
  });

  it('reopened and closed again, it does not show how it was closed the first time', async () => {
    const { controller, bugs } = await unanalysed();
    await controller.close(owner, 'bug-1', { note: 'Fixed in the menu page.' });
    Object.assign(bugs[0], { fixCommitSha: 'abc123', fixPrNumber: 12, fixBranchName: 'fix/menu', approvedById: 'owner', approvedAt: new Date() });
    await expect(controller.reopen(owner, 'bug-1')).resolves.toMatchObject({
      status: 'NEW', rejectedReason: null, fixCommitSha: null, fixPrNumber: null, fixBranchName: null, approvedById: null, approvedAt: null, shippedAt: null,
    });
    await expect(controller.close(owner, 'bug-1', { note: 'Now it is.' })).resolves.toMatchObject({ rejectedReason: 'Now it is.', fixCommitSha: null });
  });

  it.each([
    ['reject', (c: any) => c.reject(owner, 'bug-1', { reason: 'Not a bug.' })],
    ['approve', (c: any) => c.approve(owner, 'bug-1', {})],
  ])('%s: a report that changed after it was read is refused, and nothing is written', async (_name, act) => {
    const { controller, bugs, audit, file, settled } = world();
    await file('north');
    await settled();
    const rows = audit.length;
    jest.spyOn(controller as any, 'loadBugWithRbac').mockResolvedValueOnce({ ...bugs[0] });
    bugs[0].status = 'ANALYZING';
    await expect(act(controller)).rejects.toMatchObject({ status: 409, response: { code: 'BUG_CHANGED' } });
    expect(bugs[0].status).toBe('ANALYZING');
    expect(audit).toHaveLength(rows);
  });

  it('a rejection of a report without an organisation is recorded too', async () => {
    const { controller, bugs, audit } = await unanalysed();
    bugs[0].tenantId = null;
    await controller.reject(owner, 'bug-1', { reason: 'Not a bug.' });
    expect(audit.filter((a) => a.action === 'BUG_REJECTED').map((a) => [a.tenantId, a.userId])).toEqual([[SYSTEM_TENANT_ID, 'owner']]);
  });

  it('goes back to its proposal when there was one', async () => {
    const { controller, file, settled } = world();
    await file('north');
    await settled();
    await controller.close(owner, 'bug-1', { note: 'Done.' });
    await expect(controller.reopen(owner, 'bug-1')).resolves.toMatchObject({ status: 'PROPOSED' });
  });

  it('an analysis that comes back late does not put a closed report back in the queue', async () => {
    let answer!: (value: unknown) => void;
    vendor.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const { controller, bugs, client, file, email } = world();
    // As the database does: an update that matches no row is an error.
    const update = client.bug.update;
    client.bug.update = async (args: any) => {
      if (!bugs.some((b) => matches(b, args.where))) throw new Error('No record was found for an update.');
      return update(args);
    };
    await file('north');
    for (let i = 0; i < 50 && !vendor.mock.calls.length; i++) await new Promise((resolve) => setImmediate(resolve));
    expect(vendor).toHaveBeenCalled();
    for (const send of Object.values(email)) send.mockClear();
    await controller.close(owner, 'bug-1', { note: 'Done.' });
    answer(ANSWER);
    for (let i = 0; i < 50; i++) await new Promise((resolve) => setImmediate(resolve));
    expect(bugs[0]).toMatchObject({ status: 'SHIPPED', rejectedReason: 'Done.' });
    for (const send of Object.values(email)) expect(send).not.toHaveBeenCalled();
    // Reopened, the page has something to say instead of waiting for ever.
    await expect(controller.reopen(owner, 'bug-1')).resolves.toMatchObject({ status: 'NEW', aiAnalysis: { kind: 'none' } });
  });
});

describe('the owner reads reports', () => {
  it('of every organisation, or of one', async () => {
    const { controller, file, settled } = world();
    await file('north');
    await file('other');
    await settled();
    expect(await controller.list({})).toHaveLength(2);
    expect((await controller.list({ tenantId: 'other' })).map((b) => b.id)).toEqual(['bug-2']);
    await expect(controller.detail(owner, 'bug-1')).resolves.toMatchObject({ id: 'bug-1', status: 'PROPOSED' });
  });
});
