/**
 * The review page (2026-12-26). A customer's second week found what these pin:
 * a reviewer approved a file they had never seen (only its name was shown, six
 * at most), read "Target: Bar right · Active: no", could approve a playlist
 * that would leave the screen black, and an Editor who followed "Your
 * submission was approved" was turned away.
 *
 * The requests are cut from the server: GET /submissions and GET
 * /submissions/:id (`apps/api/src/submissions/submissions.controller.ts`).
 */
import * as React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

const listeners = new Set<() => void>();
for (const name of ['pushState', 'replaceState'] as const) {
  const original = window.history[name].bind(window.history);
  // What Next's router does: a changed address re-renders useSearchParams.
  window.history[name] = (...args: Parameters<History['pushState']>) => {
    original(...args);
    listeners.forEach((l) => l());
  };
}
jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(
    (jest.requireActual('react') as typeof React).useSyncExternalStore(
      (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
      () => window.location.search,
    ),
  ),
  useRouter: () => ({ push: jest.fn() }),
  usePathname: () => '/cafe/reviews',
}));

const toast = Object.assign(jest.fn(), { success: jest.fn(), error: jest.fn() });
jest.mock('sonner', () => ({ get toast() { return toast; } }));

let role: string | undefined = 'SCHOOL_ADMIN';
jest.mock('@/store/ui-store', () => ({ useUIStore: (pick: (s: unknown) => unknown) => pick({ user: role ? { role } : null }) }));

let rows: any[] = [];
let details: Record<string, any> = {};
let queued: any[] = [];
const decide = jest.fn();
const listAsked = jest.fn();
jest.mock('@/hooks/use-api', () => ({
  useSubmissions: (opts: any) => {
    listAsked(opts);
    return { data: opts.mine ? rows : rows.filter((r) => r.status === opts.status), isLoading: false };
  },
  useSubmission: (id: string) => {
    const hit = details[id];
    if (hit?.error) return { data: undefined, error: hit.error, refetch: jest.fn(), isFetching: false };
    return { data: hit, error: null, refetch: jest.fn(), isFetching: false };
  },
  useDecideSubmission: () => ({ mutateAsync: decide, isPending: false, variables: undefined }),
  usePendingAssets: () => ({ data: queued }),
}));

import ReviewsPage from '../page';

const file = (id: string, status = 'PUBLISHED', mimeType = 'image/jpeg') => ({
  id, originalName: `${id}.jpg`, fileUrl: `https://files.example.test/${id}.jpg`, mimeType, status,
});
const item = (id: string, asset: any, over: any = {}) => ({
  id: `item-${id}`, asset, templateId: null, template: null, durationMs: 10_000, daysOfWeek: null, timeStart: null, timeEnd: null, ...over,
});
const rule = (id: string, screenName: string, over: any = {}) => ({
  id, playlistId: 'pl', mode: 'replace', startTime: '2026-01-01T00:00:00Z', endTime: null, daysOfWeek: null, timeStart: null, timeEnd: null,
  screen: { id: screenName, name: screenName }, screenGroup: null, ...over,
});
function submission(over: any = {}) {
  const row = {
    id: 'sub-1', tenantId: 'cafe', submittedById: 'leo', submittedBy: { id: 'leo', email: 'leo.with.a.long.name@riverside-grill.example' }, status: 'PENDING',
    note: null, reviewerNote: null, notifyUserIds: [], assetIds: [], playlistIds: ['pl'], scheduleIds: ['r1'],
    decidedAt: null, decidedById: null, decidedBy: null, createdAt: '2026-12-26T09:00:00Z', playlistNames: ['Winter drinks'], ...over,
  };
  const detail = {
    ...row, revision: 'rev-1', nothingToShowPlaylistIds: [], assets: [],
    playlists: [{ id: 'pl', name: 'Winter drinks', template: null, items: [item('a', file('mulled-wine', 'PENDING_APPROVAL'))] }],
    schedules: [rule('r1', 'Counter')], ...over,
  };
  return { row, detail };
}
function seed(...subs: Array<{ row: any; detail: any }>) {
  rows = subs.map((s) => s.row);
  details = Object.fromEntries(subs.map((s) => [s.row.id, s.detail]));
}

const at = async (search = '') => {
  window.history.replaceState(null, '', `/cafe/reviews${search}`);
  const params = Object.assign(Promise.resolve({ schoolId: 'cafe' }), { status: 'fulfilled', value: { schoolId: 'cafe' } });
  await act(async () => { render(<ReviewsPage params={params} />); });
};
const refused = (code: string, message = 'server words') => Object.assign(new Error(message), { code });

beforeEach(() => {
  role = 'SCHOOL_ADMIN'; queued = [];
  decide.mockReset().mockResolvedValue({ outcome: 'LIVE' });
  listAsked.mockClear(); toast.mockClear(); toast.success.mockClear();
  seed(submission());
});

describe('a reviewer', () => {
  it('reads which playlist it is, in the list and on the page, and who sent it', async () => {
    await at();
    const row = screen.getByTestId('review-row');
    expect(row).toHaveTextContent('Winter drinks');
    expect(row).toHaveTextContent('leo.with.a.long.name@riverside-grill.example');
    fireEvent.click(row);
    expect(window.location.search).toBe('?id=sub-1');
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Winter drinks');
  });

  it('sees EVERY item as a picture, and opens one full size with its neighbours', async () => {
    const items = Array.from({ length: 9 }, (_, i) => item(`${i}`, file(`photo-${i + 1}`)));
    seed(submission({ playlists: [{ id: 'pl', name: 'Winter drinks', template: null, items }] }));
    await at('?id=sub-1');
    expect(screen.getAllByTestId('review-picture')).toHaveLength(9);
    expect(screen.queryByText(/more$/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open photo-2.jpg' }));
    const view = screen.getByRole('dialog');
    expect(view).toHaveTextContent('2 of 9');
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(screen.getByRole('dialog')).toHaveTextContent('3 of 9');
  });

  it('is told where and when in words, each time once and not once per screen', async () => {
    const lunch = { daysOfWeek: 'Mon,Tue,Wed,Thu,Fri', timeStart: '11:00', timeEnd: '14:00' };
    seed(submission({
      schedules: [rule('r1', 'Counter', lunch), rule('r2', 'Bar left', lunch), rule('r3', 'Door', { screen: null, screenGroup: { id: 'g', name: 'Windows' } })],
    }));
    await at('?id=sub-1');
    const places = within(screen.getByTestId('review-places')).getAllByRole('listitem').map((li) => li.textContent);
    expect(places).toEqual(['Counter and Bar left · Weekdays · 11:00 AM–2:00 PM', 'Windows · Always']);
    expect(document.body.textContent).not.toMatch(/Active:|Target/);
  });

  it('is told which files nobody has approved yet, and which a screen leaves out', async () => {
    seed(submission({
      playlists: [{
        id: 'pl', name: 'Winter drinks', template: null,
        items: [item('a', file('new', 'PENDING_APPROVAL')), item('b', file('new', 'PENDING_APPROVAL')), item('c', file('old')), item('d', file('refused', 'ARCHIVED'))],
      }],
    }));
    await at('?id=sub-1');
    expect(screen.getByTestId('review-new-files')).toHaveTextContent('1 file has not been approved yet. Approving this submission approves it as well.');
    expect(screen.getByTestId('review-skipped-files')).toHaveTextContent('1 file was rejected before. Screens leave it out.');
    expect(screen.getAllByText('Not approved yet')).toHaveLength(2);
    expect(screen.getAllByText('Rejected', { selector: '[data-status-pill]' })).toHaveLength(1);
  });

  it('approves exactly what the page showed, then reads what the approval did', async () => {
    decide.mockResolvedValue({ outcome: 'WAITS_FOR_VIDEO' });
    await at('?id=sub-1');
    fireEvent.change(screen.getByLabelText('Note to submitter (optional)'), { target: { value: ' Lovely ' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Approve & publish' })); });
    expect(decide).toHaveBeenCalledWith({ id: 'sub-1', decision: 'approve', reviewerNote: 'Lovely', revision: 'rev-1' });
    expect(toast.success).toHaveBeenCalledWith('Approved. It goes live by itself as soon as its video is ready.');
    expect(window.location.search).toBe('');
  });

  it('keeps the note and asks for another look when the submission changed meanwhile', async () => {
    decide.mockRejectedValue(refused('SUBMISSION_CHANGED'));
    await at('?id=sub-1');
    fireEvent.change(screen.getByLabelText('Note to submitter (optional)'), { target: { value: 'Nice photo' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Approve & publish' })); });
    expect(screen.getByRole('alert')).toHaveTextContent('This submission has changed since you opened it.');
    expect(screen.getByLabelText('Note to submitter (optional)')).toHaveValue('Nice photo');
    expect(window.location.search).toBe('?id=sub-1');
  });

  it.each([
    ['SCHEDULE_TARGET_BUSY', 'Someone else is changing these screens right now. Try again in a moment.'],
    ['SUBMISSION_NOTHING_TO_SHOW', 'Approving this would leave a screen black. The playlist above says what is missing.'],
    ['IMAGE_PLAYBACK_COPY_FAILED', 'server words'],
  ])('reads why an approval was refused: %s', async (code, words) => {
    decide.mockRejectedValue(refused(code));
    await at('?id=sub-1');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Approve & publish' })); });
    expect(screen.getByRole('alert')).toHaveTextContent(words);
  });

  it('hears that a colleague was faster', async () => {
    decide.mockRejectedValue(refused('SUBMISSION_ALREADY_DECIDED'));
    await at('?id=sub-1');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Reject' })); });
    expect(toast).toHaveBeenCalledWith('Someone else has already decided this submission.');
  });

  it('cannot approve what would leave a screen black; the reason is there and Reject works', async () => {
    seed(submission({ nothingToShowPlaylistIds: ['pl'], playlists: [{ id: 'pl', name: 'Winter drinks', template: null, items: [item('a', file('refused', 'ARCHIVED'))] }] }));
    await at('?id=sub-1');
    expect(screen.getByTestId('review-nothing-to-show')).toHaveTextContent('“Winter drinks” has nothing a screen can show');
    expect(screen.getByRole('button', { name: 'Approve & publish' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeEnabled();
  });

  it('is not offered "publish" when no screen was chosen', async () => {
    seed(submission({ scheduleIds: [], schedules: [] }));
    await at('?id=sub-1');
    expect(screen.getByText('No screen is chosen in this submission.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled();
  });

  it('cannot approve a submission whose content was deleted', async () => {
    seed(submission({ playlistNames: [], playlists: [], schedules: [] }));
    await at('?id=sub-1');
    expect(screen.getByText('The content of this submission has been deleted since it was sent.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
  });

  it('opens a decided submission from a notification, with its tab, who decided and no buttons', async () => {
    seed(submission(), submission({ id: 'old', status: 'APPROVED', playlistNames: ['Autumn'], reviewerNote: 'Great', decidedAt: '2026-12-25T10:00:00Z', decidedBy: { id: 'n', email: 'nora@riverside-grill.example' } }));
    await at('?id=old');
    expect(screen.getByRole('radio', { name: 'Approved' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText(/^Approved by nora@riverside-grill\.example/)).toBeInTheDocument();
    expect(screen.queryByTestId('review-decision')).toBeNull();
  });

  it('is led to the files that wait by themselves', async () => {
    queued = [file('x', 'PENDING_APPROVAL'), file('y', 'PENDING_APPROVAL')];
    await at();
    const line = screen.getByTestId('reviews-waiting-files');
    expect(line).toHaveTextContent('2 uploaded files are waiting for approval');
    expect(line).toHaveAttribute('href', '/cafe/assets/review');
  });

  it('does not carry a note from one submission to the next', async () => {
    seed(submission(), submission({ id: 'sub-2', playlistNames: ['Brunch'] }));
    await at('?id=sub-1');
    fireEvent.change(screen.getByLabelText('Note to submitter (optional)'), { target: { value: 'For the first' } });
    fireEvent.click(screen.getAllByTestId('review-row')[1]);
    expect(screen.getByLabelText('Note to submitter (optional)')).toHaveValue('');
  });

  it('is told when a submission is gone, and can try again when it only failed to load', async () => {
    details = { gone: { error: Object.assign(new Error('x'), { status: 404 }) }, down: { error: Object.assign(new Error('x'), { status: 500 }) } };
    await at('?id=gone');
    expect(screen.getByRole('alert')).toHaveTextContent('This submission no longer exists.');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    act(() => window.history.pushState(null, '', '/cafe/reviews?id=down'));
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('an Editor', () => {
  beforeEach(() => {
    role = 'CONTRIBUTOR';
    seed(submission(), submission({ id: 'back', status: 'REJECTED', playlistNames: ['Specials'], note: 'please', reviewerNote: 'The price is wrong', decidedAt: '2026-12-25T10:00:00Z', decidedBy: { id: 'n', email: 'nora@riverside-grill.example' } }));
  });

  it('sees all of their own submissions and the reviewer\'s words, and no buttons to decide', async () => {
    await at('?tab=mine');
    expect(listAsked).toHaveBeenLastCalledWith({ mine: true });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('My submissions');
    expect(screen.queryByRole('radiogroup')).toBeNull();
    const [open, back] = screen.getAllByTestId('review-row');
    expect(open).toHaveTextContent('PENDING');
    expect(back).toHaveTextContent('The price is wrong');
    fireEvent.click(back);
    expect(screen.getByText(/^Rejected by nora@riverside-grill\.example/)).toBeInTheDocument();
    fireEvent.click(open);
    expect(screen.queryByTestId('review-decision')).toBeNull();
    expect(screen.queryByTestId('reviews-waiting-files')).toBeNull();
  });
});

it('a viewer is sent back to the dashboard', async () => {
  role = 'RESTRICTED_VIEWER';
  await at();
  expect(screen.getByText('This page is for reviewers and for people who send content for review.')).toBeInTheDocument();
  expect(listAsked).not.toHaveBeenCalled();
});
