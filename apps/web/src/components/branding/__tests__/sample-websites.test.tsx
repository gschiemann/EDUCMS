/**
 * The sample websites under the address box belong to the organisation's
 * industry; an industry with none of its own gets no row at all.
 */
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { VERTICALS } from '@cms/api-types';
import { BrandingWizard } from '../BrandingWizard';

jest.mock('@/lib/api-client', () => ({ apiFetch: jest.fn(async () => null) }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }) }));

// jsdom has no ResizeObserver; the wizard's live preview measures itself with one.
class NoopResizeObserver { observe() {} unobserve() {} disconnect() {} }
(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??= NoopResizeObserver;

const open = (vertical?: string) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BrandingWizard mode="demo" vertical={vertical as never} />
    </QueryClientProvider>,
  );
const school = () => screen.queryByRole('button', { name: 'Harvard' });

describe('BrandingWizard sample websites', () => {
  it('an industry without its own samples gets none', () => {
    open('MUSEUM');
    expect(school()).toBeNull();
    expect(screen.queryByText(/try an example/i)).toBeNull();
  });

  it.each(['K12', undefined])('schools keep theirs (%s)', (vertical) => {
    open(vertical);
    expect(school()).not.toBeNull();
  });

  it.each(VERTICALS.filter((v) => v !== 'K12'))('%s has samples, none of them schools', (vertical) => {
    const view = open(vertical);
    expect(school()).toBeNull();
    expect(view.container.querySelectorAll('button.underline').length).toBeGreaterThan(0);
  });
});
