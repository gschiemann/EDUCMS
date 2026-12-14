/**
 * "Try again" on a "Save as copy" never writes over work somebody else saved
 * into that copy (a defect found in review, 2026-12-14).
 *
 * The operation writes over its copy only on a revision the server gave IT in
 * answer to its own create or design write (src/lib/copy-operation.ts). A
 * retry first compares the copy with what the operation last wrote: unchanged
 * → carries on, guarded; changed → writes nothing and asks (save my work as a
 * separate copy / replace that copy with my work / keep editing).
 *
 * The real BuilderShell and store; the network hooks are a small fake server
 * that keeps the copy and enforces `expectedUpdatedAt` the way the API does.
 * Browser proof: tests/e2e/builder-copy-retry-keeps-newer-work.spec.ts.
 */
import { render, act, fireEvent, screen } from '@testing-library/react';
import { BuilderShell } from '../BuilderShell';
import { useBuilderStore } from '../useBuilderStore';
import type { Template } from '../types';

const documentMutate = jest.fn();
const metaMutate = jest.fn();
const zonesMutate = jest.fn();
const createMutate = jest.fn();
const deleteMutate = jest.fn();
const routerPush = jest.fn();
const apiFetch = jest.fn();
const appChoose = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: routerPush, replace: jest.fn() }), useParams: () => ({ schoolId: 's1' }), usePathname: () => '/s1/templates/builder/tpl-1', useSearchParams: () => new URLSearchParams() }));
jest.mock('@/hooks/use-api', () => ({
  useTemplateUsageSummary: () => ({ data: undefined }),
  useUpdateTemplate: () => ({ mutateAsync: (...a: unknown[]) => metaMutate(...a) }),
  useUpdateTemplateZones: () => ({ mutateAsync: (...a: unknown[]) => zonesMutate(...a) }),
  useSaveTemplateDocument: () => ({ mutateAsync: (...a: unknown[]) => documentMutate(...a) }),
  useCreateTemplate: () => ({ mutateAsync: (...a: unknown[]) => createMutate(...a) }),
  useDeleteTemplate: () => ({ mutateAsync: (...a: unknown[]) => deleteMutate(...a) }),
  useTemplateVersions: () => ({ data: [], isLoading: false }),
  useRestoreTemplateVersion: () => ({ mutateAsync: jest.fn() }),
  useTemplate: () => ({ data: undefined, isLoading: false }),
  useTemplateScenes: () => ({ data: undefined, isFetching: false }),
  useCreateScene: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useUpdateScene: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useDeleteScene: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));
jest.mock('@/lib/put-on-screen', () => ({ usePutOnScreen: () => ({ putOnScreen: jest.fn(), puttingOnScreenId: null }) }));
jest.mock('@/lib/api-client', () => ({ apiFetch: (...a: unknown[]) => apiFetch(...a) }));
jest.mock('@/components/ui/app-dialog', () => ({ appConfirm: jest.fn(), appChoose: (...a: unknown[]) => appChoose(...a), appPrompt: jest.fn().mockResolvedValue('Lobby copy'), appAlert: jest.fn() }));
jest.mock('../BuilderToolbar', () => ({ BuilderToolbar: (p: { saveError?: string }) => (p.saveError ? <div role="alert" data-testid="toolbar-save-error">{p.saveError}</div> : null) }));
jest.mock('../BuilderCanvas', () => ({ BuilderCanvas: () => null }));
jest.mock('../CanvasContextMenu', () => ({ CanvasContextMenu: () => null }));
jest.mock('../VariantPicker', () => ({ VariantPicker: () => null }));
jest.mock('../../apps/AppLibraryPanel', () => ({ AppLibraryPanel: () => null }));
jest.mock('../LayersPanel', () => ({ LayersPanel: () => null }));
jest.mock('../ScenesPanel', () => ({ ScenesPanel: () => null }));
jest.mock('../PropertiesPanel', () => ({ PropertiesPanel: () => null, CanvasBackdropSection: () => null, AssetLibraryModal: () => null, measureZoneFontSize: () => 12 }));
jest.mock('../BrandKitPanel', () => ({ BrandKitPanel: () => null }));
jest.mock('../SuggestionsPanel', () => ({ SuggestionsPanel: () => null }));
jest.mock('../BackgroundPanel', () => ({ BackgroundPanel: () => null }));
jest.mock('../TemplatePreviewModal', () => ({ TemplatePreviewModal: () => null }));

type Z = Template['zones'][number];
const clockZone = (x: number) => ({ id: 'clock', name: 'Clock', widgetType: 'CLOCK', x, y: 20, width: 20, height: 20, zIndex: 1, sortOrder: 0, sceneId: null, defaultConfig: {} }) as unknown as Z;
function lobby(over: Partial<Template> = {}): Template {
  return {
    id: 'tpl-1', name: 'Lobby', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '#ffffff', bgGradient: '', bgImage: '', isSystem: false,
    isTouchEnabled: false, scenes: [], zones: [clockZone(10)], updatedAt: '2026-12-14T00:00:00.000Z', ...over,
  } as unknown as Template;
}

// ── The fake server: one copy, guarded writes ───────────────────────────────
/** A request body as the editor sends it. */
type ZoneBody = { x: number; [k: string]: unknown };
type Body = { id?: string; idempotencyKey?: string; name?: string; description?: string | null; bgColor?: string | null; idleResetMs?: number; expectedUpdatedAt?: string; zones?: ZoneBody[] };
type Row = { id: string; name: string; description: string | null; bgColor: string | null; idleResetMs: number | null; zones: ZoneBody[]; createdAt: number; rev: number; scenes: Array<{ id: string; name: string }> };
let rows: Map<string, Row>;
let byKey: Map<string, string>;
let clock = Date.parse('2026-12-14T08:00:00.000Z');
const tick = () => (clock += 1000);
const iso = (n: number) => new Date(n).toISOString();
const answer = (r: Row) => ({
  id: r.id, name: r.name, description: r.description, orientation: 'LANDSCAPE', screenWidth: 1920, screenHeight: 1080,
  bgColor: r.bgColor, bgGradient: null, bgImage: null, isTouchEnabled: false, idleResetMs: r.idleResetMs,
  createdAt: iso(r.createdAt), updatedAt: iso(r.rev), scenes: r.scenes,
  zones: r.zones.map((z, i) => ({ ...z, id: `${r.id}-z${i}`, templateId: r.id })),
});
const stale = (r: Row) => Object.assign(new Error('stale'), { status: 409, code: 'TEMPLATE_STALE', body: { serverUpdatedAt: iso(r.rev) } });
const unavailable = () => Object.assign(new Error('Service unavailable'), { status: 503 });
/** What the API does with a design write: refuse a stale named revision, else store it and move the revision on. */
function write(id: string, body: Body) {
  const r = rows.get(id);
  if (!r) throw Object.assign(new Error('Not found'), { status: 404, code: 'TEMPLATE_NOT_FOUND' });
  if (body.expectedUpdatedAt && r.rev > Date.parse(body.expectedUpdatedAt)) throw stale(r);
  if (typeof body.name === 'string' && body.name) r.name = body.name;
  if (body.description !== undefined) r.description = body.description || null;
  if (body.bgColor !== undefined) r.bgColor = body.bgColor;
  if (typeof body.idleResetMs === 'number') r.idleResetMs = body.idleResetMs;
  if (Array.isArray(body.zones)) r.zones = body.zones;
  r.rev = Math.max(tick(), r.rev + 1);
  return answer(r);
}
/** "The second tab": saves the copy with the clock at `x`. */
function otherTabSaves(id: string, x: number) {
  const r = rows.get(id)!;
  write(id, { expectedUpdatedAt: iso(r.rev), zones: [{ ...r.zones[0], x }] });
}
/** Answers queued for the copy's design writes, used once each, in order. */
let designPlan: Array<'fail' | 'lose-answer'> = [];

const flush = async () => { for (let i = 0; i < 25; i++) await act(async () => { await Promise.resolve(); }); };
async function open() {
  render(<BuilderShell template={lobby()} onBack={() => {}} onSaved={() => {}} />);
  await flush();
}
async function saveAsCopy() {
  await act(async () => { fireEvent.keyDown(window, { key: 's', metaKey: true, shiftKey: true }); });
  await flush();
}
async function tryAgain() {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /try again/i })); });
  await flush();
}
const copyWrites = () => documentMutate.mock.calls.map((c) => c[0] as Body).filter((b) => b.id !== 'tpl-1');
const onlyCopy = () => [...rows.values()][0];

beforeEach(() => {
  try { window.localStorage.clear(); } catch { /* not available */ }
  rows = new Map();
  byKey = new Map();
  designPlan = [];
  routerPush.mockReset();
  appChoose.mockReset();
  metaMutate.mockReset();
  zonesMutate.mockReset();
  deleteMutate.mockReset().mockImplementation(async (id: string) => { rows.delete(id); return {}; });
  createMutate.mockReset().mockImplementation(async (b: Body) => {
    const key = String(b.idempotencyKey);
    const existing = byKey.get(key);
    if (existing && rows.has(existing)) return answer(rows.get(existing)!);
    const id = existing ?? `copy-${byKey.size + 1}`;
    byKey.set(key, id);
    const at = tick();
    rows.set(id, { id, name: b.name ?? '', description: b.description ?? null, bgColor: '#ffffff', idleResetMs: null, zones: b.zones ?? [], createdAt: at, rev: at, scenes: [] });
    return answer(rows.get(id)!);
  });
  documentMutate.mockReset().mockImplementation(async (b: Body) => {
    const plan = b.id === 'tpl-1' ? undefined : designPlan.shift();
    if (plan === 'fail') throw unavailable();
    const res = write(String(b.id), b);
    if (plan === 'lose-answer') throw unavailable(); // stored, but the answer never arrives
    return res;
  });
  apiFetch.mockReset().mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
    const m = /^\/templates\/([^/]+)(\/scenes)?$/.exec(url);
    const r = m ? rows.get(m[1]) : undefined;
    if (m && !r) throw Object.assign(new Error('Not found'), { status: 404, code: 'TEMPLATE_NOT_FOUND' });
    if (m && m[2] && init?.method === 'POST') {
      const page = { id: `${m[1]}-p${r!.scenes.length + 1}`, name: JSON.parse(init.body || '{}').name };
      r!.scenes.push(page);
      return page;
    }
    if (m && m[2]) return r!.scenes;
    if (m) return answer(r!);
    return {};
  });
});

describe('the reproduction', () => {
  it('another tab saved 18 % into the copy: "Try again" writes nothing, deletes nothing, and asks', async () => {
    await open();
    designPlan = ['fail'];
    await saveAsCopy();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    const copy = onlyCopy();
    otherTabSaves(copy.id, 18);
    const before = copyWrites().length;
    appChoose.mockResolvedValue('cancel');
    await tryAgain();

    expect(copyWrites().length).toBe(before);
    expect(rows.get(copy.id)!.zones[0].x).toBe(18);
    expect(deleteMutate).not.toHaveBeenCalled();
    expect(appChoose).toHaveBeenCalledTimes(1);
    expect(appChoose.mock.calls[0][0].message).toContain('“Lobby copy”');
    expect(routerPush).not.toHaveBeenCalled();
  });
});

describe('ordinary retries keep working', () => {
  it('a design write that failed with nobody else involved finishes in the same record, guarded, without a question', async () => {
    await open();
    designPlan = ['fail'];
    await saveAsCopy();
    const copy = onlyCopy();
    const createdRev = iso(copy.createdAt);
    expect(copyWrites()[0].expectedUpdatedAt).toBe(createdRev); // the first write is guarded too
    await tryAgain();
    expect(appChoose).not.toHaveBeenCalled();
    expect(rows.size).toBe(1);
    expect(createMutate).toHaveBeenCalledTimes(1);
    expect(copyWrites().at(-1)!.expectedUpdatedAt).toBe(createdRev);
    expect(routerPush).toHaveBeenCalledWith(`/s1/templates/builder/${copy.id}`);
  });

  it('a create whose answer was lost: the retry is answered with the copy as made — same record, no question', async () => {
    await open();
    createMutate.mockImplementationOnce(async (b: Body) => {
      await (createMutate.getMockImplementation() as (x: unknown) => Promise<unknown>)(b);
      throw new Error('Failed to fetch'); // made, answer lost
    });
    await saveAsCopy();
    expect(rows.size).toBe(1);
    await tryAgain();
    expect(appChoose).not.toHaveBeenCalled();
    expect(rows.size).toBe(1);
    expect(createMutate.mock.calls[1][0].idempotencyKey).toBe(createMutate.mock.calls[0][0].idempotencyKey);
    expect(copyWrites().at(-1)!.expectedUpdatedAt).toBe(iso(onlyCopy().createdAt));
    expect(routerPush).toHaveBeenCalledTimes(1);
  });

  it('every later round is guarded on the revision the previous round was answered with', async () => {
    await open();
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    let first = true;
    const base = documentMutate.getMockImplementation()!;
    documentMutate.mockImplementation(async (b: Body) => {
      if (b.id !== 'tpl-1' && first) { first = false; await held; }
      return base(b);
    });
    await saveAsCopy();
    act(() => { useBuilderStore.getState().updateZone('clock', { x: 12 }, true); });
    await act(async () => { release(); });
    await flush();
    const w = copyWrites();
    expect(w).toHaveLength(2);
    expect(Date.parse(String(w[1].expectedUpdatedAt))).toBeGreaterThan(Date.parse(String(w[0].expectedUpdatedAt)));
    expect(onlyCopy().zones[0].x).toBe(12);
  });
});

describe('the lost answer: this operation\'s own write landed, its answer did not', () => {
  it('the copy is field for field what it last sent: its own — no question, the next write on the revision found', async () => {
    await open();
    designPlan = ['lose-answer'];
    await saveAsCopy();
    const copy = onlyCopy();
    const landed = iso(copy.rev);
    expect(landed).not.toBe(iso(copy.createdAt));
    await tryAgain();
    expect(appChoose).not.toHaveBeenCalled();
    expect(copyWrites().at(-1)!.expectedUpdatedAt).toBe(landed);
    expect(rows.size).toBe(1);
  });

  it('…but one field differs from what it sent: ask', async () => {
    await open();
    designPlan = ['lose-answer'];
    await saveAsCopy();
    rows.get(onlyCopy().id)!.bgColor = '#000000'; // someone changed one setting, nothing else
    rows.get(onlyCopy().id)!.rev = tick();
    const before = copyWrites().length;
    appChoose.mockResolvedValue('cancel');
    await tryAgain();
    expect(appChoose).toHaveBeenCalledTimes(1);
    expect(copyWrites().length).toBe(before);
    expect(rows.get(onlyCopy().id)!.bgColor).toBe('#000000');
  });
});

describe('the three answers', () => {
  async function changedElsewhere() {
    await open();
    designPlan = ['fail'];
    await saveAsCopy();
    const copy = onlyCopy();
    otherTabSaves(copy.id, 18);
    return copy.id;
  }

  it('save my work as a separate copy: a new operation and a new record; the changed copy left as it is', async () => {
    const changed = await changedElsewhere();
    appChoose.mockResolvedValue('confirm');
    await tryAgain();
    expect(rows.size).toBe(2);
    expect(rows.get(changed)!.zones[0].x).toBe(18);
    const second = [...rows.values()].find((r) => r.id !== changed)!;
    expect(second.zones[0].x).toBe(10);
    expect(createMutate.mock.calls[1][0].idempotencyKey).not.toBe(createMutate.mock.calls[0][0].idempotencyKey);
    expect(routerPush).toHaveBeenCalledWith(`/s1/templates/builder/${second.id}`);
  });

  it('replace that copy with my work: one record, written on the revision the question was asked about', async () => {
    const changed = await changedElsewhere();
    const askedAbout = iso(rows.get(changed)!.rev);
    appChoose.mockResolvedValue('alternate');
    await tryAgain();
    expect(rows.size).toBe(1);
    expect(rows.get(changed)!.zones[0].x).toBe(10);
    expect(copyWrites().at(-1)!.expectedUpdatedAt).toBe(askedAbout);
    expect(routerPush).toHaveBeenCalledWith(`/s1/templates/builder/${changed}`);
  });

  it('replace, when a third change lands between the check and the write: the guarded write is refused and the operator is asked again', async () => {
    const changed = await changedElsewhere();
    appChoose.mockResolvedValueOnce('alternate').mockResolvedValueOnce('cancel');
    // The third change lands as the replace starts writing.
    const base = documentMutate.getMockImplementation()!;
    let third = true;
    documentMutate.mockImplementation(async (b: Body) => {
      if (b.id === changed && third) { third = false; otherTabSaves(changed, 30); }
      return base(b);
    });
    await tryAgain();
    expect(appChoose).toHaveBeenCalledTimes(2);
    expect(rows.get(changed)!.zones[0].x).toBe(30);
    expect(routerPush).not.toHaveBeenCalled();
  });

  it('keep editing: nothing written; the design stays open; asking for the same copy again asks again', async () => {
    const changed = await changedElsewhere();
    act(() => { useBuilderStore.getState().updateZone('clock', { x: 11 }, true); });
    appChoose.mockResolvedValue('cancel');
    const before = copyWrites().length;
    await tryAgain();
    expect(copyWrites().length).toBe(before);
    expect(useBuilderStore.getState().templateId).toBe('tpl-1');
    expect(useBuilderStore.getState().isDirty).toBe(true);
    expect(useBuilderStore.getState().zones[0].x).toBe(11);
    expect(screen.queryByTestId('toolbar-save-error')).toBeNull();
    await saveAsCopy(); // the same name: the same operation, still changed
    expect(appChoose).toHaveBeenCalledTimes(2);
    expect(rows.get(changed)!.zones[0].x).toBe(18);
    expect(rows.size).toBe(1);
  });
});

describe('a repeated create answered with a copy changed since it was made', () => {
  it('asks before anything is written to it', async () => {
    await open();
    createMutate.mockImplementationOnce(async (b: Body) => {
      await (createMutate.getMockImplementation() as (x: unknown) => Promise<unknown>)(b);
      throw new Error('Failed to fetch');
    });
    await saveAsCopy();
    otherTabSaves(onlyCopy().id, 18); // found in the template list and saved
    appChoose.mockResolvedValue('cancel');
    await tryAgain();
    expect(appChoose).toHaveBeenCalledTimes(1);
    expect(copyWrites()).toEqual([]);
    expect(onlyCopy().zones[0].x).toBe(18);
  });
});

describe('a retry never deletes a changed copy', () => {
  it('a page the copy could not get, and the copy changed elsewhere meanwhile: kept as it is, and the operator is told', async () => {
    const twoPages = lobby({ scenes: [{ id: 'home', templateId: 'tpl-1', name: 'Home', sortOrder: 0, isDefault: true }, { id: 'map', templateId: 'tpl-1', name: 'Map', sortOrder: 1, isDefault: false }] as unknown as Template['scenes'] });
    render(<BuilderShell template={twoPages} onBack={() => {}} onSaved={() => {}} />);
    await flush();
    const base = apiFetch.getMockImplementation()!;
    apiFetch.mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
      if (init?.method === 'POST' && JSON.parse(init.body || '{}').name === 'Map') {
        otherTabSaves(onlyCopy().id, 18); // the copy is written elsewhere while its pages are made
        throw unavailable();
      }
      return base(url, init);
    });
    await saveAsCopy();
    expect(deleteMutate).not.toHaveBeenCalled();
    expect(rows.size).toBe(1);
    expect(onlyCopy().zones[0].x).toBe(18);
    expect(screen.getByTestId('toolbar-save-error').textContent).toMatch(/changed somewhere else/i);
  });

  it('…and when nobody else is involved the half-made copy is still removed', async () => {
    const twoPages = lobby({ scenes: [{ id: 'home', templateId: 'tpl-1', name: 'Home', sortOrder: 0, isDefault: true }, { id: 'map', templateId: 'tpl-1', name: 'Map', sortOrder: 1, isDefault: false }] as unknown as Template['scenes'] });
    render(<BuilderShell template={twoPages} onBack={() => {}} onSaved={() => {}} />);
    await flush();
    const base = apiFetch.getMockImplementation()!;
    apiFetch.mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
      if (init?.method === 'POST' && JSON.parse(init.body || '{}').name === 'Map') throw unavailable();
      return base(url, init);
    });
    await saveAsCopy();
    expect(deleteMutate).toHaveBeenCalledTimes(1);
    expect(rows.size).toBe(0);
  });
});
