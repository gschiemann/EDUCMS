/**
 * Account → Alert emails (2026-10-23): the switch shows the server's state,
 * a click saves the opposite, a failed save keeps the server's state and says
 * so, the language select saves, and non-admins see nothing.
 *
 * 2026-12-05: unless the API says the sender is live, the card says no email
 * will arrive yet — mode shadow, mode off, and an API without the field.
 */
import * as React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';

let prefs: any = { enabled: true, locale: null, eligible: true, mode: 'on', live: true };
const mutateAsync = jest.fn(async (body: any) => {
  prefs = { ...prefs, ...(body.enabled !== undefined ? { enabled: body.enabled } : {}), ...(body.locale !== undefined ? { locale: body.locale } : {}) };
  return prefs;
});

jest.mock('@/hooks/use-api', () => ({
  useAlertEmailPrefs: () => ({ data: prefs, isPending: false, isError: false }),
  useSetAlertEmailPrefs: () => ({ mutateAsync, isPending: false }),
}));

import { AlertEmailSettings } from '../AlertEmailSettings';

beforeEach(() => {
  prefs = { enabled: true, locale: null, eligible: true, mode: 'on', live: true };
  mutateAsync.mockClear();
});

describe('AlertEmailSettings', () => {
  it('shows the switch ON by default, with the anchor the emails link to', () => {
    const { container } = render(<AlertEmailSettings />);
    expect(screen.getByText('Alert emails')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Alert emails on or off' })).toHaveAttribute('aria-checked', 'true');
    expect(container.querySelector('#alert-emails')).not.toBeNull();
  });

  it('turning it off saves enabled:false and says Saved', async () => {
    const { rerender } = render(<AlertEmailSettings />);
    await act(async () => {
      fireEvent.click(screen.getByRole('switch'));
    });
    expect(mutateAsync).toHaveBeenCalledWith({ enabled: false });
    rerender(<AlertEmailSettings />);
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
  });

  it('a failed save keeps the server state and says so', async () => {
    mutateAsync.mockImplementationOnce(async () => {
      throw new Error('500');
    });
    render(<AlertEmailSettings />);
    await act(async () => {
      fireEvent.click(screen.getByRole('switch'));
    });
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('Couldn’t save. Try again.');
  });

  it('the language select saves the chosen language', async () => {
    render(<AlertEmailSettings />);
    await act(async () => {
      fireEvent.change(screen.getByRole('combobox'), { target: { value: 'es' } });
    });
    expect(mutateAsync).toHaveBeenCalledWith({ locale: 'es' });
  });

  it('renders nothing for someone who does not receive alert emails', () => {
    prefs = { enabled: true, locale: null, eligible: false };
    const { container } = render(<AlertEmailSettings />);
    expect(container).toBeEmptyDOMElement();
  });

  describe('says whether alert emails are actually being sent', () => {
    const NOT_LIVE = 'Not active yet';

    it('live (mode on): no notice, the switch has no description', () => {
      render(<AlertEmailSettings />);
      expect(screen.queryByText(NOT_LIVE)).toBeNull();
      expect(screen.queryByTestId('alert-emails-not-live')).toBeNull();
      expect(screen.getByRole('switch')).not.toHaveAttribute('aria-describedby');
    });

    it.each([
      ['shadow', { mode: 'shadow', live: false }],
      ['off', { mode: 'off', live: false }],
      ['an API that predates the field', {}],
    ])('not live (%s): shows the notice and ties it to the switch', (_label, extra) => {
      prefs = { enabled: true, locale: null, eligible: true, ...extra };
      render(<AlertEmailSettings />);
      const notice = screen.getByTestId('alert-emails-not-live');
      expect(notice).toHaveTextContent(NOT_LIVE);
      expect(notice).toHaveTextContent('VenueOS isn’t sending alert emails yet');
      expect(screen.getByRole('switch')).toHaveAttribute('aria-describedby', 'alert-emails-not-live');
    });

    it('not live: the switch still saves the person’s choice', async () => {
      prefs = { enabled: true, locale: null, eligible: true, mode: 'shadow', live: false };
      render(<AlertEmailSettings />);
      await act(async () => {
        fireEvent.click(screen.getByRole('switch'));
      });
      expect(mutateAsync).toHaveBeenCalledWith({ enabled: false });
    });

    it('not live, switched off: the notice still shows', () => {
      prefs = { enabled: false, locale: null, eligible: true, mode: 'shadow', live: false };
      render(<AlertEmailSettings />);
      expect(screen.getByTestId('alert-emails-not-live')).toBeInTheDocument();
    });
  });
});
