/**
 * The screen's own language comes back in the SAME commit as the reset.
 *
 * The player announces the touch-board reset from a layout effect the moment
 * an alert takes the screen, so the alert's own strings never paint in the
 * last visitor's language. That only holds if the restore itself is
 * synchronous: re-loading the base catalog (an await) would leave at least
 * one painted frame in the visitor's language. The provider keeps the
 * catalog it had before the visitor's choice and puts it back at once.
 */
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RenderSurfaceProvider } from '@/components/widgets/render-surface';
import { LanguagePickerTouchWidget } from '@/components/widgets/v2/LanguagePickerTouchWidget';
import { I18nProvider, useLocaleSwitch } from '../I18nProvider';
import { LOCALE_COOKIE } from '../config';
import { announceTouchBoardReset } from '@/lib/touch-board-reset';
import es from '../messages/es.json';

function Current() {
  const { locale } = useLocaleSwitch();
  return <span data-testid="current-locale">{locale}</span>;
}

describe('visitor language reset is synchronous', () => {
  const originalFetch = global.fetch;
  let fetches = 0;
  beforeEach(() => {
    document.cookie = `${LOCALE_COOKIE}=; path=/; max-age=0`;
    fetches = 0;
    global.fetch = jest.fn(() => { fetches += 1; return Promise.resolve({ ok: true, json: async () => es } as unknown as Response); }) as unknown as typeof fetch;
  });
  afterEach(() => {
    cleanup();
    global.fetch = originalFetch;
  });

  it('puts the base language back inside the reset call, with no load', async () => {
    render(
      <I18nProvider>
        <RenderSurfaceProvider surface="player">
          <LanguagePickerTouchWidget height={600} />
          <Current />
        </RenderSurfaceProvider>
      </I18nProvider>,
    );
    fireEvent.click(screen.getByTestId('language-es'));
    await waitFor(() => expect(screen.getByTestId('current-locale').textContent).toBe('es'));
    expect(document.documentElement.lang).not.toBe('en');
    const loadsBefore = fetches;
    // Synchronous act: no promise is allowed to settle in between.
    act(() => { announceTouchBoardReset(); });
    expect(screen.getByTestId('current-locale').textContent).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    expect(fetches).toBe(loadsBefore);
  });
});
