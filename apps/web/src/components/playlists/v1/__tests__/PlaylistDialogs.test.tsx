/**
 * The two dialogs, MOUNTED — the coverage whose absence Greg found for me.
 *
 * The negative control on 6f89395a said it plainly: replacing the route's
 * handleAddScreens with a no-op still passed all 190 tests, because nothing
 * asserted either dialog actually opens. Greg then reported exactly that
 * failure on the live deploy ("cant click any of the buttons"). A render-time
 * throw inside these components is invisible to every other suite.
 *
 * So these render them OPEN and assert real, operator-visible content.
 */

import * as React from 'react';
import { render, screen as rtl, fireEvent, waitFor } from '@testing-library/react';

// One shared spy per mounted tree, so a test can assert whether the create
// actually fired. `mutation` is re-created per hook call by the factory below,
// so the spy has to live outside it.
const createSpy = jest.fn().mockResolvedValue({ id: 'x' });
const updateSpy = jest.fn().mockResolvedValue({ id: 'x' });

jest.mock('@/hooks/use-api', () => ({
  useCreateSchedule: () => ({ mutateAsync: createSpy, isPending: false }),
  useUpdateSchedule: () => ({ mutateAsync: updateSpy, isPending: false }),
  // AddScreensDialog renders the wizard's picker, which carries the
  // double-sided "same on both sides / different per side" card and writes the
  // answer to the SCREEN. The dialog calls this unconditionally, so a wholesale
  // mock of this module has to carry it.
  useSetScreenFaceMode: () => ({ mutate: jest.fn(), isPending: false }),
}));

// The conflict warning asks through appConfirm. Mocked so a case can make the
// operator say yes or no, and assert what happened either way.
const appConfirmMock = jest.fn().mockResolvedValue(true);
const appChooseMock = jest.fn().mockResolvedValue('confirm');
jest.mock('@/components/ui/app-dialog', () => ({
  appConfirm: (...args: unknown[]) => appConfirmMock(...args),
  appChoose: (...args: unknown[]) => appChooseMock(...args),
  appAlert: jest.fn().mockResolvedValue(undefined),
}));

import { AddScreensDialog, ScheduleDialog } from '../PlaylistDialogs';
import type { OpsScheduleRef } from '../playlistOps';
import { readyKnown } from '../replacingRules';

const K = readyKnown;
const NO_PLAYLISTS = K([] as never[]);
const EMPTY_LISTS = K({ playlists: [], schedules: [], screens: [], groups: [] });

const SCREENS = [
  { id: 's1', name: 'LED Poster 1', status: 'ONLINE', screenGroupId: null },
  { id: 's2', name: 'Lobby North', status: 'ONLINE', screenGroupId: 'g1' },
  { id: 's3', name: 'Lobby South', status: 'OFFLINE', screenGroupId: 'g1' },
];
const GROUPS = [{ id: 'g1', name: 'Lobby Wall', screens: [{ id: 's2' }, { id: 's3' }] }];

describe('AddScreensDialog', () => {
  it('renders the picker when open — the wizard step, not a rebuilt one', () => {
    render(
      <AddScreensDialog
        open
        onClose={jest.fn()}
        playlistId="p1"
        screens={K(SCREENS as never)}
        groups={K(GROUPS as never)}
        schedules={K([])}
        playlists={NO_PLAYLISTS}
        onDone={jest.fn()}
      />,
    );
    expect(rtl.getByRole('dialog', { name: 'Add screens' })).toBeInTheDocument();
    expect(rtl.getByText('Where should it play?')).toBeInTheDocument();
    expect(rtl.getByText('LED Poster 1')).toBeInTheDocument();
    expect(rtl.getByText('Lobby Wall')).toBeInTheDocument();
  });

  it('with no screens paired at all it says so and points at pairing, instead of "already plays on every screen"', () => {
    window.history.replaceState(null, '', '/lincoln/playlists/p1');
    render(
      <AddScreensDialog
        open
        onClose={jest.fn()}
        playlistId="p1"
        screens={K([] as never)}
        groups={K([] as never)}
        schedules={K([])}
        playlists={NO_PLAYLISTS}
        onDone={jest.fn()}
      />,
    );
    expect(rtl.getByText('You have no screens yet')).toBeInTheDocument();
    // 2026-12-11 — the link opens pairing AND says where to come back to: this
    // playlist, with the screen picker open (lib/pair-return.ts).
    const href = rtl.getByRole('link', { name: 'Pair a screen' }).getAttribute('href') || '';
    const url = new URL(href, 'https://app.example');
    expect(url.pathname).toBe('/lincoln/screens');
    expect(url.searchParams.get('pair')).toBe('1');
    expect(url.searchParams.get('returnTo')).toBe('/lincoln/playlists/p1?addScreens=1');
    expect(rtl.queryByText(/already plays on every screen/)).toBeNull();
  });

  it('does not offer a screen the playlist already plays on', () => {
    render(
      <AddScreensDialog
        open
        onClose={jest.fn()}
        playlistId="p1"
        screens={K(SCREENS as never)}
        groups={K(GROUPS as never)}
        // It already plays on s1 (its own rule there).
        schedules={K([{ id: 'own-s1', playlistId: 'p1', screenId: 's1', isActive: true }] as OpsScheduleRef[])}
        playlists={NO_PLAYLISTS}
        onDone={jest.fn()}
      />,
    );
    expect(rtl.queryByText('LED Poster 1')).not.toBeInTheDocument();
    expect(rtl.getByText('Lobby North')).toBeInTheDocument();
  });

  it('renders nothing when closed — no invisible overlay over the page', () => {
    const { container } = render(
      <AddScreensDialog
        open={false}
        onClose={jest.fn()}
        playlistId="p1"
        screens={K(SCREENS as never)}
        groups={K(GROUPS as never)}
        schedules={K([])}
        playlists={NO_PLAYLISTS}
        onDone={jest.fn()}
      />,
    );
    // Only the (empty, visually hidden) announcer stays mounted, so the final
    // result can be heard after the dialog closes.
    expect(container.textContent).toBe('');
    expect(container.querySelector('[data-testid="add-screens-announcer"]')).not.toBeNull();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });
});

/**
 * The conflict warning — one screen, two playlists.
 *
 * Greg: "the playlist allowed me to add screens that already had an active
 * playlist...it needs to warn that those screens have an active playlist and if
 * i agree it disables those screens in the other playlist."
 *
 * These cases exist because of the negative control: disabling the warning
 * outright left all ten of the tests above green. A warning nothing asserts is
 * the 6f89395a hole again — it typechecks, it ships, and the operator finds it.
 */
describe('AddScreensDialog — the conflict warning', () => {
  const OTHER_PLAYLISTS = [
    { id: 'p1', name: 'Fall Assembly' },
    { id: 'p2', name: 'Kings Portrait' },
  ];
  // p2 is ACTIVE on s1 — the screen we are about to take.
  const LIVE_ELSEWHERE = [
    { id: 'sc-other', playlistId: 'p2', screenId: 's1', isActive: true },
  ] as unknown as OpsScheduleRef[];

  type DialogProps = React.ComponentProps<typeof AddScreensDialog>;
  /** `allSchedules` / `ownRules` are joined into the one list the dialog reads. */
  const renderDialog = (
    over: Partial<DialogProps> & { allSchedules?: OpsScheduleRef[]; ownRules?: OpsScheduleRef[] } = {},
  ) => {
    const { allSchedules = [], ownRules = [], ...rest } = over;
    return render(
      <AddScreensDialog
        open
        onClose={jest.fn()}
        playlistId="p1"
        playlistName="Fall Assembly"
        screens={K(SCREENS as never)}
        groups={K(GROUPS as never)}
        schedules={K([...ownRules, ...allSchedules])}
        playlists={K(OTHER_PLAYLISTS)}
        onDone={jest.fn()}
        {...rest}
      />,
    );
  };

  const pickAndAdd = async () => {
    fireEvent.click(rtl.getByText('LED Poster 1'));           // = s1
    fireEvent.click(rtl.getByRole('button', { name: /^Add/ }));
    await waitFor(() => expect(appConfirmMock).toHaveBeenCalled());
  };

  beforeEach(() => {
    createSpy.mockClear();
    appConfirmMock.mockClear();
    appConfirmMock.mockResolvedValue(true);
  });

  it('warns, naming the other playlist and the screen it will be replaced on', async () => {
    renderDialog({ allSchedules: LIVE_ELSEWHERE });
    await pickAndAdd();

    const arg = appConfirmMock.mock.calls[0][0] as { title: string; message: string; confirmLabel: string; tone: string };
    expect(arg.title).toBe('Replace on 1 screen?');
    expect(arg.message).toContain('“Kings Portrait” is currently playing on LED Poster 1');
    expect(arg.message).toContain('Adding that screen to “Fall Assembly”');
    expect(arg.message).toContain('its other screens stay untouched');
    expect(arg.confirmLabel).toBe('Replace');
    expect(arg.tone).toBe('warn');
  });

  it('REFUSING adds nothing — the rules are never created', async () => {
    appConfirmMock.mockResolvedValue(false);
    renderDialog({ allSchedules: LIVE_ELSEWHERE });
    await pickAndAdd();
    await waitFor(() => expect(createSpy).not.toHaveBeenCalled());
  });

  it('agreeing proceeds — the server then displaces, this client does not', async () => {
    renderDialog({ allSchedules: LIVE_ELSEWHERE });
    await pickAndAdd();
    await waitFor(() => expect(createSpy).toHaveBeenCalled());
    // mode:'replace' + isActive:true is what makes the API displace the
    // competing rule. If this ever changes, the warning starts lying.
    expect(createSpy.mock.calls[0][0]).toMatchObject({ mode: 'replace', isActive: true, screenId: 's1' });
  });

  it('no conflict → no prompt at all, it just adds', async () => {
    renderDialog({ allSchedules: [] });
    fireEvent.click(rtl.getByText('LED Poster 1'));
    fireEvent.click(rtl.getByRole('button', { name: /^Add/ }));
    await waitFor(() => expect(createSpy).toHaveBeenCalled());
    expect(appConfirmMock).not.toHaveBeenCalled();
  });

  it('a PAUSED rule elsewhere is not a conflict', async () => {
    renderDialog({
      allSchedules: [{ id: 'sc-off', playlistId: 'p2', screenId: 's1', isActive: false }] as unknown as OpsScheduleRef[],
    });
    fireEvent.click(rtl.getByText('LED Poster 1'));
    fireEvent.click(rtl.getByRole('button', { name: /^Add/ }));
    await waitFor(() => expect(createSpy).toHaveBeenCalled());
    expect(appConfirmMock).not.toHaveBeenCalled();
  });

  it('while any list is still loading, or failed, nothing is sent and the submit cannot fire', async () => {
    const retry = jest.fn();
    for (const unknown of [{ state: 'loading' as const }, { state: 'failed' as const, retry }]) {
      createSpy.mockClear();
      const { unmount } = renderDialog({ schedules: unknown });
      fireEvent.click(rtl.getByText('LED Poster 1'));
      const add = rtl.getByRole('button', { name: /^Add 1 screen$/ });
      expect(add).toBeDisabled();
      fireEvent.click(add);
      expect(rtl.getAllByRole('status').map((n) => n.textContent).join(' ')).toMatch(unknown.state === 'loading' ? /Checking/ : /couldn’t check/);
      if (unknown.state === 'failed') {
        fireEvent.click(rtl.getByRole('button', { name: 'Retry' }));
        expect(retry).toHaveBeenCalled();
      }
      await new Promise((r) => setTimeout(r, 0));
      expect(createSpy).not.toHaveBeenCalled();
      expect(appConfirmMock).not.toHaveBeenCalled();
      unmount();
    }
  });

  it('every replacing rule carries the ids the operator agreed to', async () => {
    renderDialog({ allSchedules: LIVE_ELSEWHERE });
    await pickAndAdd();
    await waitFor(() => expect(createSpy).toHaveBeenCalled());
    expect(createSpy.mock.calls[0][0]).toMatchObject({ confirmedDisplacedScheduleIds: ['sc-other'] });
  });

  // Launch QA U15 (2026-10-24): a WINDOWED playlist (its rules inherit Mon–Fri
  // 08:00–15:00) onto a screen running an ALWAYS-ON one keeps that one for the
  // other hours by default; "Replace everything" is the explicit alternative.
  describe('a windowed playlist onto an always-on one', () => {
    const OWN_WINDOW = [
      { id: 'own', playlistId: 'p1', screenId: 's9', isActive: true, daysOfWeek: 'Mon,Tue,Wed,Thu,Fri', timeStart: '08:00', timeEnd: '15:00' },
    ] as unknown as OpsScheduleRef[];

    beforeEach(() => {
      appChooseMock.mockClear();
      appChooseMock.mockResolvedValue('confirm');
    });

    it('asks Keep both / Replace everything, and KEEP adds without replaceAlwaysOn', async () => {
      renderDialog({ allSchedules: LIVE_ELSEWHERE, ownRules: OWN_WINDOW });
      fireEvent.click(rtl.getByText('LED Poster 1'));
      fireEvent.click(rtl.getByRole('button', { name: /^Add/ }));
      await waitFor(() => expect(createSpy).toHaveBeenCalled());
      expect(appConfirmMock).not.toHaveBeenCalled();
      const arg = appChooseMock.mock.calls[0][0] as { title: string; confirmLabel: string; alternateLabel: string; message: string };
      expect(arg.title).toBe('Keep “Kings Portrait” playing the rest of the time?');
      expect(arg.message).toContain('keeps playing on LED Poster 1');
      expect(arg.confirmLabel).toBe('Keep both');
      expect(arg.alternateLabel).toBe('Replace everything');
      expect(createSpy.mock.calls[0][0]).toMatchObject({ screenId: 's1', timeStart: '08:00', timeEnd: '15:00' });
      expect(createSpy.mock.calls[0][0]).not.toHaveProperty('replaceAlwaysOn');
    });

    it('REPLACE EVERYTHING sends replaceAlwaysOn: true', async () => {
      appChooseMock.mockResolvedValue('alternate');
      renderDialog({ allSchedules: LIVE_ELSEWHERE, ownRules: OWN_WINDOW });
      fireEvent.click(rtl.getByText('LED Poster 1'));
      fireEvent.click(rtl.getByRole('button', { name: /^Add/ }));
      await waitFor(() => expect(createSpy).toHaveBeenCalled());
      expect(createSpy.mock.calls[0][0]).toMatchObject({ screenId: 's1', replaceAlwaysOn: true });
    });

    it('Cancel adds nothing', async () => {
      appChooseMock.mockResolvedValue('cancel');
      createSpy.mockClear();
      renderDialog({ allSchedules: LIVE_ELSEWHERE, ownRules: OWN_WINDOW });
      fireEvent.click(rtl.getByText('LED Poster 1'));
      fireEvent.click(rtl.getByRole('button', { name: /^Add/ }));
      await waitFor(() => expect(appChooseMock).toHaveBeenCalled());
      expect(createSpy).not.toHaveBeenCalled();
    });
  });
});

describe('ScheduleDialog', () => {
  it('renders the publishing step when open', () => {
    render(
      <ScheduleDialog
        replacementLists={EMPTY_LISTS}
        open
        onClose={jest.fn()}
        playlistId="p1"
        schedule={null}
        targetCount={1}
        addTargets={{ screenIds: ['s1'], groupIds: [] }}
        onDone={jest.fn()}
      />,
    );
    expect(rtl.getByRole('dialog', { name: 'Add schedule' })).toBeInTheDocument();
    expect(rtl.getByText('Activate immediately')).toBeInTheDocument();
    expect(rtl.getByText('Schedule a window')).toBeInTheDocument();
  });

  it('an existing windowed rule opens on its own days and times', () => {
    const sched = {
      id: 'sc1', playlistId: 'p1', daysOfWeek: 'Mon,Wed', timeStart: '09:00', timeEnd: '17:00',
    } as OpsScheduleRef;
    render(
      <ScheduleDialog
        replacementLists={EMPTY_LISTS}
        open
        onClose={jest.fn()}
        playlistId="p1"
        schedule={sched}
        targetCount={1}
        addTargets={{ screenIds: [], groupIds: [] }}
        onDone={jest.fn()}
      />,
    );
    expect(rtl.getByRole('dialog', { name: 'Edit schedule' })).toBeInTheDocument();
    expect(rtl.getByRole('button', { name: 'Mon', pressed: true })).toBeInTheDocument();
    expect(rtl.getByRole('button', { name: 'Wed', pressed: true })).toBeInTheDocument();
  });

  it('says so instead of failing when the playlist has no screens yet', () => {
    render(
      <ScheduleDialog
        replacementLists={EMPTY_LISTS}
        open
        onClose={jest.fn()}
        playlistId="p1"
        schedule={null}
        targetCount={0}
        addTargets={{ screenIds: [], groupIds: [] }}
        onDone={jest.fn()}
      />,
    );
    expect(rtl.getByText(/not on a screen yet/i)).toBeInTheDocument();
  });

  it('renders nothing when closed', () => {
    const { container } = render(
      <ScheduleDialog
        replacementLists={EMPTY_LISTS}
        open={false}
        onClose={jest.fn()}
        playlistId="p1"
        schedule={null}
        targetCount={1}
        addTargets={{ screenIds: ['s1'], groupIds: [] }}
        onDone={jest.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe('ScheduleDialog — editing a saved schedule', () => {
  beforeEach(() => { updateSpy.mockClear(); });

  // Mounted closed and opened later, as both hosts do.
  const dialog = (open: boolean, schedule: OpsScheduleRef | null, applyToIds?: string[]) => (
    <ScheduleDialog
      replacementLists={EMPTY_LISTS} open={open} onClose={jest.fn()} playlistId="p1"
      schedule={schedule} applyToIds={applyToIds} targetCount={2}
      addTargets={{ screenIds: ['s1', 's2'], groupIds: [] }} onDone={jest.fn()}
    />
  );
  const rule = (id: string, daysOfWeek: string | null, timeStart: string | null, timeEnd: string | null) =>
    ({ id, playlistId: 'p1', daysOfWeek, timeStart, timeEnd }) as OpsScheduleRef;
  const pressedDays = () => ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
    .filter((d) => rtl.queryByRole('button', { name: d, pressed: true }));
  const save = () => fireEvent.click(rtl.getByRole('button', { name: 'Save schedule' }));

  it('shows the saved days and times, not the defaults of a new window', () => {
    const { rerender } = render(dialog(false, null));
    rerender(dialog(true, rule('a', 'Mon,Tue,Wed,Thu,Fri,Sat,Sun', '06:00', '16:40')));
    expect(rtl.getByRole('button', { name: /Activate immediately/ })).toHaveAttribute('aria-pressed', 'false');
    expect(pressedDays()).toHaveLength(7);
    expect(rtl.getByLabelText('Start time', { selector: 'input' })).toHaveValue('6:00 AM');
    expect(rtl.getByLabelText('End time', { selector: 'input' })).toHaveValue('4:40 PM');
  });

  it.each([
    ['every day, 6:00 to 16:40', 'Mon,Tue,Wed,Thu,Fri,Sat,Sun', '06:00', '16:40'],
    ['some days, overnight', 'Fri,Sat', '22:00', '02:00'],
    ['times without a day limit', null, '06:00', '16:40'],
    ['days without times', 'Mon,Wed', null, null],
    ['a start without an end', null, '16:40', null],
    ['an end without a start', null, null, '16:40'],
    ['always on', null, null, null],
  ])('Save without touching anything stores the same schedule: %s', async (_name, daysOfWeek, timeStart, timeEnd) => {
    const { rerender } = render(dialog(false, null));
    rerender(dialog(true, rule('a', daysOfWeek, timeStart, timeEnd), ['a', 'b']));
    save();
    await waitFor(() => expect(updateSpy).toHaveBeenCalledTimes(2));
    expect(updateSpy.mock.calls.map((c) => c[0])).toEqual([
      { id: 'a', daysOfWeek, timeStart, timeEnd },
      { id: 'b', daysOfWeek, timeStart, timeEnd },
    ]);
  });

  it('changing one day keeps the saved times', async () => {
    const { rerender } = render(dialog(false, null));
    rerender(dialog(true, rule('a', 'Mon,Tue', '06:00', '16:40')));
    fireEvent.click(rtl.getByRole('button', { name: 'Tue' }));
    save();
    await waitFor(() => expect(updateSpy).toHaveBeenCalledWith({ id: 'a', daysOfWeek: 'Mon', timeStart: '06:00', timeEnd: '16:40' }));
  });

  it('each opening starts from the schedule that was clicked, and a new one from the defaults', () => {
    const { rerender } = render(dialog(true, rule('a', 'Mon', '06:00', '10:00')));
    rerender(dialog(false, null));
    rerender(dialog(true, rule('b', 'Sat,Sun', '11:00', '15:30')));
    expect(pressedDays()).toEqual(['Sat', 'Sun']);
    rerender(dialog(false, null));
    rerender(dialog(true, null));
    expect(rtl.getByRole('button', { name: /Activate immediately/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(rtl.getByText('Schedule a window'));
    expect(pressedDays()).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    expect(rtl.getByLabelText('Start time', { selector: 'input' })).toHaveValue('8:00 AM');
    expect(rtl.getByLabelText('End time', { selector: 'input' })).toHaveValue('3:00 PM');
  });
});

/** Saturdays of next January: `SATURDAYS[0]` is the first one. */
const SATURDAYS = (() => {
  const d = new Date(new Date().getFullYear() + 1, 0, 1);
  while (d.getDay() !== 6) d.setDate(d.getDate() + 1);
  return [0, 7].map((plus) => new Date(d.getFullYear(), 0, d.getDate() + plus));
})();
const typedDate = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
const endOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59);
const fill = (id: string, value: string) => {
  const input = document.getElementById(id) as HTMLInputElement;
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
};

// First customer rehearsal (2026-12-25), items 2 and 3.
describe('ScheduleDialog — a schedule for chosen dates', () => {
  beforeEach(() => {
    createSpy.mockClear(); updateSpy.mockClear();
    appConfirmMock.mockClear(); appConfirmMock.mockResolvedValue(true);
    appChooseMock.mockClear(); appChooseMock.mockResolvedValue('confirm');
  });
  const saveButton = () => rtl.getByRole('button', { name: 'Save schedule' });
  const other = (id: string, timeStart: string, timeEnd: string) =>
    ({ id, playlistId: 'p2', screenId: 's1', isActive: true, timeStart, timeEnd, startTime: '2026-11-01T00:00:00Z' }) as OpsScheduleRef;

  function openNew(existing: OpsScheduleRef[] = [], schedules: OpsScheduleRef[] = existing) {
    render(
      <ScheduleDialog
        open onClose={jest.fn()} playlistId="p1" playlistName="New Year Special" schedule={null} targetCount={1}
        addTargets={{ screenIds: ['s1'], groupIds: [] }} existingSchedules={existing} onDone={jest.fn()}
        replacementLists={K({
          playlists: [{ id: 'p1', name: 'New Year Special' }, { id: 'p2', name: 'Daily Menus' }],
          schedules, screens: SCREENS as never, groups: GROUPS as never,
        })}
      />,
    );
    fireEvent.click(rtl.getByText('Schedule a window'));
  }
  const onDay = (d: Date) => { fill('swf-date-start', typedDate(d)); fill('swf-date-end', typedDate(d)); };

  it('sends whole-day dates; the hours are only in timeStart and timeEnd', async () => {
    openNew();
    onDay(SATURDAYS[0]);
    fireEvent.click(saveButton());
    await waitFor(() => expect(createSpy).toHaveBeenCalled());
    expect(createSpy.mock.calls[0][0]).toMatchObject({
      startTime: SATURDAYS[0].toISOString(), endTime: endOf(SATURDAYS[0]).toISOString(),
      timeStart: '08:00', timeEnd: '15:00', daysOfWeek: 'Mon,Tue,Wed,Thu,Fri,Sat,Sun',
    });
  });

  it('a special for a later day stops nothing: no question, and no daily menu listed as switched off', async () => {
    openNew([], [other('lunch', '11:00', '14:00'), other('dinner', '14:00', '21:00')]);
    onDay(SATURDAYS[0]);
    fireEvent.click(saveButton());
    await waitFor(() => expect(createSpy).toHaveBeenCalled());
    expect(appConfirmMock).not.toHaveBeenCalled();
    expect(appChooseMock).not.toHaveBeenCalled();
    expect(createSpy.mock.calls[0][0]).toMatchObject({ confirmedDisplacedScheduleIds: [] });
  });

  it('a special for today asks, and "Keep both" keeps the daily menus', async () => {
    openNew([], [other('lunch', '11:00', '14:00'), other('dinner', '14:00', '21:00')]);
    onDay(new Date());
    fireEvent.click(saveButton());
    await waitFor(() => expect(createSpy).toHaveBeenCalled());
    expect(appConfirmMock).not.toHaveBeenCalled();
    const arg = appChooseMock.mock.calls[0][0] as { title: string; message: string };
    expect(arg.title).toBe('Keep “Daily Menus” playing the rest of the time?');
    expect(arg.message).toContain('“Daily Menus” keeps playing on LED Poster 1 as before.');
    expect(createSpy.mock.calls[0][0]).toMatchObject({ confirmedDisplacedScheduleIds: [] });
  });

  it('one playlist can be booked for two dates; the same date twice is still blocked', () => {
    const booked = {
      id: 'first', playlistId: 'p1', screenId: 's1', isActive: true, timeStart: '08:00', timeEnd: '15:00',
      startTime: SATURDAYS[0].toISOString(), endTime: endOf(SATURDAYS[0]).toISOString(),
    } as OpsScheduleRef;
    openNew([booked]);
    // Without dates it is every day, that Saturday included.
    expect(rtl.getByRole('alert')).toHaveTextContent(/This overlaps a schedule already on this playlist/);
    expect(saveButton()).toBeDisabled();
    onDay(SATURDAYS[1]);
    expect(rtl.queryByRole('alert')).not.toBeInTheDocument();
    expect(saveButton()).toBeEnabled();
    onDay(SATURDAYS[0]);
    // The message names the date, or it would read as a clash with every day.
    expect(rtl.getByRole('alert')).toHaveTextContent(/Only on Sat, Jan/);
    expect(saveButton()).toBeDisabled();
  });

  it('a Saturday on weekdays only cannot be saved, and it says which day is missing', () => {
    openNew();
    for (const d of ['Sat', 'Sun']) fireEvent.click(rtl.getByRole('button', { name: d, pressed: true }));
    onDay(SATURDAYS[0]);
    expect(rtl.getAllByRole('alert')).toHaveLength(1);
    expect(rtl.getByRole('alert')).toHaveTextContent(/This will not appear on any screen: Sat, Jan \d+, \d{4} is not one of the days picked/);
    expect(saveButton()).toBeDisabled();
    fireEvent.click(rtl.getByRole('button', { name: 'Sat' }));
    expect(rtl.queryByRole('alert')).not.toBeInTheDocument();
    expect(saveButton()).toBeEnabled();
  });

  // The dates of a saved schedule are not in the fields and a save does not
  // change them, so the days are judged against the dates it already has.
  it('the days of a saved one-day schedule cannot be changed past its date', () => {
    const saved = {
      id: 'a', playlistId: 'p1', daysOfWeek: 'Fri,Sat', timeStart: '08:00', timeEnd: '15:00',
      startTime: SATURDAYS[0].toISOString(), endTime: endOf(SATURDAYS[0]).toISOString(),
    } as OpsScheduleRef;
    render(
      <ScheduleDialog
        open onClose={jest.fn()} playlistId="p1" schedule={saved} targetCount={1} replacementLists={EMPTY_LISTS}
        addTargets={{ screenIds: ['s1'], groupIds: [] }} existingSchedules={[saved]} onDone={jest.fn()}
      />,
    );
    expect(saveButton()).toBeEnabled();
    fireEvent.click(rtl.getByRole('button', { name: 'Sat', pressed: true }));
    expect(rtl.getByRole('alert')).toHaveTextContent(/Sat, Jan \d+, \d{4} is not one of the days picked/);
    expect(saveButton()).toBeDisabled();
  });
});

describe('ScheduleDialog — a new window asks before it can replace', () => {
  beforeEach(() => { createSpy.mockClear(); appConfirmMock.mockClear(); appConfirmMock.mockResolvedValue(true); });
  const save = () => fireEvent.click(rtl.getByRole('button', { name: 'Save schedule' }));

  it('while the lists are unknown nothing is sent, and it says so', async () => {
    render(
      <ScheduleDialog
        open onClose={jest.fn()} playlistId="p1" schedule={null} targetCount={1}
        addTargets={{ screenIds: ['s1'], groupIds: [] }} onDone={jest.fn()}
        replacementLists={{ state: 'loading' }}
      />,
    );
    save();
    await waitFor(() => expect(rtl.getByText(/Checking what these screens play now/)).toBeInTheDocument());
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('asks about another playlist on those screens, and sends the agreed ids', async () => {
    render(
      <ScheduleDialog
        open onClose={jest.fn()} playlistId="p1" playlistName="Fall Assembly" schedule={null} targetCount={1}
        addTargets={{ screenIds: ['s1'], groupIds: [] }} onDone={jest.fn()}
        replacementLists={K({
          playlists: [{ id: 'p1', name: 'Fall Assembly' }, { id: 'p2', name: 'Kings Portrait' }],
          schedules: [{ id: 'sc-other', playlistId: 'p2', screenId: 's1', isActive: true }] as OpsScheduleRef[],
          screens: SCREENS as never,
          groups: GROUPS as never,
        })}
      />,
    );
    save();
    await waitFor(() => expect(createSpy).toHaveBeenCalled());
    expect(appConfirmMock).toHaveBeenCalled();
    expect(createSpy.mock.calls[0][0]).toMatchObject({ screenId: 's1', confirmedDisplacedScheduleIds: ['sc-other'] });
  });
});
