/**
 * Owner-reported bug (2026-12-13): clicking into a canvas dimension and
 * pressing Tab — without typing — resized a 15360×1080 design to 10000×1080
 * (and 1920×128 to 1920×200), marked it changed, and Save wrote the new size.
 *
 * Rule: a field that was focused and left WITHOUT a change of value never
 * writes — no store update, no dirty flag, no undo entry — whether it is left
 * by blur (Tab), Enter or Escape, and even when the stored value is outside
 * the range the field would accept from typing.
 *
 * This is a class, not one field, so the sweep mounts the REAL Properties
 * panel for the design and for one variant of EVERY registered widget type,
 * DISCOVERS every text-like and numeric input it renders (by query — no hand
 * list), and leaves each one three ways. Anything a field writes is a failure
 * listed by context + label, so a new field that commits on blur is caught the
 * day it lands.
 */
import { writeFileSync } from 'fs';
import { render, fireEvent, act, cleanup } from '@testing-library/react';
import '@/components/widgets/variants-register';
import { listVariants, listVariantTypes } from '@/components/widgets/variants';
import { PropertiesPanel } from '../PropertiesPanel';
import { useBuilderStore } from '../useBuilderStore';
import type { Zone } from '../types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual('@/lib/api-client'),
  apiFetch: jest.fn(() => new Promise(() => undefined)),
}));

beforeAll(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.ResizeObserver = g.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  g.IntersectionObserver = g.IntersectionObserver || class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
  if (!window.matchMedia) {
    (window as unknown as { matchMedia: unknown }).matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
  }
  // Keep the console readable: dozens of widget editors log on mount in jsdom.
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

type Meta = ReturnType<typeof useBuilderStore.getState>['meta'];
const baseMeta = (over: Partial<Meta> = {}): Meta => ({
  name: 'Sweep', description: 'desc', screenWidth: 1920, screenHeight: 1080,
  bgColor: '#123456', bgGradient: '', bgImage: '', ...over,
} as Meta);

function initDesign(meta: Meta, zones: Zone[], selected: string[]) {
  useBuilderStore.getState().init({
    id: 'sweep-t', isSystem: false, zones, meta,
    isTouchEnabled: false, idleResetMs: 60000, scenes: [],
  });
  useBuilderStore.setState({ selectedIds: selected });
}

const dataOf = () => {
  const s = useBuilderStore.getState();
  return JSON.parse(JSON.stringify({ zones: s.zones, meta: s.meta, isTouchEnabled: s.isTouchEnabled, idleResetMs: s.idleResetMs, scenes: s.scenes }));
};

const SKIP_TYPES = new Set(['checkbox', 'radio', 'file', 'color', 'range', 'hidden', 'button', 'submit', 'reset', 'image']);
function fields(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>('input, textarea')).filter((el) => {
    if (el instanceof HTMLInputElement && SKIP_TYPES.has((el.type || 'text').toLowerCase())) return false;
    return !(el as HTMLInputElement).disabled && !(el as HTMLInputElement).readOnly;
  });
}
function describeField(el: HTMLElement): string {
  const id = el.getAttribute('id');
  const label = (id && el.ownerDocument.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent?.trim())
    || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('name') || '(unlabelled)';
  return `${el.tagName.toLowerCase()}[${(el as HTMLInputElement).type || 'textarea'}] "${label}"`;
}

const probed: string[] = [];
afterAll(() => { if (process.env.SWEEP_REPORT) writeFileSync(process.env.SWEEP_REPORT, probed.join('\n')); });
const flush = async () => { await act(async () => { await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); }); };

const LEAVES: Array<{ name: string; run: (el: HTMLElement) => void }> = [
  { name: 'blur (Tab)', run: (el) => { fireEvent.focus(el); el.focus(); fireEvent.keyDown(el, { key: 'Tab' }); fireEvent.blur(el); el.blur(); } },
  { name: 'Enter', run: (el) => { fireEvent.focus(el); el.focus(); fireEvent.keyDown(el, { key: 'Enter' }); fireEvent.blur(el); el.blur(); } },
  { name: 'Escape', run: (el) => { fireEvent.focus(el); el.focus(); fireEvent.keyDown(el, { key: 'Escape' }); fireEvent.blur(el); el.blur(); } },
];

/**
 * Open every collapsed section (and disclosure) so the fields inside it are
 * swept too — "Position & size (advanced)" is collapsed by default. Opening a
 * section must not write either; that is checked by the caller.
 */
async function expandAll(container: HTMLElement) {
  for (let round = 0; round < 6; round++) {
    const closed = Array.from(container.querySelectorAll<HTMLButtonElement>('button[aria-expanded="false"]')).filter((b) => !b.disabled);
    if (!closed.length) return;
    for (const b of closed) { await act(async () => { fireEvent.click(b); }); }
    await flush();
  }
}

async function sweep(context: string, setup: () => void, opts: { unit?: 'px' } = {}): Promise<string[]> {
  const caught: string[] = [];
  setup();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let mounted: ReturnType<typeof render>;
  try {
    mounted = render(<QueryClientProvider client={qc}><PropertiesPanel /></QueryClientProvider>);
  } catch (err) {
    return [`${context} · COULD NOT MOUNT: ${(err as Error).message.split('\n')[0]}`];
  }
  const { container, unmount } = mounted;
  await flush();
  await expandAll(container);
  if (opts.unit === 'px') {
    const px = Array.from(container.querySelectorAll<HTMLElement>('[role="tab"]')).find((t) => t.textContent?.trim() === 'px');
    if (px) await act(async () => { fireEvent.click(px); });
    await flush();
  }
  {
    const st = useBuilderStore.getState();
    if (st.isDirty || st.past.length) return [`${context} · opening the panel's sections wrote to the design`];
  }
  const count = fields(container).length;
  probed.push(`${context}: ${count} (${fields(container).map(describeField).join(' | ')})`);
  for (let i = 0; i < count; i++) {
    for (const leave of LEAVES) {
      // Every probe starts from the freshly-loaded design: clean, no history.
      setup();
      await flush();
      const el = fields(container)[i];
      if (!el) break;
      const label = describeField(el);
      const before = dataOf();
      await act(async () => { leave.run(el); });
      await flush();
      const st = useBuilderStore.getState();
      const after = dataOf();
      const problems: string[] = [];
      if (JSON.stringify(after) !== JSON.stringify(before)) {
        const changed = Object.keys(after.meta).filter((k) => JSON.stringify(after.meta[k]) !== JSON.stringify(before.meta[k]));
        problems.push(`store changed${changed.length ? ` (meta: ${changed.map((k) => `${k} ${JSON.stringify(before.meta[k])}→${JSON.stringify(after.meta[k])}`).join(', ')})` : ' (zones)'}`);
      }
      if (st.isDirty) problems.push('marked dirty');
      if (st.past.length !== 0) problems.push(`undo history 0→${st.past.length}`);
      if (st.future.length !== 0) problems.push(`redo history 0→${st.future.length}`);
      if (st.activeTransaction) problems.push('left a transaction open');
      if (problems.length) caught.push(`${context} · ${label} · ${leave.name}: ${problems.join('; ')}`);
    }
  }
  unmount();
  return caught;
}

function oneVariantPerType() {
  const all = listVariants({ includeHidden: true });
  const types = new Set<string>([...listVariantTypes().map(String), 'EXTERNAL_HTML', 'EMPTY', 'TEXT', 'IMAGE', 'VIDEO']);
  return Array.from(types).sort().map((type) => {
    const v = all.find((x) => String(x.widgetType) === type);
    return { type, config: (v?.defaultConfig ?? {}) as Record<string, unknown>, variant: v?.id };
  });
}

describe('Properties panel: focusing and leaving a field never writes', () => {
  jest.setTimeout(600_000);

  it('the design (canvas size inside the range)', async () => {
    const caught = await sweep('design 1920×1080', () => initDesign(baseMeta(), [], []));
    expect(caught).toEqual([]);
  });

  it('the design 15360×1080 keeps its size (owner-reported example)', async () => {
    const caught = await sweep('design 15360×1080', () => initDesign(baseMeta({ screenWidth: 15360, screenHeight: 1080 }), [], []));
    expect(caught).toEqual([]);
  });

  it('the design 1920×128 keeps its size (owner-reported example)', async () => {
    const caught = await sweep('design 1920×128', () => initDesign(baseMeta({ screenWidth: 1920, screenHeight: 128 }), [], []));
    expect(caught).toEqual([]);
  });

  it('a stored size outside every range (20000×50) is kept until the operator types a new one', async () => {
    const caught = await sweep('design 20000×50', () => initDesign(baseMeta({ screenWidth: 20000, screenHeight: 50 }), [], []));
    expect(caught).toEqual([]);
  });

  it('every widget type with its zone selected', async () => {
    const caught: string[] = [];
    for (const { type, config, variant } of oneVariantPerType()) {
      const zone = {
        id: `z-${type}`, name: type, widgetType: type, x: 10.333, y: 10.555, width: 40.125, height: 20.777,
        zIndex: 1, sortOrder: 0, defaultConfig: { ...config, ...(variant ? { variant } : {}) },
      } as unknown as Zone;
      caught.push(...await sweep(`${type}${variant ? ` (${variant})` : ''}`, () => initDesign(baseMeta(), [zone], [zone.id])));
      cleanup();
    }
    // Position & size in px mode (derived values, converted back to % on commit).
    const text = { id: 'z-px', name: 'px', widgetType: 'TEXT', x: 10.333, y: 10.555, width: 40.125, height: 20.777, zIndex: 1, sortOrder: 0, defaultConfig: { content: 'Hi' } } as unknown as Zone;
    caught.push(...await sweep('TEXT, Position & size in px', () => initDesign(baseMeta({ screenWidth: 1366, screenHeight: 768 }), [text], [text.id]), { unit: 'px' }));
    if (caught.length) process.stdout.write(`\nSWEEP CAUGHT ${caught.length}:\n${caught.join('\n')}\n`);
    expect(caught).toEqual([]);
  });
});
