/**
 * "The latest Player release" is the newest player-v* release that CARRIES a
 * Player APK. player-v1.1.68 (2026-12-03) was published with no files; the
 * resolver took it anyway, so /apk/latest answered 503 and every update check
 * answered "up to date" until the files were attached.
 */
type Asset = { name: string; browser_download_url: string };
type Release = {
  tag_name: string;
  draft?: boolean;
  prerelease?: boolean;
  assets: Asset[];
};

const realFetch = global.fetch;
afterAll(() => {
  global.fetch = realFetch;
});

const apk = (tag: string, name: string): Asset => ({
  name,
  browser_download_url: `https://github.com/gschiemann/EDUCMS/releases/download/${tag}/${name}`,
});

/** A fresh module per case: the resolver caches the release list for 5 minutes. */
function loadResolver(releases: Release[]) {
  const response = {
    ok: true,
    status: 200,
    json: () => Promise.resolve(releases),
  };
  global.fetch = jest
    .fn()
    .mockResolvedValue(response) as unknown as typeof fetch;
  let mod: typeof import('./player-ota.controller') | undefined;
  jest.isolateModules(() => {
    mod =
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('./player-ota.controller') as typeof import('./player-ota.controller');
  });
  return mod!;
}

const v1129: Release = {
  tag_name: 'player-v1.1.29',
  assets: [apk('player-v1.1.29', 'edu-cms-player-v1.1.29.apk')],
};

describe('resolveLatestReleaseInfo — a release without a Player APK is not the latest', () => {
  beforeEach(() =>
    jest.spyOn(console, 'warn').mockImplementation(() => undefined),
  );
  afterEach(() => jest.restoreAllMocks());

  it('serves the newest release that has a Player APK when the newest has no files', async () => {
    const { resolveLatestReleaseInfo } = loadResolver([
      { tag_name: 'player-v1.1.68', assets: [] },
      v1129,
    ]);
    const info = await resolveLatestReleaseInfo();
    expect(info).toEqual({
      apkUrl: v1129.assets[0].browser_download_url,
      versionName: '1.1.29',
      derivedVersionCode: 10129,
    });
  });

  it('skips a release that carries only the Manager APK', async () => {
    const { resolveLatestReleaseInfo } = loadResolver([
      {
        tag_name: 'player-v1.1.68',
        assets: [apk('player-v1.1.68', 'venueos-manager-v1.1.68.apk')],
      },
      v1129,
    ]);
    await expect(resolveLatestReleaseInfo()).resolves.toMatchObject({
      versionName: '1.1.29',
      derivedVersionCode: 10129,
    });
  });

  it('serves the newest release once its Player APK is attached', async () => {
    const tag = 'player-v1.1.68';
    const { resolveLatestReleaseInfo } = loadResolver([
      {
        tag_name: tag,
        assets: [
          apk(tag, 'venueos-manager-v1.1.68.apk'),
          apk(tag, 'venueos-player-v1.1.68.apk'),
        ],
      },
      v1129,
    ]);
    await expect(resolveLatestReleaseInfo()).resolves.toEqual({
      apkUrl: `https://github.com/gschiemann/EDUCMS/releases/download/${tag}/venueos-player-v1.1.68.apk`,
      versionName: '1.1.68',
      derivedVersionCode: 10168,
    });
  });

  it('an ABI-aware caller also falls back past the empty release', async () => {
    const { resolveLatestReleaseInfo } = loadResolver([
      { tag_name: 'player-v1.1.68', assets: [] },
      v1129,
    ]);
    await expect(resolveLatestReleaseInfo('arm64-v8a')).resolves.toMatchObject({
      versionName: '1.1.29',
    });
  });

  it('answers null when no player release carries a Player APK', async () => {
    const { resolveLatestReleaseInfo } = loadResolver([
      { tag_name: 'player-v1.1.68', assets: [] },
      {
        tag_name: 'player-v1.1.29',
        assets: [apk('player-v1.1.29', 'notes.txt')],
      },
    ]);
    await expect(resolveLatestReleaseInfo()).resolves.toBeNull();
  });

  it('still ignores drafts and pre-releases', async () => {
    const { resolveLatestReleaseInfo } = loadResolver([
      {
        tag_name: 'player-v1.1.70',
        draft: true,
        assets: [apk('player-v1.1.70', 'venueos-player-v1.1.70.apk')],
      },
      {
        tag_name: 'player-v1.1.69',
        prerelease: true,
        assets: [apk('player-v1.1.69', 'venueos-player-v1.1.69.apk')],
      },
      v1129,
    ]);
    await expect(resolveLatestReleaseInfo()).resolves.toMatchObject({
      versionName: '1.1.29',
    });
  });
});

describe('releaseHasPlayerApk', () => {
  it('is true only for a non-Manager .apk', () => {
    const { releaseHasPlayerApk } = loadResolver([]);
    expect(releaseHasPlayerApk(undefined)).toBe(false);
    expect(releaseHasPlayerApk([])).toBe(false);
    expect(releaseHasPlayerApk([{ name: 'venueos-manager-v1.1.68.apk' }])).toBe(
      false,
    );
    expect(releaseHasPlayerApk([{ name: 'checksums.txt' }])).toBe(false);
    expect(releaseHasPlayerApk([{ name: 'venueos-player-v1.1.68.apk' }])).toBe(
      true,
    );
    expect(releaseHasPlayerApk([{ name: 'edu-cms-player-v1.1.29.APK' }])).toBe(
      true,
    );
  });
});
