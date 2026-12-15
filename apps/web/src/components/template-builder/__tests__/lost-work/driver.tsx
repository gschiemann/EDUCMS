/**
 * The lost-work hunt's driver: it mounts the REAL editor from its route entry
 * (`app/[schoolId]/templates/builder/[id]/page.tsx` → `BuilderShell`) against
 * a pretend server (pretend-server.ts) and a pretend browser storage
 * (pretend-storage.ts), plays seeded random sequences of operator actions
 * through the editor's own controls, lets other people, another tab and faults
 * act in between, and after EVERY step checks the six promises A–F below.
 *
 * How to add a new operator action or a new fault: see the handoff
 * `docs/handoffs/2026-12-14-work-is-never-lost-model.md`, "Adding to the hunt".
 *
 * What is real: the route page, BuilderShell, BuilderToolbar (Save, History,
 * Save as copy), the bars BuilderShell draws (recovery offers, conflict, save
 * error), the app dialogs (AppDialogHost), the editor store, the draft
 * modules, the keyboard handler (Ctrl+S, Ctrl+Z, Ctrl+Shift+Z).
 * What is pretend: the network (every API hook and `apiFetch` go to the
 * pretend server), localStorage, the canvas and the side panels (rendered as
 * nothing: the canvas and panel controls have their own suites, and an edit
 * here is the store call those controls make — `updateZone` / `addZone` /
 * `setMeta` — each writing a unique marker so any state is recognisable).
 */
import React, { useSyncExternalStore } from 'react';
import { render, act, fireEvent, type RenderResult } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TemplateBuilderV2Page from '@/app/[schoolId]/templates/builder/[id]/page';
import { AppDialogHost } from '@/components/ui/app-dialog';
import { useBuilderStore } from '../../useBuilderStore';
import { writeSessionDraft, clearSessionDraft, DRAFT_MAX_AGE_MS } from '../../draft-sessions';
import { overlayLocksSave } from '../../builder-shortcuts';
import { PretendServer, ApiError, designKey, versionKey, stableJson, type Design, type Rules, type WriteRecord, type ZoneRow } from './pretend-server';
import { PretendStorage, installPretendStorage, type StorageMode } from './pretend-storage';

declare global {
  // The world the module stand-ins below talk to (one run at a time).
  var __lostWork: World | null | undefined;
}

// ─────────────────────────────────────────────────────────────────────────
// Module stand-ins. Every factory reads the world at CALL time
// (globalThis.__lostWork), so one set of mocks serves every run.
// ─────────────────────────────────────────────────────────────────────────

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: (url: string) => globalThis.__lostWork!.navigate(url),
    replace: (url: string) => globalThis.__lostWork!.navigate(url),
    back: () => undefined,
    prefetch: () => undefined,
    refresh: () => undefined,
  }),
  useParams: () => ({ schoolId: 's1', id: globalThis.__lostWork!.routeId }),
  usePathname: () => `/s1/templates/builder/${globalThis.__lostWork!.routeId}`,
  useSearchParams: () => new URLSearchParams(),
}));

jest.mock('@/hooks/use-api', () => {
  const actual = jest.requireActual('@/hooks/use-api');
  const ReactActual = jest.requireActual('react');
  const W = () => globalThis.__lostWork as World;
  type Arg = Record<string, unknown>;
  const mutation = (fn: (arg: Arg) => Promise<unknown>) => ({
    mutateAsync: (arg: Arg) => fn(arg),
    mutate: (arg: Arg) => { fn(arg).catch(() => undefined); },
    isPending: false,
    reset: () => undefined,
  });
  const own: Record<string, unknown> = {
    useTemplate: (id: string) => {
      const [data] = ReactActual.useState(() => W().openTemplate(id));
      return { data, isLoading: false, error: null, refetch: () => undefined };
    },
    useTemplateVersions: (id: string, opts?: { enabled?: boolean }) => ({
      data: opts?.enabled === false ? undefined : W().server.listVersions(id),
      isLoading: false,
      isError: false,
    }),
    useSaveTemplateDocument: () => mutation((body) => W().net('document', String(body.id), () => W().server.saveDocument('editor', String(body.id), body))),
    useRestoreTemplateVersion: () => mutation((a) => W().net('restore', String(a.id), () => {
      if (a.asCopy) throw new ApiError(500, 'NOT_MODELLED', 'restore-copy is not modelled');
      return W().server.restore('editor', String(a.id), String(a.versionId), a.expectedUpdatedAt as string | null | undefined);
    })),
    useCreateTemplate: () => mutation((body) => W().net('create', null, () => W().server.create('editor', body))),
    useDeleteTemplate: () => ({
      mutateAsync: (id: string) => W().net('delete', id, () => { W().server.delete('editor', id); return {}; }),
      mutate: () => undefined,
      isPending: false,
    }),
    // The two-request save is only for an API without the document route; the
    // pretend API has it, so a call here is a finding, not a fallback.
    useUpdateTemplate: () => mutation(() => Promise.reject(new ApiError(500, 'NOT_MODELLED', 'two-request save called'))),
    useUpdateTemplateZones: () => mutation(() => Promise.reject(new ApiError(500, 'NOT_MODELLED', 'two-request save called'))),
    useTemplateUsageSummary: () => ({ data: undefined, isLoading: false, isError: false }),
  };
  return new Proxy(actual, {
    get: (target, key: string) => {
      if (key === '__esModule') return true;
      if (key in own) return own[key];
      if (typeof key === 'string' && key.startsWith('use')) {
        return () => ({
          data: undefined, isLoading: false, isFetching: false, isError: false, isPending: false, error: null,
          refetch: () => Promise.resolve({}),
          mutate: () => undefined,
          mutateAsync: () => new Promise(() => undefined),
        });
      }
      return (target as Record<string, unknown>)[key];
    },
  });
});

jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual('@/lib/api-client'),
  apiFetch: (url: string, init?: { method?: string; body?: string }) => globalThis.__lostWork!.apiFetch(url, init),
}));
jest.mock('@/lib/put-on-screen', () => ({ usePutOnScreen: () => ({ putOnScreen: () => Promise.resolve(), puttingOnScreenId: null }) }));
// Which writing session is this mount: the draft modules are the real ones;
// `newSessionId` is wrapped only to learn the id it hands out.
jest.mock('../../draft-sessions', () => {
  const actual = jest.requireActual('../../draft-sessions');
  return { ...actual, newSessionId: () => { const id = actual.newSessionId(); globalThis.__lostWork?.noteSession(id); return id; } };
});
jest.mock('../../BuilderCanvas', () => ({ BuilderCanvas: () => null }));
jest.mock('../../CanvasContextMenu', () => ({ CanvasContextMenu: () => null }));
jest.mock('../../VariantPicker', () => ({ VariantPicker: () => null }));
jest.mock('../../../apps/AppLibraryPanel', () => ({ AppLibraryPanel: () => null }));
jest.mock('../../LayersPanel', () => ({ LayersPanel: () => null }));
jest.mock('../../ScenesPanel', () => ({ ScenesPanel: () => null }));
jest.mock('../../PropertiesPanel', () => ({ PropertiesPanel: () => null, CanvasBackdropSection: () => null, AssetLibraryModal: () => null, measureZoneFontSize: () => 12 }));
jest.mock('../../BrandKitPanel', () => ({ BrandKitPanel: () => null }));
jest.mock('../../SuggestionsPanel', () => ({ SuggestionsPanel: () => null }));
jest.mock('../../BackgroundPanel', () => ({ BackgroundPanel: () => null }));
jest.mock('../../TemplatePreviewModal', () => ({ TemplatePreviewModal: () => null }));

// ─────────────────────────────────────────────────────────────────────────
// Actions: plain data, so a sequence can be printed, stored and replayed.
// Fractions (`r`) pick among whatever exists when the step is played.
// ─────────────────────────────────────────────────────────────────────────

export type Answer = 'confirm' | 'alternate' | 'cancel';
export type NetFault = 'fail' | 'lost' | '503';
export type NetTarget = 'document' | 'restore' | 'create' | 'any-write';

export type Action =
  | { t: 'edit'; kind: 'text' | 'add' | 'rename'; r: number }
  | { t: 'saveButton' }
  | { t: 'ctrlS' }
  | { t: 'undo' }
  | { t: 'redo' }
  | { t: 'historyRestore'; r: number; answers: Answer[] }
  | { t: 'conflictReload'; answers: Answer[] }
  | { t: 'conflictOverwrite' }
  | { t: 'retry'; answers: Answer[] }
  | { t: 'dismissError' }
  | { t: 'offerRestore'; r: number; answers: Answer[] }
  | { t: 'offerDiscard'; r: number }
  | { t: 'saveAsCopy'; answers: Answer[] }
  | { t: 'closeReopen'; r: number }
  | { t: 'keptList'; from: 'bar' | 'history'; op: 'restore' | 'discard' | 'close'; r: number; answers: Answer[] }
  | { t: 'backupSave' }
  | { t: 'backupSaveAs'; answers: Answer[] }
  | { t: 'earlierDrafts'; n: number }
  | { t: 'wait'; ms: number }
  | { t: 'netFault'; kind: NetFault; target: NetTarget }
  | { t: 'storage'; mode: StorageMode }
  | { t: 'otherSaves'; r: number }
  | { t: 'tab2Open'; r: number }
  | { t: 'tab2Edit' }
  | { t: 'tab2Save' }
  | { t: 'tab2Close' };

export const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;

const pct = (r: number) => `${Math.round(r * 100)}%`;
const whose = (r: number) => (r < 0.5 ? 'the open design' : r < 0.75 ? 'the newest design on the server' : `the design at ${pct((r - 0.75) / 0.25)} of the server's list`);
export function describeAction(a: Action): string {
  switch (a.t) {
    case 'edit': return a.kind === 'text' ? `edit: new text in widget at ${pct(a.r)}` : a.kind === 'add' ? 'edit: add a text widget' : 'edit: rename the design';
    case 'saveButton': return 'click Save';
    case 'ctrlS': return 'press Ctrl+S';
    case 'undo': return 'press Ctrl+Z';
    case 'redo': return 'press Ctrl+Shift+Z';
    case 'historyRestore': return `History → Restore the version at ${pct(a.r)} of the list (0% newest) → answers ${a.answers.join(', ')}`;
    case 'conflictReload': return `conflict bar → Reload theirs → answers ${a.answers.join(', ')}`;
    case 'conflictOverwrite': return 'conflict bar → Overwrite';
    case 'retry': return `save-error bar → Try again → answers ${a.answers.join(', ')}`;
    case 'dismissError': return 'save-error bar → Dismiss';
    case 'offerRestore': return `recovery bar → Restore the offer at ${pct(a.r)} → answers ${a.answers.join(', ')}`;
    case 'offerDiscard': return `recovery bar → Discard the offer at ${pct(a.r)}`;
    case 'saveAsCopy': return `Save as copy → answers ${a.answers.join(', ')}`;
    case 'closeReopen': return `close the tab, open ${a.r < 0.6 ? 'the same design' : `the design at ${pct(a.r)} of the server's list`}`;
    case 'keptList': return `${a.from === 'bar' ? 'recovery bar → "Show everything kept on this device"' : 'History → "Kept on this device"'} → ${a.op === 'close' ? 'close the list' : `${a.op === 'restore' ? 'Restore' : 'Discard'} the row at ${pct(a.r)}`} → answers ${a.answers.join(', ')}`;
    case 'backupSave': return '"not being backed up" notice → Save';
    case 'backupSaveAs': return `"not being backed up" notice → Save as copy → answers ${a.answers.join(', ')}`;
    case 'earlierDrafts': return `earlier sessions on this device left ${a.n} unsaved draft${a.n === 1 ? '' : 's'} of the open design; the operator opens it again`;
    case 'wait': return a.ms >= DAY ? `wait ${Math.round(a.ms / DAY)} days` : a.ms >= MINUTE ? `wait ${Math.round(a.ms / MINUTE)} min` : `wait ${a.ms / 1000} s`;
    case 'netFault': return `fault: the next ${a.target} request ${a.kind === 'fail' ? 'fails before it reaches the server' : a.kind === 'lost' ? 'reaches the server and its answer is lost' : 'is answered 503'}`;
    case 'storage': return `fault: browser storage ${a.mode.kind === 'ok' ? 'accepts writes again' : a.mode.kind === 'quota' ? 'refuses every write (full, even after one entry is removed)' : a.mode.kind === 'above' ? `refuses values over ${a.mode.bytes} bytes` : `holds at most ${a.mode.bytes} bytes`}`;
    case 'otherSaves': return `someone else opens ${whose(a.r)}, changes it and saves (revision-checked)`;
    case 'tab2Open': return `a second tab opens ${whose(a.r)}`;
    case 'tab2Edit': return 'the second tab edits (its draft is stored)';
    case 'tab2Save': return 'the second tab saves';
    case 'tab2Close': return 'the second tab is closed';
  }
}

// ─────────────────────────────────────────────────────────────────────────
// Seeded randomness and the action generator.
// ─────────────────────────────────────────────────────────────────────────

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** What the generator can see of the screen to weigh its next move. */
export interface Visible {
  dirty: boolean;
  conflict: boolean;
  saveError: boolean;
  offers: number;
  versions: number;
  tab2Open: boolean;
  storageOk: boolean;
  /** "Kept on this device" is reachable: the recovery bar shows (its "Show
   *  everything") — History's entry is always there for a saved design. */
  keptBar: boolean;
  backupNotice: boolean;
}

export function nextAction(rand: () => number, v: Visible): Action {
  const answers = (): Answer[] => [0, 1, 2].map(() => { const x = rand(); return x < 0.45 ? 'confirm' : x < 0.85 ? 'alternate' : 'cancel'; });
  const choices: Array<[number, () => Action]> = [
    [24, () => { const x = rand(); return { t: 'edit', kind: x < 0.75 ? 'text' : x < 0.9 ? 'add' : 'rename', r: rand() }; }],
    [v.dirty ? 9 : 2, () => ({ t: 'saveButton' })],
    [2, () => ({ t: 'ctrlS' })],
    [3, () => ({ t: 'undo' })],
    [1.5, () => ({ t: 'redo' })],
    [v.versions > 0 ? 6 : 0, () => ({ t: 'historyRestore', r: rand(), answers: answers() })],
    [v.conflict ? 7 : 0, () => ({ t: 'conflictReload', answers: answers() })],
    [v.conflict ? 5 : 0, () => ({ t: 'conflictOverwrite' })],
    [v.saveError ? 9 : 0, () => ({ t: 'retry', answers: answers() })],
    [v.saveError ? 2 : 0, () => ({ t: 'dismissError' })],
    [v.offers > 0 ? 7 : 0, () => ({ t: 'offerRestore', r: rand(), answers: answers() })],
    [v.offers > 0 ? 3 : 0, () => ({ t: 'offerDiscard', r: rand() })],
    [3, () => ({ t: 'saveAsCopy', answers: ['confirm', ...answers()] })],
    [v.dirty ? 7 : 4, () => ({ t: 'closeReopen', r: rand() })],
    [1.5, () => ({ t: 'earlierDrafts', n: 1 + Math.floor(rand() * 5) })],
    [8, () => { const x = rand(); return { t: 'wait', ms: x < 0.8 ? 3_100 : x < 0.95 ? 2 * MINUTE : 15 * DAY }; }],
    [4, () => {
      const k = rand(); const g = rand();
      return { t: 'netFault', kind: k < 0.34 ? 'fail' : k < 0.67 ? 'lost' : '503', target: g < 0.5 ? 'document' : g < 0.7 ? 'restore' : g < 0.85 ? 'create' : 'any-write' };
    }],
    [v.keptBar ? 4 : 1.5, () => {
      const x = rand(); const o = rand();
      return { t: 'keptList', from: v.keptBar && x < 0.6 ? 'bar' : 'history', op: o < 0.45 ? 'restore' : o < 0.85 ? 'discard' : 'close', r: rand(), answers: answers() };
    }],
    [v.backupNotice ? 4 : 0, () => ({ t: 'backupSave' })],
    [v.backupNotice ? 3 : 0, () => ({ t: 'backupSaveAs', answers: ['confirm', ...answers()] })],
    [v.storageOk ? 3 : 4, () => {
      if (!v.storageOk && rand() < 0.75) return { t: 'storage', mode: { kind: 'ok' } };
      const k = rand();
      return { t: 'storage', mode: k < 0.6 ? { kind: 'quota' } : k < 0.8 ? { kind: 'above', bytes: 900 } : { kind: 'total', bytes: 4_000 } };
    }],
    [4, () => ({ t: 'otherSaves', r: rand() })],
    [v.tab2Open ? 0 : 1.5, () => ({ t: 'tab2Open', r: rand() })],
    [v.tab2Open ? 3 : 0, () => ({ t: 'tab2Edit' })],
    [v.tab2Open ? 2 : 0, () => ({ t: 'tab2Save' })],
    [v.tab2Open ? 1 : 0, () => ({ t: 'tab2Close' })],
  ];
  const total = choices.reduce((s, [w]) => s + w, 0);
  let x = rand() * total;
  for (const [w, make] of choices) {
    if (w <= 0) continue;
    if (x < w) return make();
    x -= w;
  }
  return { t: 'wait', ms: 3_100 };
}

// ─────────────────────────────────────────────────────────────────────────
// The world one run plays in.
// ─────────────────────────────────────────────────────────────────────────

const PREFIX = 'educms_builder_draft_';
const T0 = Date.parse('2026-12-14T08:00:00.000Z');
const SCREEN = { screenWidth: 1920, screenHeight: 1080 };

function seedDesign(name: string, texts: string[]): Design {
  return {
    name, description: '', ...SCREEN, bgColor: '#ffffff', bgGradient: '', bgImage: '',
    zones: texts.map((text, i) => ({ name: `Text ${i + 1}`, widgetType: 'TEXT', x: 5 + i * 30, y: 10, width: 25, height: 20, zIndex: i, sortOrder: i, defaultConfig: { text } })),
  };
}

interface StoredDraftView {
  key: string;
  templateId: string;
  sessionId: string;
  kind: string;
  savedAt: number;
  passedOverAt?: number;
  fp: string;
  body: string;
}

export interface Failure {
  check: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'HARNESS';
  message: string;
  tags: string[];
}

export interface StepRecord {
  index: number;
  action: Action;
  text: string;
  notes: string[];
}

export interface Verdict {
  seed: number | null;
  rules: Rules;
  steps: StepRecord[];
  failedAt: number | null;
  failures: Failure[];
}

interface Tab2 {
  templateId: string;
  sessionId: string;
  baseRev: string;
  design: Design;
}

class World {
  server: PretendServer;
  storage = new PretendStorage();
  routeId = 't1';
  private listeners = new Set<() => void>();
  /** Revisions this editor was given: at open, by "Reload theirs", and in the answer to each of its own successful writes. */
  known = new Map<string, Set<string>>();
  faults: Array<{ kind: NetFault; target: NetTarget }> = [];
  sessions: string[] = [];
  marker = 0;
  uuid = 0;
  /** What the current step is (some reads count as "given" only for some actions). */
  currentAction: Action | null = null;
  /** Drafts present when the open design was opened (offers only ever shrink). */
  keysAtOpen = new Set<string>();
  /** Offer keys ever shown on screen (for the passed-over exception of F). */
  shownEver = new Set<string>();
  /** Offer keys on screen at the end of the last step. */
  shownNow = new Set<string>();
  /** Why a shown offer left the bar (the action of that step), if not answered. */
  leftBarBy = new Map<string, string>();
  /** Offers that were on screen when the operator's save landed (withdrawn by it). */
  passedBySave = new Set<string>();
  tab2: Tab2 | null = null;
  tab2Seq = 0;
  /** The operator answered Overwrite in this step. */
  overwriteThisStep = false;
  /** Offer keys the operator restored or discarded in this step. */
  handledKeys = new Set<string>();
  /** …and in any step. */
  handledEver = new Set<string>();
  /** Version ids the operator asked to restore in this step. */
  restoreTargets = new Set<string>();
  /** The page asked to warn on leave (beforeunload) at the last close. */
  leaveWarned = false;
  notes: string[] = [];
  /** A network fault fired in this step. */
  faultFired = false;
  /** The operator answered "… and lose my changes" in this step. */
  loseAnswered = false;
  /** Copy revisions the operator answered "Replace that copy with my work" about. */
  replaceConsent = new Set<string>();
  /** Revisions the editor's OWN writes produced whose answers were lost. */
  ownLost = new Set<string>();
  /** A version restore landed while recovery offers were on screen. */
  restoredOverOffers = false;

  constructor(rules: Rules) {
    this.server = new PretendServer(rules, () => Date.now());
  }

  subscribe = (l: () => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  getRoute = () => this.routeId;

  navigate(url: string): void {
    const m = /\/templates\/builder\/([^/?#]+)/.exec(url);
    if (!m) return; // leaving the builder is not modelled (Close/Back are not driven)
    this.routeId = m[1];
    this.listeners.forEach((l) => l());
  }

  noteSession(id: string): void {
    this.sessions.push(id);
  }

  ownSession(): string | null {
    return this.sessions[this.sessions.length - 1] ?? null;
  }

  knownOf(id: string): Set<string> {
    let s = this.known.get(id);
    if (!s) { s = new Set(); this.known.set(id, s); }
    return s;
  }

  openTemplate(id: string): unknown {
    if (!this.server.has(id)) return undefined;
    const t = this.server.get(id);
    this.knownOf(id).add(t.updatedAt as string);
    this.keysAtOpen = new Set(this.drafts().filter((d) => d.templateId === id).map((d) => d.key));
    return t;
  }

  /** Every request the editor makes goes through here: faults, then the server. */
  async net<T>(kind: 'document' | 'restore' | 'create' | 'delete' | 'get' | 'scenes', templateId: string | null, fn: () => T): Promise<T> {
    await Promise.resolve();
    const write = kind === 'document' || kind === 'restore' || kind === 'create' || kind === 'delete';
    const i = this.faults.findIndex((f) => (f.target === 'any-write' ? write : f.target === kind));
    const fault = i >= 0 ? this.faults.splice(i, 1)[0] : null;
    if (fault) this.faultFired = true;
    if (fault?.kind === 'fail') { this.notes.push(`${kind} request failed before reaching the server`); throw new TypeError('Failed to fetch'); }
    if (fault?.kind === '503') { this.notes.push(`${kind} request answered 503`); throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Service unavailable'); }
    const out = fn();
    if (fault?.kind === 'lost') {
      this.notes.push(`${kind} request reached the server; its answer was lost`);
      // The revision the editor's own write produced, never given to it.
      const made = out as { id?: unknown; updatedAt?: unknown } | null;
      const id = typeof made?.id === 'string' ? made.id : templateId;
      if (id && typeof made?.updatedAt === 'string') this.ownLost.add(`${id}@${made.updatedAt}`);
      throw new TypeError('Failed to fetch');
    }
    const rev = (out as { updatedAt?: unknown; id?: unknown } | null);
    if (rev && typeof rev.updatedAt === 'string') {
      const id = typeof rev.id === 'string' ? rev.id : templateId;
      // A read counts only when the operator asked to see the saved copy.
      if (id && (write || this.currentAction?.t === 'conflictReload')) this.knownOf(id).add(rev.updatedAt);
    }
    return JSON.parse(JSON.stringify(out ?? null)) as T;
  }

  async apiFetch(url: string, init?: { method?: string; body?: string }): Promise<unknown> {
    const method = (init?.method || 'GET').toUpperCase();
    const scenes = /^\/templates\/([^/]+)\/scenes(?:\/([^/]+))?$/.exec(url);
    if (scenes) {
      if (method === 'GET') return this.net('scenes', scenes[1], () => []);
      return this.net('scenes', scenes[1], () => ({ id: `scene-${++this.uuid}` }));
    }
    const one = /^\/templates\/([^/?]+)$/.exec(url);
    if (one && method === 'GET') return this.net('get', one[1], () => this.server.get(one[1]));
    throw new ApiError(500, 'NOT_MODELLED', `${method} ${url} is not modelled`);
  }

  drafts(): StoredDraftView[] {
    const out: StoredDraftView[] = [];
    for (const [key, raw] of this.storage.entries()) {
      if (!key.startsWith(PREFIX)) continue;
      try {
        const d = JSON.parse(raw);
        if (!d || !Array.isArray(d.zones)) continue;
        const templateId = key.slice(PREFIX.length).split('::')[0];
        const meta = d.meta || {};
        out.push({
          key, templateId, sessionId: d.sessionId || 'legacy', kind: d.kind || 'autosave', savedAt: d.savedAt, passedOverAt: d.passedOverAt,
          fp: designKey({ ...meta, zones: d.zones } as Design), body: bodyKey(d.zones),
        });
      } catch { /* unreadable: not a draft */ }
    }
    return out;
  }
}

/** A design without its name: "the same work" under another name (a copy). */
function bodyKey(zones: ZoneRow[]): string {
  return designKey({ name: '', description: '', screenWidth: 0, screenHeight: 0, bgColor: '', bgGradient: '', bgImage: '', zones });
}

function canvas(): { templateId: string; fp: string; body: string; dirty: boolean; rev: string | null } {
  const s = useBuilderStore.getState();
  return {
    templateId: s.templateId,
    fp: designKey({ ...(s.meta as unknown as Design), zones: s.zones as unknown as ZoneRow[] }),
    body: bodyKey(s.zones as unknown as ZoneRow[]),
    dirty: s.isDirty,
    rev: s.serverUpdatedAt ?? null,
  };
}

// ─────────────────────────────────────────────────────────────────────────
// Reading the screen.
// ─────────────────────────────────────────────────────────────────────────

/** React's own key for a rendered row (the offer's storage key, the version's id). */
function reactKey(el: Element | null): string | null {
  if (!el) return null;
  const own = el.getAttribute('data-draft-key');
  if (own) return own;
  const prop = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
  const fiber = prop ? (el as unknown as Record<string, { key?: string | null } | undefined>)[prop] : null;
  return fiber?.key ?? null;
}

const byText = (root: ParentNode, selector: string, text: RegExp): HTMLElement | null =>
  (Array.from(root.querySelectorAll(selector)) as HTMLElement[]).find((b) => text.test((b.textContent || '').trim())) ?? null;

function appDialog(): HTMLElement | null {
  return document.querySelector('[aria-labelledby="app-dialog-title"]');
}
function historyPanel(): HTMLElement | null {
  return document.querySelector('[role="dialog"][aria-label="Version history"]');
}
function offerRows(): HTMLElement[] {
  return Array.from(document.querySelectorAll('[data-testid="draft-offer"]')) as HTMLElement[];
}
function moreDraftsCount(): number {
  const bar = document.querySelector('[data-testid="draft-recovery-bar"]');
  const m = bar ? /(\d+) older drafts? (?:is|are) also kept/.exec(bar.textContent || '') : null;
  return m ? Number(m[1]) : 0;
}
function conflictBar(): HTMLElement | null {
  return document.querySelector('[data-testid="save-conflict-bar"]');
}
function errorBar(): HTMLElement | null {
  return document.querySelector('[data-testid="save-error-bar"]');
}
/** The toolbar's Save (other "Save" buttons exist: the backup notice's). */
function saveButton(): HTMLButtonElement | null {
  return (Array.from(document.querySelectorAll('button[title="Save (Ctrl+S)"], button[title="No changes to save"]')) as HTMLButtonElement[])
    .find((b) => (b.textContent || '').trim() === 'Save') ?? null;
}
function keptDialog(): HTMLElement | null {
  return document.querySelector('[aria-labelledby="kept-on-device-title"]');
}
/** A count the editor SHOWS of what this device keeps: the recovery bar's
 *  "Show everything kept on this device (n)" or, while History is open, its
 *  "Kept on this device (n)". */
function visibleKeptCount(): number | null {
  const bar = document.querySelector('[data-testid="draft-recovery-bar"]');
  const panel = historyPanel();
  for (const root of [bar, panel]) {
    if (!root) continue;
    const m = /(?:Show everything kept on this device|Kept on this device) \((\d+)\)/.exec(root.textContent || '');
    if (m) return Number(m[1]);
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────
// One run.
// ─────────────────────────────────────────────────────────────────────────

export interface RunOptions {
  rules: Rules;
  /** Generate this many steps from `seed`… */
  seed?: number;
  steps?: number;
  /** …or play exactly these. */
  actions?: Action[];
}

let installed = false;
function installEnvironment(): void {
  if (installed) return;
  installed = true;
  const g = globalThis as unknown as Record<string, unknown>;
  g.ResizeObserver = g.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  g.IntersectionObserver = g.IntersectionObserver || class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
  if (!window.matchMedia) (window as unknown as Record<string, unknown>).matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
  if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = () => undefined;
  if (typeof g.requestAnimationFrame !== 'function') g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0);
  // Ids the editor makes (sessions, widgets, idempotency keys) are counted, so
  // the same seed gives the same run.
  const uuid = () => {
    const n = (globalThis.__lostWork?.uuid ?? 0) + 1;
    if (globalThis.__lostWork) globalThis.__lostWork.uuid = n;
    const hex = n.toString(16).padStart(12, '0');
    return `00000000-0000-4000-8000-${hex}`;
  };
  try {
    Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: uuid });
  } catch {
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: { ...(globalThis.crypto || {}), randomUUID: uuid, getRandomValues: (a: Uint8Array) => a } });
  }
}

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await act(async () => { for (let j = 0; j < 12; j++) await Promise.resolve(); });
    act(() => { jest.advanceTimersByTime(10); });
  }
}

export async function run(opts: RunOptions): Promise<Verdict> {
  installEnvironment();
  const world = new World(opts.rules);
  globalThis.__lostWork = world;
  installPretendStorage(world.storage);
  jest.setSystemTime(T0);
  world.server.seed('t1', seedDesign('Lobby board', ['Welcome', 'Lunch at noon', 'Go team']));
  world.server.seed('t2', seedDesign('Cafeteria menu', ['Monday', 'Tuesday']));
  // Five saves already in t1's History.
  for (let i = 1; i <= 5; i++) {
    jest.setSystemTime(T0 + i * MINUTE);
    const cur = world.server.currentDesign('t1')!;
    world.server.saveDocument('earlier', 't1', { ...cur, zones: cur.zones.map((z, k) => (k === 0 ? { ...z, defaultConfig: { text: `Welcome (save ${i})` } } : z)), expectedUpdatedAt: world.server.currentRev('t1') });
  }
  jest.setSystemTime(T0 + 10 * MINUTE);
  useBuilderStore.getState().init({ id: '', isSystem: false, zones: [], meta: useBuilderStore.getState().meta, updatedAt: null });

  const verdict: Verdict = { seed: opts.seed ?? null, rules: opts.rules, steps: [], failedAt: null, failures: [] };
  const rand = rng(opts.seed ?? 1);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  function Route() {
    const id = useSyncExternalStore(world.subscribe, world.getRoute, world.getRoute);
    return <TemplateBuilderV2Page key={id} />;
  }
  const tree = () => (
    <QueryClientProvider client={queryClient}>
      <Route />
      <AppDialogHost />
    </QueryClientProvider>
  );
  let mounted: RenderResult | null = render(tree());
  await settle();
  let lastWrite = world.server.writes.length;
  const total = opts.actions ? opts.actions.length : (opts.steps ?? 30);

  try {
    for (let index = 0; index < total; index++) {
      const visible: Visible = {
        dirty: useBuilderStore.getState().isDirty,
        conflict: !!conflictBar(),
        saveError: !!errorBar(),
        offers: offerRows().length,
        versions: world.server.listVersions(world.routeId).length,
        tab2Open: !!world.tab2,
        storageOk: world.storage.mode.kind === 'ok',
        keptBar: !!document.querySelector('[data-testid="draft-recovery-bar"]'),
        backupNotice: !!document.querySelector('[data-testid="backup-failed-notice"]'),
      };
      const action = opts.actions ? opts.actions[index] : nextAction(rand, visible);
      world.currentAction = action;
      world.notes = [];
      world.faultFired = false;
      world.loseAnswered = false;
      world.overwriteThisStep = false;
      world.handledKeys = new Set();
      world.restoreTargets = new Set();
      const before = snapshotWorld(world);
      const refusedBefore = world.storage.refused;

      // ── play it ──
      mounted = await play(world, action, mounted, tree);
      await settle();
      const shownAfter = new Set(offerRows().map((row) => reactKey(row)).filter(Boolean) as string[]);
      const savedHere = world.server.writes.slice(lastWrite).some((w) => w.actor === 'editor' && w.op === 'save' && w.templateId === useBuilderStore.getState().templateId);
      if (before.canvas.templateId !== useBuilderStore.getState().templateId) world.shownNow = new Set();
      for (const k of world.shownNow) {
        if (shownAfter.has(k) || world.handledKeys.has(k)) continue;
        world.leftBarBy.set(k, action.t);
        if (savedHere) world.passedBySave.add(k);
      }
      for (const k of shownAfter) world.shownEver.add(k);
      world.shownNow = shownAfter;
      // A draft that left storage and came back (another tab writing again)
      // came back after the open: it waits for the next open (see F).
      const present = new Set(world.storage.entries().map(([k]) => k));
      for (const k of [...world.keysAtOpen]) if (!present.has(k)) world.keysAtOpen.delete(k);

      const writes = world.server.writes.slice(lastWrite);
      lastWrite = world.server.writes.length;
      if (visible.keptBar && writes.some((w) => w.actor === 'editor' && w.op === 'restore')) world.restoredOverOffers = true;
      for (const w of writes) if (w.actor === 'editor') world.notes.push(`server: ${w.op} ${w.templateId}${w.op === 'save' && w.newRev === null ? ' (no change)' : ''}${w.restoredVersionId ? ` ${w.restoredVersionId}` : ''}`);
      const st = useBuilderStore.getState();
      world.notes.push(`editor on ${st.templateId}, ${st.isDirty ? 'unsaved' : 'clean'}`);
      const step: StepRecord = { index, action, text: describeAction(action), notes: [...world.notes] };
      verdict.steps.push(step);
      const failures = check(world, before, writes, action, world.storage.refused > refusedBefore, !!mounted);
      if (failures.length > 0) {
        verdict.failedAt = index;
        verdict.failures = failures;
        break;
      }
    }
  } finally {
    if (mounted) { act(() => { window.dispatchEvent(new Event('pagehide')); }); mounted.unmount(); }
    await act(async () => { await Promise.resolve(); });
    globalThis.__lostWork = null;
  }
  return verdict;
}

// ─────────────────────────────────────────────────────────────────────────
// Playing one action through the screen.
// ─────────────────────────────────────────────────────────────────────────

async function clickEl(el: Element | null): Promise<boolean> {
  if (!el) return false;
  if ((el as HTMLButtonElement).disabled) return false;
  await act(async () => { fireEvent.click(el); });
  return true;
}

/** Answer whatever app dialogs come up, in order, from the action's answers. */
async function answerDialogs(world: World, answers: Answer[]): Promise<void> {
  const queue = [...answers];
  for (let i = 0; i < 6; i++) {
    await settle();
    const d = appDialog();
    if (!d) return;
    const title = d.querySelector('#app-dialog-title')?.textContent?.trim() || '(untitled)';
    const footer = Array.from(d.querySelectorAll('button')).filter((b) => b.getAttribute('aria-label') !== 'Cancel') as HTMLButtonElement[];
    const want = queue.shift() ?? 'cancel';
    let btn: HTMLButtonElement | undefined;
    if (want === 'alternate') btn = d.querySelector('[data-testid="app-dialog-alternate"]') as HTMLButtonElement | null ?? undefined;
    if (!btn && want !== 'cancel') btn = footer[footer.length - 1];
    if (!btn) btn = footer[0];
    const label = (btn.textContent || '').trim();
    world.notes.push(`dialog “${title}” → “${label}”`);
    // An answer that says, in so many words, that the changes will be lost.
    if (/lose my/i.test(label)) world.loseAnswered = true;
    // The copy question's "Replace that copy with my work" is the operator's
    // own answer that the copy should be written over (D).
    if (/^Replace that copy with my work$/.test(label)) {
      world.overwriteThisStep = true;
      // The product carries this answer to the retries of the same copy, on
      // the revision the question was asked about: so does D.
      for (const id of world.server.ids()) if (id.startsWith('copy')) world.replaceConsent.add(`${id}@${world.server.currentRev(id)}`);
    }
    await clickEl(btn);
  }
}

async function key(k: string, opts: { ctrlKey?: boolean; shiftKey?: boolean } = {}): Promise<void> {
  await act(async () => { fireEvent.keyDown(window, { key: k, ...opts }); });
}

/**
 * The tab is closed — the browser asks first when the page asks it to
 * (beforeunload) and the operator leaves; then `pagehide` — and `id` is opened
 * in a new tab (`between` runs while no editor is open).
 */
async function closeAndOpen(world: World, mounted: RenderResult | null, tree: () => React.ReactElement, id: string, between: () => void): Promise<RenderResult> {
  const ev = new Event('beforeunload', { cancelable: true });
  act(() => { window.dispatchEvent(ev); });
  world.leaveWarned = ev.defaultPrevented;
  if (ev.defaultPrevented) world.notes.push('the browser warned on leaving; the operator left');
  act(() => { window.dispatchEvent(new Event('pagehide')); });
  mounted?.unmount();
  await act(async () => { await Promise.resolve(); });
  between();
  world.routeId = id;
  world.shownNow = new Set();
  world.restoredOverOffers = false;
  world.notes.push(`opened ${id}`);
  return render(tree());
}

/** Who else opens what: the design open here, the newest design (a copy just
 *  made is what a colleague is sent), or any design. */
function otherTarget(world: World, r: number): string {
  const ids = world.server.ids();
  if (r < 0.5 && world.server.has(world.routeId)) return world.routeId;
  if (r < 0.75) return ids[ids.length - 1];
  return ids[pickIndex((r - 0.75) / 0.25, ids.length)];
}

function pickIndex(r: number, n: number): number {
  return Math.min(n - 1, Math.floor(r * n));
}

async function play(world: World, a: Action, mounted: RenderResult | null, tree: () => React.ReactElement): Promise<RenderResult | null> {
  const store = useBuilderStore.getState();
  switch (a.t) {
    case 'edit': {
      const m = `m${++world.marker}`;
      act(() => {
        if (a.kind === 'rename') {
          useBuilderStore.getState().setMeta({ name: `Design ${m}` });
        } else if (a.kind === 'add' || store.zones.length === 0) {
          const id = useBuilderStore.getState().addZone('TEXT', { x: 40, y: 60 });
          useBuilderStore.getState().updateZone(id, { name: `Text ${m}`, defaultConfig: { text: m } }, true);
        } else {
          const z = store.zones[pickIndex(a.r, store.zones.length)];
          useBuilderStore.getState().updateZone(z.id, { defaultConfig: { ...(z.defaultConfig || {}), text: m } }, true);
        }
      });
      world.notes.push(`marker ${m}`);
      return mounted;
    }
    case 'saveButton': {
      const b = saveButton();
      if (!(await clickEl(b))) world.notes.push('Save is disabled (nothing unsaved)');
      return mounted;
    }
    case 'ctrlS': await key('s', { ctrlKey: true }); return mounted;
    case 'undo': await key('z', { ctrlKey: true }); return mounted;
    case 'redo': await key('z', { ctrlKey: true, shiftKey: true }); return mounted;
    case 'historyRestore': {
      if (!historyPanel()) {
        const open = document.querySelector('button[title^="Version history"]');
        if (!(await clickEl(open))) { world.notes.push('no History button'); return mounted; }
        await settle();
      }
      const panel = historyPanel();
      const rows = panel ? (Array.from(panel.querySelectorAll('button')).filter((b) => (b.textContent || '').trim() === 'Restore') as HTMLButtonElement[]) : [];
      if (rows.length === 0) { world.notes.push('History lists no version'); return mounted; }
      const i = pickIndex(a.r, rows.length);
      const id = reactKey(rows[i].parentElement);
      if (id) world.restoreTargets.add(id);
      world.notes.push(`restore version ${i + 1} of ${rows.length}${i === rows.length - 1 ? ' (the oldest)' : ''}`);
      await clickEl(rows[i]);
      await answerDialogs(world, a.answers);
      return mounted;
    }
    case 'conflictReload': {
      const bar = conflictBar();
      if (!bar) { world.notes.push('no conflict bar'); return mounted; }
      await clickEl(byText(bar, 'button', /^Reload theirs$/));
      await answerDialogs(world, a.answers);
      return mounted;
    }
    case 'conflictOverwrite': {
      const bar = conflictBar();
      if (!bar) { world.notes.push('no conflict bar'); return mounted; }
      world.overwriteThisStep = true;
      await clickEl(byText(bar, 'button', /^Overwrite$/));
      await answerDialogs(world, []);
      return mounted;
    }
    case 'retry': {
      const bar = errorBar();
      if (!bar) { world.notes.push('no save-error bar'); return mounted; }
      await clickEl(byText(bar, 'button', /^Try again$/));
      await answerDialogs(world, a.answers);
      return mounted;
    }
    case 'keptList': {
      if (!keptDialog()) {
        if (a.from === 'bar') {
          const bar = document.querySelector('[data-testid="draft-recovery-bar"]');
          if (!bar || !(await clickEl(byText(bar, 'button', /^Show everything kept on this device/)))) { world.notes.push('no recovery bar'); return mounted; }
        } else {
          if (!historyPanel() && !(await clickEl(document.querySelector('button[title^="Version history"]')))) { world.notes.push('no History button'); return mounted; }
          await settle();
          const panel = historyPanel();
          if (!panel || !(await clickEl(byText(panel, 'button', /^Kept on this device/)))) { world.notes.push('History has no "Kept on this device"'); return mounted; }
        }
        await settle();
      }
      const dialog = keptDialog();
      if (!dialog) { world.notes.push('the list did not open'); return mounted; }
      const rows = Array.from(dialog.querySelectorAll('[data-testid="kept-item"]')) as HTMLElement[];
      world.notes.push(`the list shows ${rows.length} row(s)`);
      if (a.op === 'close') {
        await clickEl(dialog.querySelector('button[aria-label="Close"]'));
        return mounted;
      }
      const withButtons = rows.filter((r) => r.querySelector('button'));
      if (withButtons.length === 0) {
        world.notes.push('no row has buttons');
        await clickEl(dialog.querySelector('button[aria-label="Close"]'));
        return mounted;
      }
      const row = withButtons[pickIndex(a.r, withButtons.length)];
      const k = reactKey(row);
      if (k) { world.handledKeys.add(k); world.handledEver.add(k); }
      world.notes.push(`${a.op} row ${rows.indexOf(row) + 1}`);
      await clickEl(byText(row, 'button', a.op === 'restore' ? /^Restore$/ : /^Discard$/));
      await answerDialogs(world, a.answers);
      if (keptDialog()) await clickEl(keptDialog()!.querySelector('button[aria-label="Close"]'));
      return mounted;
    }
    case 'backupSave':
    case 'backupSaveAs': {
      const notice = document.querySelector('[data-testid="backup-failed-notice"]');
      if (!notice) { world.notes.push('no backup notice'); return mounted; }
      await clickEl(byText(notice, 'button', a.t === 'backupSave' ? /^Save$/ : /^Save as copy$/));
      if (a.t === 'backupSaveAs') await answerDialogs(world, a.answers);
      return mounted;
    }
    case 'dismissError': {
      const bar = errorBar();
      if (bar) await clickEl(byText(bar, 'button', /^Dismiss$/));
      return mounted;
    }
    case 'offerRestore':
    case 'offerDiscard': {
      const rows = offerRows();
      if (rows.length === 0) { world.notes.push('no recovery offer'); return mounted; }
      const row = rows[pickIndex(a.r, rows.length)];
      const k = reactKey(row);
      if (k) { world.handledKeys.add(k); world.handledEver.add(k); }
      world.notes.push(`offer ${pickIndex(a.r, rows.length) + 1} of ${rows.length} (${row.getAttribute('data-draft-kind')}, ${row.getAttribute('data-draft-standing')})`);
      await clickEl(byText(row, 'button', a.t === 'offerRestore' ? /^Restore$/ : /^Discard$/));
      if (a.t === 'offerRestore') await answerDialogs(world, a.answers);
      return mounted;
    }
    case 'saveAsCopy': {
      const b = byText(document, 'button', /^Save as copy$/);
      if (!(await clickEl(b))) { world.notes.push('Save as copy unavailable'); return mounted; }
      await answerDialogs(world, a.answers);
      return mounted;
    }
    case 'closeReopen': {
      const ids = world.server.ids();
      const target = a.r < 0.6 && world.server.has(world.routeId) ? world.routeId : ids[pickIndex(a.r < 0.6 ? 0 : (a.r - 0.6) / 0.4, ids.length)];
      return closeAndOpen(world, mounted, tree, target, () => undefined);
    }
    case 'earlierDrafts': {
      // Drafts other (now closed) sessions left on this device, a few minutes
      // apart, then the design is opened again so they are offered.
      const id = world.server.has(world.routeId) ? world.routeId : 't1';
      return closeAndOpen(world, mounted, tree, id, () => {
        const cur = world.server.currentDesign(id)!;
        for (let i = 0; i < a.n; i++) {
          const m = `e${++world.marker}`;
          const { zones, ...meta } = cur;
          writeSessionDraft({
            templateId: id, sessionId: `earlier-${++world.tab2Seq}`, savedAt: Date.now() - (a.n - i) * 7 * MINUTE,
            zones: zones.map((z, k) => (k === 0 ? { ...z, defaultConfig: { ...(z.defaultConfig || {}), text: m } } : z)),
            meta, isTouchEnabled: false, idleResetMs: 60000, baseUpdatedAt: world.server.currentRev(id), pages: [],
          });
        }
      });
    }
    case 'wait': {
      act(() => { jest.advanceTimersByTime(a.ms); });
      return mounted;
    }
    case 'netFault': world.faults.push({ kind: a.kind, target: a.target }); return mounted;
    case 'storage': world.storage.mode = a.mode; return mounted;
    case 'otherSaves': {
      const target = otherTarget(world, a.r);
      const cur = world.server.currentDesign(target)!;
      const m = `o${++world.marker}`;
      world.server.saveDocument('other', target, { ...cur, zones: cur.zones.map((z, k) => (k === 0 ? { ...z, defaultConfig: { ...(z.defaultConfig || {}), text: m } } : z)), expectedUpdatedAt: world.server.currentRev(target) });
      world.notes.push(`${target} now holds ${m}`);
      return mounted;
    }
    case 'tab2Open': {
      const target = otherTarget(world, a.r);
      world.tab2 = { templateId: target, sessionId: `tab2-${++world.tab2Seq}`, baseRev: world.server.currentRev(target)!, design: world.server.currentDesign(target)! };
      return mounted;
    }
    case 'tab2Edit': {
      const t2 = world.tab2;
      if (!t2) return mounted;
      const m = `t${++world.marker}`;
      t2.design = { ...t2.design, zones: t2.design.zones.map((z, k) => (k === 0 ? { ...z, defaultConfig: { ...(z.defaultConfig || {}), text: m } } : z)) };
      const { zones, ...meta } = t2.design;
      writeSessionDraft({ templateId: t2.templateId, sessionId: t2.sessionId, savedAt: Date.now(), zones, meta, isTouchEnabled: false, idleResetMs: 60000, baseUpdatedAt: t2.baseRev, pages: [] });
      world.notes.push(`tab 2 draft holds ${m}`);
      return mounted;
    }
    case 'tab2Save': {
      const t2 = world.tab2;
      if (!t2 || !world.server.has(t2.templateId)) return mounted;
      try {
        const out = world.server.saveDocument('tab2', t2.templateId, { ...t2.design, expectedUpdatedAt: t2.baseRev });
        t2.baseRev = out.updatedAt as string;
        clearSessionDraft(t2.templateId, t2.sessionId);
      } catch (e) {
        world.notes.push(`tab 2 save refused (${(e as ApiError).code})`);
      }
      return mounted;
    }
    case 'tab2Close': world.tab2 = null; return mounted;
  }
  return mounted;
}

// ─────────────────────────────────────────────────────────────────────────
// The checks.
// ─────────────────────────────────────────────────────────────────────────

interface Before {
  canvas: ReturnType<typeof canvas>;
  drafts: StoredDraftView[];
  versions: Map<string, string[]>;
  ownSession: string | null;
  now: number;
  editorRevAtServer: boolean;
  dialogOrBar: boolean;
  /**
   * A modal overlay is open (a confirm, the "Save as copy" name, "Kept on
   * this device"): the product's rule is that Ctrl+S then does nothing
   * (`builder-shortcuts.ts`, `overlayLocksSave`). A non-modal one (Version
   * history, a popover, the right-click menu) does not hold the save keys:
   * Ctrl+S there is a save like any other. The toolbar's Save button always
   * works. Preview, which also holds them, is not driven here.
   */
  keysLocked: boolean;
  storageOk: boolean;
}

function snapshotWorld(world: World): Before {
  const versions = new Map<string, string[]>();
  for (const id of world.server.ids()) versions.set(id, world.server.versions(id).map((v) => v.id));
  const c = canvas();
  return {
    canvas: c,
    drafts: world.drafts(),
    versions,
    ownSession: world.ownSession(),
    now: Date.now(),
    editorRevAtServer: !!c.templateId && world.server.currentRev(c.templateId) === c.rev,
    dialogOrBar: !!appDialog(),
    keysLocked: overlayLocksSave(),
    storageOk: world.storage.mode.kind === 'ok',
  };
}

/** Where a piece of work can be and still count as kept. */
function heldOnServer(world: World, templateId: string, fp: string, body: string): string | null {
  if (world.server.has(templateId)) {
    if (designKey(world.server.currentDesign(templateId)!) === fp) return 'the server’s current design';
    if (world.server.versions(templateId).some((v) => designKey(v.design) === fp)) return 'a listed version';
  }
  // The work saved under another name (Save as copy carries it to the copy).
  for (const id of world.server.ids()) if (bodyKey(world.server.currentDesign(id)!.zones) === body) return `the saved design ${id}`;
  return null;
}

/**
 * The age rule the fixed tree keeps (`draft-storage.ts` `isDraftRubbish`):
 * unsaved work nobody has answered has no age. Only an ordinary draft that was
 * passed over leaves by age, 14 days after the later of its write and its
 * passing over. A kept copy and a draft never passed over never age out.
 */
function agedOut(d: StoredDraftView, now: number): boolean {
  if (d.kind === 'replaced' || !d.passedOverAt) return false;
  return now - Math.max(d.savedAt, d.passedOverAt) > DRAFT_MAX_AGE_MS;
}

function eligibleDraft(d: StoredDraftView, now: number): boolean {
  if (agedOut(d, now)) return false;
  return !(d.passedOverAt && d.kind !== 'replaced') ;
}

const ACTIONS_THAT_EDIT = new Set(['edit', 'undo', 'redo']);

function check(world: World, before: Before, writes: WriteRecord[], action: Action, storageRefused: boolean, editorOpen: boolean): Failure[] {
  const out: Failure[] = [];
  const now = Date.now();
  const after = canvas();
  const draftsAfter = world.drafts();
  const tagsBase = storageRefused ? ['storage-refused'] : [];

  // A. Unsaved work is never destroyed by the editor.
  const replaced = before.canvas.dirty && before.canvas.templateId &&
    (after.templateId !== before.canvas.templateId || after.fp !== before.canvas.fp) && !ACTIONS_THAT_EDIT.has(action.t);
  if (replaced) {
    const t = before.canvas.templateId;
    let where = heldOnServer(world, t, before.canvas.fp, before.canvas.body);
    if (!where && after.templateId === t && after.fp === before.canvas.fp) where = 'the canvas';
    if (!where && draftsAfter.some((d) => d.templateId === t && d.fp === before.canvas.fp && eligibleDraft(d, now))) where = 'a copy stored on this device';
    // Exception (handoff, "Exceptions"): a browser that refuses every write
    // cannot keep work through a closed tab; the leave-page warning it showed
    // is the operator's answer that the changes may be lost.
    const leftAfterWarning = (action.t === 'closeReopen' || action.t === 'earlierDrafts') && world.leaveWarned && !before.storageOk;
    // The operator's own answer said, in so many words, that the changes go.
    if (!where && !leftAfterWarning && !world.loseAnswered) {
      out.push({ check: 'A', message: `the unsaved work on ${t} was replaced (${describeAction(action)}) and is now nowhere: not the server's design, not a listed version, not a stored copy`, tags: [...tagsBase, `action:${action.t}`, ...(writes.some((w) => w.actor === 'editor' && w.op === 'restore') ? ['restore'] : [])] });
    }
  }

  // B. A stored recovery copy leaves only by the operator's hand, or — once
  // passed over — by age (unanswered work has no age).
  for (const d of before.drafts) {
    const now2 = draftsAfter.find((x) => x.key === d.key);
    if (now2 && now2.fp === d.fp) continue;
    if (world.handledKeys.has(d.key)) continue;
    if (agedOut(d, now)) continue;
    // Editor invariant 8 (`apps/web/CLAUDE.md`): a draft the operator was shown
    // with its buttons and saved past may also leave by the per-design count
    // (`pruneDrafts`). Unanswered work never does (N6).
    if (!now2 && d.kind !== 'replaced' && d.passedOverAt && world.passedBySave.has(d.key) && world.storage.removedBy.get(d.key) === 'pruneDrafts') continue;
    const ownAutosave = d.kind === 'autosave' && d.sessionId === before.ownSession;
    const tab2Own = d.kind === 'autosave' && d.sessionId.startsWith('tab2-');
    if (ownAutosave || tab2Own) {
      // A session's own draft mirrors its canvas: rewritten as it moves on,
      // removed once what it held is held elsewhere.
      if (now2) continue;
      if (tab2Own && action.t === 'tab2Save') continue; // that tab saved its newest work
      // The operator said, in so many words, to lose the changes it held.
      if (ownAutosave && world.loseAnswered) continue;
      if (heldOnServer(world, d.templateId, d.fp, d.body)) continue;
      // Its session's newest work (the canvas it mirrored, which may be ahead
      // of the last flush) is held: a save of that session clears its draft.
      if (ownAutosave && before.canvas.templateId === d.templateId && (heldOnServer(world, d.templateId, before.canvas.fp, before.canvas.body) ||
        draftsAfter.some((x) => x.templateId === d.templateId && x.fp === before.canvas.fp && eligibleDraft(x, now)))) continue;
      if (after.templateId === d.templateId && after.fp === d.fp) continue;
      if (draftsAfter.some((x) => x.fp === d.fp && x.templateId === d.templateId && eligibleDraft(x, now))) continue;
      // An Undo or Redo that lands on the saved copy leaves nothing unsaved:
      // the mirror goes (editor invariant 9). Before that rule the same draft
      // was rewritten with the saved copy three seconds later — the same
      // content left the device either way; what it held is in Redo.
      if (ownAutosave && (action.t === 'undo' || action.t === 'redo') && after.templateId === d.templateId && !after.dirty &&
        heldOnServer(world, d.templateId, after.fp, after.body)) continue;
    }
    out.push({
      check: 'B',
      message: `the stored ${d.kind} copy ${d.key.slice(PREFIX.length)} of ${d.templateId} ${now2 ? 'was overwritten' : 'was removed'} by ${describeAction(action)} — not restored, not discarded, not aged out`,
      tags: [...tagsBase, `action:${action.t}`, d.templateId === after.templateId ? 'same-design' : 'other-design', ...(now - d.savedAt > DRAFT_MAX_AGE_MS ? ['older-than-14-days'] : []), ...(now2 ? [] : [`removed-by:${world.storage.removedBy.get(d.key) ?? 'unknown'}`])],
    });
  }

  // C. History is spent only on real saves.
  for (const w of writes) {
    if (w.actor === 'editor' && w.op === 'save' && w.sameAsLive && (w.newRev !== null || stableJson(w.versionsAfter) !== stableJson(w.versionsBefore))) {
      const appended = stableJson(w.versionsAfter) !== stableJson(w.versionsBefore);
      // A first version of a design that had none displaces nothing: it is the
      // same decision as the revision (the API writes every accepted save).
      const first = appended && w.versionsBefore.length === 0;
      // The new version repeats one History already lists (the design was
      // restored from it, then saved back unchanged).
      const listedNow = world.server.versions(w.templateId);
      const newest = listedNow[0];
      const duplicate = appended && !first && !!newest && listedNow.slice(1).some((v) => versionKey(v.design) === versionKey(newest.design));
      out.push({ check: 'C', message: `a save that changed nothing (${describeAction(action)}) ${appended ? (first ? 'wrote the first version of a design that had none' : 'appended a version') : 'advanced the revision'} on ${w.templateId}`, tags: [appended && !first ? 'noop-save-version' : 'noop-save-rev', ...(duplicate ? ['duplicates-listed'] : []), `action:${action.t}`] });
    }
  }
  // A Save or Ctrl+S with nothing unsaved sends nothing at all.
  if ((action.t === 'ctrlS' || action.t === 'saveButton') && !before.canvas.dirty && !before.dialogOrBar) {
    const sent = writes.filter((w) => w.actor === 'editor');
    if (sent.length) out.push({ check: 'C', message: `${describeAction(action)} with nothing unsaved sent ${sent.length} write(s)`, tags: ['clean-save-sent', `action:${action.t}`] });
  }
  for (const [id, list] of before.versions) {
    if (!world.server.has(id)) continue; // a deleted design takes its history with it
    const nowList = world.server.versions(id);
    const nowIds = nowList.map((v) => v.id);
    for (const gone of list.filter((v) => !nowIds.includes(v))) {
      const restoring = world.restoreTargets.has(gone) || writes.some((w) => w.restoredVersionId === gone);
      if (restoring) {
        out.push({ check: 'C', message: `the version being restored (${gone}) was displaced from ${id}'s History (${describeAction(action)})`, tags: ['restore-target-displaced', `action:${action.t}`, writes.some((w) => w.actor === 'editor' && w.op === 'save') ? 'by-save' : 'by-restore'] });
        continue;
      }
      // Displaced by five newer saved states, each different from the one
      // before it (exception: "different" is consecutive — see handoff).
      const newer = nowList.filter((v) => !list.includes(v.id) || list.indexOf(v.id) < list.indexOf(gone));
      // Exception (handoff, "Exceptions"): a version kept by name because it is
      // being restored (the agreed `keepVersionId`) holds one of the five
      // places, so the oldest OTHER version goes after four newer saves.
      const keptByName = nowList.filter((v) => !newer.includes(v) && world.restoreTargets.has(v.id)).length;
      let distinct = newer.length + keptByName >= 5;
      for (let i = 1; distinct && i < newer.length; i++) if (designKey(newer[i].design) === designKey(newer[i - 1].design)) distinct = false;
      if (!distinct) out.push({ check: 'C', message: `version ${gone} left ${id}'s History without five different newer saves displacing it (${describeAction(action)})`, tags: ['displaced-by-repeats', `action:${action.t}`] });
    }
  }

  // D. Nobody's saved work is overwritten unseen.
  for (const w of writes) {
    if (w.actor !== 'editor' || w.prevRev === null || w.newRev === null && w.op !== 'delete') continue;
    if (world.knownOf(w.templateId).has(w.prevRev)) continue;
    if (world.overwriteThisStep) continue;
    // Exception: the revision is the editor's OWN earlier write whose answer
    // was lost (it cannot have been given; nobody else's work is under it).
    if (world.ownLost.has(`${w.templateId}@${w.prevRev}`)) continue;
    // Exception: the operator already answered "Replace that copy with my
    // work" about exactly this revision (an earlier step; the write failed then).
    if (world.replaceConsent.has(`${w.templateId}@${w.prevRev}`)) continue;
    out.push({ check: 'D', message: `the editor's ${w.op} replaced ${w.templateId} at a revision it was never given (${w.prevRev}) without asking (${describeAction(action)})`, tags: [`action:${action.t}`, `op:${w.op}`] });
  }

  // E. Clean means equal.
  if (editorOpen && after.templateId && world.server.has(after.templateId)) {
    if (!after.dirty) {
      const atRev = after.rev ? world.server.designAt(after.templateId, after.rev) : null;
      if (!atRev || designKey(atRev) !== after.fp) {
        out.push({ check: 'E', message: `the editor says nothing is unsaved on ${after.templateId}, but the canvas is not the server's design at the revision it holds (${after.rev})`, tags: [`action:${action.t}`] });
      }
    }
    // Ctrl+S while a modal overlay is open is not a save: it must send
    // nothing and leave the work exactly as unsaved as it was.
    if (action.t === 'ctrlS' && before.keysLocked && before.canvas.templateId === after.templateId) {
      const sent = writes.filter((w) => w.actor === 'editor');
      if (sent.length || after.fp !== before.canvas.fp || after.dirty !== before.canvas.dirty) {
        out.push({ check: 'E', message: `Ctrl+S behind an open modal overlay was not inert (${sent.length} write(s), ${after.dirty ? 'unsaved' : 'clean'})`, tags: ['locked-ctrl-s-acted', `action:${action.t}`] });
      }
    }
    const plainSave = (action.t === 'saveButton' || (action.t === 'ctrlS' && !before.keysLocked)) && before.canvas.dirty && before.editorRevAtServer && !world.faultFired && !before.dialogOrBar && before.canvas.templateId === after.templateId;
    if (plainSave) {
      const mine = writes.filter((w) => w.actor === 'editor' && w.op === 'save');
      const last = mine[mine.length - 1];
      if (after.dirty || !last || designKey(last.design!) !== before.canvas.fp || designKey(world.server.currentDesign(after.templateId)!) !== after.fp) {
        out.push({ check: 'E', message: `a Save with the server reachable and nobody else writing did not end with exactly the canvas saved and nothing unsaved (${after.dirty ? 'still unsaved' : 'clean'}, ${mine.length} save write(s))`, tags: [`action:${action.t}`] });
      }
    }
  }

  // F. Nothing is hidden.
  if (editorOpen && after.templateId && !appDialog()) {
    const shown = new Set(offerRows().map((r) => reactKey(r)).filter(Boolean) as string[]);
    const own = world.ownSession();
    const hidden = draftsAfter.filter((d) => {
      if (d.templateId !== after.templateId) return false;
      if (d.kind === 'autosave' && d.sessionId === own) return false; // the work on screen
      if (agedOut(d, now)) return false;
      if (shown.has(d.key)) return false;
      if (d.fp === after.fp) return false; // what it holds is on the canvas
      // Exception: the operator answered this offer (Restore put it on the
      // canvas; a write refused by the browser can leave the entry behind).
      if (world.handledEver.has(d.key)) return false;
      // Exception: offers only ever shrink while the design is open, so a
      // draft another writer stored after it opened waits for the next open.
      if (!world.keysAtOpen.has(d.key) && !d.key.includes(`::${own}`)) return false;
      // Exception: an offer that was on screen and was passed over by a newer
      // save is withdrawn (it stays stored until it ages out).
      if (d.kind !== 'replaced' && world.passedBySave.has(d.key)) return false;
      return true;
    });
    // "Kept on this device": a stored draft is reachable when the editor SHOWS
    // that something is kept — the recovery bar's count, or History's entry
    // while History is open — and that count covers every entry of the
    // design; or while the list itself is open and lists it.
    const listed = keptDialog() ? new Set(Array.from(keptDialog()!.querySelectorAll('[data-testid="kept-item"]')).map((r) => r.getAttribute('data-draft-key'))) : null;
    const stored = draftsAfter.filter((d) => d.templateId === after.templateId).length;
    const shownCount = visibleKeptCount();
    const reachable = (d: StoredDraftView) => (listed ? listed.has(d.key) : shownCount !== null && shownCount >= stored);
    if (hidden.filter((d) => !reachable(d)).length > moreDraftsCount()) {
      // Passed over by a save while it was NOT on screen (it was beyond the
      // three rows the bar shows, or never offered in this open).
      const never = hidden.filter((d) => d.passedOverAt && !world.passedBySave.has(d.key));
      out.push({
        check: 'F',
        message: `${hidden.length} stored cop${hidden.length === 1 ? 'y' : 'ies'} of ${after.templateId} ${hidden.length === 1 ? 'is' : 'are'} neither on screen nor in the editor's list (the bar counts ${moreDraftsCount()} more)${never.length ? `; ${never.length} marked passed over by a save while not on screen` : ''}: ${hidden.map((d) => `${d.kind} ${d.key.slice(PREFIX.length)}${d.passedOverAt ? ' (passed over)' : ''}${world.shownEver.has(d.key) ? ' (shown in an earlier open or step)' : ' (never shown)'}`).join(', ')}`,
        tags: [...(never.length ? ['never-shown-passed-over'] : []), ...(hidden.some((d) => d.kind === 'replaced' && !world.shownEver.has(d.key)) ? ['kept-never-offered'] : []), ...(world.restoredOverOffers ? ['after-restore-over-offers'] : []), ...[...new Set(hidden.map((d) => world.leftBarBy.get(d.key)).filter(Boolean))].map((x) => `left-bar-on:${x}`), `action:${action.t}`],
      });
    }
  }
  return out;
}

// ─────────────────────────────────────────────────────────────────────────
// Reporting and reducing.
// ─────────────────────────────────────────────────────────────────────────

export function report(v: Verdict, title?: string): string {
  const lines = [`${title ?? `seed ${v.seed}`} · rules ${v.rules} · ${v.failedAt === null ? `passed ${v.steps.length} steps` : `FAILED at step ${v.failedAt + 1} of ${v.steps.length}`}`];
  for (const f of v.failures) lines.push(`  ✗ ${f.check}: ${f.message} [${f.tags.join(', ')}]`);
  for (const s of v.steps) lines.push(`  ${String(s.index + 1).padStart(3)}. ${s.text}${s.notes.length ? `  — ${s.notes.join('; ')}` : ''}`);
  return lines.join('\n');
}

/** The checks a verdict failed, as a comparable signature. */
export function signature(v: Verdict): string {
  return v.failures.map((f) => f.check).sort().join('');
}

/**
 * Drop steps while the same failure still happens: the shortest sequence this
 * simple reducer can find. It tries removing runs of steps — half the
 * sequence, a quarter, … one step — and repeats until nothing more can go.
 */
export async function reduce(rules: Rules, actions: Action[], wanted: (v: Verdict) => boolean): Promise<{ actions: Action[]; verdict: Verdict }> {
  let current = actions;
  let best = await run({ rules, actions: current });
  if (!wanted(best)) return { actions: current, verdict: best };
  current = current.slice(0, (best.failedAt ?? current.length - 1) + 1);
  let changed = true;
  while (changed) {
    changed = false;
    for (let size = Math.max(1, Math.floor(current.length / 2)); size >= 1; size = size === 1 ? 0 : Math.max(1, Math.floor(size / 2))) {
      for (let i = current.length - size; i >= 0; i--) {
        const trial = [...current.slice(0, i), ...current.slice(i + size)];
        if (trial.length === 0) continue;
        const v = await run({ rules, actions: trial });
        if (wanted(v)) {
          current = trial.slice(0, (v.failedAt ?? trial.length - 1) + 1);
          best = v;
          changed = true;
          i = Math.min(i, current.length - size + 1);
        }
      }
    }
  }
  return { actions: current, verdict: best };
}

export function actionsOf(v: Verdict): Action[] {
  return v.steps.map((s) => s.action);
}

// ─────────────────────────────────────────────────────────────────────────
// Which known defect a failure is (the six owner-reported ways to lose work,
// known-defects.ts). Anything else is a new finding.
// ─────────────────────────────────────────────────────────────────────────

export const DEFECT_NAMES: Record<string, string> = {
  '1': 'save-then-restore of the oldest version: the save displaces the version being restored',
  '2': 'a save that changes nothing still spends a version, or a clean Save / Ctrl+S sends a write',
  '3': '"Restore and keep a copy" when the browser refuses the write: the restore goes ahead and nothing was kept',
  '4': '"Try again" on a failed "Save as copy" overwrites what someone saved into the copy meanwhile, unasked',
  '5': 'a save marks every recovery draft passed over, including one never shown, which is then never offered',
  '6': 'a failed draft write evicts another stored recovery copy (and the write still fails)',
  N1: 'restoring a recovery offer over newer unsaved work keeps that work only in Undo',
  N2: 'a version restore takes unsaved-work offers off the screen with nothing left that says they are kept',
  N3: '"Reload theirs" goes ahead when the browser refuses the kept copy',
  N4: 'a restore\'s own safety copy displaces the version being restored',
  N5: 'unsaved work in a tab left open past 14 days is pruned on the next open',
  N6: 'more than six unanswered drafts of one design: the next open deletes the oldest by count',
  N8: 'a restore that did not complete (refused, or its answer lost) leaves the copy it kept stored but never offered',
  N7: 'after a version restore, saving the restored design unchanged writes a second copy of that version into History',
  'C-rev': 'an accepted save of an unchanged design advances the revision, and writes the first version of a design that had none (the API writes every accepted save)',
};

/** The class of one failure: '1'–'6', 'N1'–'N6', 'C-rev', or 'new: …'. */
export function classifyFailure(f: Failure): string {
  const tag = (t: string) => f.tags.includes(t);
  const action = (f.tags.find((t) => t.startsWith('action:')) || '').slice(7);
  if (f.check === 'C' && tag('restore-target-displaced') && tag('by-save') && action === 'historyRestore') return '1';
  if (f.check === 'C' && tag('restore-target-displaced')) return 'N4';
  if (f.check === 'C' && tag('duplicates-listed')) return 'N7';
  if (f.check === 'C' && (tag('noop-save-version') || tag('displaced-by-repeats') || tag('clean-save-sent'))) return '2';
  if (f.check === 'C' && tag('noop-save-rev')) return 'C-rev';
  if (f.check === 'A' && tag('storage-refused') && (action === 'historyRestore' || (action === 'conflictOverwrite' && tag('restore')))) return '3';
  if (f.check === 'A' && tag('storage-refused') && action === 'conflictReload') return 'N3';
  if (f.check === 'A' && action === 'offerRestore') return 'N1';
  if (f.check === 'A' && (action === 'closeReopen' || action === 'earlierDrafts') && !tag('storage-refused')) return 'N5';
  if (f.check === 'D' && (action === 'retry' || action === 'saveAsCopy')) return '4';
  if (f.check === 'F' && tag('never-shown-passed-over')) return '5';
  if (f.check === 'F' && tag('kept-never-offered') && !tag('after-restore-over-offers')) return 'N8';
  if (f.check === 'F' && (tag('after-restore-over-offers') || f.tags.some((t) => t === 'left-bar-on:historyRestore' || t === 'left-bar-on:conflictOverwrite'))) return 'N2';
  if (f.check === 'B' && (tag('removed-by:evictOldest') || tag('removed-by:evictOldestDraft'))) return '6';
  // Removed for its age though nobody answered it: the same root as N5.
  if (f.check === 'B' && tag('older-than-14-days') && !tag('removed-by:evictOldest') && !tag('removed-by:evictOldestDraft')) return 'N5';
  if (f.check === 'B' && tag('removed-by:pruneDrafts')) return 'N6';
  return `new: ${f.check} on ${action}${f.tags.filter((t) => !t.startsWith('action:')).length ? ` [${f.tags.filter((t) => !t.startsWith('action:')).join(', ')}]` : ''}`;
}

/** Every class a verdict's failures fall in (empty when it passed). */
export function classify(v: Verdict): string[] {
  const out: string[] = [];
  for (const f of v.failures) { const c = classifyFailure(f); if (!out.includes(c)) out.push(c); }
  return out;
}
