/**
 * A language that cannot be loaded says so, in the language the person is
 * reading, and is not remembered as their choice.
 */
import { act, render } from '@testing-library/react';
import { toast } from 'sonner';
import { useEffect } from 'react';
import { I18nProvider, useLocaleSwitch } from '../I18nProvider';
import { readLocaleCookie } from '../config';
import es from '../messages/es.json';

jest.mock('sonner', () => ({ toast: { error: jest.fn() } }));

let ctx: ReturnType<typeof useLocaleSwitch>;
function Grab() {
  const value = useLocaleSwitch();
  useEffect(() => { ctx = value; });
  return null;
}

const realFetch = global.fetch;
const online = () => { global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => es })) as unknown as typeof fetch; };
const offline = () => { global.fetch = jest.fn(async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch; };

beforeEach(() => {
  document.documentElement.lang = 'en';
  document.cookie = 'venueos_locale=; max-age=0; path=/';
  (toast.error as jest.Mock).mockClear();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

it('keeps English, tells the person, and does not store the choice', async () => {
  offline();
  render(<I18nProvider><Grab /></I18nProvider>);
  await act(async () => { ctx.setLocale('es'); });
  expect(toast.error).toHaveBeenCalledWith('Could not load Spanish. Check your connection and try again.', expect.anything());
  expect(ctx.locale).toBe('en');
  expect(readLocaleCookie()).toBeNull();
});

it('speaks the language already on screen, and keeps the stored one', async () => {
  online();
  render(<I18nProvider><Grab /></I18nProvider>);
  await act(async () => { ctx.setLocale('es'); });
  expect(readLocaleCookie()).toBe('es');
  expect(toast.error).not.toHaveBeenCalled();
  offline();
  await act(async () => { ctx.setLocale('zh'); });
  expect(toast.error).toHaveBeenCalledWith(es.language.loadFailed.zh, expect.anything());
  expect(ctx.locale).toBe('es');
  expect(readLocaleCookie()).toBe('es');
});

it('stays quiet when nobody asked: a saved language at page load, a visitor on a touch screen', async () => {
  offline();
  document.cookie = 'venueos_locale=es; path=/';
  await act(async () => { render(<I18nProvider><Grab /></I18nProvider>); });
  await act(async () => { ctx.setVisitorLocale('zh'); });
  expect(toast.error).not.toHaveBeenCalled();
  expect(readLocaleCookie()).toBe('es');
});
