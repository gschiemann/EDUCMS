/**
 * A visitor's choices end the moment an alert takes the screen.
 *
 * The visitor's language, high contrast and the "Are you still there?"
 * notice used to end only on the idle return or when the template id changed
 * (a passive effect cleanup — after paint). While an alert was up, the
 * player's own emergency strings could render in the visitor's language and
 * the alert could paint one frame with the visitor's settings. The player now
 * ends the visit from a LAYOUT effect keyed on any emergency signal it
 * already has. It only READS those signals; no emergency logic changes.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as React from 'react';
import { act, render } from '@testing-library/react';
import { alertTakesScreen, useEndVisitOnAlert, type TouchAlertSignals } from '../touchVisitNotices';
import { TOUCH_BOARD_RESET_EVENT } from '@/lib/touch-board-reset';

const NONE: TouchAlertSignals = {
  activeEmergency: null,
  renderHold: false,
  playbackHold: false,
  pushedMessage: null,
  polledHeld: false,
  polledTakeover: false,
  playlistIsEmergency: false,
  emergencyTemplateReady: false,
};

describe('alertTakesScreen', () => {
  it('is false with no signal', () => {
    expect(alertTakesScreen(NONE)).toBe(false);
  });
  it('any one signal is enough', () => {
    const one: Partial<TouchAlertSignals>[] = [
      { activeEmergency: { type: 'LOCKDOWN' } },
      { renderHold: true },
      { playbackHold: true },
      { pushedMessage: { message: 'Shelter in place' } },
      { polledHeld: true },
      { polledTakeover: true },
      { playlistIsEmergency: true },
      { emergencyTemplateReady: true },
    ];
    for (const s of one) expect(alertTakesScreen({ ...NONE, ...s })).toBe(true);
  });
});

describe('useEndVisitOnAlert', () => {
  function Probe({ up, onEnd }: { up: boolean; onEnd: () => void }) {
    useEndVisitOnAlert(up, onEnd);
    return null;
  }
  // A later sibling's LAYOUT effect runs after the probe's layout effect but
  // before any passive effect: if the probe ended the visit in a passive
  // effect (after paint), this would see it not ended yet.
  function SeenAtLayout({ up, onEnd, seen }: { up: boolean; onEnd: jest.Mock; seen: number[] }) {
    React.useLayoutEffect(() => { if (up) seen.push(onEnd.mock.calls.length); }, [up, onEnd, seen]);
    return null;
  }

  it('ends the visit once when the alert comes up, from a layout effect, and not again while it stays', () => {
    const onEnd = jest.fn();
    const resets = jest.fn();
    const seen: number[] = [];
    const tree = (up: boolean) => (<><Probe up={up} onEnd={onEnd} /><SeenAtLayout up={up} onEnd={onEnd} seen={seen} /></>);
    window.addEventListener(TOUCH_BOARD_RESET_EVENT, resets);
    try {
      const { rerender } = render(tree(false));
      expect(onEnd).not.toHaveBeenCalled();
      expect(resets).not.toHaveBeenCalled();
      act(() => { rerender(tree(true)); });
      expect(seen).toEqual([1]);
      expect(onEnd).toHaveBeenCalledTimes(1);
      expect(resets).toHaveBeenCalledTimes(1);
      act(() => { rerender(tree(true)); });
      expect(onEnd).toHaveBeenCalledTimes(1);
      act(() => { rerender(tree(false)); });
      expect(resets).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(TOUCH_BOARD_RESET_EVENT, resets);
    }
  });

  it('a screen that boots into an alert ends any visit at once', () => {
    const onEnd = jest.fn();
    render(<Probe up onEnd={onEnd} />);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});

describe('page.tsx wiring (reads signals only)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'page.tsx'), 'utf8');
  it('feeds every emergency signal it has into alertTakesScreen', () => {
    const start = src.indexOf('const touchAlertUp = alertTakesScreen({');
    expect(start).toBeGreaterThan(-1);
    const call = src.slice(start, src.indexOf('});', start));
    for (const read of [
      'activeEmergency,',
      'renderHold: emergencyRenderHold,',
      'playbackHold: emergencyPlaybackHold,',
      'pushedMessage: pushedEmergencyMessage,',
      'polledHeld: polledEmergencyHeld,',
      'polledTakeover: polledEmergencyTakeover,',
      "playlistIsEmergency: playlist?.isEmergency === true,",
      'emergencyTemplateReady,',
    ]) expect(call).toContain(read);
  });
  it('hides the notice in the same layout effect', () => {
    expect(src).toContain('useEndVisitOnAlert(touchAlertUp, () => setStillThere(false));');
  });
});
