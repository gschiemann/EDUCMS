/**
 * What is approved is what was looked at (2026-12-26). The real page over the
 * real hooks and a stand-in server, because each of these defects lived between
 * the two: a file that the approval published and the page did not show, a new
 * version that took the place of the one being read, an approval without the
 * version it was about, a late answer that closed another submission.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

jest.mock('next/navigation', () => ({
  useSearchParams: () => (jest.requireActual('./reviews-fixtures') as typeof import('./reviews-fixtures')).useSearch(),
  useRouter: () => ({ push: jest.fn() }),
  usePathname: () => '/cafe/reviews',
}));
const toast = Object.assign(jest.fn(), { success: jest.fn(), error: jest.fn() });
jest.mock('sonner', () => ({ get toast() { return toast; } }));

let role = 'SCHOOL_ADMIN';
jest.mock('@/store/ui-store', () => ({ useUIStore: (pick: (s: unknown) => unknown) => pick({ user: { role } }) }));

/** path → what the server answers; an Error is a refusal, a function is asked each time. */
let server: Record<string, unknown> = {};
let read: string[] = [];
let sent: Array<{ path: string; body: any }> = [];
const apiFetch = async (path: string, init?: { method?: string; body?: string }) => {
  if (init?.method) sent.push({ path, body: init.body ? JSON.parse(init.body) : undefined });
  else read.push(path);
  let answer = server[path];
  if (typeof answer === 'function') answer = await answer();
  if (answer === undefined) throw failure(404);
  if (answer instanceof Error) throw answer;
  return answer;
};
jest.mock('@/lib/api-client', () => ({ apiFetch: (...args: Parameters<typeof apiFetch>) => apiFetch(...args) }));

import ReviewsPage from '../page';
import { file, item, pageParams, rule, submission } from './reviews-fixtures';

const failure = (status: number, code?: string) => Object.assign(new Error('server words'), { status, code });
/** Do it, and let what it started reach the page (the query library tells the page in a timer of 0 ms). */
const and = (step: () => unknown) => act(async () => { await step(); await new Promise((r) => setTimeout(r, 5)); });
/** An answer that is on its way until the test lets it go. */
function held(answer: unknown) {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  return { answer: () => gate.then(() => answer), arrive: () => and(release) };
}

const A = submission();
/** The author swapped the photo while somebody was looking at A. */
const B = submission({
  revision: 'rev-2',
  playlists: [{ id: 'pl', name: 'Winter drinks', template: null, items: [item('b', file('punch', 'PENDING_APPROVAL'))] }],
});
const OTHER = submission({ id: 'sub-2', playlistNames: ['Brunch'] });

let client: QueryClient;
async function at(search = '') {
  window.history.replaceState(null, '', `/cafe/reviews${search}`);
  // The app's own defaults (components/providers.tsx).
  client = new QueryClient({ defaultOptions: { queries: { staleTime: 5 * 60_000, refetchOnWindowFocus: false } } });
  await act(async () => { render(<QueryClientProvider client={client}><ReviewsPage params={pageParams()} /></QueryClientProvider>); });
}
/** Anything that makes the page read again: another decision, a refusal, coming back to the window. */
const readAgain = () => and(() => client.invalidateQueries({ queryKey: ['submissions'] }));
const backInTheWindow = () => and(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })));

const button = (name: string) => screen.getByRole('button', { name });
const noButton = (name: string) => expect(screen.queryByRole('button', { name })).toBeNull();
const press = (name: string) => and(() => fireEvent.click(button(name)));
const pictures = () => screen.getAllByTestId('review-picture').map((p) => within(p).getByRole('button').getAttribute('aria-label'));
const box = () => within(screen.getByTestId('review-decision'));
const note = () => screen.getByLabelText('Note to submitter (optional)');
const APPROVE = 'Approve & publish';
const SHOW = 'Show the new version';

beforeEach(() => {
  role = 'SCHOOL_ADMIN'; read = []; sent = [];
  toast.mockClear(); toast.success.mockClear(); toast.error.mockClear();
  server = {
    '/submissions?status=PENDING': [A.row, OTHER.row],
    '/submissions?status=APPROVED': [],
    '/submissions/sub-1': A.detail,
    '/submissions/sub-2': OTHER.detail,
    '/submissions/sub-1/approve': { ...A.row, status: 'APPROVED', outcome: 'LIVE' },
    '/submissions/sub-1/reject': { ...A.row, status: 'REJECTED' },
    '/assets/pending': [],
  };
});

it('shows every file an approval would publish, also those behind a design of the playlist\'s own', async () => {
  const design = { id: 'board', name: 'Winter board', zones: [] };
  server['/submissions/sub-1'] = submission({
    playlists: [{ id: 'pl', name: 'Winter drinks', template: design, items: [item('a', file('hidden', 'PENDING_APPROVAL')), item('b', file('older'))] }],
  }).detail;
  await at('?id=sub-1');
  await screen.findByRole('heading', { level: 2 });
  expect(pictures()).toEqual(['Open Winter board', 'Open hidden.jpg', 'Open older.jpg']);
  expect(screen.getByTestId('review-new-files')).toHaveTextContent('1 file has not been approved yet. Approving this submission approves it as well.');
  expect(screen.getByText('The screens show this design, not the files below.')).toBeInTheDocument();
});

describe('while somebody is looking at a submission', () => {
  it('a newer version waits until it is asked for, and only then can it be approved', async () => {
    await at('?id=sub-1');
    fireEvent.change(await screen.findByLabelText('Note to submitter (optional)'), { target: { value: 'Nice photo' } });
    server['/submissions/sub-1'] = B.detail;
    await readAgain();

    expect(pictures()).toEqual(['Open mulled-wine.jpg']);
    expect(box().getByRole('alert')).toHaveTextContent('This submission has changed since you opened it.');
    noButton(APPROVE);
    await waitFor(() => expect(button(SHOW)).toBeEnabled());
    await press(SHOW);

    expect(pictures()).toEqual(['Open punch.jpg']);
    expect(screen.getByRole('heading', { level: 2 })).toHaveFocus();
    expect(box().queryByRole('alert')).toBeNull();
    expect(note()).toHaveValue('Nice photo');
    // A finger that was on its way did not mean this button.
    expect(button(APPROVE)).toBeDisabled();
    await waitFor(() => expect(button(APPROVE)).toBeEnabled());
    expect(sent).toEqual([]);
    await press(APPROVE);
    expect(sent).toEqual([{ path: '/submissions/sub-1/approve', body: { reviewerNote: 'Nice photo', revision: 'rev-2' } }]);
  });

  it('a refused approval waits for the new version, says when it cannot be loaded, and tries again', async () => {
    server['/submissions/sub-1/approve'] = failure(409, 'SUBMISSION_CHANGED');
    await at('?id=sub-1');
    fireEvent.change(await screen.findByLabelText('Note to submitter (optional)'), { target: { value: 'Nice photo' } });
    const first = held(failure(500));
    server['/submissions/sub-1'] = first.answer;
    await press(APPROVE);

    // Not here yet: nothing says that it is, and nothing can be approved.
    expect(box().getByRole('alert')).toHaveTextContent('This submission has changed since you opened it.');
    expect(pictures()).toEqual(['Open mulled-wine.jpg']);
    noButton(APPROVE);
    expect(button(SHOW)).toBeDisabled();
    expect(button(SHOW)).toHaveAttribute('aria-busy', 'true');

    await first.arrive();
    expect(box().getByRole('alert')).toHaveTextContent('The new version could not be loaded.');
    noButton(APPROVE);
    server['/submissions/sub-1'] = B.detail;
    await waitFor(() => expect(button('Try again')).toBeEnabled());
    await press('Try again');
    await waitFor(() => expect(button(SHOW)).toBeEnabled());
    expect(pictures()).toEqual(['Open mulled-wine.jpg']);
    await press(SHOW);
    expect(pictures()).toEqual(['Open punch.jpg']);
    expect(note()).toHaveValue('Nice photo');
    expect(sent).toHaveLength(1);
  });

  it('a colleague\'s decision does not take the page away either', async () => {
    await at('?id=sub-1');
    await screen.findByRole('button', { name: APPROVE });
    server['/submissions/sub-1'] = {
      ...A.detail, status: 'APPROVED', decidedAt: '2026-12-26T10:00:00Z', decidedBy: { id: 'n', email: 'nora@riverside-grill.example' },
    };
    await readAgain();
    expect(box().getByRole('alert')).toHaveTextContent('This submission has already been decided.');
    // The list beside it stays on the tab that was open as well.
    expect(screen.getByRole('radio', { name: 'Pending' })).toHaveAttribute('aria-checked', 'true');
    noButton(APPROVE);
    expect(button('Reject')).toBeDisabled();
    await waitFor(() => expect(button(SHOW)).toBeEnabled());
    await press(SHOW);
    expect(screen.getByText(/^Approved by nora@riverside-grill\.example/)).toBeInTheDocument();
    expect(screen.queryByTestId('review-decision')).toBeNull();
    expect(screen.getByRole('radio', { name: 'Approved' })).toHaveAttribute('aria-checked', 'true');
  });

  it('a submission that is taken away can no longer be decided', async () => {
    await at('?id=sub-1');
    await screen.findByRole('button', { name: APPROVE });
    server['/submissions/sub-1'] = failure(404);
    await readAgain();
    expect(pictures()).toEqual(['Open mulled-wine.jpg']);
    expect(box().getByRole('alert')).toHaveTextContent('This submission is not available. It may have been deleted.');
    expect(button(APPROVE)).toBeDisabled();
    expect(button('Reject')).toBeDisabled();
  });

  it('an Editor\'s own page follows by itself: there is nothing to decide on it', async () => {
    role = 'CONTRIBUTOR';
    server['/submissions?mine=1'] = [A.row];
    await at('?id=sub-1');
    await screen.findByRole('heading', { level: 2 });
    server['/submissions/sub-1'] = { ...A.detail, status: 'REJECTED', reviewerNote: 'The price is wrong', decidedAt: '2026-12-26T10:00:00Z', decidedBy: null };
    await readAgain();
    expect(screen.getByText('The price is wrong')).toBeInTheDocument();
  });
});

it('nothing is approved without the version it is about; rejecting stays possible', async () => {
  const { revision: _none, ...fromAnOlderServer } = A.detail;
  server['/submissions/sub-1'] = fromAnOlderServer;
  await at('?id=sub-1');
  await screen.findByRole('heading', { level: 2 });
  expect(button(APPROVE)).toBeDisabled();
  expect(box().getByRole('alert')).toHaveTextContent('VenueOS is being updated, so nothing can be approved right now. Reload this page in a few minutes.');
  await press('Reject');
  expect(sent).toEqual([{ path: '/submissions/sub-1/reject', body: {} }]);
});

describe('a decision that ends after the reviewer went on to the next submission', () => {
  async function decideAndGoOn(answer: unknown) {
    const late = held(answer);
    server['/submissions/sub-1/approve'] = late.answer;
    await at('?id=sub-1');
    await screen.findByRole('button', { name: APPROVE });
    await press(APPROVE);
    fireEvent.click(screen.getAllByTestId('review-row')[1]);
    await waitFor(() => expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Brunch'));
    fireEvent.change(note(), { target: { value: 'For Brunch' } });
    await late.arrive();
    return late;
  }

  it('closes its own submission only, and says which one it was', async () => {
    await decideAndGoOn({ ...A.row, status: 'APPROVED', outcome: 'LIVE' });
    expect(window.location.search).toBe('?id=sub-2');
    expect(note()).toHaveValue('For Brunch');
    expect(toast.success).toHaveBeenCalledWith('Approved. It is live on the screens now.', { description: 'Winter drinks' });
  });

  it('is still told when it failed, with the name of the submission', async () => {
    await decideAndGoOn(failure(503, 'SCHEDULE_TARGET_BUSY'));
    expect(toast.error).toHaveBeenCalledWith('“Winter drinks” was not approved.', {
      description: 'Someone else is changing these screens right now. Try again in a moment.',
    });
    expect(box().queryByRole('alert')).toBeNull();
    expect(note()).toHaveValue('For Brunch');
  });
});

it('reads the open submission again when it is opened from the list and when the window comes back', async () => {
  const reads = () => read.filter((p) => p === '/submissions/sub-1').length;
  await at('?id=sub-1');
  await screen.findByRole('button', { name: APPROVE });
  expect(reads()).toBe(1);

  await backInTheWindow();
  expect(reads()).toBe(2);
  // Only this one: not the lists, not the files that wait.
  expect(read.filter((p) => p === '/submissions?status=PENDING')).toHaveLength(1);
  expect(read.filter((p) => p === '/assets/pending')).toHaveLength(1);

  // Opened again after the author changed it: the new version at once, not the old one and a line about it.
  fireEvent.click(screen.getAllByTestId('review-row')[1]);
  await waitFor(() => expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Brunch'));
  server['/submissions/sub-1'] = B.detail;
  fireEvent.click(screen.getAllByTestId('review-row')[0]);
  await waitFor(() => expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Winter drinks'));
  expect(pictures()).toEqual(['Open punch.jpg']);
  expect(button(APPROVE)).toBeInTheDocument();
});

it.each(['SCHOOL_ADMIN', 'CONTRIBUTOR'])('a list that could not be loaded is not an empty one (%s)', async (who) => {
  role = who;
  const list = who === 'CONTRIBUTOR' ? '/submissions?mine=1' : '/submissions?status=PENDING';
  const empty = who === 'CONTRIBUTOR' ? 'You have not sent anything for review yet.' : 'No pending submissions.';
  server[list] = failure(500);
  await at();
  expect(await screen.findByRole('alert')).toHaveTextContent('This list could not be loaded.');
  expect(screen.queryByText(empty)).toBeNull();
  server[list] = [];
  await press('Try again');
  expect(await screen.findByText(empty)).toBeInTheDocument();
  expect(screen.queryByRole('alert')).toBeNull();
});

describe('a link that leads to no submission', () => {
  it('is not mistaken for another answer the app already holds', async () => {
    server['/submissions/pending-counts'] = { total: 2, byTenant: [{ tenantId: 'cafe', pending: 2 }] };
    await at();
    // The dashboard has read the counts before; `?id=pending-counts` was the same key.
    client.setQueryData(['submissions', 'pending-counts'], server['/submissions/pending-counts']);
    act(() => window.history.pushState(null, '', '/cafe/reviews?id=pending-counts'));
    expect(await screen.findByRole('alert')).toHaveTextContent('This submission is not available. It may have been deleted.');
    noButton('Try again');
  });

  it.each([
    ['playlists', { ...A.detail, playlists: undefined }],
    ['schedules', { ...A.detail, schedules: undefined }],
    ['assets', { ...A.detail, assets: undefined }],
    ['anything', null],
  ])('and an answer without %s is not shown as one', async (_what, answer) => {
    server['/submissions/sub-1'] = () => answer;
    await at('?id=sub-1');
    expect(await screen.findByRole('alert')).toHaveTextContent('This submission is not available. It may have been deleted.');
  });

  it('stays inside /submissions', async () => {
    await at(`?id=${encodeURIComponent('../assets/pending')}`);
    await screen.findByRole('alert');
    expect(read).toContain('/submissions/..%2Fassets%2Fpending');
  });
});

it('has no timer of its own for the files that wait: the shell reads them', async () => {
  jest.useFakeTimers();
  try {
    await at();
    await act(async () => { await jest.advanceTimersByTimeAsync(95_000); });
    expect(read.filter((p) => p === '/assets/pending')).toHaveLength(1);
  } finally { jest.useRealTimers(); }
});

it('says it of the playlist that no screen was chosen for', async () => {
  server['/submissions/sub-1'] = submission({
    playlists: [
      { id: 'pl', name: 'Winter drinks', template: null, items: [item('a', file('mulled-wine'))] },
      { id: 'pl-2', name: 'Brunch', template: null, items: [item('b', file('punch'))] },
    ],
    schedules: [rule('r1', 'Counter')],
  }).detail;
  await at('?id=sub-1');
  await screen.findByRole('heading', { level: 2 });
  const [winter, brunch] = screen.getAllByTestId('review-playlist');
  expect(winter).toHaveTextContent('Counter · Always');
  expect(brunch).toHaveTextContent('No screen is chosen for this playlist in this submission.');
});
