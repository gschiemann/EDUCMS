import { readFileSync } from 'fs';
import { join } from 'path';
import { createSingleRetry } from '../manifestRetry';

describe('one pending retry of the manifest request', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('many failures in a row leave exactly one retry, armed by the last of them', () => {
    const retry = createSingleRetry();
    const runs: number[] = [];
    for (let i = 0; i < 50; i += 1) {
      retry.arm(() => runs.push(i), 2_000);
      jest.advanceTimersByTime(100); // the next failure arrives before the retry is due
    }
    expect(retry.pending()).toBe(true);
    jest.advanceTimersByTime(60_000);
    expect(runs).toEqual([49]);
    expect(retry.pending()).toBe(false);
  });

  it('an attempt always follows the last failure within its delay', () => {
    const retry = createSingleRetry();
    const run = jest.fn();
    retry.arm(run, 30_000);
    jest.advanceTimersByTime(29_999);
    expect(run).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('a retry that fails arms the next one: the chain goes on, one link at a time', () => {
    const retry = createSingleRetry();
    let attempts = 0;
    const fail = () => {
      attempts += 1;
      retry.arm(fail, 2_000);
    };
    retry.arm(fail, 2_000);
    jest.advanceTimersByTime(20_000);
    expect(attempts).toBe(10);
    expect(retry.pending()).toBe(true);
  });

  it('a success leaves nothing behind to fire', () => {
    const retry = createSingleRetry();
    const run = jest.fn();
    retry.arm(run, 2_000);
    retry.cancel();
    jest.advanceTimersByTime(60_000);
    expect(run).not.toHaveBeenCalled();
    expect(retry.pending()).toBe(false);
  });

  it('the rate over a long outage is flat: one retry per delay, however many triggers failed', () => {
    const retry = createSingleRetry();
    let retries = 0;
    const retryRun = () => {
      retries += 1;
      retry.arm(retryRun, 30_000);
    };
    // A periodic trigger fails every 5 s for ten minutes; each failure arms a retry.
    for (let t = 0; t < 600_000; t += 5_000) {
      retry.arm(retryRun, 30_000);
      jest.advanceTimersByTime(5_000);
    }
    // With a 30 s delay and a failure every 5 s the retry never comes due: the
    // periodic trigger is the attempt. The old code had 120 chains alive here.
    expect(retries).toBe(0);
    jest.advanceTimersByTime(30_000);
    expect(retries).toBe(1);
  });
});

describe('the player page keeps one retry and clears it on a good answer', () => {
  const page = readFileSync(join(__dirname, '..', 'page.tsx'), 'utf8');
  const start = page.indexOf('const fetchContentInner = useCallback(');
  const end = page.indexOf('const fetchContent = useCallback(', start);
  const body = page.slice(start, end);

  it('the manifest request is found', () => {
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
  });

  it('a failure arms the single retry, never a timer of its own', () => {
    expect(body.match(/manifestRetryRef\.current\.arm\(/g)).toHaveLength(2);
    expect(body).not.toMatch(/setTimeout\(\(\) => \{\s*if \(phaseRef\.current === 'playing'\) (return|fetchContent\(\))/);
  });

  it('both good answers (304 and 200) clear it', () => {
    expect(body.match(/manifestRetryRef\.current\.cancel\(\);/g)).toHaveLength(2);
  });
});
