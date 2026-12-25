/**
 * Adding files to an alert (2026-12-25): several files picked together go up one
 * at a time to the places kept for alert media, a busy server is tried again
 * without asking anyone, and what the operator reads says what is happening.
 */
import * as React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { BUSY_PAUSES_MS } from '@/lib/alert-upload';
import { PanicContentEditor } from '../PanicContentEditor';

const bind = jest.fn();
let token = 'tok-1';
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: jest.fn() }) }));
jest.mock('@/store/ui-store', () => ({ useUIStore: { getState: () => ({ token }) } }));
jest.mock('@/components/ui/app-dialog', () => ({ appConfirm: jest.fn() }));
jest.mock('@/hooks/use-api', () => ({
  usePanicContent: () => ({ data: { items: [] }, isLoading: false }),
  useAddPanicAsset: () => ({ mutate: bind }),
  useRemovePanicAsset: () => ({ mutate: jest.fn() }),
}));

class FakeXhr {
  static sent: FakeXhr[] = [];
  upload: { onprogress?: (e: unknown) => void } = {};
  onload?: () => void;
  onerror?: () => void;
  status = 0;
  responseText = '';
  url = '';
  headers: Record<string, string> = {};
  file = '';
  open(_method: string, url: string) { this.url = url; }
  setRequestHeader(k: string, v: string) { this.headers[k] = v; }
  send(fd: FormData) { this.file = (fd.get('file') as File).name; FakeXhr.sent.push(this); }
  answer(status: number, body: unknown) {
    this.status = status;
    this.responseText = typeof body === 'string' ? body : JSON.stringify(body);
    this.onload?.();
  }
}
const BUSY = { code: 'UPLOAD_BUSY', message: 'Other files are being saved right now.' };
const files = () => FakeXhr.sent.map((x) => x.file);
const last = () => FakeXhr.sent[FakeXhr.sent.length - 1];
const tick = (ms = 0) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const WAITING = 'Waiting for another upload to finish…';

const realXhr = global.XMLHttpRequest;
beforeEach(() => {
  jest.useFakeTimers();
  FakeXhr.sent = [];
  token = 'tok-1';
  bind.mockReset().mockImplementation((_v, opts) => opts.onSuccess());
  global.XMLHttpRequest = FakeXhr as unknown as typeof XMLHttpRequest;
});
afterEach(() => {
  jest.useRealTimers();
  global.XMLHttpRequest = realXhr;
});

async function pick(...names: string[]) {
  const { container } = render(<PanicContentEditor kind="lockdown" mode="live" accent="red" label="Lockdown" />);
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: names.map((n) => new File(['x'], n, { type: 'image/png' })) } });
  await tick();
}

it('three files picked together go up one at a time, to the places kept for alerts', async () => {
  await pick('a.png', 'b.png', 'c.png');
  expect(files()).toEqual(['a.png']);
  expect(last().url).toMatch(/\/assets\/upload\?for=alert$/);
  expect(screen.getAllByText(WAITING)).toHaveLength(2);

  last().answer(201, { id: 'asset-a' });
  await tick();
  expect(files()).toEqual(['a.png', 'b.png']);
  expect(bind).toHaveBeenLastCalledWith({ assetId: 'asset-a' }, expect.anything());
  expect(screen.queryByText('a.png')).toBeNull();

  // The sign-in was renewed while the third file waited.
  token = 'tok-2';
  last().answer(201, { id: 'asset-b' });
  await tick();
  expect(last().file).toBe('c.png');
  expect(last().headers.Authorization).toBe('Bearer tok-2');
  last().answer(201, { id: 'asset-c' });
  await tick();
  expect(bind).toHaveBeenCalledTimes(3);
  expect(screen.queryByText(WAITING)).toBeNull();
});

it('a busy server is tried again by itself, and the row says it is waiting', async () => {
  await pick('a.png');
  expect(screen.queryByText(WAITING)).toBeNull();
  last().answer(503, BUSY);
  await tick();
  expect(screen.getByText(WAITING)).toBeInTheDocument();
  await tick(BUSY_PAUSES_MS[0]);
  expect(files()).toEqual(['a.png', 'a.png']);
  expect(screen.queryByText(WAITING)).toBeNull();
  last().answer(201, { id: 'asset-a' });
  await tick();
  expect(bind).toHaveBeenCalledWith({ assetId: 'asset-a' }, expect.anything());
});

it('a server that stays busy is said in plain words', async () => {
  await pick('a.png');
  for (const pause of BUSY_PAUSES_MS) {
    last().answer(503, BUSY);
    await tick(pause);
  }
  last().answer(503, BUSY);
  await tick();
  expect(files()).toHaveLength(BUSY_PAUSES_MS.length + 1);
  expect(
    screen.getByText('Other files are still being saved, so this one was not added. Try again in a minute.'),
  ).toBeInTheDocument();
  expect(bind).not.toHaveBeenCalled();
});

it('any other refusal keeps its own words, and the next file still goes', async () => {
  await pick('a.png', 'b.png', 'c.png', 'd.png');
  last().answer(400, { message: 'This is not a picture a screen can show.' });
  await tick();
  expect(screen.getByText('This is not a picture a screen can show.')).toBeInTheDocument();
  last().answer(502, '<html>bad gateway</html>');
  await tick();
  expect(screen.getByText('Upload failed (502).')).toBeInTheDocument();
  last().onerror?.();
  await tick();
  expect(screen.getByText('No connection. Check the network and try again.')).toBeInTheDocument();
  last().answer(201, 'not json');
  await tick();
  expect(screen.getByText('The server sent an answer we could not read. Try again.')).toBeInTheDocument();
});
