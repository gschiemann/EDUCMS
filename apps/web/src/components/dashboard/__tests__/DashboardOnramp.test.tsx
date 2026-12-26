/**
 * The one onramp card: progress, done marks, the next step, self-retirement.
 */
import * as React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { onrampSteps, type OnrampInput } from '../onramp';

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, ...props }: any) => <a {...props}>{children}</a>,
}));
jest.mock('next-intl', () => ({
  useTranslations: (ns: string) => (k: string, v?: Record<string, unknown>) =>
    `${ns}.${k}${v ? JSON.stringify(v) : ''}`,
}));
jest.mock('../StarterBoardCard', () => ({ StarterBoardPreview: () => null }));

import { DashboardOnramp } from '../DashboardOnramp';

const base: OnrampInput = {
  role: 'SCHOOL_ADMIN',
  tenantBase: '/acme',
  autoBrandingEnabled: false,
  brandingAdopted: false,
  starterTemplateId: 'tpl-1',
  hasOwnContent: false,
  screensCount: 0,
  hasLiveSchedule: false,
  approvalRequired: false,
  submissionsCount: 0,
};

describe('<DashboardOnramp />', () => {
  it('shows progress and marks the starter board done', () => {
    render(<DashboardOnramp steps={onrampSteps(base)} onDismiss={() => {}} />);
    expect(screen.getByTestId('onramp-progress').textContent).toContain('{"done":1,"total":3}');
    expect(screen.getByTestId('onramp-step-board').getAttribute('data-done')).toBe('1');
    expect(screen.getByTestId('onramp-step-board').getAttribute('href')).toBe('/acme/templates/builder/tpl-1');
    expect(screen.getByTestId('onramp-step-pair').getAttribute('data-done')).toBe('0');
    // The next step is named even while the list is folded on a phone.
    expect(screen.getByTestId('onramp-progress').textContent).toContain('pair.title');
  });

  it('retires by itself when every step is done', () => {
    const { container } = render(
      <DashboardOnramp steps={onrampSteps({ ...base, screensCount: 1, hasLiveSchedule: true })} onDismiss={() => {}} />,
    );
    expect(container.innerHTML).toBe('');
  });

  it('renders nothing for a role with no steps', () => {
    const { container } = render(
      <DashboardOnramp steps={onrampSteps({ ...base, role: 'RESTRICTED_VIEWER' })} onDismiss={() => {}} />,
    );
    expect(container.innerHTML).toBe('');
  });

  it('an Editor sees no pairing step', () => {
    render(<DashboardOnramp steps={onrampSteps({ ...base, role: 'CONTRIBUTOR', approvalRequired: true })} onDismiss={() => {}} />);
    expect(screen.queryByTestId('onramp-step-pair')).toBeNull();
    expect(screen.getByTestId('onramp-step-submit')).toBeTruthy();
  });

  it('the X dismisses', () => {
    const onDismiss = jest.fn();
    render(<DashboardOnramp steps={onrampSteps(base)} onDismiss={onDismiss} />);
    fireEvent.click(screen.getByLabelText('dashboard.hideGuideAria'));
    expect(onDismiss).toHaveBeenCalled();
  });
});
