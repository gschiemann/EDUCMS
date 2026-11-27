/**
 * The typed confirmations on the alert path (2026-11-27): the trigger modal's
 * confirm word (live and drill) and the all-clear's CLEAR.
 *
 * A phone keyboard appends a space when a suggestion is accepted, so the field
 * held "LOCKDOWN " and the send button stayed disabled with the right word on
 * screen. Proven here on the real components:
 *   1. the word with whitespace at its ends confirms — button AND Enter;
 *   2. nothing else got easier: a partial word, a longer word, another type's
 *      word, a word with a space inside it and whitespace alone all stay
 *      refused, on the button and on Enter;
 *   3. the field turns the keyboard's rewriting off and states its own
 *      spellcheck choice, so the dashboard's focus-time default leaves it alone.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const broadcastEmergency = jest.fn();
const allClearEmergency = jest.fn();
jest.mock('@/actions/trigger-emergency', () => ({
  broadcastEmergency: (...args: unknown[]) => broadcastEmergency(...args),
  allClearEmergency: (...args: unknown[]) => allClearEmergency(...args),
}));
const fetchActiveAlerts = jest.fn();
jest.mock('@/lib/emergency-api', () => ({
  fetchEmergencyTargets: jest.fn(async () => ({
    tenantId: 't1', tenantName: 'Lincoln High', allScreensCount: 24, groups: [], screens: [],
  })),
  fetchActiveAlerts: (...args: unknown[]) => fetchActiveAlerts(...args),
}));
jest.mock('@/hooks/use-api', () => ({
  useTenantStatus: () => ({ data: { emergencyStatus: 'INACTIVE', emergencyScopedAlertActive: true } }),
}));
jest.mock('@sentry/nextjs', () => ({ captureException: jest.fn() }));

import { EmergencyTriggerModal } from '@/components/emergency/EmergencyTriggerModal';
import { EmergencyOverlay } from '@/components/layout/EmergencyOverlay';
import { CONFIRM_INPUT_PROPS, confirmMatches } from '@/lib/emergency-confirm';
import { installSpellcheckDefault, shouldSpellcheck } from '@/lib/spellcheck-default';
import { useUIStore } from '@/store/ui-store';

/** Everything that must stay refused for the word LOCKDOWN / CLEAR. */
const WRONG_FOR = (word: string, other: string) => [
  '',
  ' ',
  '   ',
  word.slice(0, -1), // partial
  `${word.slice(0, -1)} `, // partial + space
  `${word}S`, // longer
  `${word} ${word}`, // twice
  `${word.slice(0, 2)} ${word.slice(2)}`, // a space inside the word
  `${word} X`,
  `X ${word}`,
  other, // another confirm word
  `${other} `,
];

const ENDS = (word: string) => [word, `${word} `, ` ${word}`, `  ${word}  `, `${word} `, `${word}\t`, `${word}\n`];

function wrap(node: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{node}</QueryClientProvider>;
}

function expectKeyboardRewritingOff(input: HTMLElement) {
  expect(input).toHaveAttribute('autocorrect', 'off');
  expect(input).toHaveAttribute('autocapitalize', 'characters');
  expect(input).toHaveAttribute('autocomplete', 'off');
  expect(input).toHaveAttribute('spellcheck', 'false');
}

beforeEach(() => {
  broadcastEmergency.mockReset();
  broadcastEmergency.mockResolvedValue({ success: true, overrideId: 'ovr_1' });
  allClearEmergency.mockReset();
  allClearEmergency.mockResolvedValue({ success: true });
  fetchActiveAlerts.mockReset();
  fetchActiveAlerts.mockResolvedValue([]);
  useUIStore.setState({
    token: 'tok',
    user: { id: 'u1', email: 'a@b.test', role: 'SCHOOL_ADMIN', tenantId: 't1' } as ReturnType<typeof useUIStore.getState>['user'],
    isEmergencyActive: false,
    activeEmergencyOverrideId: null,
  });
});

describe('confirmMatches — ends only, the word exactly', () => {
  it.each(ENDS('LOCKDOWN'))('accepts %j for LOCKDOWN', (typed) => {
    expect(confirmMatches(typed, 'LOCKDOWN')).toBe(true);
  });

  it.each(WRONG_FOR('LOCKDOWN', 'HOLD'))('refuses %j for LOCKDOWN', (typed) => {
    expect(confirmMatches(typed, 'LOCKDOWN')).toBe(false);
  });

  it('does no case folding of its own, and never matches an empty or missing word', () => {
    expect(confirmMatches('lockdown', 'LOCKDOWN')).toBe(false);
    expect(confirmMatches('Lockdown ', 'LOCKDOWN')).toBe(false);
    expect(confirmMatches('', '')).toBe(false);
    expect(confirmMatches('   ', '')).toBe(false);
    expect(confirmMatches(null, 'CLEAR')).toBe(false);
    expect(confirmMatches(undefined, 'CLEAR')).toBe(false);
    expect(confirmMatches('CLEAR', undefined)).toBe(false);
  });

  it('the shared attributes turn autocorrect, autofill and spell check off', () => {
    expect(CONFIRM_INPUT_PROPS).toEqual({
      autoCorrect: 'off', autoCapitalize: 'characters', autoComplete: 'off', spellCheck: false,
    });
  });
});

describe('EmergencyTriggerModal — the typed confirm word', () => {
  async function open(mode: 'live' | 'drill') {
    const onClose = jest.fn();
    await act(async () => {
      render(wrap(<EmergencyTriggerModal onClose={onClose} />));
    });
    await waitFor(() => expect(screen.getByTestId('emergency-target-label')).toHaveTextContent('All screens (24)'));
    if (mode === 'drill') fireEvent.click(screen.getByTestId('emergency-mode-drill'));
    fireEvent.click(screen.getByRole('button', { name: /^Lockdown/ }));
    return { onClose, input: screen.getByPlaceholderText('LOCKDOWN'), fire: screen.getByTestId('emergency-fire') };
  }

  it('the field turns the keyboard off and the spell-check default leaves it alone', async () => {
    const uninstall = installSpellcheckDefault(document);
    try {
      const { input } = await open('drill');
      expectKeyboardRewritingOff(input);
      expect(shouldSpellcheck(input)).toBe(false);
      act(() => {
        input.blur();
        input.focus();
      });
      expect(input).toHaveAttribute('spellcheck', 'false');
    } finally {
      uninstall();
    }
  });

  it.each(['lockdown ', ' lockdown', '  LOCKDOWN  ', 'lockdown '])(
    'DRILL: %j enables the button and starts the drill',
    async (typed) => {
      const { input, fire, onClose } = await open('drill');
      expect(fire).toBeDisabled();
      fireEvent.change(input, { target: { value: typed } });
      expect(fire).toBeEnabled();
      await act(async () => {
        fireEvent.click(fire);
      });
      expect(broadcastEmergency).toHaveBeenCalledTimes(1);
      expect(broadcastEmergency.mock.calls[0][0]).toEqual({
        schoolId: 't1', type: 'lockdown', triggeredBy: 'u1', token: 'tok', isDrill: true,
      });
      expect(onClose).toHaveBeenCalled();
    },
  );

  it('LIVE: the word with a trailing space sends exactly the request it always sent', async () => {
    const { input, fire } = await open('live');
    fireEvent.change(input, { target: { value: 'lockdown ' } });
    expect(fire).toBeEnabled();
    await act(async () => {
      fireEvent.click(fire);
    });
    expect(broadcastEmergency.mock.calls[0][0]).toEqual({ schoolId: 't1', type: 'lockdown', triggeredBy: 'u1', token: 'tok' });
  });

  it('Enter uses the same comparison: a trailing space sends, once', async () => {
    const { input } = await open('drill');
    fireEvent.change(input, { target: { value: 'lockdown ' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    expect(broadcastEmergency).toHaveBeenCalledTimes(1);
  });

  it.each(WRONG_FOR('LOCKDOWN', 'HOLD'))('%j stays refused: button disabled, Enter and a forced click send nothing', async (typed) => {
    const { input, fire } = await open('drill');
    fireEvent.change(input, { target: { value: typed } });
    expect(fire).toBeDisabled();
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
      fireEvent.click(fire);
    });
    expect(broadcastEmergency).not.toHaveBeenCalled();
  });
});

describe('EmergencyOverlay — the typed CLEAR', () => {
  const DRILL = {
    alertId: 'ovr_gym', scopeType: 'group', scopeId: 'g-gym', targetName: 'Gym', tenantId: 't1', tenantName: null,
    type: 'LOCKDOWN', severity: 'CRITICAL', screenCount: 6, showingCount: 6, triggeredAt: '2026-10-05T10:00:00Z', isDrill: true,
  };

  async function open() {
    useUIStore.setState({ isEmergencyActive: true });
    fetchActiveAlerts.mockResolvedValue([DRILL]);
    await act(async () => {
      render(wrap(<EmergencyOverlay />));
    });
    await waitFor(() => expect(screen.getByTestId('emergency-active-alerts')).toHaveTextContent('Gym'));
    return { input: document.getElementById('all-clear-input') as HTMLInputElement, end: screen.getByTestId('emergency-overlay-terminate') };
  }

  it('the field turns the keyboard off and the spell-check default leaves it alone', async () => {
    const uninstall = installSpellcheckDefault(document);
    try {
      const { input } = await open();
      expectKeyboardRewritingOff(input);
      expect(shouldSpellcheck(input)).toBe(false);
      act(() => {
        input.blur();
        input.focus();
      });
      expect(input).toHaveAttribute('spellcheck', 'false');
    } finally {
      uninstall();
    }
  });

  it.each(['clear ', ' clear', '  CLEAR  '])('%j enables End Drill and ends exactly that drill', async (typed) => {
    const { input, end } = await open();
    expect(end).toBeDisabled();
    fireEvent.change(input, { target: { value: typed } });
    expect(end).toBeEnabled();
    await act(async () => {
      fireEvent.click(end);
    });
    expect(allClearEmergency).toHaveBeenCalledTimes(1);
    expect(allClearEmergency.mock.calls[0][0]).toMatchObject({ overrideId: 'ovr_gym', scopeType: 'group', scopeId: 'g-gym', isDrill: true });
  });

  it('Enter uses the same comparison: a trailing space ends the drill, once', async () => {
    const { input } = await open();
    fireEvent.change(input, { target: { value: 'clear ' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    expect(allClearEmergency).toHaveBeenCalledTimes(1);
  });

  it.each(WRONG_FOR('CLEAR', 'LOCKDOWN'))('%j stays refused: button disabled, Enter and a forced click send nothing', async (typed) => {
    const { input, end } = await open();
    fireEvent.change(input, { target: { value: typed } });
    expect(end).toBeDisabled();
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
      fireEvent.click(end);
    });
    expect(allClearEmergency).not.toHaveBeenCalled();
  });
});
