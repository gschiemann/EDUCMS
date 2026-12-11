/**
 * Builder side of the Touch & Engage widgets (2026-12-11).
 *
 *  - Feedback smileys, Trivia, Spin-to-Win and the Donation thermometer get
 *    real Properties editors (they used to show the tap-target icon-colour
 *    knobs, which change nothing on them).
 *  - Photo Booth and Visitor Sign-In stay pictures: Properties says "Coming
 *    soon — display only", and the palette moves them out of "Touch &
 *    interactive" into a "Coming soon" row.
 */
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { ContentFields } from '../PropertiesPanel';
import { categoryForVariant, COMING_SOON_CATEGORY } from '../widget-catalog';
import { triviaEditorAnswers, triviaEditorCorrect } from '../TouchEngageEditors';
import { isComingSoonVariant, engageEditorFor } from '@/components/widgets/v2/touchEngageStatus';

jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual('@/lib/api-client'),
  apiFetch: jest.fn(() => new Promise(() => undefined)),
}));

function zone(variant: string, cfg: Record<string, unknown> = {}) {
  return { id: 'engage-zone', widgetType: 'TOUCH_POINT', defaultConfig: { variant, ...cfg } };
}
type SavedCfg = Record<string, unknown> & { prizes?: Array<{ label: string; color: string }> };
function lastCfg(updateZone: jest.Mock): SavedCfg {
  const calls = updateZone.mock.calls;
  return calls[calls.length - 1][1].defaultConfig as SavedCfg;
}

describe('status', () => {
  it('names the two pictures and the four working widgets', () => {
    expect(isComingSoonVariant('photo-booth')).toBe(true);
    expect(isComingSoonVariant('sign-in-pad')).toBe(true);
    expect(isComingSoonVariant('nps-smiley')).toBe(false);
    expect(engageEditorFor('trivia-game')).toBe('trivia-game');
    expect(engageEditorFor('photo-booth')).toBeNull();
    expect(engageEditorFor('touch-home')).toBeNull();
  });
});

describe('palette', () => {
  it('moves Photo Booth and Sign-In out of Touch & interactive into Coming soon', () => {
    expect(categoryForVariant({ id: 'photo-booth', widgetType: 'TOUCH_POINT' as never })).toBe(COMING_SOON_CATEGORY.id);
    expect(categoryForVariant({ id: 'sign-in-pad', widgetType: 'TOUCH_POINT' as never })).toBe(COMING_SOON_CATEGORY.id);
    expect(categoryForVariant({ id: 'nps-smiley', widgetType: 'TOUCH_POINT' as never })).toBe('touch');
    expect(categoryForVariant({ id: 'clock-basic', widgetType: 'CLOCK' as never })).toBe('time');
  });
});

describe('Properties — Coming soon', () => {
  it.each(['photo-booth', 'sign-in-pad'])('%s says it is display only and offers no tap knobs', (variant) => {
    render(<ContentFields zone={zone(variant)} updateZone={jest.fn()} />);
    const notice = screen.getByTestId('coming-soon-notice');
    expect(notice.textContent).toContain('Coming soon — display only');
    expect(notice.textContent).toContain('does not take photos or collect');
    expect(screen.queryByRole('button', { name: 'Icon color' })).toBeNull();
  });
});

describe('Properties — Feedback smileys', () => {
  it('edits the question, thank-you and seconds', () => {
    const updateZone = jest.fn();
    render(<ContentFields zone={zone('nps-smiley', { question: 'How was your visit?' })} updateZone={updateZone} />);
    expect(screen.getByTestId('engage-editor-nps-smiley')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'How was lunch?' } });
    expect(lastCfg(updateZone).question).toBe('How was lunch?');
    fireEvent.change(screen.getByLabelText('Thank-you message'), { target: { value: 'Thanks!' } });
    expect(lastCfg(updateZone).thanks).toBe('Thanks!');
    fireEvent.change(screen.getByLabelText('Seconds the thank-you stays on screen'), { target: { value: '6' } });
    expect(lastCfg(updateZone).thanksSec).toBe(6);
    expect(screen.queryByRole('button', { name: 'Icon color' })).toBeNull();
  });
});

describe('Properties — Trivia', () => {
  it('pads answers to four and reads the right answer the way the widget does', () => {
    expect(triviaEditorAnswers({ options: ['a', 'b'] }, ['x', 'y', 'z', 'w'])).toEqual(['a', 'b', '', '']);
    expect(triviaEditorAnswers({}, ['x', 'y', 'z', 'w'])).toEqual(['x', 'y', 'z', 'w']);
    expect(triviaEditorCorrect({})).toBe(1);
    expect(triviaEditorCorrect({ question: 'Own?' })).toBe(0);
    expect(triviaEditorCorrect({ question: 'Own?', correctIndex: 3 })).toBe(3);
  });

  it('edits an answer and picks the right one', () => {
    const updateZone = jest.fn();
    render(<ContentFields zone={zone('trivia-game', { question: 'Capital?', options: ['Lyon', 'Paris'], correctIndex: 1 })} updateZone={updateZone} />);
    fireEvent.change(screen.getByLabelText('Answer C'), { target: { value: 'Nice' } });
    expect(lastCfg(updateZone).options).toEqual(['Lyon', 'Paris', 'Nice', '']);
    expect(lastCfg(updateZone).correctIndex).toBe(1);
    fireEvent.change(screen.getByLabelText('Right answer'), { target: { value: '0' } });
    expect(lastCfg(updateZone).correctIndex).toBe(0);
    fireEvent.click(screen.getByLabelText('Count right and wrong answers on this screen'));
    expect(lastCfg(updateZone).countAnswers).toBe(false);
  });
});

describe('Properties — Spin-to-Win', () => {
  it('edits, adds and removes slices', () => {
    const updateZone = jest.fn();
    const prizes = [{ label: 'Sticker', color: '#f00' }, { label: 'Pencil', color: '#0f0' }];
    render(<ContentFields zone={zone('spin-to-win', { prizes })} updateZone={updateZone} />);
    fireEvent.change(screen.getByLabelText('Slice 2'), { target: { value: 'Pen' } });
    expect(lastCfg(updateZone).prizes).toEqual([{ label: 'Sticker', color: '#f00' }, { label: 'Pen', color: '#0f0' }]);
    fireEvent.click(screen.getByText('+ Add a slice'));
    expect(lastCfg(updateZone).prizes).toHaveLength(3);
    // Two slices is the minimum: no remove buttons at two.
    expect(screen.queryByText('Remove this slice')).toBeNull();
  });

  it('edits the seconds before the next spin', () => {
    const updateZone = jest.fn();
    render(<ContentFields zone={zone('spin-to-win', {})} updateZone={updateZone} />);
    const field = screen.getByLabelText('Seconds before the next spin');
    expect(field).toHaveAttribute('placeholder', '3');
    fireEvent.change(field, { target: { value: '5' } });
    expect(lastCfg(updateZone).cooldownSec).toBe(5);
  });

  it('starts from the sample wheel when nothing is saved yet', () => {
    const updateZone = jest.fn();
    render(<ContentFields zone={zone('spin-to-win', {})} updateZone={updateZone} />);
    fireEvent.change(screen.getByLabelText('Slice 1'), { target: { value: '20% off' } });
    const saved = lastCfg(updateZone).prizes ?? [];
    expect(saved).toHaveLength(8);
    expect(saved[0].label).toBe('20% off');
    expect(saved[1].label).toBe('Free drink');
  });
});

describe('Properties — Donation thermometer', () => {
  it('edits goal, amount, currency and label', () => {
    const updateZone = jest.fn();
    render(<ContentFields zone={zone('donation-thermometer', { goal: 50000, raised: 32800, currency: 'USD' })} updateZone={updateZone} />);
    fireEvent.change(screen.getByLabelText('Goal amount'), { target: { value: '8000' } });
    expect(lastCfg(updateZone).goal).toBe(8000);
    fireEvent.change(screen.getByLabelText('Raised so far'), { target: { value: '1200' } });
    expect(lastCfg(updateZone).raised).toBe(1200);
    fireEvent.change(screen.getByLabelText('Currency'), { target: { value: 'EUR' } });
    expect(lastCfg(updateZone).currency).toBe('EUR');
    fireEvent.change(screen.getAllByLabelText('Small heading')[0], { target: { value: 'Band trip' } });
    expect(lastCfg(updateZone).label).toBe('Band trip');
  });

  it('a cleared goal or amount reaches the glass as 0, never the sample $32,800', () => {
    // JSON drops an `undefined` key, and the widget fills a missing amount
    // with its sample numbers — so a cleared field must save a real 0.
    const updateZone = jest.fn();
    render(<ContentFields zone={zone('donation-thermometer', { goal: 50000, raised: 32800, currency: 'USD' })} updateZone={updateZone} />);
    const { thermometerNumbers } = jest.requireActual('@/components/widgets/v2/DonationThermometerWidget');
    fireEvent.change(screen.getByLabelText('Raised so far'), { target: { value: '' } });
    const savedRaised = JSON.parse(JSON.stringify(lastCfg(updateZone)));
    expect(savedRaised.raised).toBe(0);
    expect(thermometerNumbers(savedRaised).raised).toBe(0);
    fireEvent.change(screen.getByLabelText('Goal amount'), { target: { value: '' } });
    const savedGoal = JSON.parse(JSON.stringify(lastCfg(updateZone)));
    expect(savedGoal.goal).toBe(0);
    expect(thermometerNumbers(savedGoal).goal).toBe(0);
  });
});

describe('palette — mounted', () => {
  // The REAL <VariantPicker /> against the real registry (BuilderShell's widgets panel).
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { within, act } = require('@testing-library/react');
  const { DndContext } = require('@dnd-kit/core');
  const { VariantPicker } = require('../VariantPicker');
  const { useBuilderStore } = require('../useBuilderStore');
  /* eslint-enable @typescript-eslint/no-require-imports */

  beforeAll(() => {
    const g = globalThis as unknown as { ResizeObserver?: unknown };
    g.ResizeObserver = g.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  });
  beforeEach(() => {
    act(() => {
      useBuilderStore.setState({
        zones: [{ id: 'z', name: 'Full Screen', widgetType: 'EMPTY', x: 0, y: 0, width: 100, height: 100, zIndex: 0, sortOrder: 0, defaultConfig: {} }],
        selectedIds: ['z'], past: [], future: [], isDirty: false, activeFieldName: null,
      });
    });
  });

  it('shows Photo Booth and Sign-In only in a badged Coming soon row, not under Touch & interactive', () => {
    render(<DndContext><VariantPicker /></DndContext>);
    const soon = screen.getByText('Coming soon').closest('section') as HTMLElement;
    const soonTiles = within(soon).getAllByRole('button', { name: /\(Coming soon — display only\)$/ });
    expect(soonTiles.map((t: HTMLElement) => t.getAttribute('aria-label'))).toEqual(
      expect.arrayContaining([expect.stringMatching(/Photo Booth/), expect.stringMatching(/Sign-In/)]),
    );
    expect(soonTiles).toHaveLength(2);
    expect(within(soon).getAllByTestId('coming-soon-badge')).toHaveLength(2);

    // Open the whole Touch & interactive row: neither picture is in it, and
    // the working engage widgets are.
    const touch = screen.getByText('Touch & interactive').closest('section') as HTMLElement;
    fireEvent.click(within(touch).getByRole('button', { name: /See all/i }));
    expect(screen.queryAllByRole('button', { name: /Photo Booth|Sign-In/ })).toHaveLength(0);
    expect(screen.queryAllByTestId('coming-soon-badge')).toHaveLength(0);
    expect(screen.getAllByRole('button', { name: /Feedback Smileys/ }).length).toBeGreaterThan(0);
  });
});

describe('Properties — answers are not stored or reported yet', () => {
  // Nothing reads the on-screen tally (touchTally.ts has no reader outside
  // the widgets), so the help must not promise a count anyone can see.
  it('Feedback smileys help says so plainly and does not say "counted"', () => {
    render(<ContentFields zone={zone('nps-smiley', {})} updateZone={jest.fn()} />);
    const editor = screen.getByTestId('engage-editor-nps-smiley');
    expect(editor.textContent).toMatch(/not stored or reported/i);
    expect(editor.textContent).not.toMatch(/counted/i);
  });

  it('Spin-to-Win help says so plainly', () => {
    render(<ContentFields zone={zone('spin-to-win', {})} updateZone={jest.fn()} />);
    const editor = screen.getByTestId('engage-editor-spin-to-win');
    expect(editor.textContent).toMatch(/not stored or reported/i);
  });
});
