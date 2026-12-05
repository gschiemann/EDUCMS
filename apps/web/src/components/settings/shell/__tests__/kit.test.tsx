/**
 * The Settings kit (redesign R1, 2026-12-04): the rules a page gets by using
 * it — the type floor, the touch height, the Field wiring a screen reader
 * needs, and a primary button that never reads as "delete" on a red brand.
 */
import * as React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { Button, Field, TextInput, TextArea, SelectInput, ToggleRow, SettingsKitScope, readsAsDanger, hexToHsl, settingsButtonClass } from '../kit';
import { StatusPill } from '../primitives';

/** Every `text-[Npx]` in a class string. */
const pxSizes = (cls: string) => [...cls.matchAll(/text-\[(\d+)px\]/g)].map((m) => Number(m[1]));

describe('Button', () => {
  it('is a real button, type="button" unless told otherwise', () => {
    render(<Button>Invite</Button>);
    expect(screen.getByRole('button', { name: 'Invite' })).toHaveAttribute('type', 'button');
  });

  it('is at least 44 px tall for a finger, 36 px only for a mouse on a desktop', () => {
    for (const variant of ['primary', 'secondary', 'danger'] as const) {
      const cls = settingsButtonClass(variant);
      expect(cls).toContain('min-h-[44px]');
      expect(cls).toContain('pointer-fine:md:min-h-[36px]');
      expect(Math.min(...pxSizes(cls))).toBeGreaterThanOrEqual(13);
    }
  });

  it('primary is filled from the scope colour; danger is an outline, never filled', () => {
    const primary = settingsButtonClass('primary');
    const danger = settingsButtonClass('danger');
    expect(primary).toContain('bg-[var(--settings-primary,var(--brand-primary))]');
    expect(danger).toContain('bg-white');
    expect(danger).toContain('border-red-300');
    expect(danger).not.toMatch(/bg-(red|rose)-[5-9]00/);
    expect(danger).not.toContain('--brand-primary');
  });

  it('loading blocks a second press and keeps the label', () => {
    const onClick = jest.fn();
    render(<Button loading onClick={onClick}>Save changes</Button>);
    const b = screen.getByRole('button', { name: 'Save changes' });
    expect(b).toBeDisabled();
    expect(b).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('with href it is a link that looks the same', () => {
    render(<Button href="/t1/screens" variant="primary">Open Screens</Button>);
    const a = screen.getByRole('link', { name: 'Open Screens' });
    expect(a).toHaveAttribute('href', '/t1/screens');
    expect(a.className).toContain('min-h-[44px]');
  });
});

describe('Field', () => {
  it('ties the label, the help and the error to the control', () => {
    render(
      <Field label="Name" help="Shown on invoices." error="Enter a name.">
        {(control) => <TextInput {...control} defaultValue="" />}
      </Field>,
    );
    const input = screen.getByLabelText('Name');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    const described = (input.getAttribute('aria-describedby') ?? '').split(' ');
    expect(described).toHaveLength(2);
    expect(document.getElementById(described[0])).toHaveTextContent('Shown on invoices.');
    expect(document.getElementById(described[1])).toHaveTextContent('Enter a name.');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a name.');
  });

  it('without an error the control is not marked invalid and nothing is announced', () => {
    render(
      <Field label="Name" help="Shown on invoices.">
        {(control) => <TextInput {...control} defaultValue="" />}
      </Field>,
    );
    expect(screen.getByLabelText('Name')).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('holds the type floor: label 13 px, help and error 12 px, nothing smaller', () => {
    const { container } = render(
      <Field label="Name" help="Help" error="Error" optional="Optional">
        {(control) => <TextInput {...control} defaultValue="" />}
      </Field>,
    );
    const sizes = [...container.querySelectorAll('*')].flatMap((el) => pxSizes(el.getAttribute('class') ?? ''));
    expect(sizes.length).toBeGreaterThan(0);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(12);
    expect(pxSizes(container.querySelector('label')!.className)[0]).toBe(13);
  });

  it('every control is 44 px tall and 16 px on a phone (no iOS zoom on focus)', () => {
    render(
      <>
        <TextInput aria-label="a" />
        <SelectInput aria-label="b"><option>x</option></SelectInput>
        <TextArea aria-label="c" />
      </>,
    );
    for (const name of ['a', 'b', 'c']) {
      const el = screen.getByLabelText(name);
      expect(el.className).toMatch(/min-h-\[(44|88)px\]/);
      expect(el.className).toContain('text-[16px]');
      expect(el.className).toContain('md:text-[13px]');
    }
  });
});

describe('ToggleRow', () => {
  it('is a labelled switch with a 44 px press target, and reports the next value', () => {
    const onChange = jest.fn();
    render(<ToggleRow label="Require approval" help="Editors need a second person." checked={false} onChange={onChange} />);
    const sw = screen.getByRole('switch', { name: 'Require approval' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(sw).toHaveAccessibleDescription('Editors need a second person.');
    expect(sw.className).toContain('h-[44px]');
    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe('StatusPill', () => {
  it('is read-only text with one wording per state', () => {
    render(<StatusPill kind="notConfigured" />);
    const pill = screen.getByText('Not set up');
    expect(pill.tagName).toBe('SPAN');
    expect(pill).not.toHaveAttribute('tabindex');
    expect(Math.min(...pxSizes(pill.className))).toBeGreaterThanOrEqual(12);
  });
});

describe('a red brand must not read as danger', () => {
  it('knows a red when it sees one', () => {
    for (const red of ['#dc2626', '#b91c1c', '#c8102e', '#e11d48', '#990000', '#ff0000', '#f00']) {
      expect([red, readsAsDanger(red)]).toEqual([red, true]);
    }
    for (const other of ['#4f46e5', '#1d4ed8', '#f59e0b', '#ea580c', '#059669', '#0f172a', '#ffffff', '#fecaca', '#ec4899', '#3b0a0a', '', 'red', null, undefined]) {
      expect([other, readsAsDanger(other)]).toEqual([other, false]);
    }
  });

  it('reads hue, saturation and lightness from a hex colour', () => {
    expect(hexToHsl('#ff0000')).toEqual({ h: 0, s: 1, l: 0.5 });
    expect(hexToHsl('#808080')?.s).toBe(0);
    expect(hexToHsl('nope')).toBeNull();
  });

  function withBrand(hex: string, run: () => void) {
    const real = window.getComputedStyle;
    const spy = jest.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
      const style = real(el, pseudo);
      return new Proxy(style, {
        get(target, prop) {
          if (prop === 'getPropertyValue') return (name: string) => (name === '--brand-primary' ? hex : target.getPropertyValue(name));
          const v = Reflect.get(target, prop);
          return typeof v === 'function' ? v.bind(target) : v;
        },
      });
    });
    try { run(); } finally { spy.mockRestore(); }
  }

  it('the scope swaps the primary fill to ink when the brand colour is red', () => {
    withBrand('#c8102e', () => {
      let view!: ReturnType<typeof render>;
      act(() => { view = render(<SettingsKitScope data-testid="scope"><Button variant="primary">Save</Button></SettingsKitScope>); });
      const scope = view.getByTestId('scope');
      expect(scope).toHaveAttribute('data-brand-reads-as-danger', 'true');
      expect(scope.style.getPropertyValue('--settings-primary')).toBe('#0f172a');
      expect(scope.style.getPropertyValue('--settings-primary-ink')).toBe('#ffffff');
    });
  });

  it('and leaves any other brand colour on the button', () => {
    withBrand('#1d4ed8', () => {
      let view!: ReturnType<typeof render>;
      act(() => { view = render(<SettingsKitScope data-testid="scope"><Button variant="primary">Save</Button></SettingsKitScope>); });
      const scope = view.getByTestId('scope');
      expect(scope).not.toHaveAttribute('data-brand-reads-as-danger');
      expect(scope.style.getPropertyValue('--settings-primary')).toBe('var(--brand-primary)');
    });
  });
});

// 2026-12-04 (review) — a link-shaped Button inside Settings asks the
// unsaved-changes guard before it leaves the page.
describe('Button as a link', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { GuardedNavigateContext } = require('../inside-shell');

  it('inside Settings a plain click goes through the guard, not straight to the address', () => {
    const navigate = jest.fn();
    render(
      <GuardedNavigateContext.Provider value={navigate}>
        <Button href="/s/screens">Open Screens</Button>
      </GuardedNavigateContext.Provider>,
    );
    const link = screen.getByRole('link', { name: 'Open Screens' });
    expect(link).toHaveAttribute('href', '/s/screens');
    const notPrevented = fireEvent.click(link);
    expect(notPrevented).toBe(false);
    expect(navigate).toHaveBeenCalledWith('/s/screens');
  });

  it('a new-tab click, a download and an external link are left to the browser', () => {
    const navigate = jest.fn();
    render(
      <GuardedNavigateContext.Provider value={navigate}>
        <Button href="/s/screens">Open Screens</Button>
        <Button href="/download/player" download>Get the app</Button>
        <Button href="https://example.test/" external>Console</Button>
      </GuardedNavigateContext.Provider>,
    );
    fireEvent.click(screen.getByRole('link', { name: 'Open Screens' }), { metaKey: true });
    fireEvent.click(screen.getByRole('link', { name: 'Get the app' }));
    fireEvent.click(screen.getByRole('link', { name: 'Console' }));
    expect(navigate).not.toHaveBeenCalled();
  });

  it('outside Settings it is an ordinary link', () => {
    render(<Button href="/s/screens">Open Screens</Button>);
    expect(fireEvent.click(screen.getByRole('link', { name: 'Open Screens' }))).toBe(true);
  });
});
