/**
 * A lunch menu item's icon: the chosen file is READ first (FileReader), then
 * applied — so it is a late writer like an upload, and editor invariant 4
 * ("the newest choice wins") holds for it:
 *  - an icon chosen for the item while the file is being read wins;
 *  - anything else edited meanwhile is kept, and the picture still applies;
 *  - a row removed, or another day opened, meanwhile is not written into;
 *  - a picker that is gone writes nothing.
 * The scan in async-writers-scan.ts finds this writer by its `onload`
 * handler; it is listed in async-writers-registry.test.ts as an equivalent.
 *
 * Also here, because it is the same popover: focusing the "type any emoji"
 * box and leaving it without typing writes nothing (invariant 1) — it used to
 * write the box's text, which is empty for an item that shows an uploaded
 * picture, so looking at the box removed the picture.
 */
import React, { StrictMode, useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { WeekMenuEditor } from '../WeekMenuEditor';

jest.mock('@/lib/asset-image', () => ({ transformedImageUrl: (u: string) => u }));

type Item = { emoji?: string; name?: string; meta?: string; price?: string };
type Week = Record<'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday', Item[]>;
const PICTURE = 'data:image/png;base64,AAAA';

/** A FileReader the test finishes by hand. */
class HeldReader {
  static all: HeldReader[] = [];
  result: string | null = null;
  onload: (() => void) | null = null;
  constructor() { HeldReader.all.push(this); }
  readAsDataURL() { /* held until finish() */ }
  finish(result = PICTURE) { this.result = result; act(() => { this.onload?.(); }); }
}
const realReader = globalThis.FileReader;
beforeEach(() => { HeldReader.all = []; (globalThis as unknown as { FileReader: unknown }).FileReader = HeldReader; });
afterEach(() => { (globalThis as unknown as { FileReader: unknown }).FileReader = realReader; });

let latest: Week;
function Menu({ start }: { start: Partial<Week> }) {
  const [value, setValue] = useState<Partial<Week>>(start);
  return <WeekMenuEditor value={value} onChange={(next) => { latest = next as Week; setValue(next); }} />;
}
const twoItems = (): Partial<Week> => ({
  monday: [{ emoji: '🍽️', name: 'Pasta' }, { emoji: '🍎', name: 'Apple' }],
  tuesday: [{ emoji: '🥗', name: 'Salad' }],
});
function mount(start: Partial<Week> = twoItems(), strict = false) {
  latest = start as Week;
  const ui = <Menu start={start} />;
  return render(strict ? <StrictMode>{ui}</StrictMode> : ui);
}
const iconButtons = () => screen.getAllByRole('button', { name: /Pick food emoji or upload image|Change uploaded image/ });
/** Open row `row`'s picker and start reading a file. Returns the held read. */
function chooseFile(row = 0): HeldReader {
  fireEvent.click(iconButtons()[row]);
  const dialog = screen.getByRole('dialog', { name: 'Food emoji / image picker' });
  fireEvent.click(within(dialog).getByRole('button', { name: /Upload image/ }));
  const input = dialog.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File(['x'], 'pizza.png', { type: 'image/png' })] } });
  return HeldReader.all[HeldReader.all.length - 1];
}

describe('a lunch menu item icon: the file is read, then applied', () => {
  it('applies the picture when nothing else changed', () => {
    mount();
    chooseFile(0).finish();
    expect(latest.monday[0].emoji).toBe(PICTURE);
    expect(latest.monday[1]).toEqual({ emoji: '🍎', name: 'Apple' });
  });

  it('still applies in React Strict Mode (the picker is mounted twice as it appears)', () => {
    mount(twoItems(), true);
    chooseFile(0).finish();
    expect(latest.monday[0].emoji).toBe(PICTURE);
  });

  it('an emoji chosen for the item while the file is read wins', () => {
    mount();
    const read = chooseFile(0);
    const dialog = screen.getByRole('dialog', { name: 'Food emoji / image picker' });
    fireEvent.click(within(dialog).getByRole('button', { name: /Emoji$/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Pick 🍕' }));
    expect(latest.monday[0].emoji).toBe('🍕');
    read.finish();
    expect(latest.monday[0].emoji).toBe('🍕');
  });

  it('of two files, the newer one wins even when the older is read last', () => {
    mount();
    const first = chooseFile(0);
    const dialog = screen.getByRole('dialog', { name: 'Food emoji / image picker' });
    fireEvent.change(dialog.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['y'], 'taco.png', { type: 'image/png' })] } });
    const second = HeldReader.all[HeldReader.all.length - 1];
    expect(second).not.toBe(first);
    second.finish('data:image/png;base64,NEWER');
    first.finish('data:image/png;base64,OLDER');
    expect(latest.monday[0].emoji).toBe('data:image/png;base64,NEWER');
  });

  it('a name typed in another row while the file is read is kept, and the picture still applies', () => {
    mount();
    const read = chooseFile(0);
    fireEvent.change(screen.getByDisplayValue('Apple'), { target: { value: 'Green apple' } });
    read.finish();
    expect(latest.monday[1].name).toBe('Green apple');
    expect(latest.monday[0].emoji).toBe(PICTURE);
  });

  it('the row removed while the file is read: the picture is not put on the row that took its place', () => {
    // Both rows show the same icon, so the icon alone cannot tell them apart.
    mount({ monday: [{ emoji: '🍽️', name: 'Pasta' }, { emoji: '🍽️', name: 'Soup' }] });
    const read = chooseFile(0);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Pasta' }));
    expect(latest.monday).toEqual([{ emoji: '🍽️', name: 'Soup' }]);
    read.finish();
    expect(latest.monday).toEqual([{ emoji: '🍽️', name: 'Soup' }]);
  });

  it('another day opened while the file is read is not written into, and neither is the day left', () => {
    mount();
    const read = chooseFile(0);
    fireEvent.click(screen.getByRole('button', { name: /^TUE/ }));
    const before = JSON.stringify(latest);
    read.finish();
    expect(JSON.stringify(latest)).toBe(before);
    expect(latest.tuesday[0].emoji).toBe('🥗');
  });

  it('a picker that is gone writes nothing', () => {
    const view = mount();
    const read = chooseFile(0);
    const before = JSON.stringify(latest);
    view.unmount();
    read.finish();
    expect(JSON.stringify(latest)).toBe(before);
  });
});

describe('the "type any emoji" box: looking is not editing', () => {
  it('focusing the box and leaving it without typing keeps an uploaded picture', () => {
    mount({ monday: [{ emoji: 'https://x/pizza.png', name: 'Pizza' }] });
    const changes: Week[] = [];
    const seen = latest;
    fireEvent.click(iconButtons()[0]);
    const box = screen.getByPlaceholderText('🍱 or any emoji');
    fireEvent.focus(box);
    fireEvent.blur(box);
    if (latest !== seen) changes.push(latest);
    expect(changes).toEqual([]);
    expect(latest.monday[0].emoji).toBe('https://x/pizza.png');
  });

  it('typing an emoji and leaving the box applies it', () => {
    mount();
    fireEvent.click(iconButtons()[0]);
    const box = screen.getByPlaceholderText('🍱 or any emoji');
    fireEvent.change(box, { target: { value: '🥨' } });
    fireEvent.blur(box);
    expect(latest.monday[0].emoji).toBe('🥨');
  });
});
