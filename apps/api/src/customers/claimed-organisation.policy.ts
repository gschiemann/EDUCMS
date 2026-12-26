import { AppRole, Prisma } from '@cms/database';
import { customerTree } from '../license/license-pool';
import { SupportAccessService } from '../support-access/support-access.service';

type Tx = Prisma.TransactionClient;

/** Who can approve support access: district administrators anywhere, school administrators of the root. */
const approves = (role: unknown, tenantId: string, organisationId: string) =>
  role === AppRole.DISTRICT_ADMIN || (role === AppRole.SCHOOL_ADMIN && tenantId === organisationId);

const FINISHED = ['USER_CREDENTIAL_SETUP_COMPLETED', 'INVITE_ACCEPTED', 'TENANT_SIGNUP'];
const ROLE_SET = ['USER_ROLE_CHANGED', 'USER_INVITED', 'USER_CREATED_DIRECT', 'USER_CREATED'];

/** The archived locations count too: somebody who worked there may have claimed the customer. */
async function organisationTenantIds(client: Tx, organisationId: string): Promise<string[]> {
  return (await customerTree(client, organisationId)).map((t) => t.id);
}

/**
 * HAS THIS CUSTOMER BEEN TAKEN OVER BY ITS OWN PEOPLE?
 *
 * True, for good, once ANY person who can approve support access has finished setting up their
 * sign-in. Until then the owner console may set the organisation up (first link, branding,
 * locations, invitations) without support access. From then on each of those needs it, and nothing
 * that happens to that person later opens it again: switched off, removed, given a lower role, or
 * given a password to set up again. What the account no longer shows is read from the audit trail,
 * which nothing can change.
 *
 * `organisationId` is the top-level organisation, never a location inside it.
 * A failed read throws: "nobody has claimed it" is never assumed.
 */
export async function hasBeenClaimed(client: Tx, organisationId: string): Promise<boolean> {
  return claimedWithin(client, organisationId, await organisationTenantIds(client, organisationId));
}

async function claimedWithin(client: Tx, organisationId: string, ids: string[]): Promise<boolean> {
  const people = await client.user.findMany({
    where: { tenantId: { in: ids } },
    select: { id: true, tenantId: true, role: true, status: true, mustSetupCredentials: true },
  });
  const finishedNow = (p: (typeof people)[number]) => !p.mustSetupCredentials && p.status !== 'INVITED';
  if (people.some((p) => finishedNow(p) && approves(p.role, p.tenantId, organisationId))) return true;
  if (!people.length) return false;

  // The accounts say no. The trail says what they were before.
  const trail = await client.auditLog.findMany({
    where: { tenantId: { in: ids }, action: { in: [...FINISHED, ...ROLE_SET] } },
    select: { action: true, userId: true, targetId: true, details: true, createdAt: true },
  });
  return people.some((p) => {
    const finished = trail
      .filter((r) => FINISHED.includes(r.action) && r.userId === p.id)
      .map((r) => +r.createdAt);
    if (!finished.length && !finishedNow(p)) return false;
    // Finished with no row that says when: every role they ever had counts.
    const since = finished.length ? Math.min(...finished) : 0;
    const roles = trail
      .filter((r) => ROLE_SET.includes(r.action) && r.targetId === p.id)
      .sort((a, b) => +a.createdAt - +b.createdAt);
    const before = roles.filter((r) => +r.createdAt <= since).at(-1);
    const after = roles.filter((r) => +r.createdAt > since);
    // Set up a second time by a row that names no earlier role: who they were is unknown, so it counts.
    if (!before && after[0]?.action === 'USER_CREATED_DIRECT' && !detailsOf(after[0].details).fromRole) return true;
    const held: unknown[] = [p.role, before && detailsOf(before.details).toRole, before && detailsOf(before.details).role];
    for (const r of after) {
      const d = detailsOf(r.details);
      held.push(d.fromRole, d.toRole, d.role);
    }
    return held.some((role) => approves(role, p.tenantId, organisationId));
  });
}

function detailsOf(details: string | null): Record<string, unknown> {
  try {
    const d = JSON.parse(details ?? '{}');
    return d && typeof d === 'object' ? d : {};
  } catch {
    return {};
  }
}

/**
 * The same question inside the transaction that sets the customer up, so an administrator who
 * finishes at that very moment wins. Everybody still waiting is held first (a write that changes
 * nothing): a first sign-in either committed already and is seen here, or waits for this one.
 */
export async function assertStillUnclaimed(tx: Tx, organisationId: string): Promise<void> {
  const ids = await organisationTenantIds(tx, organisationId);
  await tx.user.updateMany({
    where: { tenantId: { in: ids }, mustSetupCredentials: true },
    data: { mustSetupCredentials: true },
  });
  await tx.user.updateMany({
    where: { tenantId: { in: ids }, status: 'INVITED' },
    data: { status: 'INVITED' },
  });
  if (await claimedWithin(tx, organisationId, ids)) throw SupportAccessService.refusal();
}
