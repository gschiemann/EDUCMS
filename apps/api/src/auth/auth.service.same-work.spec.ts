/**
 * A refused password takes the same work whatever the account is: no account, a switched-off one,
 * one that signs in another way (SSO, no password of its own), and a plain wrong password. Counted
 * in argon2 verifications against a real hash, not in milliseconds.
 */
import * as argon2 from 'argon2';
import { AuthService } from './auth.service';
import { cryptoPlatformConfig } from './crypto.config';
import { SSO_PROVISIONED_NO_PASSWORD_HASH } from './sso-provisioned-account';

jest.mock('argon2', () => {
  const real = jest.requireActual('argon2');
  return { ...real, verify: jest.fn(real.verify) };
});
const verify = argon2.verify as unknown as jest.Mock;
jest.setTimeout(30_000);

describe('AuthService.validateUser: the same work for every refusal', () => {
  const account = (over: object) => ({
    id: 'u1', email: 'a@b.test', status: 'ACTIVE', deletedAt: null, tenant: { archivedAt: null }, _count: { passkeys: 0 }, ...over,
  });
  const asked = async (found: object | null) => {
    const auth = new AuthService({ client: { user: { findUnique: async () => found } } } as any, {} as any);
    verify.mockClear();
    const answer = await auth.validateUser('a@b.test', 'a-password');
    return { answer, hashes: verify.mock.calls.map(([hash]) => String(hash).split('$').slice(0, 4).join('$')) };
  };

  it.each([
    ['no such account', null],
    ['switched off', { status: 'DISABLED', passwordHash: 'x' }],
    ['made by a roster sync', { passwordHash: SSO_PROVISIONED_NO_PASSWORD_HASH }],
    ['made by single sign-on', { passwordHash: 'sso:k3j2:1790000000000' }],
    ['with an empty password', { passwordHash: '' }],
  ])('%s', async (_, over) => {
    const wrong = await asked(account({ passwordHash: await argon2.hash('another-password', cryptoPlatformConfig) }));
    expect(wrong).toEqual({ answer: null, hashes: [expect.stringMatching(/^\$argon2id\$/)] });
    expect(await asked(over && account(over))).toEqual(wrong);
  });
});
