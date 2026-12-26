/** A brand made by hand has no website: its marker is never shown or scanned. */
import { render } from '@testing-library/react';
import OnboardingAppsPage from '../page';

const discover = jest.fn();
jest.mock('@/hooks/use-api', () => ({
  useTenantBranding: () => ({ data: { sourceUrl: 'manual://admin' }, isLoading: false }),
  useDiscoverIntegrations: () => ({ mutate: discover, isPending: false }),
  useDescribeBusiness: () => ({ mutate: jest.fn(), isPending: false }),
}));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }) }));
jest.mock('@/components/auth/EmailVerificationGate', () => ({
  EmailVerificationGate: ({ children }: { children: React.ReactNode }) => children,
}));

it('neither shows the marker nor asks the server to read it', () => {
  const view = render(<OnboardingAppsPage />);
  expect(view.container.textContent).not.toContain('manual://');
  expect(discover).not.toHaveBeenCalled();
});
