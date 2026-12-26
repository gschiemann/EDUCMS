/** The preview's orientation switch turns the board; only the backdrop, Escape and Close leave the preview. */
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(global as unknown as { ResizeObserver: unknown }).ResizeObserver =
  (global as unknown as { ResizeObserver?: unknown }).ResizeObserver ?? FakeResizeObserver;

jest.mock('@/hooks/use-api', () => ({ useTenantBranding: () => ({ data: null }) }));

import { TemplatePreviewModal } from '../page';

const board = (over: Record<string, unknown>) => ({
  id: 'l', name: 'Taco Wall', category: 'MENU', orientation: 'LANDSCAPE', screenWidth: 1920, screenHeight: 1080,
  isSystem: true, status: 'ACTIVE', zones: [], ...over,
}) as any;

it('Portrait turns the board and keeps the preview open; Close still closes it', () => {
  const onClose = jest.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TemplatePreviewModal
        template={board({})}
        portraitSibling={board({ id: 'p', orientation: 'PORTRAIT', screenWidth: 1080, screenHeight: 1920 })}
        onClose={onClose}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Portrait' }));
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Portrait', pressed: true })).toBeInTheDocument();
  expect(screen.getByText(/1080×1920/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Close preview' }));
  expect(onClose).toHaveBeenCalled();
});
