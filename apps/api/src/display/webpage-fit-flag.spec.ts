import { webpageFitFlagFor } from './webpage-fit-flag';

const A = '7d0c4a3e-1b2f-4c5d-8e9f-0a1b2c3d4e5f';
const B = '11111111-2222-4333-8444-555555555555';

describe('webpageFitFlagFor (PLAYER_WEBPAGE_FIT, lead-only kill switch)', () => {
  it('unset: no key for anyone — the APK fits by itself', () => {
    expect(webpageFitFlagFor(A, {})).toBeNull();
    expect(webpageFitFlagFor(A, { PLAYER_WEBPAGE_FIT: '  ' })).toBeNull();
  });

  it.each(['off', 'OFF', '0', 'false', 'no', '-all', '-ALL'])(
    '%s switches the whole fleet off',
    (v) => {
      expect(webpageFitFlagFor(A, { PLAYER_WEBPAGE_FIT: v })).toBe(false);
      expect(webpageFitFlagFor(B, { PLAYER_WEBPAGE_FIT: v })).toBe(false);
    },
  );

  it('-<uuid> switches exactly that screen off (case-insensitive)', () => {
    const env = { PLAYER_WEBPAGE_FIT: ` -${A.toUpperCase()} ` };
    expect(webpageFitFlagFor(A, env)).toBe(false);
    expect(webpageFitFlagFor(B, env)).toBeNull();
  });

  it('a positive token or a typo changes nothing — the key can only remove', () => {
    expect(
      webpageFitFlagFor(A, { PLAYER_WEBPAGE_FIT: `all,${A},of,-nope` }),
    ).toBeNull();
  });
});
