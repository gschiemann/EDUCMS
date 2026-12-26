/**
 * The queue of uploaded files (2026-12-26): one press decides one file, the one
 * it was meant for, and a queue that could not be read is not "All clear". The
 * real page over the real hooks and a stand-in server.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

jest.mock('@/components/RoleGate', () => ({ RoleGate: ({ children }: { children: React.ReactNode }) => children }));

let waiting: Array<{ id: string }> | Error = [];
let sent: string[] = [];
/** While set, a decision is on its way until the test lets it go. */
let gate: Promise<void> | null = null;
const apiFetch = async (path: string, init?: { method?: string }) => {
  if (!init?.method) {
    if (waiting instanceof Error) throw waiting;
    return waiting;
  }
  sent.push(path);
  await gate;
  waiting = (waiting as Array<{ id: string }>).filter((f) => !path.startsWith(`/assets/${f.id}/`));
  return {};
};
jest.mock('@/lib/api-client', () => ({ apiFetch: (...args: Parameters<typeof apiFetch>) => apiFetch(...args) }));

import ReviewQueuePage from '../page';
import { AppDialogHost } from '@/components/ui/app-dialog';

const file = (id: string) => ({
  id, originalName: `${id}.jpg`, fileUrl: `https://files.example.test/${id}.jpg`, mimeType: 'image/jpeg', status: 'PENDING_APPROVAL', fileSize: 2_400_000,
  createdAt: '2026-12-26T09:00:00Z', uploadedBy: { email: 'leo@riverside-grill.example' }, folder: null,
});
const and = (step: () => unknown) => act(async () => { await step(); await new Promise((r) => setTimeout(r, 5)); });
function open() {
  // The app's own defaults (components/providers.tsx).
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 5 * 60_000, refetchOnWindowFocus: false } } });
  render(<QueryClientProvider client={client}><ReviewQueuePage /><AppDialogHost /></QueryClientProvider>);
}
async function openWithFiles() {
  open();
  await screen.findAllByTestId('queued-file');
}
const names = () => screen.queryAllByTestId('queued-file').map((row) => within(row).getAllByRole('button')[0].getAttribute('aria-label'));
const first = (name: 'Approve' | 'Reject') => within(screen.getAllByTestId('queued-file')[0]).getByRole('button', { name });

/** The n-th press of a mouse in one go. */
const click = (target: HTMLElement, detail = 1) => and(() => fireEvent.click(target, { detail }));
/** A finger: a phone reports each tap as a first click (`detail` 1). */
const tap = (target: HTMLElement, at: number) => and(() => {
  const up = Object.defineProperties(new Event('pointerup', { bubbles: true }), { pointerType: { value: 'touch' }, timeStamp: { value: at } });
  target.dispatchEvent(up);
  fireEvent.click(target, { detail: 1 });
});

beforeEach(() => { waiting = ['one', 'two', 'three', 'four'].map(file); sent = []; gate = null; });

it('the second click of a double click never decides the next file', async () => {
  let done!: () => void;
  gate = new Promise((r) => { done = r; });
  await openWithFiles();
  await click(first('Approve'));
  // The list has closed up: the next file is under the pointer, and nothing there takes a press.
  expect(names()).toEqual(['Open two.jpg', 'Open three.jpg', 'Open four.jpg']);
  for (const b of [...screen.getAllByRole('button', { name: 'Approve' }), ...screen.getAllByRole('button', { name: 'Reject' })]) expect(b).toBeDisabled();
  await click(first('Approve'), 2);
  expect(sent).toEqual(['/assets/one/approve']);

  // The decision is done, and only now comes the second click.
  await and(done);
  gate = null;
  await waitFor(() => expect(first('Approve')).toBeEnabled());
  await click(first('Approve'), 2);
  await click(first('Reject'), 2);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(sent).toEqual(['/assets/one/approve']);

  // A press of its own counts.
  await click(first('Approve'));
  expect(sent).toEqual(['/assets/one/approve', '/assets/two/approve']);
});

it('nor does the second tap of a finger, which no browser counts', async () => {
  await openWithFiles();
  await tap(first('Approve'), 1_000);
  await waitFor(() => expect(first('Approve')).toBeEnabled());
  await tap(first('Approve'), 1_250);
  expect(sent).toEqual(['/assets/one/approve']);
  await tap(first('Approve'), 3_000);
  expect(sent).toEqual(['/assets/one/approve', '/assets/two/approve']);
});

it('works with the keyboard, one file after the other', async () => {
  await openWithFiles();
  // Enter and Space arrive as a click with `detail` 0.
  await click(first('Approve'), 0);
  await waitFor(() => expect(first('Approve')).toBeEnabled());
  await click(first('Approve'), 0);
  await waitFor(() => expect(first('Reject')).toBeEnabled());
  await click(first('Reject'), 0);
  await and(() => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reject' })));
  expect(sent).toEqual(['/assets/one/approve', '/assets/two/approve', '/assets/three/reject']);
  expect(names()).toEqual(['Open four.jpg']);
});

it('a queue that could not be loaded is not "All clear"', async () => {
  waiting = Object.assign(new Error('server words'), { status: 500 });
  open();
  expect(await screen.findByRole('alert')).toHaveTextContent('This list could not be loaded.');
  expect(screen.queryByText('All clear ✓')).toBeNull();
  waiting = [];
  await click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('All clear ✓')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).toBeNull();
});
