/** What the preview shows is what its actions open: Portrait chosen means the portrait board. */
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

class FakeResizeObserver { observe() {} unobserve() {} disconnect() {} }
(global as unknown as { ResizeObserver: unknown }).ResizeObserver ??= FakeResizeObserver;

jest.mock('@/hooks/use-api', () => ({ useTenantBranding: () => ({ data: null }) }));

import { TemplatePreviewModal } from '../page';

const board = (over: Record<string, unknown>) => ({
  id: 'preset-x', name: 'The Pass', category: 'MENU', orientation: 'LANDSCAPE', screenWidth: 1920, screenHeight: 1080,
  isSystem: true, status: 'ACTIVE', zones: [], ...over,
}) as unknown as Parameters<typeof TemplatePreviewModal>[0]['template'];
const portrait = board({ id: 'preset-x-portrait', orientation: 'PORTRAIT', screenWidth: 1080, screenHeight: 1920 });

function open(onCustomize: jest.Mock, onAdaptForLED = jest.fn()) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TemplatePreviewModal template={board({})} portraitSibling={portrait} onClose={jest.fn()}
        onCustomize={onCustomize} onAdaptForLED={onAdaptForLED} />
    </QueryClientProvider>,
  );
}

it('Use this template hands over the portrait board once Portrait is chosen', () => {
  const use = jest.fn();
  open(use);
  fireEvent.click(screen.getByRole('button', { name: 'Portrait' }));
  fireEvent.click(screen.getByRole('button', { name: /Use this template/i }));
  expect(use.mock.calls[0][0]?.id).toBe('preset-x-portrait');
});

it('and the landscape board when it was not, or was switched back', () => {
  const use = jest.fn();
  open(use);
  fireEvent.click(screen.getByRole('button', { name: 'Portrait' }));
  fireEvent.click(screen.getByRole('button', { name: 'Landscape' }));
  fireEvent.click(screen.getByRole('button', { name: /Use this template/i }));
  expect(use.mock.calls[0][0]?.id).toBe('preset-x');
});

it('Adapt to a screen is told which shape was on view', () => {
  const adapt = jest.fn();
  open(jest.fn(), adapt);
  fireEvent.click(screen.getByRole('button', { name: 'Portrait' }));
  fireEvent.click(screen.getByRole('button', { name: /Adapt to a screen/i }));
  expect(adapt.mock.calls[0][0]?.id).toBe('preset-x-portrait');
});
