import * as React from 'react';
import JSZip from 'jszip';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }));
const toast = { loading: jest.fn(() => 'tid'), success: jest.fn(), warning: jest.fn(), error: jest.fn(), dismiss: jest.fn() };
jest.mock('sonner', () => ({ toast }));

import { useZipAwareUploads } from '@/hooks/use-zip-import';

function wrapper({ children }: { children: React.ReactNode }) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;
}

describe('useZipAwareUploads', () => {
  beforeEach(() => jest.clearAllMocks());

  it('passes a batch without a zip straight to start, synchronously, with no request', () => {
    const start = jest.fn();
    const { result } = renderHook(() => useZipAwareUploads(start), { wrapper });
    const f = new File([new Uint8Array(3)], 'a.png', { type: 'image/png' });
    result.current([f], 'folder');
    expect(start).toHaveBeenCalledWith([f], 'folder');
    expect(apiFetch).not.toHaveBeenCalled();
    expect(toast.loading).not.toHaveBeenCalled();
  });

  it('unpacks a zip, creates its folder, never hands the zip to start, and summarises', async () => {
    const zip = new JSZip();
    zip.file('Menu/a.jpg', new Uint8Array(8).fill(1));
    zip.file('readme.txt', 'x');
    const file = new File([await zip.generateAsync({ type: 'uint8array' }) as BlobPart], 'pack.zip', { type: 'application/zip' });
    apiFetch.mockImplementation(async (path: string, opts?: { method?: string; body?: string }) => {
      if (opts?.method === 'POST') return { id: 'new-menu', ...JSON.parse(opts.body!) };
      return [];
    });
    const start = jest.fn();
    const { result } = renderHook(() => useZipAwareUploads(start), { wrapper });
    result.current([file], 'cur');
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    expect(apiFetch).toHaveBeenCalledWith('/assets/folders', expect.objectContaining({ method: 'POST', body: JSON.stringify({ name: 'Menu', parentId: 'cur' }) }));
    expect(start).toHaveBeenCalledTimes(1);
    const [files, folder] = start.mock.calls[0];
    expect((files as File[]).map(f => f.name)).toEqual(['a.jpg']);
    expect(folder).toBe('new-menu');
    expect(toast.warning).toHaveBeenCalledWith('Added 1 file · skipped 1', expect.objectContaining({ id: 'tid', description: 'readme.txt — not a supported file type' }));
  });
});
