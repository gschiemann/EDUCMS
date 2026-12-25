/**
 * HOW MANY INVITATIONS MAY GO OUT (2026-12-25).
 *
 * An invitation is a mail in somebody's inbox, and it leaves through the same sender as password
 * resets, sign-in codes and alert mails. Two limits keep invitations in proportion:
 *
 *   - one ADDRESS gets at most three in an hour, whoever sends them: the first mail and "Send
 *     again" twice;
 *   - one ORGANISATION, all its locations together, sends at most `INVITES_PER_ORG_PER_DAY` in a
 *     day. The default leaves room for a district's onboarding day; the variable raises it.
 *
 * Both are read BEFORE a new link is issued, so a refused "Send again" changes nothing: the link the
 * person already has keeps working. An invitation whose mail could not be sent counts too: its link
 * is on the administrator's screen to pass on, and a provider that is refusing mail is not to be
 * asked again and again.
 *
 * Failure direction: the counts come from the database the invitation is written to. When it cannot
 * answer, no invitation can be written either.
 */
import { HttpException, HttpStatus } from '@nestjs/common';
import type { Prisma } from '@cms/database';
import { collectOrganisationTenantIds } from '../emergency/tenant-hierarchy';

export const INVITES_PER_ADDRESS_PER_HOUR = 3;
export const INVITE_ADDRESS_LIMIT = 'INVITE_ADDRESS_LIMIT';
export const INVITE_ORG_DAILY_LIMIT = 'INVITE_ORG_DAILY_LIMIT';

const INVITES_PER_ORG_PER_DAY_DEFAULT = 500;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** A value that is not a whole number above 0 is ignored: a typo never stops invitations. */
export function invitesPerOrgPerDay(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.INVITES_PER_ORG_PER_DAY);
  return Number.isInteger(n) && n > 0 ? n : INVITES_PER_ORG_PER_DAY_DEFAULT;
}

function addressLimit(): HttpException {
  return new HttpException(
    {
      code: INVITE_ADDRESS_LIMIT,
      message:
        `This address was sent ${INVITES_PER_ADDRESS_PER_HOUR} invitations in the last hour. ` +
        'Ask them to use the newest one, or try again in an hour.',
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

/**
 * Throws 429 when this invitation would be one too many, for the address or for the organisation.
 * Call it once the caller is known to be allowed to invite this person, and before the link is made.
 */
export async function assertInviteWithinLimits(
  client: Prisma.TransactionClient,
  invite: { tenantId: string; email: string },
  now: number = Date.now(),
): Promise<void> {
  // By address, not by account: a person who is removed and invited again is still one inbox.
  const toAddress = await client.emailLog.count({
    where: { toEmail: invite.email, kind: 'INVITE', createdAt: { gt: new Date(now - HOUR_MS) } },
  });
  if (toAddress >= INVITES_PER_ADDRESS_PER_HOUR) throw addressLimit();

  const organisation = await collectOrganisationTenantIds(client.tenant, invite.tenantId);
  const fromOrganisation = await client.auditLog.count({
    where: { tenantId: { in: organisation }, action: 'USER_INVITED', createdAt: { gt: new Date(now - DAY_MS) } },
  });
  if (fromOrganisation >= invitesPerOrgPerDay()) {
    throw new HttpException(
      {
        code: INVITE_ORG_DAILY_LIMIT,
        message:
          'This organization has sent as many invitations as it can in one day. ' +
          'Try again tomorrow, or contact VenueOS support.',
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

/**
 * The address limit once more, for requests that arrive together. A mail is logged only after its
 * invitation is written, so the count above cannot see one that is being written right now. Call it
 * inside the transaction, once the person's row has been written and is therefore held: the next
 * request for the same person waits for this one, and then counts it.
 */
export async function assertPersonWithinInviteLimit(
  tx: Prisma.TransactionClient,
  person: { tenantId: string; userId: string },
  now: number = Date.now(),
): Promise<void> {
  const issued = await tx.auditLog.count({
    where: {
      tenantId: person.tenantId, action: 'USER_INVITED', targetId: person.userId,
      createdAt: { gt: new Date(now - HOUR_MS) },
    },
  });
  if (issued >= INVITES_PER_ADDRESS_PER_HOUR) throw addressLimit();
}
