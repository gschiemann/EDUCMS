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
 *      spellcheck choice, so the dashboard's focus-time default leaves it alone;
 *   4. the Enter that commits an IME composition sends nothing and ends
 *      nothing, live or drill; the plain Enter after it sends once;
 *   5. the field never rewrites what was typed (the capitals are CSS), so a
 *      keyboard that is still composing the word is left alone;
 *   6. the handler's own guard refuses a wrong word when it is called
 *      directly, past the disabled button.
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
  fetchActiveAlertsForConfirm: jest.fn(async () => ({ stacks: true, alerts: [] })),
}));
jest.mock('@/hooks/use-api', () => ({
  useTenantStatus: () => ({ data: { emergencyStatus: 'INACTIVE', emergencyScopedAlertActive: true } }),
}));
jest.mock('@sentry/nextjs', () => ({ captureException: jest.fn() }));

import { EmergencyTriggerModal } from '@/components/emergency/EmergencyTriggerModal';
import { EmergencyOverlay } from '@/components/layout/EmergencyOverlay';
import { CONFIRM_INPUT_PROPS, confirmMatches, isConfirmEnter, typedConfirms } from '@/lib/emergency-confirm';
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

// A no-break space, written as an escape so it cannot be mistaken for a space.
const NBSP = '\u00a0';
const ENDS = (word: string) => [word, `${word} `, ` ${word}`, `  ${word}  `, `${word}${NBSP}`, `${word}\t`, `${word}\n`, `\t${NBSP}${word}`];

/** The shapes of the Enter that commits an IME composition (the last is Safari's). */
const IME_ENTERS = [
  { key: 'Enter', isComposing: true, keyCode: 229 },
  { key: 'Enter', isComposing: true, keyCode: 13 },
  { key: 'Enter', keyCode: 229 },
];

/**
 * Call the button's own click handler, past `disabled`. React never delivers
 * a click to a disabled button, so clicking one proves only that it is
 * disabled; this reaches the guard inside the handler itself.
 */
function callClickHandlerDirectly(button: HTMLElement) {
  const key = Object.keys(button).find((k) => k.startsWith('__reactProps$'));
  if (!key) throw new Error('no React props on the button');
  const { onClick } = (button as unknown as Record<string, { onClick?: (e: unknown) => void }>)[key];
  if (typeof onClick !== 'function') throw new Error('the button has no click handler');
  onClick({ preventDefault() {}, stopPropagation() {} });
}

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
    user: { id: 'u1', email: 'operator', role: 'SCHOOL_ADMIN', tenantId: 't1' } as ReturnType<typeof useUIStore.getState>['user'],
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

  it('typedConfirms is the same comparison on the value as typed, upper-cased', () => {
    for (const typed of ENDS('LOCKDOWN')) {
      expect(typedConfirms(typed, 'LOCKDOWN')).toBe(true);
      expect(typedConfirms(typed.toLowerCase(), 'LOCKDOWN')).toBe(true);
    }
    for (const typed of WRONG_FOR('LOCKDOWN', 'HOLD')) {
      expect(typedConfirms(typed, 'LOCKDOWN')).toBe(false);
      expect(typedConfirms(typed.toLowerCase(), 'LOCKDOWN')).toBe(false);
    }
    // Look-alikes are not the letter: full-width, the Turkish dotted capital, a zero-width space.
    expect(typedConfirms('\uff2c\uff2f\uff23\uff2b\uff24\uff2f\uff37\uff2e', 'LOCKDOWN')).toBe(false);
    expect(typedConfirms('MED\u0130CAL', 'MEDICAL')).toBe(false);
    expect(typedConfirms('LOCKDOWN\u200b', 'LOCKDOWN')).toBe(false);
    expect(typedConfirms('', '')).toBe(false);
    expect(typedConfirms(null, 'CLEAR')).toBe(false);
    expect(typedConfirms(undefined, 'CLEAR')).toBe(false);
    expect(typedConfirms('clear', undefined)).toBe(false);
  });

  it('isConfirmEnter: a plain Enter submits; the Enter that commits an IME composition does not', () => {
    expect(isConfirmEnter({ key: 'Enter' })).toBe(true);
    expect(isConfirmEnter({ key: 'Enter', keyCode: 13, nativeEvent: { isComposing: false } })).toBe(true);
    expect(isConfirmEnter({ key: 'Enter', keyCode: 13, nativeEvent: { isComposing: true } })).toBe(false);
    expect(isConfirmEnter({ key: 'Enter', keyCode: 13, isComposing: true })).toBe(false);
    expect(isConfirmEnter({ key: 'Enter', keyCode: 229, nativeEvent: { isComposing: false } })).toBe(false);
    expect(isConfirmEnter({ key: 'Enter', keyCode: 229 })).toBe(false);
    expect(isConfirmEnter({ key: 'a', keyCode: 65 })).toBe(false);
    expect(isConfirmEnter({ key: ' ', keyCode: 32 })).toBe(false);
    expect(isConfirmEnter({ key: 'Process', keyCode: 229 })).toBe(false);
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

  it.each(['lockdown ', ' lockdown', '  LOCKDOWN  ', `lockdown${NBSP}`])(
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

  it.each(['live', 'drill'] as const)('%s: the Enter that commits an IME composition sends nothing; the plain Enter after it sends once', async (mode) => {
    const { input } = await open(mode);
    fireEvent.change(input, { target: { value: 'lockdown' } });
    for (const imeEnter of IME_ENTERS) {
      await act(async () => {
        fireEvent.keyDown(input, imeEnter);
      });
      expect(broadcastEmergency).not.toHaveBeenCalled();
    }
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 });
    });
    expect(broadcastEmergency).toHaveBeenCalledTimes(1);
    expect(broadcastEmergency.mock.calls[0][0]).toEqual(
      mode === 'live'
        ? { schoolId: 't1', type: 'lockdown', triggeredBy: 'u1', token: 'tok' }
        : { schoolId: 't1', type: 'lockdown', triggeredBy: 'u1', token: 'tok', isDrill: true },
    );
  });

  it('the field never rewrites what was typed: the value stays as typed, the capitals are CSS, and it still confirms', async () => {
    const { input, fire } = await open('drill');
    for (const typed of ['l', 'lo', 'lockdow', 'lockdown']) {
      fireEvent.change(input, { target: { value: typed } });
      expect(input).toHaveValue(typed);
    }
    expect(input).toHaveClass('uppercase');
    expect(fire).toBeEnabled();
    fireEvent.change(input, { target: { value: 'Lockdown ' } });
    expect(input).toHaveValue('Lockdown ');
    expect(fire).toBeEnabled();
  });

  // Both modes: LIVE is the mode that sends a real alert, and its comparison
  // was rewritten too (the button, handleTrigger's guard and the Enter path).
  it.each((['live', 'drill'] as const).flatMap((mode) => WRONG_FOR('LOCKDOWN', 'HOLD').map((typed) => [mode, typed] as const)))(
    '%s: %j stays refused: button disabled, Enter and the handler called directly send nothing', async (mode, typed) => {
    const { input, fire } = await open(mode);
    fireEvent.change(input, { target: { value: typed } });
    expect(fire).toBeDisabled();
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
      fireEvent.click(fire);
      callClickHandlerDirectly(fire);
    });
    expect(broadcastEmergency).not.toHaveBeenCalled();
  });

  it('control: the handler called directly does send when the word is right', async () => {
    const { input, fire } = await open('drill');
    fireEvent.change(input, { target: { value: 'lockdown ' } });
    await act(async () => {
      callClickHandlerDirectly(fire);
    });
    expect(broadcastEmergency).toHaveBeenCalledTimes(1);
  });
});

describe('EmergencyOverlay — the typed CLEAR', () => {
  const DRILL = {
    alertId: 'ovr_gym', scopeType: 'group', scopeId: 'g-gym', targetName: 'Gym', tenantId: 't1', tenantName: null,
    type: 'LOCKDOWN', severity: 'CRITICAL', screenCount: 6, showingCount: 6, triggeredAt: '2026-10-05T10:00:00Z', isDrill: true,
  };

  // A LIVE alert's all-clear ("Terminate Emergency") takes the same typed CLEAR.
  const LIVE = { ...DRILL, alertId: 'ovr_gym_live', isDrill: false };

  async function open(alert: typeof DRILL = DRILL) {
    useUIStore.setState({ isEmergencyActive: true });
    fetchActiveAlerts.mockResolvedValue([alert]);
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

  it('the Enter that commits an IME composition ends nothing; the plain Enter after it ends the drill once', async () => {
    const { input } = await open();
    fireEvent.change(input, { target: { value: 'clear' } });
    for (const imeEnter of IME_ENTERS) {
      await act(async () => {
        fireEvent.keyDown(input, imeEnter);
      });
      expect(allClearEmergency).not.toHaveBeenCalled();
    }
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 });
    });
    expect(allClearEmergency).toHaveBeenCalledTimes(1);
  });

  it('the field never rewrites what was typed: the value stays as typed, the capitals are CSS, and it still confirms', async () => {
    const { input, end } = await open();
    for (const typed of ['c', 'cl', 'clea', 'clear']) {
      fireEvent.change(input, { target: { value: typed } });
      expect(input).toHaveValue(typed);
    }
    expect(input).toHaveClass('uppercase');
    expect(end).toBeEnabled();
    fireEvent.change(input, { target: { value: 'Clear ' } });
    expect(input).toHaveValue('Clear ');
    expect(end).toBeEnabled();
  });

  it.each((['live', 'drill'] as const).flatMap((mode) => WRONG_FOR('CLEAR', 'LOCKDOWN').map((typed) => [mode, typed] as const)))(
    '%s alert: %j stays refused: button disabled, Enter and the handler called directly send nothing', async (mode, typed) => {
    const { input, end } = await open(mode === 'live' ? LIVE : DRILL);
    fireEvent.change(input, { target: { value: typed } });
    expect(end).toBeDisabled();
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
      fireEvent.click(end);
      callClickHandlerDirectly(end);
    });
    expect(allClearEmergency).not.toHaveBeenCalled();
  });

  it('control: the handler called directly does end the drill when CLEAR is typed', async () => {
    const { input, end } = await open();
    fireEvent.change(input, { target: { value: 'clear ' } });
    await act(async () => {
      callClickHandlerDirectly(end);
    });
    expect(allClearEmergency).toHaveBeenCalledTimes(1);
  });
});
