/**
 * RESET LINKS ALREADY IN A MAILBOX STOP WORKING (2026-12-25) once the account's sign-in address or
 * password changes, and when the person is removed. A link is good for an hour and does not know
 * which address it went to.
 *
 * They are retired by EXPIRY, never through `usedAt`: a used link means "this person completed a
 * reset", and `lastPasswordResetAt` (mfa-email-code.ts) then holds back emailed sign-in codes for a
 * week.
 *
 * Call it in the transaction that makes the change, before the write to the account (completing a
 * reset takes its rows in that order too).
 */
import type { Prisma } from '@cms/database';

export async function expireResetLinks(
  tx: Pick<Prisma.TransactionClient, 'passwordResetToken'>,
  userId: string,
): Promise<void> {
  await tx.passwordResetToken.updateMany({
    where: { userId, usedAt: null },
    // Long past rather than "now": a completion that waits for this transaction has already read its clock.
    data: { expiresAt: new Date(0) },
  });
}
