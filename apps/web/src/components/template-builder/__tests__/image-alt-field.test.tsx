/**
 * Owner-reported bug (2026-12-12, B23): Properties → "Alt text (for screen
 * readers)" saved into `assetName` (the classic editor's FILE-name key) and
 * the image never read it. The field now writes `config.alt`, shows text an
 * older template saved into `assetName` (but never a file name), and a
 * separate "Decorative" switch writes `altDecorative` — renderer side in
 * components/widgets/__tests__/image-alt.test.tsx.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { ContentFields } from '../PropertiesPanel';
import en from '@/i18n/messages/en.json';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';

jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual('@/lib/api-client'),
  apiFetch: jest.fn(() => new Promise(() => undefined)),
}));

const URL = 'https://cdn.example.com/u/abc/north-entrance.jpg';

function mount(initial: Record<string, unknown>) {
  const changed = jest.fn();
  function Editor() {
    const [cfg, setCfg] = useState<Record<string, unknown>>({ assetUrl: URL, ...initial });
    return (
      <ContentFields
        zone={{ id: 'img', widgetType: 'IMAGE', defaultConfig: cfg }}
        updateZone={(_id: string, patch: { defaultConfig: Record<string, unknown> }) => {
          changed(patch.defaultConfig);
          setCfg(patch.defaultConfig);
        }}
      />
    );
  }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Editor />
    </QueryClientProvider>,
  );
  return changed;
}

const altInput = () => screen.getByLabelText('Alt text (for screen readers)') as HTMLInputElement;
const last = (changed: jest.Mock) => changed.mock.calls.at(-1)![0];

it('typing alt text writes config.alt and leaves the file name alone', () => {
  const changed = mount({ assetName: 'IMG_2041.JPG' });
  expect(altInput().value).toBe(''); // a file name is not shown as alt text
  fireEvent.change(altInput(), { target: { value: 'North entrance with ramp' } });
  const cfg = last(changed);
  expect(cfg.alt).toBe('North entrance with ramp');
  expect(cfg.assetName).toBe('IMG_2041.JPG');
});

it('shows alt text an older template saved into assetName', () => {
  mount({ assetName: 'North entrance with ramp' });
  expect(altInput().value).toBe('North entrance with ramp');
});

it('a Decorative switch is separate from the description', () => {
  const changed = mount({ alt: 'North entrance with ramp' });
  const sw = screen.getByRole('switch', { name: /Decorative image/ });
  expect(sw).toHaveAttribute('aria-checked', 'false');
  fireEvent.click(sw);
  expect(last(changed).altDecorative).toBe(true);
  // The description is kept (switching back restores it) but cannot be edited
  // while the image is decorative.
  expect(last(changed).alt).toBe('North entrance with ramp');
  expect(altInput()).toBeDisabled();
  fireEvent.click(screen.getByRole('switch', { name: /Decorative image/ }));
  expect(last(changed).altDecorative).toBe(false);
  expect(altInput()).not.toBeDisabled();
});

it('the new copy ships in en, es and zh', () => {
  for (const catalog of [en, es, zh] as Array<{ builderPanel: Record<string, unknown> }>) {
    expect(typeof catalog.builderPanel.altDecorative).toBe('string');
    expect(typeof catalog.builderPanel.altDecorativeHint).toBe('string');
  }
});
