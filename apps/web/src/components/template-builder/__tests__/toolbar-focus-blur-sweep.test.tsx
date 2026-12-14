/**
 * Editor invariant 1, "looking is not editing", for every control OUTSIDE the
 * Properties panel (the Properties fields have their own sweep,
 * properties-focus-blur-sweep.test.tsx). A defect of this class found in
 * review — an unchanged canvas-size field that resized a design when it was
 * merely left — came from a control that sweep did not reach.
 *
 * The REAL editor shell is mounted (top toolbar, the bar that appears for a
 * selection, the left panels other than Properties, the pages strip, every
 * popover and dialog they open). Nothing is listed by hand: each scenario
 * discovers every focusable control in the rendered DOM and classifies it by
 * role. A focusable control the sweep cannot classify FAILS the sweep.
 *
 * For every control, from a freshly loaded (clean) design:
 *   - focus then blur; focus, Escape, blur; for text and number fields also
 *     focus, Enter, blur;
 *   - a Tab walk across every control in order;
 *   - for a button: one click, classified by what it did —
 *       wrote to the design  → an action (a choice; not "looking");
 *       revealed controls    → it opens a surface (popover, menu, dialog,
 *                              inline editor): opening it must write nothing,
 *                              its own controls are swept the same way, and
 *                              closing it without choosing (Escape, the same
 *                              button again, a press outside) must write
 *                              nothing;
 *       neither              → a view action (zoom, grid, a tab): it must not
 *                              mark the design unsaved or add an Undo step.
 * After each: the design in the store is deep-equal to before, it is not
 * marked unsaved, the Undo and Redo stacks are unchanged, no transaction is
 * left open and no server write was made.
 *
 * The other half (invariant 2) for every text and number field: a value
 * really typed IS written, as ONE Undo step that Undo takes back, and a save
 * started while it is still being typed (Ctrl/Cmd+S with the caret in the
 * field) carries the typed value.
 *
 * Not covered here: the canvas itself (the widgets' own hotspots and
 * contenteditable text, resize/rotate handles) — the canvas suites own those.
 */
import { writeFileSync } from 'fs';
import { render, fireEvent, act, cleanup } from '@testing-library/react';
import { BuilderShell } from '../BuilderShell';
import { useBuilderStore } from '../useBuilderStore';
import { AppDialogHost } from '@/components/ui/app-dialog';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Template, TemplateScene, Zone } from '../types';

// ── Server: every write is recorded; a save answers with a new revision. ──
const serverWrites: Array<{ hook: string; args: unknown[] }> = [];
const saves: Array<Record<string, unknown>> = [];
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
  useParams: () => ({ schoolId: 's1', id: 'sweep-t' }),
  usePathname: () => '/s1/templates/builder/sweep-t',
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock('@/hooks/use-api', () => {
  const actual = jest.requireActual('@/hooks/use-api');
  return new Proxy(actual, {
    get: (target, key: string) => {
      if (key === '__esModule') return true;
      if (key === 'useTemplateVersions') {
        return () => ({ data: [{ id: 'v1', createdAt: '2026-12-13T00:00:00.000Z', byUser: { email: 'someone@example.com' } }], isLoading: false, isError: false });
      }
      if (typeof key === 'string' && key.startsWith('use')) {
        // One shape for queries and mutations: no data, and every mutation
        // call is recorded as a server write (a pure search is a read).
        const read = /Search$/.test(key);
        return () => ({
          data: undefined, isLoading: false, isError: false, isPending: false, refetch: jest.fn(),
          mutate: (...args: unknown[]) => { if (!read) serverWrites.push({ hook: key, args }); },
          mutateAsync: (...args: unknown[]) => {
            if (!read) serverWrites.push({ hook: key, args });
            if (key === 'useSaveTemplateDocument') {
              saves.push(args[0] as Record<string, unknown>);
              return Promise.resolve({ ...(args[0] as object), updatedAt: new Date(Date.now() + saves.length * 1000).toISOString() });
            }
            return new Promise(() => undefined);
          },
        });
      }
      return (target as Record<string, unknown>)[key];
    },
  });
});
jest.mock('@/lib/put-on-screen', () => ({ usePutOnScreen: () => ({ putOnScreen: (...a: unknown[]) => { serverWrites.push({ hook: 'putOnScreen', args: a }); }, puttingOnScreenId: null }) }));
jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual('@/lib/api-client'),
  apiFetch: jest.fn((url: string, init?: { method?: string }) => {
    const method = (init?.method || 'GET').toUpperCase();
    if (method !== 'GET') serverWrites.push({ hook: `apiFetch ${method} ${url}`, args: [init] });
    return new Promise(() => undefined);
  }),
}));

beforeAll(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.ResizeObserver = g.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  g.IntersectionObserver = g.IntersectionObserver || class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
  if (!window.matchMedia) {
    (window as unknown as { matchMedia: unknown }).matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
  }
  if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = () => undefined;
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

// ── Fixtures ──────────────────────────────────────────────────────────────
function zone(id: string, widgetType: string, defaultConfig: Record<string, unknown> = {}, over: Partial<Zone> = {}): Zone {
  return { id, name: id, widgetType, x: 10, y: 10, width: 30, height: 20, zIndex: 1, sortOrder: 0, defaultConfig, sceneId: null, ...over } as Zone;
}
function template(zones: Zone[], over: Partial<Template> & { isTouchEnabled?: boolean } = {}): Template {
  return {
    id: 'sweep-t', name: 'Sweep', description: 'desc', screenWidth: 1920, screenHeight: 1080,
    bgColor: '#123456', bgGradient: '', bgImage: '', isSystem: false,
    // A second zone, so a single selected zone is never the only one (the
    // editor selects a sole zone by itself when the design opens).
    zones: [...zones, zone('other', 'CLOCK', {}, { x: 60, y: 60, width: 20, height: 20, zIndex: 0 })],
    scenes: [], updatedAt: '2026-12-13T00:00:00.000Z', ...over,
  } as Template;
}
const PAGES: TemplateScene[] = [
  { id: 'p-home', templateId: 'sweep-t', name: 'Home', sortOrder: 0, isDefault: true },
  { id: 'p-two', templateId: 'sweep-t', name: 'Events', sortOrder: 1, isDefault: false },
] as TemplateScene[];

type Scenario = {
  name: string;
  template: Template;
  select?: string[];
  /** The left panel to show (never Properties: its own sweep covers it). */
  panel: 'Widgets' | 'Apps' | 'Background' | 'Layers' | 'Brand' | 'Review' | 'Pages';
  /** A text field of a board selected for styling (as a canvas click does). */
  activeField?: string;
  activeMedia?: { kind: 'image' | 'video'; key: string };
  /** Also open the canvas right-click menu and close it without choosing. */
  contextMenu?: boolean;
  /**
   * The panel is a catalog of things to add (Widgets, Apps): every tile's
   * click is a choice. Its controls get the looking probes and the Tab walk,
   * its fields the typing probes; its buttons are not clicked.
   */
  catalog?: boolean;
};

const SCENARIOS: Scenario[] = [
  { name: 'nothing selected · Layers', template: template([zone('t', 'TEXT', { content: 'Hi' })]), panel: 'Layers', contextMenu: true },
  { name: 'nothing selected · Background', template: template([zone('t', 'TEXT', { content: 'Hi' })]), panel: 'Background' },
  { name: 'nothing selected · Review', template: template([zone('t', 'TEXT', { content: 'Hi', fontSize: 6 }, { x: 95, width: 30 })]), panel: 'Review' },
  { name: 'nothing selected · Brand', template: template([zone('t', 'TEXT', { content: 'Hi' })]), panel: 'Brand' },
  { name: 'nothing selected · Widgets', template: template([zone('t', 'TEXT', { content: 'Hi' })]), panel: 'Widgets', catalog: true },
  { name: 'nothing selected · Apps', template: template([zone('t', 'TEXT', { content: 'Hi' })]), panel: 'Apps', catalog: true },
  { name: 'a starter template', template: template([zone('t', 'TEXT', { content: 'Hi' })], { isSystem: true }), panel: 'Layers' },
  { name: 'pages (interactive) · Pages', template: template([zone('t', 'TEXT', { content: 'Hi' }, { sceneId: 'p-home' })], { isTouchEnabled: true, scenes: PAGES } as Partial<Template>), panel: 'Pages' },
  { name: 'TEXT selected', template: template([zone('t', 'TEXT', { content: 'Hi', fontSize: 40 })]), select: ['t'], panel: 'Layers', contextMenu: true },
  { name: 'RICH_TEXT selected', template: template([zone('t', 'RICH_TEXT', { content: '<p>Hi</p>' })]), select: ['t'], panel: 'Layers' },
  { name: 'TICKER selected', template: template([zone('t', 'TICKER', { messages: ['One'] })]), select: ['t'], panel: 'Layers' },
  { name: 'scoreboard element selected', template: template([zone('t', 'GAME_CLOCK', {})]), select: ['t'], panel: 'Layers' },
  { name: 'IMAGE selected', template: template([zone('t', 'IMAGE', { assetUrl: 'https://example.com/a.png' })]), select: ['t'], panel: 'Layers' },
  { name: 'VIDEO selected', template: template([zone('t', 'VIDEO', { assetUrl: 'https://example.com/a.mp4' })]), select: ['t'], panel: 'Layers' },
  { name: 'LOGO selected', template: template([zone('t', 'LOGO', {})]), select: ['t'], panel: 'Layers' },
  { name: 'IMAGE_CAROUSEL selected', template: template([zone('t', 'IMAGE_CAROUSEL', { images: ['https://example.com/a.png'] })]), select: ['t'], panel: 'Layers' },
  { name: 'CLOCK selected', template: template([zone('t', 'CLOCK', {})]), select: ['t'], panel: 'Layers' },
  { name: 'WEATHER selected', template: template([zone('t', 'WEATHER', {})]), select: ['t'], panel: 'Layers' },
  { name: 'COUNTDOWN selected', template: template([zone('t', 'COUNTDOWN', { targetDate: '2027-01-01' })]), select: ['t'], panel: 'Layers' },
  { name: 'COUNTDOWN selected, no date yet', template: template([zone('t', 'COUNTDOWN', {})]), select: ['t'], panel: 'Layers' },
  { name: 'WEBPAGE selected', template: template([zone('t', 'WEBPAGE', { url: 'https://example.com' })]), select: ['t'], panel: 'Layers' },
  { name: 'WEBPAGE selected, no address yet', template: template([zone('t', 'WEBPAGE', {})]), select: ['t'], panel: 'Layers' },
  { name: 'a board text field selected', template: template([zone('t', 'ANNOUNCEMENT', { title: 'Hello' })]), select: ['t'], panel: 'Layers', activeField: 'title' },
  { name: 'a styled board text field selected', template: template([zone('t', 'ANNOUNCEMENT', { title: 'Hello', _styles: { title: { fontSize: 30, color: '#ff0000', lineHeight: 1.2 } } })]), select: ['t'], panel: 'Layers', activeField: 'title' },
  { name: 'a board picture selected', template: template([zone('t', 'EXTERNAL_HTML', { html: '<div></div>' })]), select: ['t'], panel: 'Layers', activeMedia: { kind: 'image', key: 'hero' } },
  { name: 'a locked zone selected', template: template([zone('t', 'TEXT', { content: 'Hi' }, { locked: true })]), select: ['t'], panel: 'Layers' },
  { name: 'two zones selected', template: template([zone('t', 'TEXT', { content: 'Hi' })]), select: ['t', 'other'], panel: 'Layers' },
];

// ── The design as a save carries it ───────────────────────────────────────
const dataOf = () => {
  const s = useBuilderStore.getState();
  return JSON.stringify({ zones: s.zones, meta: s.meta, isTouchEnabled: s.isTouchEnabled, idleResetMs: s.idleResetMs, scenes: s.scenes });
};
const flush = async (ms = 0) => { await act(async () => { await Promise.resolve(); await new Promise((r) => setTimeout(r, ms)); }); };

// ── Discovery and classification ──────────────────────────────────────────
type Kind = 'text' | 'number' | 'search' | 'select' | 'slider' | 'toggle' | 'picker' | 'button' | 'tab';
const TEXT_INPUTS = new Set(['', 'text', 'url', 'email', 'tel', 'password']);
const PICKER_INPUTS = new Set(['color', 'date', 'time', 'datetime-local', 'month', 'week', 'file']);
const BUTTON_ROLES = new Set(['button', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'option', 'link']);
const TOGGLE_ROLES = new Set(['switch', 'checkbox', 'radio']);

function classify(el: HTMLElement): Kind | null {
  const role = el.getAttribute('role');
  const tag = el.tagName.toLowerCase();
  if (role === 'tab') return 'tab';
  if (tag === 'input') {
    const type = ((el as HTMLInputElement).getAttribute('type') || '').toLowerCase();
    if (type === 'search' || role === 'searchbox') return 'search';
    if (TEXT_INPUTS.has(type)) return 'text';
    if (type === 'number') return 'number';
    if (type === 'range') return 'slider';
    if (type === 'checkbox' || type === 'radio') return 'toggle';
    if (PICKER_INPUTS.has(type)) return 'picker';
    return null;
  }
  if (tag === 'textarea') return 'text';
  if (tag === 'select') return 'select';
  if (el.isContentEditable || el.getAttribute('contenteditable') === 'true') return 'text';
  if (role === 'searchbox') return 'search';
  if (role === 'textbox') return 'text';
  if (role === 'spinbutton') return 'number';
  if (role === 'combobox' || role === 'listbox') return 'select';
  if (role === 'slider') return 'slider';
  if (role && TOGGLE_ROLES.has(role)) return 'toggle';
  if (tag === 'button' || (tag === 'a' && el.hasAttribute('href')) || (role && BUTTON_ROLES.has(role))) return 'button';
  return null;
}

const FOCUSABLE = 'button, input:not([type="hidden"]), select, textarea, a[href], [contenteditable="true"], [tabindex], [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], [role="slider"], [role="spinbutton"], [role="combobox"], [role="textbox"], [role="searchbox"], [role="menuitem"], [role="option"]';

function excluded(el: HTMLElement): boolean {
  // The canvas belongs to the canvas suites.
  if (el.closest('[data-template-canvas]')) return true;
  // The Properties panel belongs to its own sweep.
  if (el.closest('[data-properties-panel]')) return true;
  // A hidden file input is opened by its visible button, which is swept.
  if (el instanceof HTMLInputElement && el.type === 'file' && /\bhidden\b/.test(el.className)) return true;
  // A container that is focusable only so a script can move focus into it.
  if (el.getAttribute('tabindex') === '-1' && !classify(el)) return true;
  return false;
}

function accessibleName(el: HTMLElement): string {
  const doc = el.ownerDocument;
  const labelledby = el.getAttribute('aria-labelledby');
  const byId = labelledby && labelledby.split(/\s+/).map((id) => doc.getElementById(id)?.textContent?.trim() || '').join(' ').trim();
  const id = el.getAttribute('id');
  const forLabel = id ? doc.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent?.trim() : '';
  const wrapping = el.closest('label');
  const wrapped = wrapping && wrapping !== el ? (wrapping.getAttribute('aria-label') || wrapping.getAttribute('title') || '') : '';
  return (el.getAttribute('aria-label') || byId || forLabel || wrapped || el.getAttribute('title')
    || el.getAttribute('placeholder') || el.textContent?.replace(/\s+/g, ' ').trim().slice(0, 50) || el.getAttribute('name') || '(unnamed)').trim();
}

/**
 * `inBar` / `inPanel` are read when the control is found: a probe can mount
 * the editor again, and `closest()` on the old (detached) element answers
 * nothing.
 */
type Control = { key: string; kind: Kind | null; el: HTMLElement; label: string; inBar: boolean; inPanel: boolean };
function discover(): Control[] {
  const seen = new Map<string, number>();
  const out: Control[] = [];
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(FOCUSABLE))) {
    if (excluded(el)) continue;
    const kind = classify(el);
    const label = `${el.tagName.toLowerCase()}${el.getAttribute('role') ? `[role=${el.getAttribute('role')}]` : ''}${el instanceof HTMLInputElement ? `[${el.type}]` : ''} "${accessibleName(el)}"`;
    const base = `${kind}|${label}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.push({ key: `${base}#${n}`, kind, el, label, inBar: !!el.closest('[data-builder-bottom-bar]'), inPanel: !!el.closest('[role="tabpanel"]') });
  }
  return out;
}
const isDisabled = (el: HTMLElement) => (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true';

// ── The editor under test ─────────────────────────────────────────────────
let current: { scenario: Scenario; unmount: () => void; keys: string; qc: QueryClient } | null = null;
/**
 * Controls that do not depend on the selection — the top toolbar, the left
 * panels, the dialogs — are the same in every scenario, so each is swept
 * fully once (per kind of template). The bar that appears for a selection is
 * swept fully in every scenario.
 */
const sweptShared = new Set<string>();
/**
 * Text fields whose typing only prepares a button and never writes the
 * design by itself. Each entry says why; an entry the sweep no longer meets
 * fails the suite, so the list cannot go stale.
 */
const FEEDS_A_BUTTON: Record<string, string> = {
  'input[text] "Paste any link"': 'Apps: recognises a pasted link and offers "Set up", which opens that app\'s own form',
};
const feedsSeen = new Set<string>();
/** A surface revealing more controls than this is a catalog (see clickProbe). */
const MAX_SURFACE = 40;
const keysNow = () => discover().map((c) => c.key).join('\n');

async function mount(scenario: Scenario) {
  if (current) { current.unmount(); cleanup(); current.qc.clear(); }
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const r = render(<QueryClientProvider client={qc}><BuilderShell template={scenario.template} onBack={() => undefined} onSaved={() => undefined} /><AppDialogHost /></QueryClientProvider>);
  current = { scenario, unmount: r.unmount, keys: '', qc };
  await flush(20);
  await resetDesign();
  current.keys = keysNow();
}

/** Back to the design as loaded: clean, no history, the scenario's selection. */
async function resetDesign() {
  const sc = current!.scenario;
  const t = sc.template as Template & { isTouchEnabled?: boolean };
  await act(async () => {
    const st = useBuilderStore.getState();
    if (st.activeTransaction) st.cancelTransaction();
    st.init({
      id: t.id, isSystem: !!t.isSystem, zones: JSON.parse(JSON.stringify(t.zones)),
      meta: { name: t.name, description: t.description || '', screenWidth: t.screenWidth, screenHeight: t.screenHeight, bgColor: t.bgColor || '', bgGradient: t.bgGradient || '', bgImage: t.bgImage || '' } as ReturnType<typeof useBuilderStore.getState>['meta'],
      isTouchEnabled: !!t.isTouchEnabled, idleResetMs: 60000, scenes: JSON.parse(JSON.stringify(t.scenes || [])), updatedAt: t.updatedAt,
    });
    useBuilderStore.getState().select(sc.select ?? []);
  });
  await flush();
  if (sc.activeField) await act(async () => { useBuilderStore.getState().setActiveFieldName(sc.activeField!); });
  if (sc.activeMedia) {
    await act(async () => {
      useBuilderStore.getState().setActiveMediaField({ zoneId: sc.select![0], key: sc.activeMedia!.key, kind: sc.activeMedia!.kind, hasSource: true, defaultFit: 'cover' } as never);
    });
  }
  // The editor opens Properties for a selection; the scenario's panel instead.
  const tab = Array.from(document.querySelectorAll<HTMLElement>('[role="tab"]')).find((x) => x.textContent?.trim() === sc.panel);
  if (tab && tab.getAttribute('aria-selected') !== 'true') await act(async () => { fireEvent.click(tab); });
  await flush();
  serverWrites.length = 0;
  saves.length = 0;
  const st = useBuilderStore.getState();
  if (st.isDirty || st.past.length || st.future.length) throw new Error(`${sc.name}: the design did not load clean`);
}

type Baseline = { data: string; past: number; future: number };
const baseline = (): Baseline => { const s = useBuilderStore.getState(); return { data: dataOf(), past: s.past.length, future: s.future.length }; };
function problems(before: Baseline): string[] {
  const st = useBuilderStore.getState();
  const out: string[] = [];
  if (dataOf() !== before.data) out.push('the design changed');
  if (st.isDirty) out.push('marked unsaved');
  if (st.past.length !== before.past) out.push(`Undo ${before.past}→${st.past.length}`);
  if (st.future.length !== before.future) out.push(`Redo ${before.future}→${st.future.length}`);
  if (st.activeTransaction) out.push('left an edit open');
  if (serverWrites.length) out.push(`server write (${serverWrites.map((w) => w.hook).join(', ')})`);
  return out;
}
const wrote = (before: Baseline) => dataOf() !== before.data || serverWrites.length > 0;

function find(key: string): HTMLElement | null {
  return discover().find((c) => c.key === key)?.el ?? null;
}

const focusEl = (el: HTMLElement) => { fireEvent.focus(el); el.focus(); fireEvent.focusIn(el); };
const blurEl = (el: HTMLElement) => { fireEvent.blur(el); el.blur(); fireEvent.focusOut(el); };
const key = (el: Element, k: string, init: KeyboardEventInit = {}) => { fireEvent.keyDown(el, { key: k, ...init }); fireEvent.keyUp(el, { key: k, ...init }); };

const LOOKS: Array<{ name: string; kinds: Kind[] | 'all'; skipIn?: string; run: (el: HTMLElement) => void }> = [
  { name: 'focus, blur', kinds: 'all', run: (el) => { focusEl(el); blurEl(el); } },
  { name: 'focus, Escape, blur', kinds: 'all', run: (el) => { focusEl(el); key(el, 'Escape'); blurEl(el); } },
  // Enter in a dialog's field is the dialog's own OK (a choice), so not there.
  { name: 'focus, Enter, blur', kinds: ['text', 'number', 'search'], skipIn: '[role="dialog"], [role="alertdialog"]', run: (el) => { focusEl(el); key(el, 'Enter'); blurEl(el); } },
];

/** Close whatever is open without choosing anything. */
async function closeEverything() {
  for (let i = 0; i < 3; i++) {
    const at = (document.activeElement as HTMLElement | null) ?? document.body;
    await act(async () => { key(at, 'Escape'); fireEvent.keyDown(window, { key: 'Escape' }); });
    if (document.activeElement && document.activeElement !== document.body) await act(async () => { blurEl(document.activeElement as HTMLElement); });
  }
  await flush();
}

// ── The sweep of one scenario ─────────────────────────────────────────────
type Report = { caught: string[]; classified: string[]; typed: string[] };

async function sweepScenario(sc: Scenario, report: Report) {
  const ctx = sc.name;
  await mount(sc);
  const swept = new Set<string>();

  /** A control that cannot be found again is a failure, never a skip. */
  const lost = (c: Control, path: string[], probe: string) => {
    report.caught.push(`${ctx} · ${[...path, c.label].join(' › ')} · ${probe}: the control could not be found again (key ${c.key})`);
  };

  /** Every looking probe on one control, at `path` (the openers to get there). */
  const lookAt = async (c: Control, path: string[]) => {
    for (const look of LOOKS) {
      if (look.kinds !== 'all' && !(c.kind && look.kinds.includes(c.kind))) continue;
      await reopen(path);
      const el = find(c.key);
      if (!el) { lost(c, path, look.name); continue; }
      if (isDisabled(el)) continue;
      if (look.skipIn && el.closest(look.skipIn)) continue;
      const before = baseline();
      await act(async () => { look.run(el); });
      await flush();
      const p = problems(before);
      if (p.length) report.caught.push(`${ctx} · ${[...path, c.label].join(' › ')} · ${look.name}: ${p.join('; ')}`);
    }
  };

  /** Re-create the state where `path`'s openers are open, from a clean design. */
  let reopens = 0;
  const reopen = async (path: string[]) => {
    // A probe that reached the (mocked, never-answering) server leaves the
    // editor waiting on it — a copy in flight disables "Save as copy" — so
    // the next probe starts from a fresh mount.
    if (serverWrites.length) await mount(sc);
    if (process.env.SWEEP_DEBUG && ++reopens % 100 === 0) process.stdout.write(`  ${ctx}: ${reopens} reopens, heap ${Math.round(process.memoryUsage().heapUsed / 1e6)}MB, path=${path.join('>')}\n`);
    await closeEverything();
    await resetDesign();
    // A surface that Escape does not close (an inline editor without focus)
    // is closed by mounting the editor again.
    if (keysNow() !== current!.keys) {
      if (process.env.SWEEP_DEBUG) {
        const now = keysNow().split('\n'); const was = current!.keys.split('\n');
        process.stdout.write(`REMOUNT ${ctx} path=${path.join('>')} +${now.filter((k) => !was.includes(k)).join(',')} -${was.filter((k) => !now.includes(k)).join(',')}\n`);
      }
      await mount(sc);
    }
    for (const opener of path) {
      if (opener === 'canvas right-click') { await openContextMenu(); continue; }
      const el = find(opener);
      if (!el) throw new Error(`${ctx}: could not re-open ${opener}`);
      await act(async () => { fireEvent.click(el); });
      await flush(10);
    }
    serverWrites.length = 0;
  };

  const openContextMenu = async () => {
    const target = document.querySelector<HTMLElement>(`[data-template-canvas] [data-zone-id="${sc.select?.[0] ?? 't'}"]`)
      ?? document.querySelector<HTMLElement>('[data-template-canvas]');
    if (!target) throw new Error(`${ctx}: no canvas to right-click`);
    await act(async () => { fireEvent.contextMenu(target, { clientX: 200, clientY: 200 }); });
    await flush(10);
  };

  /** Typed values are written once, as one Undo step, and saved mid-typing. */
  const typeInto = async (c: Control, path: string[]) => {
    if (FEEDS_A_BUTTON[c.label]) { feedsSeen.add(c.label); report.typed.push(`${ctx} · ${c.label}: prepares a button (${FEEDS_A_BUTTON[c.label]})`); return; }
    const pick = (el: HTMLElement) => {
      if (c.kind === 'number') {
        const min = Number((el as HTMLInputElement).min || -Infinity);
        const max = Number((el as HTMLInputElement).max || Infinity);
        let v = 173;
        if (v > max || v < min) v = Math.round(((Number.isFinite(min) ? min : 0) + (Number.isFinite(max) ? max : 0)) / 2) || 1;
        return String(v);
      }
      return (el as HTMLInputElement).type === 'url' ? 'https://typed.example/abc' : 'Typed words';
    };
    // A field that refuses free words (a colour code, a date, a link) is
    // given a value of its own kind; it must accept one of them.
    const FALLBACKS = ['https://typed.example/abc', '#3a7bd5', '2027-03-04'];
    const typeChars = async (el: HTMLElement, value: string) => {
      for (let i = 1; i <= value.length; i++) {
        await act(async () => {
          key(el, value[i - 1]);
          if (el.isContentEditable) { el.textContent = value.slice(0, i); fireEvent.input(el); } else fireEvent.change(el, { target: { value: value.slice(0, i) } });
        });
      }
    };
    // 1. Typed then left: written, one Undo step, Undo takes it back.
    await reopen(path);
    let el = find(c.key);
    if (!el) { lost(c, path, 'typing'); return; }
    if (isDisabled(el)) return;
    const first = pick(el);
    const candidates = c.kind === 'number' ? [first] : [first, ...FALLBACKS.filter((v) => v !== first)];
    let value = candidates[0];
    let before = baseline();
    let how = 'on leaving';
    attempts: for (const v of candidates) {
      for (const leave of ['on leaving', 'on Enter'] as const) {
        await reopen(path);
        el = find(c.key);
        if (!el) { lost(c, path, `typing (${leave})`); return; }
        value = v;
        how = leave;
        before = baseline();
        await act(async () => { focusEl(el!); });
        await typeChars(el, value);
        // Some fields commit on Enter (a rename that a Save button also takes).
        await act(async () => { if (leave === 'on Enter') key(el!, 'Enter'); else blurEl(el!); });
        await flush(10);
        if (wrote(before)) break attempts;
      }
    }
    const st = useBuilderStore.getState();
    const inStore = dataOf() !== before.data;
    const inServer = serverWrites.some((w) => JSON.stringify(w.args).includes(value));
    if (!inStore && !inServer && wrote(before)) {
      report.caught.push(`${ctx} · ${[...path, c.label].join(' › ')} · typed "${value}" ${how}: a write that does not carry the typed value (${serverWrites.map((w) => w.hook).join(', ')})`);
      return;
    }
    const where = `${ctx} · ${[...path, c.label].join(' › ')}`;
    if (!inStore && !inServer) {
      report.caught.push(`${where} · typed ${candidates.map((v) => `"${v}"`).join(' / ')}: never written (neither on leaving nor on Enter)`);
      return;
    }
    if (inStore) {
      if (st.past.length - before.past !== 1) report.caught.push(`${where} · typed "${value}" ${how}: ${st.past.length - before.past} Undo steps, expected 1`);
      await act(async () => { useBuilderStore.getState().undo(); });
      if (dataOf() !== before.data) report.caught.push(`${where} · typed "${value}" ${how}: one Undo did not bring the design back`);
    }
    report.typed.push(`${where}: written ${how}${inStore ? ` (${st.past.length - before.past} Undo step(s))` : ' (to the server)'}`);
    if (!inStore) return; // a page name is not part of the design a Save carries
    // 2. A save started while still typing carries the typed value. (A
    // starter's copy request is mocked never to answer, and the editor makes
    // one copy at a time, so that save starts from a fresh mount.)
    if (sc.template.isSystem) await mount(sc);
    await reopen(path);
    el = find(c.key);
    if (!el) { lost(c, path, "Ctrl+S while typing"); return; }
    await act(async () => { focusEl(el!); });
    await typeChars(el, value);
    await act(async () => { fireEvent.keyDown(el!, { key: 's', ctrlKey: true }); });
    await flush(20);
    // A starter template's Ctrl+S asks for the copy's name first: accept it.
    const nameField = sc.template.isSystem ? document.querySelector<HTMLElement>('[role="dialog"] input, [role="alertdialog"] input') : null;
    if (nameField) { await act(async () => { key(nameField, 'Enter'); }); await flush(20); }
    // A starter template's Ctrl+S is "Save to my templates" (a new copy).
    const sent = sc.template.isSystem ? serverWrites.filter((w) => w.hook === 'useCreateTemplate').map((w) => w.args[0]) : saves;
    if (sent.length !== 1) report.caught.push(`${where} · Ctrl+S while typing "${value}": ${sent.length} saves, expected 1`);
    else if (!JSON.stringify(sent[0]).includes(value)) report.caught.push(`${where} · Ctrl+S while typing "${value}": the save did not carry the typed value`);
    await act(async () => { blurEl(el!); });
  };

  /** One click on a button, classified by what it did. */
  const clickProbe = async (c: Control, path: string[], depth: number) => {
    await reopen(path);
    const el = find(c.key);
    if (!el) { lost(c, path, 'click'); return; }
    if (isDisabled(el)) return;
    const keysBefore = new Set(discover().map((x) => x.key));
    const before = baseline();
    await act(async () => { fireEvent.click(el); });
    await flush(30);
    const where = `${ctx} · ${[...path, c.label].join(' › ')}`;
    if (wrote(before)) { report.classified.push(`${where}: action`); return; }
    const p = problems(before);
    if (p.length) { report.caught.push(`${where} · click (no change chosen): ${p.join('; ')}`); return; }
    const revealed = discover().filter((x) => !keysBefore.has(x.key));
    if (!revealed.length || c.kind === 'tab') { report.classified.push(`${where}: view`); return; }
    report.classified.push(`${where}: opens a surface (${revealed.length} controls)`);
    // Closing it without choosing: Escape, the same button again, a press outside.
    const closes: Array<[string, () => Promise<void>]> = [
      ['Escape', async () => { const at = (document.activeElement as HTMLElement) ?? document.body; await act(async () => { key(at, 'Escape'); }); }],
      ['the same button again', async () => { const again = find(c.key); if (again) await act(async () => { fireEvent.click(again); }); }],
      ['a press outside', async () => { await act(async () => { fireEvent.pointerDown(document.body); fireEvent.mouseDown(document.body); fireEvent.click(document.body); }); }],
    ];
    for (const [name, close] of closes) {
      await reopen([...path, c.key]);
      const b = baseline();
      await close();
      await flush(10);
      const q = problems(b);
      if (q.length) report.caught.push(`${where} · opened, then closed by ${name}: ${q.join('; ')}`);
    }
    if (depth >= 2) return;
    // A catalog (each "See all" of the Widgets panel lists dozens to hundreds
    // of tiles, every one an "add" — a choice): opening and closing it is
    // checked above; every control in it is focused and left in one walk,
    // and the walk must write nothing. Its filters and search also sit at
    // the panel's top level, where they are swept one by one.
    if (revealed.length > MAX_SURFACE) {
      await reopen([...path, c.key]);
      const b = baseline();
      let n = 0;
      for (const r of revealed) {
        const el = find(r.key);
        if (!el || isDisabled(el)) continue;
        n++;
        await act(async () => { focusEl(el); key(el, 'Tab'); blurEl(el); });
      }
      await flush();
      const q = problems(b);
      if (q.length) report.caught.push(`${where} · focus walk over the ${n} controls it opened: ${q.join('; ')}`);
      report.classified.push(`${where}: a catalog of ${revealed.length} controls (one focus walk)`);
      return;
    }
    for (const r of revealed) await sweepControl(r, [...path, c.key], depth + 1);
  };

  const sweepControl = async (c: Control, path: string[], depth: number) => {
    const id = `${path.join('>')}>${c.key}`;
    if (swept.has(id)) return;
    swept.add(id);
    if (!path.length && !c.inBar) {
      const shared = `${sc.template.isSystem ? 'starter' : 'own'}|${id}`;
      if (sweptShared.has(shared)) return;
      sweptShared.add(shared);
    }
    if (!c.kind) { report.caught.push(`${ctx} · ${[...path, c.label].join(' › ')}: a control the sweep cannot classify (role "${c.el.getAttribute('role')}")`); return; }
    await lookAt(c, path);
    if (c.kind === 'text' || c.kind === 'number') await typeInto(c, path);
    const inCatalog = sc.catalog && c.inPanel;
    if (inCatalog && c.kind === 'button') { report.classified.push(`${ctx} · ${[...path, c.label].join(' › ')}: catalog tile (not clicked)`); return; }
    if (c.kind === 'button' || c.kind === 'tab') await clickProbe(c, path, depth);
  };

  // Tab walk across every control, in order, from a clean design.
  await reopen([]);
  {
    const before = baseline();
    const order = discover().filter((c) => !isDisabled(c.el) && c.el.getAttribute('tabindex') !== '-1');
    for (const c of order) {
      const el = find(c.key);
      if (!el) continue;
      await act(async () => { focusEl(el); key(el, 'Tab'); blurEl(el); });
    }
    await flush();
    const p = problems(before);
    if (p.length) report.caught.push(`${ctx} · Tab across all ${order.length} controls: ${p.join('; ')}`);
  }

  if (sc.contextMenu) {
    await reopen([]);
    const keysBefore = new Set(discover().map((x) => x.key));
    const before = baseline();
    await openContextMenu();
    const p = problems(before);
    if (p.length) report.caught.push(`${ctx} · opening the canvas right-click menu: ${p.join('; ')}`);
    const revealed = discover().filter((x) => !keysBefore.has(x.key));
    if (!revealed.length) report.caught.push(`${ctx} · the canvas right-click menu did not open`);
    await reopen(['canvas right-click']);
    const b = baseline();
    await act(async () => { key((document.activeElement as HTMLElement) ?? document.body, 'Escape'); fireEvent.keyDown(window, { key: 'Escape' }); });
    await flush();
    const q = problems(b);
    if (q.length) report.caught.push(`${ctx} · canvas right-click menu closed by Escape: ${q.join('; ')}`);
    for (const r of revealed) await sweepControl(r, ['canvas right-click'], 1);
  }

  await reopen([]);
  const top = discover();
  for (const c of top) await sweepControl(c, [], 0);
}

describe('Editor controls outside Properties: looking is not editing', () => {
  jest.setTimeout(1_800_000);
  const report: Report = { caught: [], classified: [], typed: [] };
  afterAll(() => {
    if (current) { current.unmount(); current.qc.clear(); }
    if (process.env.SWEEP_REPORT) {
      writeFileSync(process.env.SWEEP_REPORT, [
        `CAUGHT ${report.caught.length}`, ...report.caught, '',
        `CLASSIFIED ${report.classified.length}`, ...report.classified, '',
        `TYPED ${report.typed.length}`, ...report.typed,
      ].join('\n'));
    }
  });

  for (const sc of SCENARIOS) {
    it(sc.name, async () => {
      const before = report.caught.length;
      const t0 = Date.now();
      await sweepScenario(sc, report);
      if (process.env.SWEEP_DEBUG) process.stdout.write(`SCENARIO ${sc.name} ${Date.now() - t0}ms heap ${Math.round(process.memoryUsage().heapUsed / 1e6)}MB\n`);
      const caught = report.caught.slice(before);
      expect(caught).toEqual([]);
    });
  }
  // Runs after the scenarios (Jest keeps declaration order).
  it('every field on the "prepares a button" list was met', () => {
    expect(Object.keys(FEEDS_A_BUTTON).filter((k) => !feedsSeen.has(k))).toEqual([]);
  });
});
