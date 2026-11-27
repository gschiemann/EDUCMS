import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
import { commitUnderTakeover, committedNativeVideo } from '../nativeMediaCommit';
import type { NativeVideoDescriptor } from '../nativeSharedVideo';

const original: NativeVideoDescriptor = {
  version: 2, screenId: '11111111-1111-1111-1111-111111111111',
  tenantId: '22222222-2222-2222-2222-222222222222', faceIndex: 0, revision: 'original',
  asset: { id: '33333333-3333-3333-3333-333333333333',
    url: 'https://bhdaxzfalaycfopvcopm.supabase.co/storage/v1/object/public/assets/test/original.mp4',
    sha256: 'a'.repeat(64), size: 1000, width: 2160, height: 3338, fps: 30 },
  transform: { orientation: 'PORTRAIT', fit: 'fill' },
};
const replacement: NativeVideoDescriptor = { ...original, revision: 'replacement',
  asset: { ...original.asset, sha256: 'b'.repeat(64), width: 1080, height: 1668,
    url: original.asset.url.replace('original.mp4', '1080.mp4'), size: 500 } };
const items = (d: NativeVideoDescriptor) => [{ asset: { id: d.asset.id,
  fileHash: d.asset.sha256, fileUrl: d.asset.url } }];

it('keeps the old file eligible while a replacement downloads, then accepts only the committed replacement', () => {
  expect(committedNativeVideo(original, items(original), false)).toEqual(original);
  expect(committedNativeVideo(replacement, items(original), false)).toBeNull();
  expect(committedNativeVideo(replacement, items(replacement), false)).toEqual(replacement);
  expect(committedNativeVideo(original, items(replacement), false)).toBeNull();
});

it('never permits native for an emergency, an empty playlist, or unrelated media', () => {
  expect(committedNativeVideo(original, items(original), true)).toBeNull();
  expect(committedNativeVideo(original, [], false)).toBeNull();
  expect(committedNativeVideo(original, [...items(original), ...items(replacement)], false)).toBeNull();
  expect(committedNativeVideo({ ...original, version: 99 }, items(original), false)).toBeNull();
  expect(committedNativeVideo(original, [{ asset: { ...items(original)[0].asset,
    id: '44444444-4444-4444-4444-444444444444' } }], false)).toBeNull();
});

// 2026-11-27 — a playlist committed under a broadcast BANNER keeps its native
// descriptor (content plays under a banner, and the engine decision does not
// count a banner as a raised hold); every other hold withholds it as before.
describe('commitUnderTakeover: which hold withholds the native descriptor at a commit', () => {
  it('no hold: the descriptor is kept', () => {
    expect(commitUnderTakeover({ held: false, bannerOnly: false, bannerRefused: false })).toBe(false);
  });
  it('a granted banner posture is not a takeover: the descriptor is kept', () => {
    expect(commitUnderTakeover({ held: true, bannerOnly: true, bannerRefused: false })).toBe(false);
  });
  it('a manifest alert, a full-screen message or a pending OVERRIDE (not banner-only) withholds it', () => {
    expect(commitUnderTakeover({ held: true, bannerOnly: false, bannerRefused: false })).toBe(true);
    expect(commitUnderTakeover({ held: true, bannerOnly: false, bannerRefused: true })).toBe(true);
  });
  it('a banner whose posture the app refused is a full takeover: withheld', () => {
    expect(commitUnderTakeover({ held: true, bannerOnly: true, bannerRefused: true })).toBe(true);
  });
  it('a stale banner flag without a hold never withholds', () => {
    expect(commitUnderTakeover({ held: false, bannerOnly: true, bannerRefused: true })).toBe(false);
  });
});

// The helper is only half of it: the manifest apply must hand it the hold it
// just signalled. Parsed from the real file, so a comment cannot satisfy it.
describe('page.tsx commits a media playlist with the takeover, not with any hold', () => {
  const file = path.join(__dirname, '..', 'page.tsx');
  const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const text = (n: ts.Node) => n.getText(sf).replace(/\s+/g, ' ');
  const calls: ts.CallExpression[] = [];
  const visit = (n: ts.Node) => { if (ts.isCallExpression(n)) calls.push(n); ts.forEachChild(n, visit); };
  visit(sf);
  const named = (name: string) => calls.filter((c) => ts.isIdentifier(c.expression) && c.expression.text === name);

  it('the manifest apply is the one commit that passes the hold, and it passes commitUnderTakeover', () => {
    const withHold = named('commitMediaPlaylist').filter((c) => c.arguments.length === 2 && text(c.arguments[0]) === 'commit');
    expect(withHold.map((c) => text(c.arguments[1]))).toEqual([
      'commitUnderTakeover({ held: holdNow, bannerOnly: bannerHoldFor(!!em), bannerRefused: displayEmergencyBannerRefused() }) || cachedNormalWouldClearLiveAlert',
    ]);
  });
  it('the banner posture it reads is the one the display hold was just raised with', () => {
    const raised = named('signalDisplayEmergencyHold').map((c) => c.arguments.map(text));
    expect(raised).toContainEqual(['holdNow', 'holdNow', 'bannerHoldFor(!!em)']);
  });
  it('a staged emergency board still commits as a takeover, whatever the hold', () => {
    const staged = named('commitMediaPlaylist').filter((c) => c.arguments.length === 2 && text(c.arguments[1]) === 'true');
    expect(staged).toHaveLength(1);
  });
});
