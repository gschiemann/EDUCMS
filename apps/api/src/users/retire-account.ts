/**
 * REMOVING A PERSON. The one write that does it, wherever it is decided.
 *
 * The row stays: the audit trail and the alert history point at it, and "who did this" must still
 * have an answer years later. The sign-in email is replaced, so the address is free to be invited
 * again, and `deletedAt` takes the account out of every list and every sign-in.
 */
import type { Prisma } from '@cms/database';
import { expireResetLinks } from '../auth/password-reset-links';

/**
 * Call it in the transaction that also writes the audit row. False = no such account any more, or it
 * no longer meets `still`; then the caller refuses, and its transaction leaves nothing behind.
 */
export async function retireAccount(
  tx: Prisma.TransactionClient,
  account: { id: string; tenantId: string },
  still: Prisma.UserWhereInput = {},
): Promise<boolean> {
  await expireResetLinks(tx, account.id);
  const written = await tx.user.updateMany({
    where: { ...still, id: account.id, tenantId: account.tenantId },
    data: { deletedAt: new Date(), email: `deleted+${account.id}@deleted.local` },
  });
  return written.count === 1;
}
