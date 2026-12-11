import { addScreensReturnPath, pairThenReturnHref, safeReturnTo } from '../pair-return';

describe('pair, then come back', () => {
  it('builds the Screens link with the pair dialog open and the way back', () => {
    const href = pairThenReturnHref('lincoln', '/lincoln/playlists/p1?addScreens=1');
    const url = new URL(href, 'https://app.example');
    expect(url.pathname).toBe('/lincoln/screens');
    expect(url.searchParams.get('pair')).toBe('1');
    expect(url.searchParams.get('returnTo')).toBe('/lincoln/playlists/p1?addScreens=1');
    expect(addScreensReturnPath('/lincoln/playlists/p1')).toBe('/lincoln/playlists/p1?addScreens=1');
  });

  it('only goes back inside the same location, never to another site', () => {
    expect(safeReturnTo('/lincoln/playlists/p1?addScreens=1', 'lincoln')).toBe('/lincoln/playlists/p1?addScreens=1');
    for (const bad of [
      null, '', 'https://evil.example/lincoln/', '//evil.example/lincoln/', '/\\evil.example', 'javascript:alert(1)',
      '/other-school/playlists/p1', '/lincoln', '/lincoln/ x', `/lincoln/${'a'.repeat(600)}`,
    ]) {
      expect(safeReturnTo(bad, 'lincoln')).toBeNull();
    }
    expect(safeReturnTo('/lincoln/x', '')).toBeNull();
  });
});
