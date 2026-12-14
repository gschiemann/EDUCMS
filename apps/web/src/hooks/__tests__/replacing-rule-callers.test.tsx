/**
 * A rule that can switch another playlist off is never sent unconfirmed.
 *
 * Two halves, both standing:
 *
 * 1. THE GUARD. `useCreateSchedule` refuses — before the network — a create
 *    that can replace (not `mode: 'append'`, not a draft `isActive: false`)
 *    without `confirmedDisplacedScheduleIds`. A caller that skipped the "who
 *    plays there now" question, or could not ask it because a list was
 *    unknown, fails closed instead of replacing in silence.
 *
 * 2. THE CALLERS. Every file that sends a schedule create is listed below with
 *    the proof that it asks first and sends the ids. A NEW caller fails this
 *    test until it is added here — and it can only be added honestly by
 *    sending the field (the scan checks the file mentions it) and naming its
 *    proof. A raw POST to /schedules outside the hook fails too.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as React from 'react';
import { render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiFetchMock = jest.fn().mockResolvedValue({ id: 'new' });
jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client');
  return { ...actual, apiFetch: (...args: unknown[]) => apiFetchMock(...args) };
});

import { useCreateSchedule } from '@/hooks/use-api';

function withHook(run: (create: ReturnType<typeof useCreateSchedule>) => void) {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  function Probe() {
    const create = useCreateSchedule();
    React.useEffect(() => { run(create); }, []); // eslint-disable-line react-hooks/exhaustive-deps
    return null;
  }
  render(<QueryClientProvider client={qc}><Probe /></QueryClientProvider>);
}

describe('the guard in useCreateSchedule', () => {
  beforeEach(() => apiFetchMock.mockClear());

  it('refuses a replacing rule without confirmedDisplacedScheduleIds, before any request', async () => {
    const seen: { error: { code?: string } | null } = { error: null };
    withHook((create) => {
      create.mutateAsync({ playlistId: 'p1', screenId: 's1', startTime: new Date().toISOString(), mode: 'replace', isActive: true })
        .catch((e: { code?: string }) => { seen.error = e; });
    });
    await waitFor(() => expect(seen.error).not.toBeNull());
    expect(seen.error?.code).toBe('DISPLACEMENT_NOT_CHECKED');
    expect(apiFetchMock).not.toHaveBeenCalled();
  });

  it('a create with no mode is replacing too (the server defaults to replace)', async () => {
    const seen: { error: { code?: string } | null } = { error: null };
    withHook((create) => {
      create.mutateAsync({ playlistId: 'p1', screenId: 's1', startTime: new Date().toISOString() }).catch((e: { code?: string }) => { seen.error = e; });
    });
    await waitFor(() => expect(seen.error?.code).toBe('DISPLACEMENT_NOT_CHECKED'));
    expect(apiFetchMock).not.toHaveBeenCalled();
  });

  it('sends a replacing rule that carries the list — an empty list is an answer ("nothing is displaced")', async () => {
    withHook((create) => {
      void create.mutateAsync({ playlistId: 'p1', screenId: 's1', startTime: new Date().toISOString(), mode: 'replace', confirmedDisplacedScheduleIds: [] });
    });
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = apiFetchMock.mock.calls[0];
    expect(url).toBe('/schedules');
    expect(JSON.parse(init.body)).toMatchObject({ confirmedDisplacedScheduleIds: [] });
  });

  it('a draft or an append is not replacing and needs no list', async () => {
    withHook((create) => {
      void create.mutateAsync({ playlistId: 'p1', screenId: 's1', startTime: new Date().toISOString(), isActive: false });
      void create.mutateAsync({ playlistId: 'p1', screenId: 's1', startTime: new Date().toISOString(), mode: 'append' });
    });
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(2));
  });
});

/* ── every caller, by name, with its proof ─────────────────────────── */

const SRC = path.resolve(__dirname, '..', '..');

/**
 * Files that send schedule creates, and what proves each asks first. A file
 * whose every create is a draft (`isActive: false`) or an append says so.
 */
const CALLERS: Record<string, { proof: string; draftsOnly?: true }> = {
  'components/playlists/v1/PlaylistDialogs.tsx': {
    proof: 'tests/e2e/add-screens-dialog.spec.ts (both engines); v1/__tests__/PlaylistDialogs.test.tsx (Add screens + Add schedule)',
  },
  'components/playlists/PlaylistCreateWizard.tsx': {
    proof: '__tests__/PlaylistCreateWizard.conflict.test.tsx ("while the schedules are unknown nothing is published")',
  },
  'app/[schoolId]/playlists/ClassicPlaylistsPage.tsx': {
    proof: 'Publish sheet, Retry publish and the Editor draft path: confirmReplacement + sendReplacingRules (v1/__tests__/replacingRules.test.ts); drafts are isActive:false',
  },
};

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '__tests__') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

describe('every caller that creates a schedule', () => {
  const files = walk(SRC);
  const rel = (p: string) => path.relative(SRC, p).split(path.sep).join('/');

  it('is listed with its proof, and sends confirmedDisplacedScheduleIds', () => {
    const callers = files.filter((f) => {
      if (rel(f) === 'hooks/use-api.ts') return false;
      return /\buseCreateSchedule\s*\(/.test(fs.readFileSync(f, 'utf8'));
    }).map(rel).sort();
    // A negative control: the scan must find the callers we know about.
    expect(callers).toEqual(expect.arrayContaining(['components/playlists/v1/PlaylistDialogs.tsx']));
    const unlisted = callers.filter((c) => !CALLERS[c]);
    expect(unlisted).toEqual([]);
    for (const c of callers) {
      const text = fs.readFileSync(path.join(SRC, c), 'utf8');
      if (!CALLERS[c].draftsOnly) expect({ file: c, sendsList: /confirmedDisplacedScheduleIds/.test(text) }).toEqual({ file: c, sendsList: true });
    }
  });

  it('never posts to /schedules except through useCreateSchedule', () => {
    const raw = files.filter((f) => rel(f) !== 'hooks/use-api.ts').filter((f) => {
      const text = fs.readFileSync(f, 'utf8');
      return /apiFetch\(\s*['"`]\/schedules['"`]\s*,\s*\{[^}]*method:\s*['"]POST['"]/.test(text);
    }).map(rel);
    expect(raw).toEqual([]);
  });

  it('never casts a schedule body past its type', () => {
    // An Editor's "send for review" once sent `mode: 'ADD'` behind `as any`;
    // the API has never known that value and refused every such request.
    // The body type is checked by the compiler only where nothing casts it.
    const argumentOf = (text: string, from: number): string => {
      let depth = 0;
      for (let i = from; i < text.length; i++) {
        if (text[i] === '(') depth++;
        else if (text[i] === ')' && --depth === 0) return text.slice(from, i + 1);
      }
      return text.slice(from);
    };
    const casts: Array<{ file: string; call: string }> = [];
    let calls = 0;
    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8');
      if (!/\buseCreateSchedule\s*\(/.test(text) || rel(f) === 'hooks/use-api.ts') continue;
      const marker = 'createSchedule.mutateAsync';
      for (let at = text.indexOf(marker); at !== -1; at = text.indexOf(marker, at + 1)) {
        calls++;
        const call = argumentOf(text, at + marker.length);
        if (/\bas\s+(any|never|unknown)\b/.test(call)) casts.push({ file: rel(f), call: call.slice(0, 80) });
      }
    }
    // A negative control: the scan must have found the calls it judges.
    expect(calls).toBeGreaterThanOrEqual(5);
    expect(casts).toEqual([]);
  });

  it('the listed files still exist (a stale entry hides a moved caller)', () => {
    for (const c of Object.keys(CALLERS)) expect({ c, exists: fs.existsSync(path.join(SRC, c)) }).toEqual({ c, exists: true });
  });
});
