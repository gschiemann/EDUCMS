/**
 * AN INVITATION NOBODY USED DOES NOT HOLD THE ADDRESS FOR GOOD (2026-12-25).
 *
 * `User.email` is unique across the platform and an invitation creates the person's row at once. A
 * person whose invitation ran out has never signed in, yet the row kept the address, and no other
 * organisation could invite them.
 *
 * When another ORGANISATION invites or adds such an address, the old row is retired where it is,
 * exactly as removing a person does, and the new organisation gets a row of its own. The old row is
 * never moved (ACC-09, `assertExistingUserIsReusable`): what was tied to it, its link first of all,
 * stays behind with it and stays dead.
 *
 * Every other address answers as it always did, "already exists":
 *   - a live or switched-off account, an invitation that has not run out or was accepted;
 *   - the first owner of a customer VenueOS is setting up;
 *   - a person in the same organisation: its own administrators decide there, by rank;
 *   - an address whose email domain another organisation has proven to be its own (SSO settings).
 */
import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@cms/database';
import { resolveRootTenantId } from '../emergency/tenant-hierarchy';
import { retireAccount } from '../users/retire-account';

interface HeldAddress {
  id: string;
  tenantId: string;
  email: string;
  role: string;
  status: string;
  deletedAt: Date | null;
  mustSetupCredentials: boolean;
}

/** Nobody accepted this account's invitation, and by now nobody can. */
async function invitationRanOut(client: Prisma.TransactionClient, held: HeldAddress): Promise<boolean> {
  const invite = await client.userInvite.findFirst({
    where: { tenantId: held.tenantId, userId: held.id },
    select: { acceptedAt: true, expiresAt: true },
  });
  return !!invite && !invite.acceptedAt && invite.expiresAt.getTime() < Date.now();
}

/** May `tenantId`'s organisation have the address this row holds? */
export async function isLapsedElsewhere(
  client: Prisma.TransactionClient,
  held: HeldAddress | null,
  tenantId: string,
): Promise<boolean> {
  if (!held || held.tenantId === tenantId) return false;
  if (held.status !== 'INVITED' || held.deletedAt || held.mustSetupCredentials) return false;
  if (!(await invitationRanOut(client, held))) return false;

  const organisation = await resolveRootTenantId(client.tenant, tenantId);
  if ((await resolveRootTenantId(client.tenant, held.tenantId)) === organisation) return false;

  const proven = await client.tenantSSOConfig.findFirst({
    where: {
      domainVerifiedAt: { not: null },
      allowedEmailDomain: { equals: held.email.split('@').pop(), mode: 'insensitive' },
    },
    select: { tenantId: true },
  });
  return !proven || (await resolveRootTenantId(client.tenant, proven.tenantId)) === organisation;
}

/**
 * Retire the row, on record in the organisation it belongs to. No person of that organisation did
 * it, so the record has no actor, and it does not say who asked for the address.
 */
export async function retireLapsedInvitation(tx: Prisma.TransactionClient, held: HeldAddress): Promise<void> {
  // The write comes first because it holds the row: "Send again" in the old organisation now waits
  // for this transaction, or this one waited for it. So the invitation is read once more after it.
  const retired = await retireAccount(tx, held, { status: 'INVITED', deletedAt: null, mustSetupCredentials: false });
  if (!retired || !(await invitationRanOut(tx, held))) {
    throw new ConflictException('A user with that email already exists.');
  }
  await tx.auditLog.create({
    data: {
      tenantId: held.tenantId,
      userId: null,
      action: 'USER_DELETED',
      targetType: 'user',
      targetId: held.id,
      details: JSON.stringify({ email: held.email, role: held.role, reason: 'invitation_expired' }),
    },
  });
}
