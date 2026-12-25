/**
 * A signed-in person who types something wrong is refused with 403 or 400,
 * never 401: the dashboard takes a 401 for the end of the session and signs
 * the person out (`apps/web/src/lib/api-client.ts`).
 *
 * This reads every controller. On a route behind JwtAuthGuard a 401 may only
 * say that there is no usable session: the codes below.
 */
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

const SRC = join(__dirname, '..');

/** No session, no such person, or a caller that is not a person. */
const NO_SESSION = /_(AUTH_REQUIRED|USER_NOT_FOUND|NO_BEARER_TOKEN|NOT_APPLICABLE)$/;

function controllers(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return controllers(path);
    return name.endsWith('.controller.ts') ? [path] : [];
  });
}

/** Every 401 thrown on a route behind JwtAuthGuard, by its code or by the helper that makes it. */
function signedIn401s(source: string): Array<{ route: string; code: string }> {
  const routes = [...source.matchAll(/^ {2}@(Get|Post|Put|Patch|Delete)\(([^)]*)\)/gm)];
  const classStart = source.search(/^export class /m);
  const guardsClass = /@UseGuards\([^)]*JwtAuthGuard/.test(
    source.slice(source.lastIndexOf('@Controller', classStart), classStart),
  );
  const helpers = [...source.matchAll(/^function (\w+)\([^)]*\): UnauthorizedException/gm)].map((m) => m[1]);
  return routes.flatMap((route, i) => {
    const text = source.slice(route.index, routes[i + 1]?.index);
    const signature = text.slice(0, text.search(/^ {2}(async )?\w+\(/m));
    if (!guardsClass && !signature.includes('JwtAuthGuard')) return [];
    const codes = [...text.matchAll(/throw new UnauthorizedException\(([\s\S]*?)\);/g)].map(
      (thrown) => /code: '([A-Z_]+)'/.exec(thrown[1])?.[1] ?? '(no code)',
    );
    const helped = helpers.filter((name) => text.includes(`throw ${name}(`)).map((name) => `${name}()`);
    return [...codes, ...helped].map((code) => ({ route: `${route[1]} ${route[2]}`, code }));
  });
}

describe('a wrong entry never signs a person out', () => {
  const found = controllers(SRC).flatMap((path) =>
    signedIn401s(readFileSync(path, 'utf8')).map((hit) => ({ file: relative(SRC, path), ...hit })),
  );

  it('finds the 401s that say there is no session', () => {
    expect(found.map((hit) => hit.code)).toEqual(
      expect.arrayContaining(['MFA_AUTH_REQUIRED', 'AUTH_USER_NOT_FOUND', 'PASSKEY_USER_NOT_FOUND']),
    );
  });

  it('finds no other 401 behind the sign-in', () => {
    expect(found.filter((hit) => !NO_SESSION.test(hit.code))).toEqual([]);
  });
});
