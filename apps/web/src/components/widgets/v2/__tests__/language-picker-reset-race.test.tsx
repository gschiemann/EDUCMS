/**
 * Language picker — a visitor's slow language load must never land after the
 * reset (2026-12-11 review). A catalog fetch that resolves after the player
 * announced the visitor gone (idle return / board change), or after a later
 * tap, would leave the screen in the old visitor's language with no reset left
 * to undo it. Only the latest language asked for may land.
 */
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RenderSurfaceProvider } from '../../render-surface';
import { LanguagePickerTouchWidget } from '../LanguagePickerTouchWidget';
import { I18nProvider, useLocaleSwitch } from '@/i18n/I18nProvider';
import { LOCALE_COOKIE } from '@/i18n/config';
import { announceTouchBoardReset } from '@/lib/touch-board-reset';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';

function Current() {
  const { locale } = useLocaleSwitch();
  return <span data-testid="current-locale">{locale}</span>;
}

type Pending = { url: string; resolve: () => void };

describe('visitor language: only the latest request lands', () => {
  const originalFetch = global.fetch;
  let pending: Pending[];
  beforeEach(() => {
    document.cookie = `${LOCALE_COOKIE}=; path=/; max-age=0`;
    pending = [];
    global.fetch = jest.fn((url: string) => new Promise((resolve) => {
      const body = url.includes('/zh.json') ? zh : es;
      pending.push({ url, resolve: () => resolve({ ok: true, json: async () => body } as unknown as Response) });
    })) as unknown as typeof fetch;
  });
  afterEach(() => {
    cleanup();
    global.fetch = originalFetch;
  });

  const mount = () => render(
    <I18nProvider>
      <RenderSurfaceProvider surface="player">
        <LanguagePickerTouchWidget height={600} />
        <Current />
      </RenderSurfaceProvider>
    </I18nProvider>,
  );

  it('a catalog that arrives after the reset does not switch the screen', async () => {
    mount();
    fireEvent.click(screen.getByTestId('language-es'));
    await waitFor(() => expect(pending).toHaveLength(1));
    act(() => announceTouchBoardReset());
    await waitFor(() => expect(screen.getByTestId('current-locale').textContent).toBe('en'));
    await act(async () => { pending[0].resolve(); await Promise.resolve(); await Promise.resolve(); });
    // Give any late apply a chance to land.
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(screen.getByTestId('current-locale').textContent).toBe('en');
  });

  it('an earlier tap that loads slower than a later tap does not win', async () => {
    mount();
    fireEvent.click(screen.getByTestId('language-es'));
    fireEvent.click(screen.getByTestId('language-zh'));
    await waitFor(() => expect(pending).toHaveLength(2));
    await act(async () => { pending[1].resolve(); await new Promise((r) => setTimeout(r, 10)); });
    await waitFor(() => expect(screen.getByTestId('current-locale').textContent).toBe('zh'));
    await act(async () => { pending[0].resolve(); await new Promise((r) => setTimeout(r, 10)); });
    expect(screen.getByTestId('current-locale').textContent).toBe('zh');
  });
});
