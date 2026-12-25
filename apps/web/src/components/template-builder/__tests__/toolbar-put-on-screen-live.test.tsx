/**
 * The builder's top bar (2026-12-11):
 *  · "Put on a screen" is always there for the operator's own template, not
 *    only right after a save (the handler saves unsaved changes first); when
 *    the save chip already is the green "Saved · Put on a screen" button the
 *    second one is not drawn.
 *  · "Active · N screens" (the gallery's words) sits beside Save when the
 *    server proves schedule reach; unknown is never shown as zero. It is a
 *    schedule count, never a claim about what is on the glass.
 */
import { render, screen, fireEvent } from '@testing-library/react';

jest.mock('@/components/ai/TranslateBoardButton', () => ({ TranslateBoardButton: () => null }));

import { BuilderToolbar, showsPutOnScreenCta } from '../BuilderToolbar';
import { useBuilderStore } from '../useBuilderStore';
import { usagePillLabel } from '@/components/templates/template-usage';

const META = { name: 'Lobby', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '' };

function mount(opts: { dirty?: boolean; status?: 'idle' | 'saving' | 'saved' | 'error'; lastSavedAt?: number | null; scheduledScreens?: number | null; isSystem?: boolean } = {}) {
  useBuilderStore.getState().init({ id: 'tpl', isSystem: !!opts.isSystem, zones: [], meta: META as never, scenes: [] });
  if (opts.dirty) useBuilderStore.getState().setMeta({ name: 'Lobby 2' });
  const onPutOnScreen = jest.fn();
  render(
    <BuilderToolbar
      onBack={() => {}} onSave={() => {}} onPreview={() => {}}
      saveStatus={opts.status ?? 'idle'} lastSavedAt={opts.lastSavedAt ?? null}
      onPutOnScreen={onPutOnScreen} scheduledScreens={opts.scheduledScreens}
    />,
  );
  return { onPutOnScreen };
}

describe('Put on a screen is always reachable', () => {
  it('with unsaved changes there is a Put on a screen button, and it says it saves first', () => {
    const { onPutOnScreen } = mount({ dirty: true });
    const btn = screen.getByRole('button', { name: 'Put on a screen' });
    expect(btn).toHaveAttribute('title', 'Put on a screen. Your changes are saved first.');
    fireEvent.click(btn);
    expect(onPutOnScreen).toHaveBeenCalledTimes(1);
  });

  it('on a freshly opened, never-saved template too', () => {
    mount();
    expect(screen.getByRole('button', { name: 'Put on a screen' })).toBeInTheDocument();
  });

  it('right after a save the green chip is the one button — never two', () => {
    mount({ status: 'saved', lastSavedAt: Date.now() });
    expect(screen.getAllByRole('button', { name: /put on a screen/i })).toHaveLength(1);
    expect(showsPutOnScreenCta('saved', false, null)).toBe(true);
    expect(showsPutOnScreenCta('idle', true, Date.now())).toBe(false);
  });

  it('a starter template has none (it must be copied first)', () => {
    mount({ isSystem: true });
    expect(screen.queryByRole('button', { name: /put on a screen/i })).toBeNull();
  });
});

describe('Active on N screens (schedule reach, not proof of the glass)', () => {
  it('shows the gallery\'s own words beside Save', () => {
    mount({ scheduledScreens: 3 });
    const chip = screen.getByText(usagePillLabel({ kind: 'live', screens: 3, playlists: 1 }) as string);
    expect(chip.textContent).toBe('Active · 3 screens');
  });

  it('one screen reads in the singular, the same as the gallery', () => {
    mount({ scheduledScreens: 1 });
    expect(screen.getByText(usagePillLabel({ kind: 'live', screens: 1, playlists: 1 }) as string)).toBeInTheDocument();
  });

  it('never says Live, and its hint says it counts schedules, not what the screen shows', () => {
    mount({ scheduledScreens: 2 });
    expect(screen.queryByText(/live on/i)).toBeNull();
    const chip = document.querySelector('[data-scheduled-screens]') as HTMLElement;
    expect(chip).not.toBeNull();
    const hint = chip.getAttribute('title') || '';
    expect(hint).not.toMatch(/right now|plays/i);
    expect(hint).toMatch(/schedul/i);
  });

  it('unknown or zero shows nothing', () => {
    mount({ scheduledScreens: null });
    expect(screen.queryByText(/active ·/i)).toBeNull();
    mount({ scheduledScreens: 0 });
    expect(screen.queryByText(/active ·/i)).toBeNull();
  });
});
