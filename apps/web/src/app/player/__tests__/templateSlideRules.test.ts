/**
 * Templates mixed into playlists (2026-12-11): the pure rules a template
 * SLIDE plays by — advance like an image, hold only for a touch template in
 * free-run, show the start page, move the content signature on a template
 * edit, never wait on a download, and stay a function of (manifest, syncedNow)
 * under sync.
 */
import {
  TEMPLATE_SLIDE_DEFAULT_IDLE_MS,
  isTemplateSlideItem,
  templateSlideHeldByTouch,
  templateSlideIsTouch,
  templateSlideZones,
} from '../templateSlideRules';
import { itemContentSigInput } from '../contentSig';
import { isItemReady, isLargeMedia, nextPlayableCounter } from '../mediaReadiness';
import { resolveTimeline } from '../sync/syncTimeline';

const image = { id: 'img', durationMs: 8_000, fileUrl: 'https://cdn/x.jpg' };
const slide = {
  id: 'tpl',
  durationMs: 12_000,
  fileUrl: '',
  template: { isTouchEnabled: false, idleResetMs: null },
};
const touchSlide = { ...slide, id: 'tpl-touch', template: { isTouchEnabled: true, idleResetMs: 30_000 } };
const video = { id: 'vid', durationMs: 20_000, fileUrl: 'https://cdn/y.mp4' };

describe('isTemplateSlideItem / templateSlideIsTouch', () => {
  it('a slide carries its template; files do not', () => {
    expect(isTemplateSlideItem(slide)).toBe(true);
    expect(isTemplateSlideItem(image as never)).toBe(false);
    expect(isTemplateSlideItem(null)).toBe(false);
  });
  it('only a touch template is a touch slide', () => {
    expect(templateSlideIsTouch(slide)).toBe(false);
    expect(templateSlideIsTouch(touchSlide)).toBe(true);
    expect(templateSlideIsTouch(image as never)).toBe(false);
  });
});

describe('templateSlideHeldByTouch', () => {
  it('never holds a non-touch slide, or an untouched one', () => {
    expect(templateSlideHeldByTouch(slide, 1_000, 1_500)).toBe(false);
    expect(templateSlideHeldByTouch(touchSlide, null, 1_500)).toBe(false);
  });
  it('holds a touched slide until its idle time has passed, then releases at once', () => {
    expect(templateSlideHeldByTouch(touchSlide, 0, 29_999)).toBe(true);
    expect(templateSlideHeldByTouch(touchSlide, 0, 30_000)).toBe(false);
  });
  it('uses 60 s when the template sets no idle time', () => {
    const s = { ...touchSlide, template: { isTouchEnabled: true, idleResetMs: null } };
    expect(templateSlideHeldByTouch(s, 0, TEMPLATE_SLIDE_DEFAULT_IDLE_MS - 1)).toBe(true);
    expect(templateSlideHeldByTouch(s, 0, TEMPLATE_SLIDE_DEFAULT_IDLE_MS)).toBe(false);
  });
  it('a touch stamped in the future holds at most one idle period', () => {
    expect(templateSlideHeldByTouch(touchSlide, 100_000, 0)).toBe(false);
    expect(templateSlideHeldByTouch(touchSlide, 10_000, 0)).toBe(true);
  });
});

describe('templateSlideZones — the start page', () => {
  const zones = [
    { id: 'a', sceneId: 's1' },
    { id: 'b', sceneId: 's2' },
    { id: 'c', sceneId: null },
  ];
  it('the default scene wins', () => {
    const out = templateSlideZones(zones, [{ id: 's1' }, { id: 's2', isDefault: true }]);
    expect(out.map((z) => z.id)).toEqual(['b', 'c']);
  });
  it('else the first scene', () => {
    expect(templateSlideZones(zones, [{ id: 's1' }, { id: 's2' }]).map((z) => z.id)).toEqual(['a', 'c']);
  });
  it('no pages: every zone', () => {
    expect(templateSlideZones(zones, []).map((z) => z.id)).toEqual(['a', 'b', 'c']);
    expect(templateSlideZones(null, null)).toEqual([]);
  });
});

describe('content signature', () => {
  it('a template edit (new template_rev) moves the slide signature', () => {
    const a = itemContentSigInput({ template_rev: 'aaa', transition_type: 'FADE' }, '');
    const b = itemContentSigInput({ template_rev: 'bbb', transition_type: 'FADE' }, '');
    expect(a).not.toBe(b);
  });
  it('a file item is unchanged by the new field', () => {
    expect(itemContentSigInput({ asset_hash: 'h', transition_type: 'FADE' }, 'k')).toBe('h||FADE');
  });
});

describe('image → template → video', () => {
  const items = [image, slide, video];

  it('a slide never waits on a download (empty url is not large media)', () => {
    expect(isLargeMedia({ url: slide.fileUrl })).toBe(false);
    expect(isItemReady({ id: slide.id, large: false, cacheKey: '' }, 'ready', new Set())).toBe(true);
  });

  it('free-run advances image → slide → video and wraps', () => {
    const playable = () => true;
    let c = 0;
    const seen: string[] = [items[c % 3].id];
    for (let i = 0; i < 3; i++) {
      c = nextPlayableCounter(c, items.length, playable);
      seen.push(items[c % 3].id);
    }
    expect(seen).toEqual(['img', 'tpl', 'vid', 'img']);
  });

  it('under sync the slide owns exactly its duration on the shared timeline', () => {
    expect(resolveTimeline(items, 7_999)!.index).toBe(0);
    const p = resolveTimeline(items, 8_000)!;
    expect(p.index).toBe(1);
    expect(p.itemDurationMs).toBe(12_000);
    expect(p.boundaryAtMs).toBe(20_000);
    expect(resolveTimeline(items, 19_999)!.index).toBe(1);
    expect(resolveTimeline(items, 20_000)!.index).toBe(2);
    expect(resolveTimeline(items, 40_000)!.index).toBe(0); // loop = 40 s
  });

  it('sync is deterministic: two screens at the same syncedNow show the same slot', () => {
    for (const t of [0, 8_000, 13_337, 25_000, 1_000_000_123]) {
      expect(resolveTimeline([...items], t)).toEqual(resolveTimeline([...items], t));
    }
  });
});
