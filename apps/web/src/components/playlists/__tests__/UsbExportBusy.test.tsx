/**
 * "Download to USB" while another export is being prepared.
 *
 * The API prepares one USB export at a time and answers a second request with
 * 429 + `code: USB_EXPORT_BUSY`. The dashboard must say exactly that, in the
 * person's language, instead of the generic "Couldn't prepare the USB copy".
 * The REAL hook, the REAL `@/lib/usb-export` and the REAL message files run
 * here; only `fetch` is faked. Jest's next-intl stand-in always renders the
 * English catalog, so the rendered checks are English and the Spanish and
 * Chinese sentences are read from their catalogs directly.
 */
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider, useTranslations } from 'next-intl';
import en from '@/i18n/messages/en.json';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';
import * as UsbExportModule from '../UsbExport';
import { useUsbExport, UsbExportToast } from '../UsbExport';
import * as usbLib from '@/lib/usb-export';

const BUSY = {
  en: 'An export is already being prepared; try again in a minute.',
  es: 'Ya se está preparando una exportación; inténtalo de nuevo en un minuto.',
  zh: '已有一个导出正在准备中；请一分钟后再试。',
};
const TIMED_OUT = {
  en: 'This playlist took too long to prepare for USB. Try again.',
  es: 'Esta lista de reproducción tardó demasiado en prepararse para USB. Inténtalo de nuevo.',
  zh: '此播放列表准备 USB 副本的时间过长。请重试。',
};
const MESSAGES = { en, es, zh } as const;
type Locale = keyof typeof MESSAGES;
const catalog = (locale: Locale) => (MESSAGES[locale] as unknown as { usbDelivery: Record<string, string> }).usbDelivery;

function respond(status: number, body: unknown) {
  (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    arrayBuffer: async () => new ArrayBuffer(0),
  }));
}

function Harness() {
  const usb = useUsbExport();
  return (
    <>
      <button type="button" onClick={() => void usb.run({ playlistId: 'pl-1', playlistName: 'Lobby', allowFolder: false })}>
        go
      </button>
      <UsbExportToast status={usb.status} onDismiss={usb.clear} />
    </>
  );
}

function mount() {
  return render(
    <NextIntlClientProvider locale="en" messages={en as never} timeZone="UTC">
      <Harness />
    </NextIntlClientProvider>,
  );
}

async function clickAndReadStatus() {
  fireEvent.click(screen.getByText('go'));
  await waitFor(() => expect(screen.getByTestId('usb-export-status').getAttribute('role')).toBe('alert'));
  return screen.getByTestId('usb-export-status').textContent;
}

afterEach(() => {
  cleanup();
  jest.restoreAllMocks();
});

describe('Download to USB — another export is being prepared', () => {
  it('says so, and nothing else', async () => {
    respond(429, { code: 'USB_EXPORT_BUSY', message: 'server words that must not be shown' });
    mount();
    expect(await clickAndReadStatus()).toBe(BUSY.en);
  });

  it.each(['en', 'es', 'zh'] as const)('has the sentence in %s, with no placeholder', (locale) => {
    expect(catalog(locale).busy).toBe(BUSY[locale]);
    expect(catalog(locale).busy).not.toContain('{');
  });

  it('is translated, not copied, in es and zh', () => {
    expect(new Set([catalog('en').busy, catalog('es').busy, catalog('zh').busy]).size).toBe(3);
  });

  it('keeps the general failure message, with the server words, for any other error', async () => {
    respond(500, { code: 'INTERNAL_ERROR', message: 'boom' });
    mount();
    expect(await clickAndReadStatus()).toBe("Couldn't prepare the USB copy: boom");
  });

  it('does not call a rate-limit 429 without the export code "already being prepared"', async () => {
    respond(429, { code: 'TOO_MANY_REQUESTS', message: 'Too many requests' });
    mount();
    expect(await clickAndReadStatus()).toBe("Couldn't prepare the USB copy: Too many requests");
  });
});

describe('Download to USB — the export took too long to prepare', () => {
  it('says so in the catalog sentence, not in the server words', async () => {
    respond(503, { code: 'USB_EXPORT_TIMED_OUT', message: 'server words that must not be shown' });
    mount();
    expect(await clickAndReadStatus()).toBe(TIMED_OUT.en);
  });

  it.each(['en', 'es', 'zh'] as const)('has the sentence in %s, with no placeholder', (locale) => {
    expect(catalog(locale).timedOut).toBe(TIMED_OUT[locale]);
    expect(catalog(locale).timedOut).not.toContain('{');
  });

  it('is translated, not copied, in es and zh', () => {
    expect(new Set([catalog('en').timedOut, catalog('es').timedOut, catalog('zh').timedOut]).size).toBe(3);
  });

  it('fetchUsbBundle throws UsbExportTimedOutError for it', async () => {
    respond(503, { code: 'USB_EXPORT_TIMED_OUT', message: 'slow' });
    const err = await usbLib.fetchUsbBundle({ token: 't', playlistId: 'pl-1', playlistName: 'Lobby' }).then(() => null, (e) => e);
    const TimedOut = (usbLib as unknown as { UsbExportTimedOutError: new () => Error }).UsbExportTimedOutError;
    expect(typeof TimedOut).toBe('function');
    expect(err).toBeInstanceOf(TimedOut);
  });
});

describe('fetchUsbBundle', () => {
  const args = { token: 't', playlistId: 'pl-1', playlistName: 'Lobby' };

  it('throws UsbExportBusyError for the busy answer', async () => {
    respond(429, { code: 'USB_EXPORT_BUSY', message: 'busy' });
    const err = await usbLib.fetchUsbBundle(args).then(() => null, (e) => e);
    const Busy = (usbLib as unknown as { UsbExportBusyError: new () => Error }).UsbExportBusyError;
    expect(typeof Busy).toBe('function');
    expect(err).toBeInstanceOf(Busy);
  });

  it('throws a plain Error with the server message otherwise', async () => {
    respond(503, { code: 'USB_EXPORT_KEY_UNAVAILABLE', message: 'Could not prepare the USB package. Try again.' });
    const err = await usbLib.fetchUsbBundle(args).then(() => null, (e) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).name).toBe('Error');
    expect((err as Error).message).toBe('Could not prepare the USB package. Try again.');
  });
});

describe('usbFailureLabel (shared with the create wizard)', () => {
  function Label({ error }: { error: unknown }) {
    const t = useTranslations('usbDelivery');
    const label = (UsbExportModule as unknown as { usbFailureLabel: (t: unknown, e: unknown) => string }).usbFailureLabel;
    return <p data-testid="label">{label(t, error)}</p>;
  }
  const show = (error: unknown) =>
    render(
      <NextIntlClientProvider locale="en" messages={en as never} timeZone="UTC">
        <Label error={error} />
      </NextIntlClientProvider>,
    );

  it('busy has its own sentence', async () => {
    respond(429, { code: 'USB_EXPORT_BUSY', message: 'busy' });
    const err = await usbLib.fetchUsbBundle({ token: null, playlistId: 'p', playlistName: 'n' }).then(() => null, (e) => e);
    show(err);
    expect(screen.getByTestId('label').textContent).toBe(BUSY.en);
  });

  it('timed out has its own sentence', async () => {
    respond(503, { code: 'USB_EXPORT_TIMED_OUT', message: 'slow' });
    const err = await usbLib.fetchUsbBundle({ token: null, playlistId: 'p', playlistName: 'n' }).then(() => null, (e) => e);
    show(err);
    expect(screen.getByTestId('label').textContent).toBe(TIMED_OUT.en);
  });

  it('anything else keeps its own words', () => {
    show(new Error('disk full'));
    expect(screen.getByTestId('label').textContent).toBe("Couldn't prepare the USB copy: disk full");
  });
});
