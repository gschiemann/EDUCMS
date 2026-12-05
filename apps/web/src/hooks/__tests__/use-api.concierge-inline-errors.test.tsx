/**
 * The Concierge shows its own inline error for a failed chat turn or reference (2026-12-05), so its
 * mutations opt out of the global error toast — otherwise the same sentence appears twice, and on a
 * phone the toast covers the reply box's "Add a website" / "Upload a look" controls.
 */
import { useEffect } from 'react';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

jest.mock('@/lib/api-client', () => ({ apiFetch: jest.fn(async () => { throw new Error('API error: 503'); }) }));

import { useConciergeChat, useConciergeUrlReference, useConciergeImageReference } from '../use-api';
import { isGlobalErrorSuppressed } from '@/lib/mutation-error-toast';

/** Mounts the REAL hook and runs it once (failing), so its mutation lands in the client's cache. */
function mountAndRun(useHook: () => { mutateAsync: (v: never) => Promise<unknown> }) {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  let run: (() => Promise<unknown>) | null = null;
  function Probe() {
    const m = useHook();
    useEffect(() => {
      run = () => m.mutateAsync({} as never).catch(() => undefined);
    });
    return null;
  }
  render(
    <QueryClientProvider client={qc}>
      <Probe />
    </QueryClientProvider>,
  );
  return { qc, run: () => run!() };
}

describe('Concierge mutations render their own errors inline', () => {
  it.each([
    ['chat', () => useConciergeChat()],
    ['url reference', () => useConciergeUrlReference(null)],
    ['image reference', () => useConciergeImageReference()],
  ])('%s opts out of the global error toast', async (_name, useHook) => {
    const { qc, run } = mountAndRun(useHook as never);
    await run();
    const m = qc.getMutationCache().getAll()[0];
    expect(m).toBeDefined();
    expect(isGlobalErrorSuppressed(m.options.meta)).toBe(true);
  });
});
