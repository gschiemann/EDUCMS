/**
 * REMOVING A PERSON. The one write that does it, wherever it is decided.
 *
 * The row and the NAME stay: the audit trail and the alert history point at them, and "who did this"
 * must still have an answer years later. Everything the person could sign in with goes, and so does
 * the phone number. The sign-in email is replaced, so the address is free to be invited again, and
 * `deletedAt` takes the account out of every list and every sign-in.
 */
import { Prisma } from '@cms/database';
import { expireResetLinks } from '../auth/password-reset-links';

/** Not a hash, so no password matches it and no reset link replaces it (`isSsoProvisionedNoPassword`). */
const NO_PASSWORD = 'removed-no-password';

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
    where: { ...still, id: account.id, tenantId: account.tenantId, deletedAt: null },
    data: {
      deletedAt: new Date(),
      email: `deleted+${account.id}@deleted.local`,
      phone: null,
      passwordHash: NO_PASSWORD,
      mfaTotpSecret: null,
      mfaTotpVerifiedAt: null,
      mfaBackupCodes: Prisma.DbNull,
    },
  });
  if (written.count !== 1) return false;
  await tx.passkey.deleteMany({ where: { userId: account.id } });
  return true;
}
