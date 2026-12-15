/**
 * A design write that names the revision it was given is never sent again by
 * apiFetch itself (a defect found in review, 2026-12-15). apiFetch used to
 * resend every write on a network failure; when the first send had landed and
 * only its answer was lost, the resend named the old revision, was refused as
 * stale, and the editor told the only operator that somebody else had changed
 * the template. The caller now reads back and judges (lib/guarded-write.ts),
 * so these hooks set `_noRetry` whenever `expectedUpdatedAt` is set. The
 * explicit "Overwrite" (no revision named) keeps apiFetch's network retry.
 */
import * as React from 'react';
import { renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({ apiFetch: (...a: unknown[]) => apiFetch(...a) }));

import { useSaveTemplateDocument, useUpdateTemplate, useUpdateTemplateZones } from '../use-api';

function wrapper({ children }: { children: React.ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

async function optionsOf(run: () => Promise<unknown>): Promise<Record<string, unknown>> {
  await act(async () => { await run(); });
  expect(apiFetch).toHaveBeenCalledTimes(1);
  return apiFetch.mock.calls[0][1] as Record<string, unknown>;
}

beforeEach(() => {
  apiFetch.mockReset().mockResolvedValue({ id: 't1', updatedAt: '2026-12-15T10:00:01.000Z' });
});

const REV = '2026-12-15T10:00:00.000Z';

describe('a write that names its revision is never resent by apiFetch', () => {
  it('the document write (Save, Save as copy)', async () => {
    const { result } = renderHook(() => useSaveTemplateDocument(), { wrapper });
    const opts = await optionsOf(() => result.current.mutateAsync({ id: 't1', name: 'Lobby', zones: [], expectedUpdatedAt: REV }));
    expect(opts).toMatchObject({ method: 'PUT', _noRetry: true });
  });

  it('the settings half of the older two-request save', async () => {
    const { result } = renderHook(() => useUpdateTemplate(), { wrapper });
    const opts = await optionsOf(() => result.current.mutateAsync({ id: 't1', name: 'Lobby', expectedUpdatedAt: REV }));
    expect(opts).toMatchObject({ method: 'PUT', _noRetry: true });
  });

  it('the zones half of the older two-request save', async () => {
    const { result } = renderHook(() => useUpdateTemplateZones(), { wrapper });
    const opts = await optionsOf(() => result.current.mutateAsync({ id: 't1', zones: [], expectedUpdatedAt: REV }));
    expect(opts).toMatchObject({ method: 'PUT', _noRetry: true });
  });
});

describe('a write that names no revision keeps the network retry', () => {
  it('the explicit "Overwrite" document write', async () => {
    const { result } = renderHook(() => useSaveTemplateDocument(), { wrapper });
    const opts = await optionsOf(() => result.current.mutateAsync({ id: 't1', name: 'Lobby', zones: [], expectedUpdatedAt: null }));
    expect(opts).not.toHaveProperty('_noRetry');
  });

  it('a settings write with no revision', async () => {
    const { result } = renderHook(() => useUpdateTemplate(), { wrapper });
    const opts = await optionsOf(() => result.current.mutateAsync({ id: 't1', name: 'Lobby' }));
    expect(opts).not.toHaveProperty('_noRetry');
  });
});
