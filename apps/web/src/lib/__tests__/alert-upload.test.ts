/**
 * Alert media goes up one file at a time and waits by itself while the server
 * is busy (2026-12-25, lib/alert-upload.ts).
 */
import { BUSY_PAUSES_MS, isUploadBusy, sendAlertUpload } from '../alert-upload';

const BUSY = { status: 503, body: { code: 'UPLOAD_BUSY', message: 'busy' } };
const SAVED = { status: 201, body: { id: 'a-1' } };

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

const settle = () => jest.advanceTimersByTimeAsync(0);

it('sends files one after another, in order, and a failed one does not hold up the next', async () => {
  const log: string[] = [];
  const finish: Record<string, () => void> = {};
  const send = (name: string, fails = false) => () =>
    new Promise<typeof SAVED>((resolve, reject) => {
      log.push(name);
      finish[name] = () => (fails ? reject(new Error('network')) : resolve(SAVED));
    });

  const a = sendAlertUpload(send('a', true));
  const b = sendAlertUpload(send('b'));
  const c = sendAlertUpload(send('c'));
  const aFailed = expect(a).rejects.toThrow('network');
  await settle();
  expect(log).toEqual(['a']);
  finish.a();
  await aFailed;
  await settle();
  expect(log).toEqual(['a', 'b']);
  finish.b();
  expect(await b).toBe(SAVED);
  await settle();
  finish.c();
  expect(await c).toBe(SAVED);
  expect(log).toEqual(['a', 'b', 'c']);
});

it('tries again by itself while the server is busy, and says it is waiting', async () => {
  const send = jest.fn().mockResolvedValueOnce(BUSY).mockResolvedValueOnce(BUSY).mockResolvedValue(SAVED);
  const waiting = jest.fn();
  const answer = sendAlertUpload(send, waiting);
  await settle();
  expect(send).toHaveBeenCalledTimes(1);
  expect(waiting).toHaveBeenCalledTimes(1);

  await jest.advanceTimersByTimeAsync(BUSY_PAUSES_MS[0] - 1);
  expect(send).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(1);
  expect(send).toHaveBeenCalledTimes(2);
  await jest.advanceTimersByTimeAsync(BUSY_PAUSES_MS[1]);
  expect(await answer).toBe(SAVED);
  expect(send).toHaveBeenCalledTimes(3);
  expect(waiting).toHaveBeenCalledTimes(2);
});

it('gives the busy answer back after about two minutes, and lets the next file try', async () => {
  const total = BUSY_PAUSES_MS.reduce((a, b) => a + b, 0);
  expect(total).toBeGreaterThanOrEqual(120_000);
  expect(total).toBeLessThanOrEqual(180_000);

  const send = jest.fn().mockResolvedValue(BUSY);
  const answer = sendAlertUpload(send);
  const next = sendAlertUpload(async () => SAVED);
  await jest.advanceTimersByTimeAsync(total);
  expect(isUploadBusy(await answer)).toBe(true);
  expect(send).toHaveBeenCalledTimes(BUSY_PAUSES_MS.length + 1);
  expect(await next).toBe(SAVED);
});

it.each([
  ['a refused file', { status: 400, body: { code: 'ASSET_FILE_TYPE_UNSUPPORTED' } }],
  ['a server error', { status: 500, body: null }],
  ['another kind of 503', { status: 503, body: { message: 'Emergency storage is not configured' } }],
])('%s goes straight back to the caller', async (_name, reply) => {
  const send = jest.fn().mockResolvedValue(reply);
  expect(await sendAlertUpload(send)).toBe(reply);
  expect(send).toHaveBeenCalledTimes(1);
});
