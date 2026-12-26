/**
 * The address a screen asks for its live menu and its social posts.
 *
 * Next.js replaces the exact expression `process.env.NEXT_PUBLIC_API_URL` at
 * build time and nothing else. A unit test cannot see that replacement (here
 * `process.env` is a real object, so any spelling works), which is how a cast
 * read passed every URL test and still sent every real screen to the web
 * address. So the spelling itself is pinned.
 */
import * as fs from 'fs';
import * as path from 'path';

const FILES = ['../menu/device-menu.ts', '../social/device-social.ts'];

describe.each(FILES)('%s', (file) => {
  const source = fs.readFileSync(path.resolve(__dirname, file), 'utf8');

  it('reads the API address with the literal the build replaces', () => {
    expect(source).toMatch(/=\s*process\.env\.NEXT_PUBLIC_API_URL\b/);
  });

  it('has no read of the environment that would survive into the bundle', () => {
    expect(source).not.toMatch(/process\s+as\s+/);
    expect(source).not.toMatch(/process\s*\?\./);
    expect(source).not.toMatch(/env\s*\?\./);
    expect(source).not.toMatch(/env\s*\[/);
  });
});
