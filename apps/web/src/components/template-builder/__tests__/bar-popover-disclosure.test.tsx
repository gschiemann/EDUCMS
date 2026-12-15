/**
 * The buttons of the bar for a selection that show a popover are
 * disclosures: aria-expanded says whether the popover is open and
 * aria-controls names it. Not aria-haspopup — "true" announces a menu and
 * "dialog" a dialog, and these popovers are plain groups of controls with
 * neither one's keyboard behaviour.
 *
 * Found by outcome, not by a list: every enabled bar button is clicked once
 * on the real editor; one that reveals controls (other than a modal dialog,
 * such as the media picker) must be a disclosure naming the element that
 * holds them. The expected set is asserted too, so a
 * popover button that stopped revealing anything is noticed.
 */
import { act, fireEvent } from '@testing-library/react';
import { sweepTools } from './toolbar-sweep-harness';
import { SCENARIOS } from './toolbar-sweep-scenarios';

const { mount, discover, flush, dataOf, unmount } = sweepTools;
const scenario = (name: string) => {
  const sc = SCENARIOS.find((s) => s.name === name);
  if (!sc) throw new Error(`no scenario "${name}"`);
  return sc;
};
const barButtons = () => discover().filter((c) => c.inBar && c.kind === 'button');

const CASES: Array<[string, string[]]> = [
  ['TEXT selected', ['View and zoom']],
  ['a board text field selected', ['Brand colors, line height and reset', 'Rotate, order and delete', 'View and zoom']],
  ['COUNTDOWN selected', ['Set target date', 'View and zoom']],
  ['WEBPAGE selected, no address yet', ['Edit URL', 'View and zoom']],
];

describe('bar popover buttons are disclosures', () => {
  jest.setTimeout(300_000);
  afterAll(() => unmount());

  for (const [name, expected] of CASES) {
    it(name, async () => {
      const sc = scenario(name);
      await mount(sc);
      const problems: string[] = [];
      const openers: string[] = [];
      for (const c of barButtons()) {
        const before = new Set(discover().map((x) => x.key));
        const data = dataOf();
        const el = barButtons().find((x) => x.key === c.key)?.el;
        if (!el || (el as HTMLButtonElement).disabled) continue;
        const label = el.getAttribute('aria-label') || c.label;
        if (el.hasAttribute('aria-haspopup')) problems.push(`${label}: aria-haspopup="${el.getAttribute('aria-haspopup')}"`);
        await act(async () => { fireEvent.click(el); });
        await flush(10);
        const revealed = discover().filter((x) => !before.has(x.key));
        // A button that opens a modal dialog (the media picker) is not a bar
        // popover: what it shows lives in a [role="dialog"].
        const opensDialog = revealed.length > 0 && revealed.every((r) => r.el.closest('[role="dialog"], [role="alertdialog"]'));
        if (dataOf() === data && revealed.length && !opensDialog) {
          openers.push(label);
          if (el.getAttribute('aria-expanded') !== 'true') problems.push(`${label}: opened, aria-expanded="${el.getAttribute('aria-expanded')}"`);
          const id = el.getAttribute('aria-controls');
          const pop = id ? document.getElementById(id) : null;
          if (!pop) problems.push(`${label}: opened, aria-controls names no element (${id})`);
          else if (!revealed.every((r) => pop.contains(r.el))) problems.push(`${label}: the element it names does not hold what it opened`);
          await act(async () => { fireEvent.click(el); });
          await flush(10);
          if (el.getAttribute('aria-expanded') !== 'false') problems.push(`${label}: closed by its button, aria-expanded="${el.getAttribute('aria-expanded')}"`);
          if (el.hasAttribute('aria-controls')) problems.push(`${label}: closed, still names a popover that is gone`);
        }
        // Start the next button from the design as loaded.
        await mount(sc);
      }
      expect(problems).toEqual([]);
      expect(openers).toEqual(expected);
    });
  }
});
