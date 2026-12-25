'use client';
/**
 * A Google Slides zone where it plays: on a screen and in the editor's previews.
 *
 * The deck is Google's own page in a frame of its own (lib/slides-deck.ts says
 * why). What else can be on the glass, and when:
 *   - a deck that is not shared or published: a notice that says so;
 *   - Google refuses the frame, or this network does not reach Google: the
 *     still page of before (`still`, WebpageWidget through our proxy).
 *
 * A full-screen alert replaces the template, and this with it; a banner lies
 * above the template. Nothing here sets a layer of its own.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { DECK_HOLD_MS, askAboutDeck, canReach, lastDeckAnswer, type DeckAnswer } from '@/lib/slides-deck';
import { useOnGlass, useRenderSurface } from './render-surface';
import { StreamNotice } from './widget-families';

/** One timer for a deck, at the pace of the one WebpageWidget had for this zone. */
const TICK_MS = 15 * 60_000;

export function GoogleSlidesDeck({ url, refreshMs, still }: {
  /** From `slidesDeckUrl`. */
  url: string;
  /** The zone's own "Auto-refresh every"; 0 = never. */
  refreshMs: number;
  /** What a screen showed for this zone before, and shows when the deck cannot play here. */
  still: ReactNode;
}) {
  const t = useTranslations('googleSlides');
  const onScreen = useRenderSurface() === 'player';
  const onGlass = useOnGlass();
  // Null until the first answer. A preview always asks: the operator may have
  // shared the deck a moment ago.
  const [answer, setAnswer] = useState<DeckAnswer | null>(() => (onScreen ? lastDeckAnswer(url) : null));
  const plays = answer === 'play' && onGlass;
  const frame = useRef<HTMLIFrameElement>(null); // there while it plays
  const loadedAt = useRef(0);
  useEffect(() => { loadedAt.current = performance.now(); }, [plays]);

  useEffect(() => {
    let gone = false;
    const ask = async (now: boolean) => {
      const next = await askAboutDeck(url, now);
      // A deck that plays goes on without a network: its slides are all in the page.
      if (!gone && !(frame.current && next === 'unreached')) setAnswer(next);
    };
    void ask(!onScreen);

    // An edited deck reaches the screen when its page is loaded again. That was
    // every 5.5 hours, or as often as the zone's own refresh says; it still is.
    const refreshes = refreshMs >= 5000;
    const timer = setInterval(async () => {
      await ask(false);
      if (!frame.current || (!refreshes && performance.now() - loadedAt.current < DECK_HOLD_MS)) return;
      if (!(await canReach(url)) || !frame.current) return;
      loadedAt.current = performance.now();
      frame.current.src = url;
    }, refreshes ? refreshMs : TICK_MS);

    // The network is back, or the operator comes back from Google's own tab.
    const back = () => {
      if (document.visibilityState !== 'hidden' && !frame.current) void ask(true);
    };
    window.addEventListener('online', back);
    document.addEventListener('visibilitychange', back);
    return () => {
      gone = true;
      clearInterval(timer);
      window.removeEventListener('online', back);
      document.removeEventListener('visibilitychange', back);
    };
  }, [url, refreshMs, onScreen]);

  if (answer === 'private') return <StreamNotice icon="lock" title={t('title')} hint={t('hint')} />;
  if (answer === 'refused' || answer === 'unreached') return <>{still}</>;
  if (!plays) return null; // no answer yet, or not its turn
  return (
    <div className="absolute top-0 right-0 bottom-0 left-0 overflow-hidden">
      <iframe
        ref={frame}
        src={url}
        title="Google Slides"
        className="w-full h-full border-0"
        style={{ pointerEvents: 'none' }} // taps and the remote stay with the player
        // `allow-same-origin` gives the frame Google's origin, never ours: the
        // address is always docs.google.com (as in StreamingWidget).
        sandbox="allow-scripts allow-same-origin"
        allow="autoplay; encrypted-media"
        referrerPolicy="no-referrer"
        loading="eager"
      />
    </div>
  );
}
