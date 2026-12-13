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

describe('safeReturnTo refuses dot segments', () => {
  it('rejects /../ and /./ in any spelling, so a path cannot climb out of the school', () => {
    for (const bad of [
      '/lincoln/../other/playlists', '/lincoln/./playlists', '/lincoln/..', '/lincoln/.',
      '/lincoln/%2e%2e/other', '/lincoln/%2E%2E/other', '/lincoln/.%2e/other', '/lincoln/%2e./other',
      '/lincoln/%2e/playlists', '/lincoln/playlists/..?x=1', '/lincoln/playlists/.#h',
      '/lincoln/%252e%252e/other', '/lincoln/..%2fother', '/lincoln/%2e%2e%2fother',
    ]) {
      expect(safeReturnTo(bad, 'lincoln')).toBeNull();
    }
  });

  it('still allows dots that are not whole segments', () => {
    expect(safeReturnTo('/lincoln/playlists/p.1?addScreens=1', 'lincoln')).toBe('/lincoln/playlists/p.1?addScreens=1');
    expect(safeReturnTo('/lincoln/files/...hidden', 'lincoln')).toBe('/lincoln/files/...hidden');
  });
});
