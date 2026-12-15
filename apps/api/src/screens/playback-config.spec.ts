import { bannerRestoreDisabled, playlistFallbackDisabled, resolveLoopMode, resolvePlaybackConfig, webDisplayFormsDisabled } from './playback-config';

describe('resolveLoopMode', () => {
  it('pins only named screens to the same-file native backend without changing default enrollment', () => {
    const env = { PLAYER_LOOP_NATIVE: ' front , back ', PLAYER_LOOP_CONTINUOUS: 'all', PLAYER_LOOP_TWODECK: 'all' };
    expect(resolvePlaybackConfig('front', env)).toEqual({ loopMode: 'native', mediaFit: 'fill' });
    expect(resolvePlaybackConfig('back', env)).toEqual({ loopMode: 'native', mediaFit: 'fill' });
    expect(resolvePlaybackConfig('other', env)).toEqual({ loopMode: 'continuous', mediaFit: 'fill' });
    expect(resolvePlaybackConfig('newly-paired', env)).toEqual({ loopMode: 'continuous', mediaFit: 'fill' });
    for (const value of [undefined, '', ' ', 'all', 'fro', 'front-other']) {
      expect(resolveLoopMode('front', { PLAYER_LOOP_NATIVE: value })).toBe('continuous');
    }
    expect(resolveLoopMode('front', {})).toBe('continuous');
  });
  it('a diagnostic list restricts continuous and otherwise uses legacy selection', () => {
    const env = {
      PLAYER_LOOP_CONTINUOUS: ' canary ',
      PLAYER_LOOP_TWODECK: 'all',
    };
    expect(resolveLoopMode('canary', env)).toBe('continuous');
    expect(resolveLoopMode('other', env)).toBe('twodeck');
  });
  const S = '45d5eccc-a64c-4855-93ef-a79dbed2cd34';
  it('defaults to continuous for existing screens and screens added in the future', () => {
    const newlyPaired = '8e76b237-2b31-421f-b6d8-2a6b0eb46c44';
    for (const screen of [S, newlyPaired]) {
      expect(resolvePlaybackConfig(screen, {})).toEqual({
        loopMode: 'continuous',
        mediaFit: 'fill',
      });
      expect(resolveLoopMode(screen, { PLAYER_LOOP_CONTINUOUS: '  ' })).toBe(
        'continuous',
      );
    }
  });
  it('all enables continuous fleet-wide and supersedes legacy two-deck settings', () => {
    for (const continuous of ['all', ' ALL ']) {
      expect(resolveLoopMode(S, { PLAYER_LOOP_CONTINUOUS: continuous })).toBe(
        'continuous',
      );
      expect(
        resolveLoopMode('new-screen', {
          PLAYER_LOOP_CONTINUOUS: continuous,
          PLAYER_LOOP_TWODECK: 'all',
        }),
      ).toBe('continuous');
    }
    expect(resolveLoopMode(S, { PLAYER_LOOP_TWODECK: 'all' })).toBe(
      'continuous',
    );
  });
  it('does not enable a player backend without a screen identity', () => {
    for (const screen of [undefined, null, '', '  ']) {
      expect(resolveLoopMode(screen, {})).toBe('native');
      expect(
        resolveLoopMode(screen, {
          PLAYER_LOOP_CONTINUOUS: 'all',
          PLAYER_LOOP_TWODECK: 'all',
        }),
      ).toBe('native');
    }
  });
  it('explicit continuous rollback restores native when no legacy backend is enabled', () => {
    for (const off of ['off', '0', 'false', 'no', 'OFF', ' off ']) {
      expect(resolveLoopMode(S, { PLAYER_LOOP_CONTINUOUS: off })).toBe(
        'native',
      );
    }
  });
  it('legacy two-deck stays disabled unless explicitly requested during rollback', () => {
    expect(
      resolveLoopMode(S, {
        PLAYER_LOOP_CONTINUOUS: 'off',
        PLAYER_LOOP_TWODECK: '',
      }),
    ).toBe('native');
    for (const off of ['off', '0', 'false', 'no', 'OFF', ' off ']) {
      expect(
        resolveLoopMode(S, {
          PLAYER_LOOP_CONTINUOUS: 'off',
          PLAYER_LOOP_TWODECK: off,
        }),
      ).toBe('native');
    }
  });
  it('all switches every screen on', () => {
    expect(
      resolveLoopMode(S, {
        PLAYER_LOOP_CONTINUOUS: 'off',
        PLAYER_LOOP_TWODECK: 'all',
      }),
    ).toBe('twodeck');
    expect(
      resolveLoopMode('any-other-screen', {
        PLAYER_LOOP_CONTINUOUS: 'off',
        PLAYER_LOOP_TWODECK: ' ALL ',
      }),
    ).toBe('twodeck');
  });
  it('a list switches on exactly the screens named', () => {
    const env = {
      PLAYER_LOOP_CONTINUOUS: 'off',
      PLAYER_LOOP_TWODECK: ` other , ${S},x `,
    };
    expect(resolveLoopMode(S, env)).toBe('twodeck');
    expect(resolveLoopMode('not-listed', env)).toBe('native');
    expect(resolveLoopMode(null, env)).toBe('native');
  });
  it('a typo fails toward the current behaviour, never toward the new one', () => {
    expect(resolveLoopMode(S, { PLAYER_LOOP_CONTINUOUS: 'al' })).toBe('native');
    expect(
      resolveLoopMode(S, {
        PLAYER_LOOP_CONTINUOUS: 'off',
        PLAYER_LOOP_TWODECK: 'tru',
      }),
    ).toBe('native');
    expect(
      resolveLoopMode(S, {
        PLAYER_LOOP_CONTINUOUS: 'off',
        PLAYER_LOOP_TWODECK: 'on',
      }),
    ).toBe('native');
  });
  it('resolvePlaybackConfig wraps it', () => {
    expect(
      resolvePlaybackConfig(S, {
        PLAYER_LOOP_CONTINUOUS: 'off',
        PLAYER_LOOP_TWODECK: 'all',
      }),
    ).toEqual({ loopMode: 'twodeck', mediaFit: 'fill' });
  });
  it('keeps full-screen fit explicit after removing temporary enrollment', () => {
    expect(resolvePlaybackConfig(S, {})).toEqual({ loopMode: 'continuous', mediaFit: 'fill' });
    expect(resolvePlaybackConfig('another-screen', { PLAYER_FULLSCREEN_FILL_SCREEN_IDS: '' }).mediaFit).toBe('fill');
  });
});

describe('PLAYLIST_FALLBACK_DISABLED — the playlist-fallback kill switch (2026-11-14, player rule 20)', () => {
  it('unset: the key is ABSENT, so the hashed manifest — and every screen’s ETag — is unchanged', () => {
    expect(resolvePlaybackConfig('s1', {})).not.toHaveProperty('playlistFallback');
    expect(JSON.stringify(resolvePlaybackConfig('s1', {}))).toBe('{"loopMode":"continuous","mediaFit":"fill"}');
    expect(playlistFallbackDisabled({})).toBe(false);
  });

  it('1 / true / yes (any case, trimmed) turn it off for every screen', () => {
    for (const v of ['1', 'true', 'TRUE', 'yes', ' Yes ']) {
      expect(playlistFallbackDisabled({ PLAYLIST_FALLBACK_DISABLED: v })).toBe(true);
      expect(resolvePlaybackConfig('s1', { PLAYLIST_FALLBACK_DISABLED: v })).toEqual({ loopMode: 'continuous', mediaFit: 'fill', playlistFallback: 'off' });
    }
  });

  it('anything else — a typo, 0, false, empty — leaves the fallback on (subtractive: only a clear yes takes it away)', () => {
    for (const v of ['', '0', 'false', 'no', 'off', 'disabled', 'tru']) {
      expect(playlistFallbackDisabled({ PLAYLIST_FALLBACK_DISABLED: v })).toBe(false);
      expect(resolvePlaybackConfig('s1', { PLAYLIST_FALLBACK_DISABLED: v })).not.toHaveProperty('playlistFallback');
    }
  });
});

describe('EMERGENCY_BANNER_RESTORE_DISABLED — the takeover → banner transition kill switch (2026-11-23)', () => {
  it('unset: nothing is added, so no screen\'s manifest hash moves', () => {
    expect(bannerRestoreDisabled({})).toBe(false);
    expect(resolvePlaybackConfig('s1', {})).not.toHaveProperty('bannerRestore');
  });
  it('1 / true / yes (any case, trimmed) turns it off in the manifest', () => {
    for (const v of ['1', 'true', 'TRUE', ' yes ', 'Yes']) {
      expect(bannerRestoreDisabled({ EMERGENCY_BANNER_RESTORE_DISABLED: v })).toBe(true);
      expect(resolvePlaybackConfig('s1', { EMERGENCY_BANNER_RESTORE_DISABLED: v })).toEqual({ loopMode: 'continuous', mediaFit: 'fill', bannerRestore: 'off' });
    }
  });
  it('anything else, including a typo, leaves it on (subtractive)', () => {
    for (const v of ['', '0', 'false', 'off', 'no', 'ture']) {
      expect(bannerRestoreDisabled({ EMERGENCY_BANNER_RESTORE_DISABLED: v })).toBe(false);
      expect(resolvePlaybackConfig('s1', { EMERGENCY_BANNER_RESTORE_DISABLED: v })).not.toHaveProperty('bannerRestore');
    }
  });
  it('is independent of the playlist-fallback switch', () => {
    expect(resolvePlaybackConfig('s1', { EMERGENCY_BANNER_RESTORE_DISABLED: '1', PLAYLIST_FALLBACK_DISABLED: '1' }))
      .toEqual({ loopMode: 'continuous', mediaFit: 'fill', playlistFallback: 'off', bannerRestore: 'off' });
  });
});

describe('WEB_DISPLAY_FORMS_DISABLED — the Google display-forms kill switch (2026-12-15)', () => {
  it('unset → absent from the manifest (no screen\'s ETag moves) and the feature is on', () => {
    expect(webDisplayFormsDisabled({})).toBe(false);
    expect(resolvePlaybackConfig('s1', {})).not.toHaveProperty('webDisplayForms');
  });
  it.each(['1', 'true', 'TRUE', 'yes', ' Yes '])('%p → webDisplayForms: off', (v) => {
    expect(webDisplayFormsDisabled({ WEB_DISPLAY_FORMS_DISABLED: v })).toBe(true);
    expect(resolvePlaybackConfig('s1', { WEB_DISPLAY_FORMS_DISABLED: v })).toEqual({ loopMode: 'continuous', mediaFit: 'fill', webDisplayForms: 'off' });
  });
  it.each(['', '0', 'false', 'no', 'off', 'disabled'])('%p leaves it on', (v) => {
    expect(webDisplayFormsDisabled({ WEB_DISPLAY_FORMS_DISABLED: v })).toBe(false);
    expect(resolvePlaybackConfig('s1', { WEB_DISPLAY_FORMS_DISABLED: v })).not.toHaveProperty('webDisplayForms');
  });
  it('is independent of the other switches', () => {
    expect(resolvePlaybackConfig('s1', { WEB_DISPLAY_FORMS_DISABLED: '1', PLAYLIST_FALLBACK_DISABLED: '1', EMERGENCY_BANNER_RESTORE_DISABLED: '1' }))
      .toEqual({ loopMode: 'continuous', mediaFit: 'fill', playlistFallback: 'off', bannerRestore: 'off', webDisplayForms: 'off' });
  });
});
