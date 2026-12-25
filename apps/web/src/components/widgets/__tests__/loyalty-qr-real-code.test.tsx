/** The Loyalty QR cards draw a code a phone can read, or none. */
import React from 'react';
import { render, waitFor } from '@testing-library/react';
import { RenderSurfaceProvider } from '../render-surface';
import { RetailLoyaltyQRWidget } from '../retail/RetailLoyaltyQRWidget';
import { LoyaltyQrWidget } from '../v2/RetailWidgets';

const toDataURL = jest.fn(async (text: string) => `data:image/png;base64,${text}`);
jest.mock('qrcode', () => ({ __esModule: true, default: { toDataURL: (t: string) => toDataURL(t) } }));

const screenOf = (ui: React.ReactNode) =>
  render(<RenderSurfaceProvider surface="player">{ui}</RenderSurfaceProvider>).container;

describe.each([
  ['retail card', (c: Record<string, unknown>) => <RetailLoyaltyQRWidget config={{ headline: 'Rewards', ...c }} />],
  ['v2 card', (c: Record<string, unknown>) => <LoyaltyQrWidget config={c} />],
])('%s', (_name, el) => {
  it('draws nothing in place of the code without a picture or an address', () => {
    const box = screenOf(el({}));
    expect(box.querySelector('svg, img')).toBeNull();
    expect(box.innerHTML).not.toContain('conic-gradient');
    expect(box.textContent?.toLowerCase()).not.toContain('scan');
  });

  it('draws a real code from the typed address', async () => {
    const box = screenOf(el({ qrUrl: 'shop.example.com/join' }));
    await waitFor(() => expect(box.querySelector('img')).not.toBeNull());
    expect(box.querySelector('img')!.getAttribute('src')).toBe('data:image/png;base64,https://shop.example.com/join');
  });

  it('keeps an uploaded picture', () => {
    const box = screenOf(el({ qrImageUrl: 'https://cdn.example.com/qr.png', qrUrl: 'x.example.com' }));
    expect(box.querySelector('img')!.getAttribute('src')).toBe('https://cdn.example.com/qr.png');
  });
});
