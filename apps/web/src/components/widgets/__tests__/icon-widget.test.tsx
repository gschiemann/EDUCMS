/**
 * The ICON widget and the editor's icon picker draw from icon-nodes/
 * (2026-12-26). Those files are a copy of lucide's drawings, so the first two
 * tests are the ones that matter after a lucide-react bump: nothing stale, and
 * no name that would leave an empty zone on a screen.
 */
import { execFileSync } from 'child_process';
import path from 'path';
import { render, screen, waitFor } from '@testing-library/react';
import { IconWidget, isValidIconName, searchIconNames } from '../IconWidget';
import { LETTERS, LazyIcon, iconNames } from '../LazyIcon';
import names from '../icon-nodes/names.json';

const WEB = path.resolve(__dirname, '../../../..');

/** The `d` of every path that is drawn, once the icon is there. */
async function drawnBy(container: HTMLElement): Promise<Array<string | null>> {
  await waitFor(() => expect(container.querySelector('svg')).not.toBeNull());
  return Array.from(container.querySelectorAll('svg path')).map((p) => p.getAttribute('d'));
}

describe('the icon files', () => {
  it('are the drawings of the lucide-react that is installed', () => {
    const said = execFileSync(process.execPath, ['scripts/gen-icon-nodes.mjs', '--check'], { cwd: WEB, encoding: 'utf8' });
    expect(said).toMatch(/^OK: /);
  });

  it('have a drawing for every name that can be chosen', async () => {
    const loaded: Record<string, Record<string, unknown>> = {};
    for (const [letter, load] of Object.entries(LETTERS)) loaded[letter] = (await load()).default as Record<string, unknown>;
    const aliases: Record<string, string | undefined> = names.aliases;
    const empty = iconNames.filter((name) => {
      const drawing = aliases[name] ?? name;
      return !Array.isArray(loaded[drawing[0]]?.[drawing]);
    });
    expect(iconNames.length).toBeGreaterThan(1500);
    expect(empty).toEqual([]);
  });
});

describe('ICON widget', () => {
  it('draws the icon it is given, in its colour and stroke, over the whole zone', async () => {
    const { container } = render(<IconWidget config={{ icon: 'graduation-cap', color: '#ff0000', strokeWidth: 3 }} />);
    expect((await drawnBy(container)).length).toBeGreaterThan(1);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(svg.getAttribute('stroke')).toBe('#ff0000');
    expect(svg.getAttribute('stroke-width')).toBe('3');
    expect(svg.style.width).toBe('100%');
    expect(svg.style.height).toBe('100%');
  });

  it('draws a star for a name that does not exist', async () => {
    const star = await drawnBy(render(<IconWidget config={{ icon: 'star' }} />).container);
    const unknown = await drawnBy(render(<IconWidget config={{ icon: 'no-such-icon' }} />).container);
    expect(unknown).toEqual(star);
    expect(star).toHaveLength(1);
  });

  it('draws the same picture under both of an icon\'s names', async () => {
    // "home" is the older name of "house": a design that saved it keeps its icon.
    const home = await drawnBy(render(<IconWidget config={{ icon: 'home' }} />).container);
    const house = await drawnBy(render(<IconWidget config={{ icon: 'house' }} />).container);
    expect(isValidIconName('home')).toBe(true);
    expect(home).toEqual(house);
  });

  it('changes its picture when another icon is chosen, across letters', async () => {
    const { container, rerender } = render(<IconWidget config={{ icon: 'bell' }} />);
    const bell = await drawnBy(container);
    rerender(<IconWidget config={{ icon: 'zap' }} />);
    await waitFor(async () => expect(await drawnBy(container)).not.toEqual(bell));
  });
});

describe('the editor\'s icon picker', () => {
  it('finds names by a part of them, at most as many as asked for', () => {
    expect(searchIconNames('graduation')).toContain('graduation-cap');
    expect(searchIconNames('', 48)).toHaveLength(48);
    expect(searchIconNames('zzzz')).toEqual([]);
  });

  it('draws what it offers', async () => {
    render(<>{searchIconNames('calendar', 12).map((name) => <LazyIcon key={name} name={name} data-testid={name} />)}</>);
    await waitFor(() => expect(screen.getAllByTestId(/calendar/)).toHaveLength(12));
  });
});
