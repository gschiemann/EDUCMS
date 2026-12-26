import { readFileSync } from 'fs';
import { join } from 'path';
import { loneAppendBoard } from '../appendBoard';

const board = (id: string, mode: string | null = 'append') => ({ id, template: { id: `tpl-${id}` }, schedule: { mode } });
const media = (id: string, mode: string | null = 'append') => ({ id, items: [{ url: `/${id}.jpg` }], schedule: { mode } });

describe('a board published "combined" that is alone in its window', () => {
  it('takes the screen when nothing else is open', () => {
    const brunch = board('brunch');
    expect(loneAppendBoard([brunch], false, 0)).toBe(brunch);
  });

  it('stays out while a replace playlist holds the screen, as before', () => {
    expect(loneAppendBoard([media('lunch', 'replace'), board('brunch')], true, 0)).toBeNull();
  });

  it('stays out while combined media has something to play, as before', () => {
    expect(loneAppendBoard([media('photos'), board('brunch')], false, 1)).toBeNull();
  });

  it('takes the screen when the only combined media playlist is empty', () => {
    const brunch = board('brunch');
    expect(loneAppendBoard([{ id: 'empty', items: [], schedule: { mode: 'append' } }, brunch], false, 0)).toBe(brunch);
  });

  it('keeps the server order between two such boards', () => {
    const first = board('first');
    expect(loneAppendBoard([first, board('second')], false, 0)).toBe(first);
  });

  it('never picks a replace board or a media playlist: those have their own rule', () => {
    expect(loneAppendBoard([board('lunch', 'replace'), media('photos')], false, 0)).toBeNull();
    expect(loneAppendBoard([board('legacy', null)], false, 0)).toBeNull();
    expect(loneAppendBoard([], false, 0)).toBeNull();
  });
});

describe('the player page uses the rule where it picks what to show', () => {
  const page = readFileSync(join(__dirname, '..', 'page.tsx'), 'utf8');

  it('asks for the lone board from the open playlists, and never for an emergency manifest', () => {
    expect(page).toMatch(
      /const loneBoard = emergencyManifest\s*\?\s*null\s*:\s*loneAppendBoard\(open, !!winner, combinedItemsFromSources\(appends\)\.length\);/,
    );
  });

  it('the lone board is what takes the screen when no replace board does', () => {
    expect(page).toMatch(/templateWinner = winner\?\.template \? winner : loneBoard;/);
  });
});
