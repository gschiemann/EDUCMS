/**
 * One start page. The page walk (touchPageHistory.ts) and the renderer in
 * page.tsx both decide which page a touch board opens on. They used to
 * disagree when no page was marked default and the manifest listed pages out
 * of sort order: the walk said "lowest sortOrder", the renderer said "the
 * first in the array". Back could then land on a page the renderer did not
 * think of as the start page. Both now call startPage().
 */
import * as fs from 'fs';
import * as path from 'path';
import { startPage, startPageId } from '../touchPageHistory';

describe('startPage', () => {
  it('returns the page object startPageId names', () => {
    const marked = [{ id: 'b', sortOrder: 2 }, { id: 'a', sortOrder: 1, isDefault: true }];
    expect(startPage(marked)).toBe(marked[1]);
    const unmarked = [{ id: 'z', sortOrder: 5 }, { id: 'y', sortOrder: 1 }, { id: 'x', sortOrder: 1 }];
    expect(startPage(unmarked)).toBe(unmarked[1]);
    expect(startPageId(unmarked)).toBe('y');
    expect(startPage([])).toBeNull();
    expect(startPage(undefined)).toBeNull();
  });
});

describe('the renderer uses the same function', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'page.tsx'), 'utf8');
  it('page.tsx picks the default scene with startPage(tplScenes)', () => {
    expect(src).toContain('const defaultScene = startPage(tplScenes);');
  });
  it('and nowhere picks a start page by array order on its own', () => {
    expect(src).not.toMatch(/tplScenes\.find\(\(?s\)? => s\.isDefault\)/);
  });
});
