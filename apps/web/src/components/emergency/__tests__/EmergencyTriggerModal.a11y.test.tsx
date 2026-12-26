/**
 * The desktop alert trigger as a dialog for assistive tech (2026-12-02).
 *
 * Proven on the real component, the real store and the real en catalog:
 *   1. it is a modal dialog named by its title, and focus moves into it;
 *   2. Tab and Shift+Tab stay inside it;
 *   3. Escape closes it when nothing is being sent, and does NOT while an
 *      alert is being sent (the operator must see the result);
 *   4. each alert type says whether it is the chosen one (aria-pressed);
 *   5. a word typed in one mode never arms the other: switching DRILL to
 *      LIVE (or back) empties the field and disables the button;
 *   6. in DRILL the field's screen-reader label names the drill's own button;
 *   7. "alert sent" from "Send another alert" is spoken by a region that
 *      outlives the trigger window (the overlay's), not one inside it.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const broadcastEmergency = jest.fn();
jest.mock('@/lib/emergency-send', () => ({
  broadcastEmergency: (...args: unknown[]) => broadcastEmergency(...args),
  allClearEmergency: jest.fn(),
}));
const fetchActiveAlerts = jest.fn();
jest.mock('@/lib/emergency-api', () => ({
  fetchEmergencyTargets: jest.fn(async () => ({
    tenantId: 't1', tenantName: 'Lincoln High', allScreensCount: 24, groups: [], screens: [],
  })),
  fetchActiveAlerts: (...args: unknown[]) => fetchActiveAlerts(...args),
}));
jest.mock('@/hooks/use-api', () => ({
  useTenantStatus: () => ({ data: { emergencyStatus: 'CRITICAL', emergencyScopedAlertActive: false } }),
  useAccessibleTenants: () => ({ data: undefined }),
}));
jest.mock('@sentry/nextjs', () => ({ captureException: jest.fn() }));

import { EmergencyTriggerModal } from '@/components/emergency/EmergencyTriggerModal';
import { EmergencyOverlay } from '@/components/layout/EmergencyOverlay';
import { useUIStore } from '@/store/ui-store';

function wrap(node: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{node}</QueryClientProvider>;
}

async function renderModal() {
  const onClose = jest.fn();
  const utils = await act(async () => render(wrap(<EmergencyTriggerModal onClose={onClose} />)));
  await waitFor(() => expect(screen.getByTestId('emergency-target-label')).toHaveTextContent('All screens (24)'));
  // The initial focus is placed on the next animation frame.
  await act(async () => {
    await new Promise((r) => requestAnimationFrame(() => r(null)));
  });
  return { onClose, ...utils };
}

const dialog = () => screen.getByRole('dialog');
const TYPE_NAMES = ['Hold', 'Secure', 'Lockdown', 'Fire / Evacuate', 'Shelter', 'Medical'];
const typeButton = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });

beforeEach(() => {
  broadcastEmergency.mockReset();
  broadcastEmergency.mockResolvedValue({ success: true, overrideId: 'ovr_1' });
  fetchActiveAlerts.mockReset();
  fetchActiveAlerts.mockResolvedValue([]);
  useUIStore.setState({
    token: 'tok',
    user: { id: 'u1', email: 'operator', role: 'SCHOOL_ADMIN', tenantId: 't1' } as ReturnType<typeof useUIStore.getState>['user'],
    isEmergencyActive: false,
    activeEmergencyOverrideId: null,
  });
});

describe('the trigger window is a dialog', () => {
  it('is a modal dialog named by its title, and focus moves into it', async () => {
    await renderModal();
    const d = dialog();
    expect(d).toHaveAttribute('aria-modal', 'true');
    expect(d).toHaveAccessibleName('Trigger Emergency');
    expect(d.contains(document.activeElement)).toBe(true);
    // The first control, and the safe one.
    expect(document.activeElement).toHaveAccessibleName('Close');
  });

  it('Tab and Shift+Tab stay inside', async () => {
    await renderModal();
    const d = dialog();
    const first = document.activeElement as HTMLElement;
    // Shift+Tab from the first control wraps to the last one, still inside.
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    const last = document.activeElement as HTMLElement;
    expect(last).not.toBe(first);
    expect(d.contains(last)).toBe(true);
    // Tab from the last control wraps back to the first.
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
    // Every step of a full lap stays inside.
    for (let i = 0; i < 20; i += 1) {
      fireEvent.keyDown(document, { key: 'Tab' });
      expect(d.contains(document.activeElement)).toBe(true);
    }
  });

  it('Escape closes it when nothing is being sent', async () => {
    const { onClose } = await renderModal();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(broadcastEmergency).not.toHaveBeenCalled();
  });

  it('Escape does NOT close it while the alert is being sent; the result still closes it once', async () => {
    let answer!: (value: unknown) => void;
    broadcastEmergency.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const { onClose } = await renderModal();
    fireEvent.click(screen.getByTestId('emergency-mode-drill'));
    fireEvent.click(typeButton('Lockdown'));
    fireEvent.change(screen.getByPlaceholderText('LOCKDOWN'), { target: { value: 'lockdown' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('emergency-fire'));
    });
    expect(broadcastEmergency).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(dialog()).toBeInTheDocument();

    await act(async () => {
      answer({ success: true, overrideId: 'ovr_1' });
    });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(broadcastEmergency).toHaveBeenCalledTimes(1);
  });

  it('each alert type says whether it is the chosen one', async () => {
    await renderModal();
    for (const name of TYPE_NAMES) expect(typeButton(name)).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(typeButton('Secure'));
    for (const name of TYPE_NAMES) {
      expect(typeButton(name)).toHaveAttribute('aria-pressed', name === 'Secure' ? 'true' : 'false');
    }
    fireEvent.click(typeButton('Medical'));
    expect(typeButton('Secure')).toHaveAttribute('aria-pressed', 'false');
    expect(typeButton('Medical')).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('the typed word belongs to the mode it was typed in', () => {
  it('a word typed for a drill is emptied when the mode switches to LIVE: the LIVE button is never armed by it', async () => {
    await renderModal();
    fireEvent.click(screen.getByTestId('emergency-mode-drill'));
    fireEvent.click(typeButton('Lockdown'));
    const field = screen.getByPlaceholderText('LOCKDOWN') as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'LOCKDOWN' } });
    expect(screen.getByTestId('emergency-fire')).toBeEnabled();
    expect(screen.getByTestId('emergency-fire')).toHaveAttribute('data-mode', 'drill');

    fireEvent.click(screen.getByTestId('emergency-mode-live'));

    expect(screen.getByTestId('emergency-fire')).toHaveAttribute('data-mode', 'live');
    expect((screen.getByPlaceholderText('LOCKDOWN') as HTMLInputElement).value).toBe('');
    expect(screen.getByTestId('emergency-fire')).toBeDisabled();
    // Enter on the emptied field sends nothing.
    fireEvent.keyDown(screen.getByPlaceholderText('LOCKDOWN'), { key: 'Enter' });
    expect(broadcastEmergency).not.toHaveBeenCalled();
  });

  it('a word typed for a live alert is emptied when the mode switches to DRILL', async () => {
    await renderModal();
    fireEvent.click(typeButton('Hold'));
    fireEvent.change(screen.getByPlaceholderText('HOLD'), { target: { value: 'HOLD' } });
    expect(screen.getByTestId('emergency-fire')).toBeEnabled();

    fireEvent.click(screen.getByTestId('emergency-mode-drill'));

    expect((screen.getByPlaceholderText('HOLD') as HTMLInputElement).value).toBe('');
    expect(screen.getByTestId('emergency-fire')).toBeDisabled();
  });

  it('choosing the mode that is already on keeps the word', async () => {
    await renderModal();
    fireEvent.click(screen.getByTestId('emergency-mode-drill'));
    fireEvent.click(typeButton('Hold'));
    fireEvent.change(screen.getByPlaceholderText('HOLD'), { target: { value: 'HOLD' } });
    fireEvent.click(screen.getByTestId('emergency-mode-drill'));
    expect((screen.getByPlaceholderText('HOLD') as HTMLInputElement).value).toBe('HOLD');
    expect(screen.getByTestId('emergency-fire')).toBeEnabled();
  });

  it('in DRILL the field is labelled with the drill button; in LIVE with the live one', async () => {
    await renderModal();
    fireEvent.click(typeButton('Lockdown'));
    expect(screen.getByPlaceholderText('LOCKDOWN')).toHaveAccessibleName(
      'Type LOCKDOWN to confirm, then press Enter or the Trigger Emergency button',
    );
    fireEvent.click(screen.getByTestId('emergency-mode-drill'));
    expect(screen.getByPlaceholderText('LOCKDOWN')).toHaveAccessibleName(
      'Type LOCKDOWN to confirm, then press Enter or Start Drill',
    );
  });
});

describe('"alert sent" survives the trigger window closing', () => {
  const LIVE = {
    alertId: 'ovr_gym', scopeType: 'group', scopeId: 'g-gym', targetName: 'Gym', tenantId: 't1', tenantName: null,
    type: 'LOCKDOWN', severity: 'CRITICAL', screenCount: 6, showingCount: 6, triggeredAt: '2026-10-05T10:00:00Z', isDrill: true,
  };

  it('Send another alert: the overlay speaks the result after the window has gone', async () => {
    useUIStore.setState({ isEmergencyActive: true });
    fetchActiveAlerts.mockResolvedValue([LIVE]);
    await act(async () => {
      render(wrap(<EmergencyOverlay />));
    });
    await waitFor(() => expect(screen.getByTestId('emergency-active-alerts')).toHaveTextContent('Gym'));

    fireEvent.click(screen.getByRole('button', { name: 'Send another alert' }));
    const d = await screen.findByRole('dialog');
    await waitFor(() => expect(within(d).getByTestId('emergency-target-label')).toHaveTextContent('All screens (24)'));
    fireEvent.click(within(d).getByTestId('emergency-mode-drill'));
    fireEvent.click(within(d).getByRole('button', { name: /^Hold/ }));
    fireEvent.change(within(d).getByPlaceholderText('HOLD'), { target: { value: 'HOLD' } });
    await act(async () => {
      fireEvent.click(within(d).getByTestId('emergency-fire'));
    });

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(broadcastEmergency).toHaveBeenCalledTimes(1);
    const spoken = screen
      .getAllByRole('status')
      .map((el) => el.textContent ?? '')
      .filter((text) => text.includes('Drill started: Hold on all 24 screens.'));
    expect(spoken).toHaveLength(1);
  });
});
