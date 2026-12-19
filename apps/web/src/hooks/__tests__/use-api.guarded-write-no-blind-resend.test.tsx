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

import { useDeleteScene, useRestoreTemplateVersion, useSaveTemplateDocument, useUpdateTemplate, useUpdateTemplateZones } from '../use-api';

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

  // 2026-12-19 (the siblings named in the 2026-12-15 handoff) — a version
  // restore and a page delete name the revision too. Resent blind after a lost
  // answer, the server refused the resend as stale (the first had landed) and
  // the editor said somebody else had changed the template.
  it('a version restore', async () => {
    const { result } = renderHook(() => useRestoreTemplateVersion(), { wrapper });
    const opts = await optionsOf(() => result.current.mutateAsync({ id: 't1', versionId: 'v1', expectedUpdatedAt: REV }));
    expect(apiFetch.mock.calls[0][0]).toBe('/templates/t1/versions/v1/restore');
    expect(opts).toMatchObject({ method: 'POST', _noRetry: true });
  });

  it('a page delete', async () => {
    const { result } = renderHook(() => useDeleteScene('t1'), { wrapper });
    const opts = await optionsOf(() => result.current.mutateAsync({ sceneId: 'p2', expectZones: 0, expectedUpdatedAt: REV }));
    expect(String(apiFetch.mock.calls[0][0])).toContain('/templates/t1/scenes/p2?');
    expect(opts).toMatchObject({ method: 'DELETE', _noRetry: true });
  });
});

describe('a write that names no revision keeps the network retry', () => {
  it('the explicit "Overwrite" of a version restore', async () => {
    const { result } = renderHook(() => useRestoreTemplateVersion(), { wrapper });
    const opts = await optionsOf(() => result.current.mutateAsync({ id: 't1', versionId: 'v1', expectedUpdatedAt: undefined }));
    expect(opts).not.toHaveProperty('_noRetry');
  });

  it('a page delete from an older caller that names no revision', async () => {
    const { result } = renderHook(() => useDeleteScene('t1'), { wrapper });
    const opts = await optionsOf(() => result.current.mutateAsync('p2'));
    expect(opts).not.toHaveProperty('_noRetry');
  });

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

/**
 * "Restore as a separate copy" makes a new template. It carried no
 * idempotency key, so a lost answer plus apiFetch's own resend (or the
 * operator pressing it again) could make two copies. It now carries one key
 * per user action, like "Duplicate" (lib/copy-idempotency.ts): every resend of
 * the same action names the same key and the API answers with the copy it
 * already made. apiFetch may then resend it safely.
 */
describe('restore as a copy names one idempotency key per user action', () => {
  const bodyOf = (i: number) => JSON.parse(String((apiFetch.mock.calls[i][1] as { body?: string }).body ?? '{}')) as { idempotencyKey?: string };

  it('sends a key, and the same key again when the same action is tried again after a failure', async () => {
    apiFetch.mockReset()
      .mockRejectedValueOnce(Object.assign(new Error('offline'), { unanswered: true }))
      .mockResolvedValueOnce({ id: 'copy-1' });
    const { result } = renderHook(() => useRestoreTemplateVersion(), { wrapper });
    await act(async () => { await result.current.mutateAsync({ id: 't1', versionId: 'v-old', asCopy: true }).catch(() => undefined); });
    await act(async () => { await result.current.mutateAsync({ id: 't1', versionId: 'v-old', asCopy: true }); });
    expect(apiFetch).toHaveBeenCalledTimes(2);
    expect(apiFetch.mock.calls[0][0]).toBe('/templates/t1/versions/v-old/restore-copy');
    const first = bodyOf(0).idempotencyKey;
    expect(first).toMatch(/^[A-Za-z0-9_-]{16,128}$/);
    expect(bodyOf(1).idempotencyKey).toBe(first);
  });

  it('after a copy is made, doing it again on purpose is a new action with a new key', async () => {
    apiFetch.mockReset().mockResolvedValue({ id: 'copy-1' });
    const { result } = renderHook(() => useRestoreTemplateVersion(), { wrapper });
    await act(async () => { await result.current.mutateAsync({ id: 't1', versionId: 'v-again', asCopy: true }); });
    await act(async () => { await result.current.mutateAsync({ id: 't1', versionId: 'v-again', asCopy: true }); });
    expect(bodyOf(0).idempotencyKey).toBeTruthy();
    expect(bodyOf(1).idempotencyKey).toBeTruthy();
    expect(bodyOf(1).idempotencyKey).not.toBe(bodyOf(0).idempotencyKey);
  });
});
