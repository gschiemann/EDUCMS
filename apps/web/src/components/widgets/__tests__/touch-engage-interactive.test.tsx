/**
 * Touch & Engage widgets that work on the glass (2026-12-11).
 *
 * Feedback smileys, Trivia and Spin-to-Win used to be pictures: no state, no
 * tap handlers. They now count taps through the Quick Poll tally path
 * (touchTally.ts — on the screen, no endpoint), and the Donation thermometer
 * shows the goal / amount / currency the operator typed. `recordTally` is
 * mocked here so each test can see exactly what a tap counts.
 */
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';

jest.mock('../v2/touchTally', () => {
  const actual = jest.requireActual('../v2/touchTally');
  return { ...actual, recordTally: jest.fn(actual.recordTally) };
});

import { recordTally, addVote, tallyShare, tallyTotal, readTally, __resetTallies } from '../v2/touchTally';
import { NpsSmileyWidget, smileyTallyKey, smileyThanksMs } from '../v2/NpsSmileyWidget';
import { TriviaGameWidget, resolveTrivia, triviaTallyKey, TRIVIA_SAMPLE_QUESTION } from '../v2/TriviaGameWidget';
import {
  SpinToWinWidget, planSpin, segmentAtPointer, spinSegments, spinTallyKey, __setSpinRandom, SPIN_MS, SPIN_RESULT_MS,
  spinCooldownMs, SPIN_DEFAULT_COOLDOWN_SEC,
} from '../v2/SpinToWinWidget';
import { announceTouchBoardReset } from '@/lib/touch-board-reset';
import { DonationThermometerWidget, thermometerNumbers, formatMoney } from '../v2/DonationThermometerWidget';
// The registry still imports these names from the old module.
import * as Engage from '../v2/TouchEngageWidgets';

const tally = recordTally as jest.MockedFunction<typeof recordTally>;

beforeEach(() => {
  tally.mockClear();
  __resetTallies();
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
  __setSpinRandom();
});

describe('touchTally — the screen-local count', () => {
  it('adds votes without mutating, totals and shares', () => {
    const a = {};
    const b = addVote(a, 'x');
    const c = addVote(addVote(b, 'x'), 'y');
    expect(a).toEqual({});
    expect(c).toEqual({ x: 2, y: 1 });
    expect(tallyTotal(c)).toBe(3);
    expect(tallyShare(c, 'x')).toBe(67);
    expect(tallyShare({}, 'x')).toBe(0);
  });

  it('keeps a count per key for the life of the page', () => {
    recordTally('k', 'a');
    recordTally('k', 'a');
    recordTally('other', 'a');
    expect(readTally('k')).toEqual({ a: 2 });
    expect(readTally('other')).toEqual({ a: 1 });
    expect(readTally('none')).toEqual({});
  });
});

describe('re-exports keep the registry import working', () => {
  it('exposes the four widgets from TouchEngageWidgets', () => {
    expect(Engage.NpsSmileyWidget).toBe(NpsSmileyWidget);
    expect(Engage.TriviaGameWidget).toBe(TriviaGameWidget);
    expect(Engage.SpinToWinWidget).toBe(SpinToWinWidget);
    expect(Engage.DonationThermometerWidget).toBe(DonationThermometerWidget);
  });
});

describe('Feedback smileys', () => {
  it('a tap counts the face under the question and shows thanks, then the question returns', () => {
    render(<NpsSmileyWidget config={{ question: 'How was lunch?', thanksSec: 3 }} live height={480} />);
    fireEvent.click(screen.getByTestId('smiley-5'));
    expect(tally).toHaveBeenCalledTimes(1);
    expect(tally).toHaveBeenCalledWith(smileyTallyKey('How was lunch?'), '5');
    expect(screen.getByTestId('smiley-thanks').textContent).toContain('Thank you!');
    // A second tap while the thank-you is up is not counted.
    expect(screen.queryByTestId('smiley-4')).toBeNull();
    act(() => { jest.advanceTimersByTime(3000); });
    expect(screen.queryByTestId('smiley-thanks')).toBeNull();
    expect(screen.getByText('How was lunch?')).toBeTruthy();
  });

  it('never tells the visitor their answer was counted — nothing stores or reports it yet', () => {
    render(<NpsSmileyWidget config={{}} live />);
    fireEvent.click(screen.getByTestId('smiley-4'));
    const thanks = screen.getByTestId('smiley-thanks').textContent || '';
    expect(thanks).not.toMatch(/counted/i);
    expect(thanks).toMatch(/not stored or reported/i);
  });

  it('shows the operator’s own thank-you text', () => {
    render(<NpsSmileyWidget config={{ thanks: 'Merci!' }} live />);
    fireEvent.click(screen.getByTestId('smiley-1'));
    expect(screen.getByTestId('smiley-thanks').textContent).toContain('Merci!');
  });

  it('counts nothing in the builder canvas or a palette thumbnail', () => {
    const { unmount } = render(<NpsSmileyWidget config={{}} live={false} />);
    fireEvent.click(screen.getByTestId('smiley-3'));
    unmount();
    render(<NpsSmileyWidget config={{ _thumb: true }} />);
    fireEvent.click(screen.getByTestId('smiley-3'));
    expect(tally).not.toHaveBeenCalled();
    expect(screen.queryByTestId('smiley-thanks')).toBeNull();
  });

  it('clamps the thank-you time', () => {
    expect(smileyThanksMs({})).toBe(4000);
    expect(smileyThanksMs({ thanksSec: 0.2 })).toBe(1000);
    expect(smileyThanksMs({ thanksSec: 999 })).toBe(30000);
  });
});

describe('Trivia', () => {
  const fb = { question: 'Sample?', options: ['A1', 'B1', 'C1', 'D1'] };

  it('resolves the right answer, dropping blank answers', () => {
    const g = resolveTrivia({ question: 'Q', options: ['Red', '', 'Blue', 'Green'], correctIndex: 2 }, fb);
    expect(g.options).toEqual(['Red', 'Blue', 'Green']);
    expect(g.options[g.correctIndex]).toBe('Blue');
  });

  it('plays the sample’s real answer on a board saved before the right answer could be chosen', () => {
    const g = resolveTrivia({ question: TRIVIA_SAMPLE_QUESTION, options: ['Venus', 'Mercury', 'Mars', 'Jupiter'] }, fb);
    expect(g.options[g.correctIndex]).toBe('Mercury');
    // An operator's own question without a chosen answer falls back to the first.
    expect(resolveTrivia({ question: 'Own?', options: ['x', 'y'] }, fb).correctIndex).toBe(0);
  });

  it('a right answer marked on a blank (or missing) answer gives no verdict, never calls another answer right', () => {
    expect(resolveTrivia({ question: 'Q', options: ['x', ''], correctIndex: 1 }, fb).correctIndex).toBe(-1);
    expect(resolveTrivia({ question: 'Q', options: ['x', 'y'], correctIndex: 7 }, fb).correctIndex).toBe(-1);
    render(<TriviaGameWidget config={{ question: 'Q?', options: ['x', ''], correctIndex: 1 }} live />);
    fireEvent.click(screen.getByTestId('trivia-answer-0'));
    expect(screen.getByTestId('trivia-result').textContent).toBe('Thanks for answering!');
    expect(tally).not.toHaveBeenCalled();
  });

  it('keeps each answer’s editor letter when a blank answer is dropped', () => {
    const g = resolveTrivia({ question: 'Q', options: ['Red', '', 'Blue'], correctIndex: 2 }, fb);
    expect(g.letters).toEqual(['A', 'C']);
    render(<TriviaGameWidget config={{ question: 'Q', options: ['Red', '', 'Blue'], correctIndex: 2 }} live />);
    expect(screen.getByTestId('trivia-answer-1').textContent).toContain('C');
  });

  it('a right tap says Correct and counts right', () => {
    render(<TriviaGameWidget config={{ question: 'Capital of France?', options: ['Lyon', 'Paris'], correctIndex: 1 }} live />);
    fireEvent.click(screen.getByTestId('trivia-answer-1'));
    expect(screen.getByTestId('trivia-result').textContent).toBe('Correct!');
    expect(tally).toHaveBeenCalledWith(triviaTallyKey('Capital of France?'), 'right');
  });

  it('a wrong tap names the right answer, counts wrong, then resets showing the score', () => {
    render(<TriviaGameWidget config={{ question: 'Capital of France?', options: ['Lyon', 'Paris'], correctIndex: 1, revealSec: 2 }} live />);
    fireEvent.click(screen.getByTestId('trivia-answer-0'));
    expect(screen.getByTestId('trivia-result').textContent).toBe('Not quite. The answer is Paris.');
    expect(tally).toHaveBeenCalledWith(triviaTallyKey('Capital of France?'), 'wrong');
    // Locked while the result is up.
    fireEvent.click(screen.getByTestId('trivia-answer-1'));
    expect(tally).toHaveBeenCalledTimes(1);
    act(() => { jest.advanceTimersByTime(2000); });
    expect(screen.getByTestId('trivia-result').textContent).toBe('0 of 1 answered right on this screen.');
  });

  it('counts nothing when counting is switched off, and still shows the result', () => {
    render(<TriviaGameWidget config={{ question: 'Q?', options: ['a', 'b'], correctIndex: 0, countAnswers: false }} live />);
    fireEvent.click(screen.getByTestId('trivia-answer-0'));
    expect(screen.getByTestId('trivia-result').textContent).toBe('Correct!');
    expect(tally).not.toHaveBeenCalled();
  });

  it('is inert in the builder canvas', () => {
    render(<TriviaGameWidget config={{}} live={false} />);
    fireEvent.click(screen.getByTestId('trivia-answer-0'));
    expect(tally).not.toHaveBeenCalled();
    expect(screen.getByTestId('trivia-result').textContent).toBe('Tap an answer.');
  });
});

describe('Spin-to-Win', () => {
  it('planSpin always lands the chosen segment under the pointer, turning forward', () => {
    for (let n = 2; n <= 8; n++) {
      for (const rand of [0, 0.01, 0.37, 0.5, 0.74, 0.999]) {
        for (const from of [0, 123, 1800, 4031.25]) {
          const plan = planSpin(n, rand, from);
          expect(plan.index).toBe(Math.floor(rand * n));
          expect(segmentAtPointer(plan.rotation, n)).toBe(plan.index);
          expect(plan.rotation - from).toBeGreaterThanOrEqual(5 * 360 - 360);
          expect(plan.rotation).toBeGreaterThan(from);
        }
      }
    }
    // A bad random value still picks a real segment.
    expect(planSpin(4, 1, 0).index).toBe(3);
    expect(planSpin(4, NaN, 0).index).toBe(0);
  });

  it('uses the operator’s segments when there are at least two, else the samples', () => {
    const samples = [{ label: 's1', color: '#000' }, { label: 's2', color: '#111' }];
    expect(spinSegments({ prizes: [{ label: 'Only', color: '#f00' }] }, samples)).toEqual(samples);
    expect(spinSegments({ prizes: [{ label: ' A ', color: '#f00' }, { label: '', color: '#0f0' }, { label: 'B', color: '' }] }, samples))
      .toEqual([{ label: 'A', color: '#f00' }, { label: 'B', color: '#a3a3a3' }]); // a missing colour follows its slot
  });

  it('a tap spins, stops on the planned prize, announces and counts it', () => {
    __setSpinRandom(() => 0.6); // 3 segments → index 1
    const prizes = [{ label: 'Sticker', color: '#f00' }, { label: 'Pencil', color: '#0f0' }, { label: 'Hat', color: '#00f' }];
    render(<SpinToWinWidget config={{ prizes }} live />);
    fireEvent.click(screen.getByTestId('spin-button'));
    expect(screen.getByTestId('spin-result').textContent).toBe('Spinning…');
    const rotation = Number(screen.getByTestId('spin-wheel').getAttribute('data-rotation'));
    expect(segmentAtPointer(rotation, 3)).toBe(1);
    expect(tally).not.toHaveBeenCalled();
    // A second tap mid-spin does nothing.
    fireEvent.click(screen.getByTestId('spin-wheel'));
    act(() => { jest.advanceTimersByTime(SPIN_MS); });
    expect(screen.getByTestId('spin-result').textContent).toBe('You got: Pencil');
    expect(tally).toHaveBeenCalledTimes(1);
    expect(tally).toHaveBeenCalledWith(spinTallyKey(prizes), 'Pencil');
    expect(screen.getByTestId('spin-button').textContent).toBe('Spin again');
    act(() => { jest.advanceTimersByTime(SPIN_RESULT_MS); });
    expect(screen.getByTestId('spin-button').textContent).toBe('Tap to spin');
  });

  it('waits a short cool-down after a result before it can spin again', () => {
    __setSpinRandom(() => 0.1);
    const prizes = [{ label: 'A', color: '#f00' }, { label: 'B', color: '#0f0' }];
    render(<SpinToWinWidget config={{ prizes, cooldownSec: 3 }} live />);
    fireEvent.click(screen.getByTestId('spin-button'));
    act(() => { jest.advanceTimersByTime(SPIN_MS); });
    expect(screen.getByTestId('spin-result').textContent).toBe('You got: A');
    const before = screen.getByTestId('spin-wheel').getAttribute('data-rotation');
    // Straight after the result: a tap on the button or the wheel does nothing.
    expect(screen.getByTestId('spin-button')).toBeDisabled();
    fireEvent.click(screen.getByTestId('spin-wheel'));
    expect(screen.getByTestId('spin-wheel').getAttribute('data-rotation')).toBe(before);
    act(() => { jest.advanceTimersByTime(2999); });
    fireEvent.click(screen.getByTestId('spin-wheel'));
    expect(screen.getByTestId('spin-wheel').getAttribute('data-rotation')).toBe(before);
    act(() => { jest.advanceTimersByTime(1); });
    expect(screen.getByTestId('spin-button')).not.toBeDisabled();
    expect(screen.getByTestId('spin-button').textContent).toBe('Spin again');
    fireEvent.click(screen.getByTestId('spin-button'));
    expect(screen.getByTestId('spin-result').textContent).toBe('Spinning…');
  });

  it('cool-down defaults to a few seconds and is clamped', () => {
    expect(SPIN_DEFAULT_COOLDOWN_SEC).toBeGreaterThanOrEqual(2);
    expect(SPIN_DEFAULT_COOLDOWN_SEC).toBeLessThanOrEqual(5);
    expect(spinCooldownMs({})).toBe(SPIN_DEFAULT_COOLDOWN_SEC * 1000);
    expect(spinCooldownMs({ cooldownSec: 0 })).toBe(0);
    expect(spinCooldownMs({ cooldownSec: -4 })).toBe(SPIN_DEFAULT_COOLDOWN_SEC * 1000);
    expect(spinCooldownMs({ cooldownSec: 999 })).toBe(30000);
    expect(spinCooldownMs({ cooldownSec: 'x' as unknown as number })).toBe(SPIN_DEFAULT_COOLDOWN_SEC * 1000);
  });

  it('an idle return mid-spin leaves a wheel that spins for the next visitor', () => {
    __setSpinRandom(() => 0.1);
    render(<SpinToWinWidget config={{}} live />);
    fireEvent.click(screen.getByTestId('spin-button'));
    expect(screen.getByTestId('spin-result').textContent).toBe('Spinning…');
    act(() => { announceTouchBoardReset(); });
    expect(screen.getByTestId('spin-result').textContent).toBe('Tap the wheel or the button to spin.');
    expect(screen.getByTestId('spin-button')).not.toBeDisabled();
    // The interrupted spin never lands a result later.
    act(() => { jest.advanceTimersByTime(SPIN_MS + SPIN_RESULT_MS); });
    expect(tally).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('spin-button'));
    expect(screen.getByTestId('spin-result').textContent).toBe('Spinning…');
  });

  it('unmounting mid-spin (the player remounts zones on the idle return) leaves no timer behind', () => {
    const { unmount } = render(<SpinToWinWidget config={{}} live />);
    fireEvent.click(screen.getByTestId('spin-button'));
    unmount();
    act(() => { jest.advanceTimersByTime(SPIN_MS + SPIN_RESULT_MS); });
    expect(tally).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('is inert in the builder canvas', () => {
    render(<SpinToWinWidget config={{}} live={false} />);
    fireEvent.click(screen.getByTestId('spin-button'));
    act(() => { jest.advanceTimersByTime(SPIN_MS); });
    expect(tally).not.toHaveBeenCalled();
    expect(screen.getByTestId('spin-wheel').getAttribute('data-rotation')).toBe('0');
  });
});

describe('Donation thermometer', () => {
  it('derives a safe percentage from any saved value', () => {
    expect(thermometerNumbers({ goal: 1000, raised: 250 })).toEqual({ goal: 1000, raised: 250, pct: 0.25 });
    expect(thermometerNumbers({ goal: 100, raised: 500 }).pct).toBe(1);
    expect(thermometerNumbers({ goal: 0, raised: 0 }).pct).toBe(0);
    expect(thermometerNumbers({ goal: '2,000' as unknown as number, raised: '$500' as unknown as number }).pct).toBe(0.25);
    expect(thermometerNumbers({ goal: -5, raised: -1 })).toEqual({ goal: 0, raised: 0, pct: 0 });
  });

  it('formats money in the chosen currency and the screen’s language', () => {
    expect(formatMoney(32800, 'USD', 'en')).toBe('$32,800');
    expect(formatMoney(1500, 'eur', 'en')).toBe('€1,500');
    expect(formatMoney(1500, 'MXN', 'es')).toMatch(/1[,.\s]?500/);
    // An unknown code never throws; the number still shows.
    expect(formatMoney(1500, 'NOPE!', 'en')).toBe('1,500 NOPE!');
  });

  it('shows the operator’s label, amounts and currency', () => {
    render(<DonationThermometerWidget config={{ label: 'Band trip', title: 'Send the band', goal: 4000, raised: 1000, currency: 'EUR', donors: 1 }} />);
    expect(screen.getByText('Band trip')).toBeTruthy();
    expect(screen.getByText('Send the band')).toBeTruthy();
    expect(screen.getByTestId('donation-pct').textContent).toBe('25%');
    expect(screen.getByTestId('donation-raised').textContent).toBe('€1,000');
    expect(screen.getByTestId('donation-goal').textContent).toBe('of €4,000 goal');
    expect(screen.getByText('1 donor')).toBeTruthy();
  });

  it('draws no fake QR without a link and says where to give instead', () => {
    const { container } = render(<DonationThermometerWidget config={{ qrLabel: 'give.example.org' }} />);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('Give at give.example.org')).toBeTruthy();
  });
});
