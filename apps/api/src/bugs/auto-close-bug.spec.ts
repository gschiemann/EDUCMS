/**
 * scripts/auto-close-bug.ts closes a report out and mails the reporter "it's
 * fixed". It is the only sender of that mail, and the mail asks the reader to
 * refresh and try again, so it goes out when the fix is live and not before.
 */
import { closeOutBug, notLiveYet } from '../../scripts/auto-close-bug';

const FIX = 'f'.repeat(40);
const NEW = 'a'.repeat(40);
const OLD = 'b'.repeat(40);
/** NEW was built after the fix, OLD before it. */
const contains = (commit: string) => commit === NEW;

describe('notLiveYet', () => {
  it('is empty when every build the fix changes contains it', () => {
    expect(notLiveYet(['apps/web/src/app/page.tsx'], { web: NEW, api: OLD }, contains)).toEqual([]);
    expect(notLiveYet(['apps/api/src/main.ts'], { web: OLD, api: NEW }, contains)).toEqual([]);
    expect(notLiveYet(['apps/web/a.tsx', 'apps/api/b.ts', 'docs/c.md'], { web: NEW, api: NEW }, contains)).toEqual([]);
  });

  it('names each build that still runs an older commit', () => {
    expect(notLiveYet(['apps/web/a.tsx', 'apps/api/b.ts'], { web: NEW, api: OLD }, contains)).toEqual([
      'api runs bbbbbbbbbbbb, which does not contain the fix',
    ]);
    // Shared packages are part of both builds.
    expect(notLiveYet(['packages/api-types/src/bugs.ts'], { web: OLD, api: OLD }, contains)).toHaveLength(2);
  });

  it('takes a build it cannot read as not live', () => {
    expect(notLiveYet(['apps/web/a.tsx'], { web: null, api: NEW }, contains)).toEqual([
      'the commit web is running could not be read',
    ]);
  });

  it('never calls a fix live that is not, or not only, in those builds', () => {
    const live = { web: NEW, api: NEW };
    expect(notLiveYet(['docs/a.md'], live, contains)).toEqual(['this commit changes neither the web nor the API build']);
    expect(notLiveYet([], live, contains)).toHaveLength(1);
    for (const file of ['apps/player/app/src/Main.kt', 'apps/renderer/src/index.ts', 'apps/edge/src/index.ts']) {
      expect(notLiveYet([file, 'apps/web/a.tsx'], live, contains)).toEqual([`whether ${file} is live cannot be checked from here`]);
    }
  });
});

describe('closeOutBug', () => {
  const analysis = { v: 1 as const, rootCause: 'A missing check.', filesAffected: [], confidence: 90, analyzedAt: 0 };
  let quiet: jest.SpyInstance[];
  beforeEach(() => {
    quiet = (['log', 'warn', 'error'] as const).map((level) => jest.spyOn(console, level).mockImplementation(() => undefined));
  });
  afterEach(() => quiet.forEach((spy) => spy.mockRestore()));

  function setup(bug: Record<string, any> | null, missing: string[]) {
    const update = jest.fn(async () => ({}));
    const audit = jest.fn(async () => ({}));
    const email = { sendBugFixShipped: jest.fn(async () => undefined) };
    const checkLive = jest.fn(async () => missing);
    const prisma: any = {
      bug: { findUnique: async () => bug, update },
      auditLog: { create: audit },
      user: { findUnique: async () => ({ email: 'reporter@school.example' }) },
    };
    return { update, audit, email, checkLive, prisma };
  }
  const BUG = { id: 'bug-1', tenantId: 't-1', userId: 'u-1', status: 'APPROVED', description: 'The page is blank', approvedById: 'owner', approvedAt: new Date(0) };

  it('writes nothing and mails nobody while the fix is not live', async () => {
    const { prisma, email, checkLive, update, audit } = setup(BUG, ['web runs an older commit']);
    await expect(closeOutBug({ prisma, email, checkLive }, { id: 'bug-1', sha: FIX, analysis })).resolves.toBe('not-live');
    expect(checkLive).toHaveBeenCalledWith(FIX);
    expect(update).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
    expect(email.sendBugFixShipped).not.toHaveBeenCalled();
  });

  it('marks the report shipped, records it and mails the reporter once it is live', async () => {
    const { prisma, email, checkLive, update, audit } = setup(BUG, []);
    await expect(closeOutBug({ prisma, email, checkLive }, { id: 'bug-1', sha: FIX, analysis })).resolves.toBe('closed');
    const { data } = (update.mock.calls[0] as any[])[0];
    expect(data).toMatchObject({ status: 'SHIPPED', fixCommitSha: FIX, approvedById: 'owner', approvedAt: BUG.approvedAt });
    expect(data.shippedAt).toBeInstanceOf(Date);
    const row = (audit.mock.calls[0] as any[])[0].data;
    expect(row).toMatchObject({ tenantId: 't-1', action: 'BUG_SHIPPED', targetId: 'bug-1' });
    expect(JSON.parse(row.details)).toMatchObject({ commitSha: FIX, previousStatus: 'APPROVED' });
    expect(email.sendBugFixShipped).toHaveBeenCalledWith({
      to: 'reporter@school.example', bugId: 'bug-1', description: 'The page is blank',
    });
  });

  it('takes a person\'s own check for a fix no build can show, and records their words', async () => {
    const { prisma, email, checkLive, audit } = setup(BUG, ['this commit changes neither build']);
    const liveProof = 'player 1.2.3 is on the screen and the board plays';
    await expect(closeOutBug({ prisma, email, checkLive }, { id: 'bug-1', sha: FIX, analysis, liveProof })).resolves.toBe('closed');
    expect(checkLive).not.toHaveBeenCalled();
    expect(JSON.parse((audit.mock.calls[0] as any[])[0].data.details).live).toBe(liveProof);
    expect(email.sendBugFixShipped).toHaveBeenCalledTimes(1);
  });

  it('says so when there is no such report', async () => {
    const { prisma, email, checkLive } = setup(null, []);
    await expect(closeOutBug({ prisma, email, checkLive }, { id: 'nope', sha: FIX, analysis })).resolves.toBe('not-found');
    expect(checkLive).not.toHaveBeenCalled();
  });
});
