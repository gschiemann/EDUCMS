/**
 * One copy per user action (owner-reported bug, 2026-12-12: "retrying a
 * failed copy creates duplicate templates").
 *
 * The client sends an `idempotencyKey` it minted for ONE user action ("Save
 * as copy", "Duplicate") and re-sends it on every retry of that action — its
 * own automatic network retry included. The copy's primary key is DERIVED
 * from (tenant, user, operation, key), so the database is the idempotency
 * store: no new column, no cache to expire, and it holds across replicas and
 * restarts.
 *
 *   - a repeated key finds the row by that id (tenant-scoped) and returns it;
 *   - two requests racing on one key collide on the primary key: the loser's
 *     insert fails with P2002 and it returns the winner's row;
 *   - a copy that was since deleted is simply made again under the same id.
 *
 * Failure direction: a request with NO key behaves exactly as before (a
 * random id, a new template every time). A malformed key is refused with 400
 * rather than silently ignored — a client that thinks it is protected and is
 * not is the bug this file exists to end.
 */
import { createHash } from 'crypto';
import { HttpException, HttpStatus } from '@nestjs/common';

/** 16–128 url-safe characters: a UUID, or anything of similar entropy. */
const KEY_SHAPE = /^[A-Za-z0-9_-]{16,128}$/;

export type CopyOperation = 'create' | `duplicate:${string}` | `restore-copy:${string}`;

/**
 * The id a copy made under this key always gets, or `null` when the request
 * carries no key. Shaped like a UUID (v5 nibble, RFC variant) because
 * `Template.id` is one everywhere else.
 */
export function idempotentTemplateId(scope: {
  tenantId: string;
  userId: string;
  operation: CopyOperation;
  key: unknown;
}): string | null {
  if (scope.key === undefined || scope.key === null || scope.key === '')
    return null;
  if (typeof scope.key !== 'string' || !KEY_SHAPE.test(scope.key)) {
    throw new HttpException(
      {
        code: 'TEMPLATE_IDEMPOTENCY_KEY_INVALID',
        message:
          'idempotencyKey must be 16-128 characters of letters, digits, "-" or "_".',
      },
      HttpStatus.BAD_REQUEST,
    );
  }
  const h = createHash('sha256')
    .update(
      JSON.stringify([
        'template-copy',
        scope.tenantId,
        scope.userId,
        scope.operation,
        scope.key,
      ]),
    )
    .digest('hex');
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Prisma's unique-constraint failure: the other request with this key won. */
export function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === 'P2002';
}
