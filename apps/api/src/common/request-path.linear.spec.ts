import { isBillingGateExemptPath } from '../billing/trial-policy';
import { isSuspensionExemptPath } from '../customers/customer-console.policy';
import { isSupportAccessExemptPath } from '../support-access/support-access.policy';
import { decideScopedRoute, normalizePath } from '../user-scope/user-scope.policy';
import { expectLinear, repeatTo } from '../../test/linear-time';

describe('what every request asks about its path', () => {
  it.each([
    ['billing', isBillingGateExemptPath],
    ['suspension', isSuspensionExemptPath],
    ['support access', isSupportAccessExemptPath],
    ['screen scope', (path: string) => decideScopedRoute('GET', path)],
  ])('%s: takes time in proportion to the path', (_what, ask) => expectLinear((size) => `/api/v1/${repeatTo('/', size)}x`, ask));

  it.each([isBillingGateExemptPath, isSuspensionExemptPath, isSupportAccessExemptPath])('does not mind slashes at the end: %p', (exempt) => {
    expect(['/api/v1/users/me', '/api/v1/users/me///?a=/', '/api/v1/auth//', '/api/v1/playlists/', '/', ''].map(exempt)).toEqual([true, true, true, false, false, false]);
  });

  it('writes a path without its query and the slashes at its end', () => {
    expect(['/a/b//?c=/', '/a#/b/', '//', '', '/a//b'].map(normalizePath)).toEqual(['/a/b', '/a', '/', '/', '/a//b']);
  });
});
