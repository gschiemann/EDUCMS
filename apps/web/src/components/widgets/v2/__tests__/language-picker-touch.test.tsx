/**
 * Language picker (2026-12-11) — offers only languages the screen can switch
 * to; a visitor's tap switches the screen's language WITHOUT saving it, and
 * the player's reset (idle return / board change) puts the screen's own
 * language back.
 */
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RenderSurfaceProvider } from '../../render-surface';
import { LanguagePickerTouchWidget, offeredLocales, toggleOffered } from '../LanguagePickerTouchWidget';
import { I18nProvider, useLocaleSwitch } from '@/i18n/I18nProvider';
import { LOCALE_COOKIE } from '@/i18n/config';
import { announceTouchBoardReset } from '@/lib/touch-board-reset';
import es from '@/i18n/messages/es.json';

describe('state logic', () => {
  it('offers every shipped language by default', () => {
    expect(offeredLocales(undefined)).toEqual(['en', 'es', 'zh']);
  });
  it('keeps the operator order, drops languages the screen cannot switch to and duplicates', () => {
    expect(offeredLocales({ offer: ['zh', 'fr', 'EN', 'zh'] })).toEqual(['zh', 'en']);
    expect(offeredLocales({ languages: [{ code: 'es' }, { code: 'de' }] })).toEqual(['es']);
    expect(offeredLocales({ offer: [] })).toEqual([]);
  });
  it('toggleOffered ticks and unticks in the app order', () => {
    expect(toggleOffered(['zh'], 'en')).toEqual(['en', 'zh']);
    expect(toggleOffered(['en', 'zh'], 'en')).toEqual(['zh']);
  });
});

function Current() {
  const { locale } = useLocaleSwitch();
  return <span data-testid="current-locale">{locale}</span>;
}

describe('on a real screen', () => {
  const originalFetch = global.fetch;
  beforeEach(() => {
    document.cookie = `${LOCALE_COOKIE}=; path=/; max-age=0`;
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => es })) as unknown as typeof fetch;
  });
  afterEach(() => {
    cleanup();
    global.fetch = originalFetch;
  });

  it('a tap switches the screen language without saving it; the reset puts it back', async () => {
    render(
      <I18nProvider>
        <RenderSurfaceProvider surface="player">
          <LanguagePickerTouchWidget height={600} />
          <Current />
        </RenderSurfaceProvider>
      </I18nProvider>,
    );
    expect(screen.getByTestId('current-locale').textContent).toBe('en');
    fireEvent.click(screen.getByTestId('language-es'));
    await waitFor(() => expect(screen.getByTestId('current-locale').textContent).toBe('es'));
    expect(screen.getByTestId('language-es').getAttribute('aria-pressed')).toBe('true');
    expect(document.cookie).not.toContain(`${LOCALE_COOKIE}=es`);

    act(() => announceTouchBoardReset());
    await waitFor(() => expect(screen.getByTestId('current-locale').textContent).toBe('en'));
  });

  it('in the builder a tap marks the picker only', () => {
    render(
      <I18nProvider>
        <LanguagePickerTouchWidget height={600} />
        <Current />
      </I18nProvider>,
    );
    fireEvent.click(screen.getByTestId('language-zh'));
    expect(screen.getByTestId('language-zh').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('current-locale').textContent).toBe('en');
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
