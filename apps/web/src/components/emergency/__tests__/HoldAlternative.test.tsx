/**
 * The arm-then-confirm guard itself (2026-12-02), apart from any page: the
 * confirmation can never act sooner than the hold it stands in for, a click
 * that ends a press is never an arming click, and an unanswered confirmation
 * withdraws itself.
 */
import { act, renderHook } from '@testing-library/react';
import { HOLD_ALTERNATIVE_EXPIRES_MS, useHoldAlternative } from '@/components/emergency/HoldAlternative';

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

function setUp() {
  const onExpire = jest.fn();
  const view = renderHook(() => useHoldAlternative<{ typeId: string }>({ holdMs: 3000, onExpire }));
  return { onExpire, view };
}

describe('useHoldAlternative', () => {
  it('take() returns nothing before the hold time, whatever the button says, and the payload once after', () => {
    const { view } = setUp();
    act(() => view.result.current.arm({ typeId: 'lockdown' }));
    expect(view.result.current.armed).toEqual({ typeId: 'lockdown' });
    expect(view.result.current.ready).toBe(false);

    act(() => {
      jest.advanceTimersByTime(2999);
    });
    let taken: unknown = 'unset';
    act(() => {
      taken = view.result.current.take();
    });
    expect(taken).toBeNull();
    // Still armed: an early Confirm does not cancel, it just does nothing.
    expect(view.result.current.armed).toEqual({ typeId: 'lockdown' });

    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(view.result.current.ready).toBe(true);
    act(() => {
      taken = view.result.current.take();
    });
    expect(taken).toEqual({ typeId: 'lockdown' });
    expect(view.result.current.armed).toBeNull();
    expect(view.result.current.ready).toBe(false);
  });

  it('a click within the press tail of the same control is the end of that press; any other click is not', () => {
    const { view } = setUp();
    const r = () => view.result.current;
    act(() => r().notePress('lockdown'));
    expect(r().pressEnds('lockdown')).toBe(true);
    // The press is used up by its own click.
    expect(r().pressEnds('lockdown')).toBe(false);
    // Another control's press does not cover this control's click.
    act(() => r().notePress('hold'));
    expect(r().pressEnds('lockdown')).toBe(false);
    // A press long ago does not cover a click now.
    act(() => r().notePress('lockdown'));
    act(() => {
      jest.advanceTimersByTime(5000);
    });
    expect(r().pressEnds('lockdown')).toBe(false);
  });

  it('a press held longer than the tail still owns the click its release produces', () => {
    const { view } = setUp();
    const r = () => view.result.current;
    // A finger kept down well past the hold: the click arrives right after the release.
    act(() => r().notePress('lockdown'));
    act(() => {
      jest.advanceTimersByTime(8000);
    });
    act(() => r().noteRelease('lockdown'));
    expect(r().pressEnds('lockdown')).toBe(true);
    // A release on one control never covers another control's click.
    act(() => r().notePress('hold'));
    act(() => {
      jest.advanceTimersByTime(8000);
    });
    act(() => r().noteRelease('hold'));
    expect(r().pressEnds('lockdown')).toBe(false);
    // A release with no press before it covers nothing.
    act(() => r().noteRelease('lockdown'));
    expect(r().pressEnds('lockdown')).toBe(false);
  });

  it('an unanswered confirmation withdraws itself after 30 s and says so', () => {
    const { view, onExpire } = setUp();
    act(() => view.result.current.arm({ typeId: 'evacuate' }));
    act(() => {
      jest.advanceTimersByTime(HOLD_ALTERNATIVE_EXPIRES_MS - 1);
    });
    expect(view.result.current.armed).not.toBeNull();
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(view.result.current.armed).toBeNull();
    expect(onExpire).toHaveBeenCalledWith({ typeId: 'evacuate' });
    let taken: unknown = 'unset';
    act(() => {
      taken = view.result.current.take();
    });
    expect(taken).toBeNull();
  });

  it('cancel() disarms: nothing can be taken afterwards', () => {
    const { view, onExpire } = setUp();
    act(() => view.result.current.arm({ typeId: 'hold' }));
    act(() => {
      jest.advanceTimersByTime(3000);
    });
    act(() => view.result.current.cancel());
    let taken: unknown = 'unset';
    act(() => {
      taken = view.result.current.take();
    });
    expect(taken).toBeNull();
    act(() => {
      jest.advanceTimersByTime(HOLD_ALTERNATIVE_EXPIRES_MS);
    });
    expect(onExpire).not.toHaveBeenCalled();
  });
});
