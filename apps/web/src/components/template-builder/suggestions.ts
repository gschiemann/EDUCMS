// Deterministic, zero-LLM "proactive suggestion" engine for the template
// builder (flagship Slice 1a, 2026-06-16). It lints the open board against
// the SAME hard constraints we already encode in CI (Taurus-safety, touch
// tap-targets, on-screen geometry) and returns one-tap-fix suggestions that
// apply through the store's updateZone(id, patch, commit:true) path — so the
// fix is a normal, undoable edit. No network, no provider, no cost, and the
// checks are uniquely ours because the rules ARE our device constraints.
//
// v1 is intentionally geometry-only (no widget-config key guessing) so every
// fix is provably correct: off-screen elements, untappable touch targets, and
// hairline elements. Contrast / 8-ft font-size / brand-palette checks are a
// fast-follow once the per-widget config keys are confirmed (see BUILD-LOG).
import type { Zone } from './types';
import { configPageLinks, unreachablePages } from './pages';
import { canvasOverflow, fitIntoCanvas, zoneRotationDeg, type CanvasEdge } from './visual-bounds';
import { minZoneSize } from './resize-math';

export type SuggestionSeverity = 'warn' | 'tip';

export interface Suggestion {
  /** Stable id per (rule, zone) so React keys + dismissal stay consistent. */
  id: string;
  severity: SuggestionSeverity;
  /** The zone this is about (so the panel can select/jump to it). */
  zoneId?: string;
  /** Short chip label. */
  title: string;
  /** One-line plain-English explanation for a non-technical operator. */
  detail: string;
  /** Optional one-tap fix: a zone patch applied via updateZone(zoneId, patch, true). */
  fix?: { label: string; patch: Partial<Zone> };
  /** The page this is about, when it is about a page (the panel opens it). */
  sceneId?: string;
  /**
   * Message keys in the `touchBuild` namespace for the rules added 2026-12-02
   * (en + es + zh). `title` / `detail` above stay filled in English so a
   * caller without a translator still has words.
   */
  i18n?: { title: string; detail: string; values: Record<string, string | number> };
}

export interface SuggestionInput {
  zones: Zone[];
  screenWidth: number;
  screenHeight: number;
  isTouchEnabled: boolean;
  /** The template's pages. Omitted = the page checks do not run. */
  scenes?: ReadonlyArray<{ id: string; name: string; isDefault?: boolean; sortOrder?: number }>;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const round1 = (n: number) => Math.round(n * 10) / 10;
const MIN_TAP_PX = 44; // WCAG / Apple HIG minimum touch target
const TAP_TARGET_PX = 48; // grow targets to a comfortable 48 (a hair over the floor)
const TINY_PCT = 3; // below this in either dimension is almost always a mistake
// Text-bearing widgets. Overlap between two of these is the classic signage
// layout fire (copy rendered on top of copy → unreadable). We only flag
// text-on-text so we never nag about intentional layering — text on a
// background panel, a logo over a photo, a badge in a corner.
const TEXT_WIDGETS = new Set(['TEXT', 'RICH_TEXT', 'ANNOUNCEMENT', 'TICKER', 'QUOTE', 'HEADLINE']);
const OVERLAP_MIN_RATIO = 0.35; // intersection ≥35% of the smaller block = a real collision

/**
 * A zone a visitor reads as a button and that needs a "When tapped" of its
 * own: the Button widget, and the visible tap tiles. Not the QR tile (a
 * phone scans it), and not the Button list (each row links itself).
 */
function isPlainButton(z: Zone): boolean {
  const type = String(z.widgetType || '').toUpperCase();
  // A Button saved with its own `action` (before "When tapped" moved to the
  // zone) still works on the screen: TouchButtonWidget fires it.
  if (type === 'TOUCH_BUTTON') return !(z.defaultConfig as { action?: { type?: unknown } } | null | undefined)?.action?.type;
  if (type !== 'TOUCH_POINT') return false;
  const variant = String((z.defaultConfig as { variant?: unknown } | null | undefined)?.variant || 'hotspot').toLowerCase().replace(/^touch-/, '');
  return variant !== 'qr';
}

/**
 * Button list rows that do nothing on a screen: no page ("Opens page" empty or
 * cleared by a page delete) and no other saved action (TouchMenuWidget fires
 * `row.action ?? goToPage`). `labelOnly` is the operator's "Just a label".
 */
function idleMenuRows(z: Zone): Array<{ index: number; label: string }> {
  if (String(z.widgetType || '').toUpperCase() !== 'TOUCH_MENU') return [];
  const rows = (z.defaultConfig as { buttons?: unknown } | null | undefined)?.buttons;
  if (!Array.isArray(rows)) return [];
  const out: Array<{ index: number; label: string }> = [];
  rows.forEach((row, index) => {
    if (!row || typeof row !== 'object') return;
    const r = row as { label?: unknown; goToPage?: unknown; action?: unknown; labelOnly?: unknown };
    if (r.labelOnly === true) return;
    if (r.action && typeof r.action === 'object' && (r.action as { type?: unknown }).type) return;
    if (typeof r.goToPage === 'string' && r.goToPage.trim()) return;
    const text = typeof r.label === 'string' ? r.label.trim() : '';
    out.push({ index, label: text || String(index + 1) });
  });
  return out;
}

function zoneLabel(z: Zone): string {
  const n = (z.name || '').trim();
  if (n) return n;
  return (z.widgetType || 'Element').replace(/_/g, ' ').toLowerCase();
}

/**
 * OFF-SCREEN on what is on the glass (owner-reported bug, 2026-12-13).
 *
 * A rotated zone is drawn rotated about its centre (builder, Preview and
 * player alike), so its corners can leave the screen while its stored box
 * fits: Review said "no layout issues" about a 45° photo the player clipped
 * by 162 design px. The check measures the rotated footprint at the design's
 * resolution (visual-bounds.ts `canvasOverflow`) — so it works for any
 * design, old or new, however the zone got there — and names the edge(s)
 * and the amount. Unrotated zones are checked exactly as before (any part of
 * the stored box outside 0..100), and keep their old fix.
 *
 * The fix: an unrotated zone is clamped as before; a rotated one is moved the
 * least distance that brings its footprint fully on screen, keeping its size,
 * and only when it is bigger than the screen is it scaled down uniformly
 * (proportions and rotation kept), never below the media / widget minimum.
 * Locked zones keep the diagnosis and lose the fix (computeSuggestions).
 */
function offScreenSuggestion(z: Zone, label: string, design: { width: number; height: number }): Suggestion | null {
  const x = Number(z.x) || 0;
  const y = Number(z.y) || 0;
  const zw = Number(z.width) || 0;
  const zh = Number(z.height) || 0;
  const fitW = clamp(zw, 1, 100);
  const fitH = clamp(zh, 1, 100);
  const storedOff = clamp(x, 0, 100 - fitW) !== x || clamp(y, 0, 100 - fitH) !== y || fitW !== zw || fitH !== zh;
  const geo = { x, y, width: zw, height: zh, defaultConfig: z.defaultConfig };
  const over = canvasOverflow(geo, design);
  const edges = (['left', 'right', 'top', 'bottom'] as CanvasEdge[])
    // A twentieth of a design pixel is float dust, not a clipped corner
    // (unrotated zones are still caught to the hair by `storedOff`).
    .filter((e) => over[e].px > 0.05)
    .sort((a, b) => over[b].px - over[a].px);
  if (!storedOff && edges.length === 0) return null;

  const rotated = zoneRotationDeg(geo) % 180 !== 0;
  let patch: Partial<Zone>;
  if (!rotated) {
    patch = { x: round1(clamp(x, 0, 100 - fitW)), y: round1(clamp(y, 0, 100 - fitH)), width: round1(fitW), height: round1(fitH) };
  } else {
    const f = fitIntoCanvas(geo, design, minZoneSize(z.widgetType));
    // Three decimals, rounded toward the inside, so the fixed zone is not
    // flagged again for a rounding hair.
    const r3 = (n: number) => Math.round(n * 1000) / 1000;
    const width = Math.floor(f.width * 1000) / 1000;
    const height = Math.floor(f.height * 1000) / 1000;
    patch = { x: r3(f.x + (f.width - width) / 2), y: r3(f.y + (f.height - height) / 2), width, height };
  }
  const px = (e: CanvasEdge | undefined) => (e ? Math.max(1, Math.round(over[e].px)) : 0);
  const [edge, edge2] = edges;
  const where = edges.length
    ? edges.map((e) => `${e} edge by ${px(e)} px`).join(', ')
    : 'screen edge';
  return {
    id: `offscreen:${z.id}`,
    severity: 'warn',
    zoneId: z.id,
    title: `Off-screen: ${label}`,
    detail: `This element runs past the ${where}, so part of it won’t show. Pull it fully into frame.`,
    fix: { label: 'Bring into frame', patch },
    i18n: {
      title: 'reviewOffscreenTitle',
      detail: 'reviewOffscreenBody',
      values: { name: label, edge: edge ?? 'none', px: px(edge), edge2: edge2 ?? 'none', px2: px(edge2), locked: z.locked ? 'yes' : 'no' },
    },
  };
}

/**
 * Compute the (possibly multiple) suggestions for the current board.
 * Pure + synchronous — safe to call on every render (cheap; O(zones)).
 */
export function computeSuggestions(input: SuggestionInput): Suggestion[] {
  const { zones, screenWidth, screenHeight, isTouchEnabled, scenes } = input;
  const out: Suggestion[] = [];
  if (!Array.isArray(zones) || zones.length === 0) return out;

  // ── Touch wiring (2026-12-02) ──────────────────────────────────────────
  // Review said "no issues" on a template whose button did nothing and whose
  // page no button could reach. Size and overlap are not the only ways a
  // touch screen fails.
  if (isTouchEnabled && Array.isArray(scenes)) {
    const known = new Set(scenes.map((s) => s.id));
    for (const z of zones) {
      const label = zoneLabel(z);
      const action = z.touchAction as { type?: string; target?: string } | null | undefined;
      if (action?.type === 'goto-scene' && scenes.length > 0 && !known.has(String(action.target || ''))) {
        out.push({
          id: `deadlink:${z.id}`, severity: 'warn', zoneId: z.id,
          title: `Opens a page that is gone: ${label}`,
          detail: 'This button opens a page that was deleted. Pick another page under “When tapped”.',
          i18n: { title: 'reviewDeadLinkTitle', detail: 'reviewDeadLinkBody', values: { name: label } },
        });
        continue;
      }
      // The same dead link kept INSIDE the widget: a Button list row's "Opens
      // page", an older row's action, an older Button's own action. The screen
      // follows those too, onto a page that is not there (2026-12-03).
      const deadInside = scenes.length > 0 ? configPageLinks(z.defaultConfig).filter((l) => !known.has(l.target)) : [];
      for (const link of deadInside) {
        if (link.row < 0) {
          out.push({
            id: `deadlink:${z.id}`, severity: 'warn', zoneId: z.id,
            title: `Opens a page that is gone: ${label}`,
            detail: 'This button opens a page that was deleted. Pick another page under “When tapped”.',
            i18n: { title: 'reviewDeadLinkTitle', detail: 'reviewDeadLinkBody', values: { name: label } },
          });
        } else {
          const row = link.label || String(link.row + 1);
          out.push({
            id: `deadrow:${z.id}:${link.row}`, severity: 'warn', zoneId: z.id,
            title: `Opens a page that is gone: ${label} › ${row}`,
            detail: 'This row opens a page that was deleted. Pick another page for it under “Opens page”.',
            i18n: { title: 'reviewDeadRowTitle', detail: 'reviewDeadRowBody', values: { name: label, row } },
          });
        }
      }
      // A Button list row that opens nothing (owner-reported bug, 2026-12-12):
      // the screen draws it as a button and a tap does nothing. A row with a
      // page, or with any other saved action, works; a row the operator
      // marked "Just a label" is meant to do nothing.
      for (const row of idleMenuRows(z)) {
        out.push({
          id: `norow:${z.id}:${row.index}`, severity: 'warn', zoneId: z.id,
          ...(z.sceneId ? { sceneId: z.sceneId } : {}),
          title: `Row does nothing: ${label} › ${row.label}`,
          detail: 'Tapping this row does nothing. Pick a page for it under “Opens page”, or mark it “Just a label”.',
          i18n: { title: 'reviewNoRowTitle', detail: 'reviewNoRowBody', values: { name: label, row: row.label } },
        });
      }
      if (deadInside.length > 0) continue;
      if (!action?.type && isPlainButton(z)) {
        out.push({
          id: `noaction:${z.id}`, severity: 'warn', zoneId: z.id,
          title: `Button does nothing: ${label}`,
          detail: 'Tapping this does nothing yet. Choose what it opens under “When tapped”.',
          i18n: { title: 'reviewNoActionTitle', detail: 'reviewNoActionBody', values: { name: label } },
        });
      }
    }
    for (const page of unreachablePages(scenes, zones)) {
      out.push({
        id: `unreachable:${page.id}`, severity: 'tip', sceneId: page.id,
        title: `Visitors can’t reach: ${page.name}`,
        detail: 'No button on the start page, or on a page it leads to, opens this page. Link it from a page visitors can reach.',
        i18n: { title: 'reviewUnreachableTitle', detail: 'reviewUnreachableBody', values: { name: page.name } },
      });
    }
  }

  const w = screenWidth > 0 ? screenWidth : 1920;
  const h = screenHeight > 0 ? screenHeight : 1080;

  for (const z of zones) {
    // Codex T02 (2026-09-13): a locked zone is still DIAGNOSED — a locked
    // off-screen widget is exactly the kind of thing Review exists to catch —
    // but never auto-fixed: geometry patches are ignored on locked zones
    // (M0-7), so a "fix" would silently do nothing. The fix is stripped below.
    const x = Number(z.x) || 0;
    const y = Number(z.y) || 0;
    const zw = Number(z.width) || 0;
    const zh = Number(z.height) || 0;
    const label = zoneLabel(z);

    // ── 1. OFF-SCREEN — runs past a canvas edge (top text-overlap fire) ──
    const off = offScreenSuggestion(z, label, { width: w, height: h });
    if (off) {
      out.push(off);
      continue; // don't double-flag an off-screen zone for size
    }

    // ── 2. UNTAPPABLE — interactive touch target below ~44px ──
    const isInteractive = !!z.touchAction && (z.touchAction as { type?: string }).type !== undefined;
    if (isTouchEnabled && isInteractive) {
      const pxW = Math.round((zw / 100) * w);
      const pxH = Math.round((zh / 100) * h);
      if (pxW < MIN_TAP_PX || pxH < MIN_TAP_PX) {
        const needW = Math.max(zw, (TAP_TARGET_PX / w) * 100);
        const needH = Math.max(zh, (TAP_TARGET_PX / h) * 100);
        const newW = clamp(needW, 1, 100);
        const newH = clamp(needH, 1, 100);
        out.push({
          id: `taptarget:${z.id}`,
          severity: 'warn',
          zoneId: z.id,
          title: `Hard to tap: ${label}`,
          detail: `This is a tappable element but it’s only ${pxW}×${pxH}px on this screen — below the ~44px finger-friendly minimum.`,
          i18n: { title: 'reviewHardTapTitle', detail: 'reviewHardTapBody', values: { name: label, w: pxW, h: pxH } },
          fix: {
            label: 'Make it tappable',
            patch: {
              width: round1(newW),
              height: round1(newH),
              x: round1(clamp(x, 0, 100 - newW)),
              y: round1(clamp(y, 0, 100 - newH)),
            },
          },
        });
        continue;
      }
    }

    // ── 3. HAIRLINE — almost certainly an accidental nudge ──
    if (zw < TINY_PCT || zh < TINY_PCT) {
      const newW = Math.max(zw, 8);
      const newH = Math.max(zh, 6);
      out.push({
        id: `tiny:${z.id}`,
        severity: 'tip',
        zoneId: z.id,
        title: `Very small: ${label}`,
        detail: 'This element is tiny — likely shrunk by accident. Tap to review it, or resize to a sensible size.',
        i18n: { title: 'reviewTinyTitle', detail: 'reviewTinyBody', values: { name: label } },
        fix: {
          label: 'Resize',
          patch: {
            width: round1(clamp(newW, 1, 100)),
            height: round1(clamp(newH, 1, 100)),
            x: round1(clamp(x, 0, 100 - clamp(newW, 1, 100))),
            y: round1(clamp(y, 0, 100 - clamp(newH, 1, 100))),
          },
        },
      });
    }
  }

  // ── 4. OVERLAPPING TEXT — two text blocks sitting on top of each other.
  //    The #1 non-touch layout fire (and a touch one too): unreadable copy.
  //    Text-on-text only, ≥35% of the smaller block, so intentional layering
  //    (text on a background, logo on a photo) is never flagged. Informational
  //    — selecting jumps to the top block so the operator can nudge it. ──
  // Codex T02 (2026-09-13): two scenes are never on screen together, so text in
  // scene A cannot overlap text in scene B. Evaluate each scene with the SHARED
  // zones (no sceneId) that play under it; a board without scenes is one group.
  // Shared-vs-shared pairs repeat per scene, so findings are deduplicated by id.
  const allText = zones.filter((z) => TEXT_WIDGETS.has(String(z.widgetType || '').toUpperCase()));
  const sceneIds = Array.from(new Set(allText.map((z) => z.sceneId).filter((id): id is string => !!id)));
  const shared = allText.filter((z) => !z.sceneId);
  const groups = sceneIds.length === 0 ? [allText] : sceneIds.map((sid) => shared.concat(allText.filter((z) => z.sceneId === sid)));
  const seenOverlap = new Set<string>();
  for (const textZones of groups) for (let i = 0; i < textZones.length; i++) {
    for (let j = i + 1; j < textZones.length; j++) {
      const a = textZones[i];
      const b = textZones[j];
      const pairId = `overlap:${[a.id, b.id].sort().join('~')}`;
      if (seenOverlap.has(pairId)) continue;
      const ax = Number(a.x) || 0, ay = Number(a.y) || 0, aw = Number(a.width) || 0, ah = Number(a.height) || 0;
      const bx = Number(b.x) || 0, by = Number(b.y) || 0, bw = Number(b.width) || 0, bh = Number(b.height) || 0;
      const ix = Math.max(0, Math.min(ax + aw, bx + bw) - Math.max(ax, bx));
      const iy = Math.max(0, Math.min(ay + ah, by + bh) - Math.max(ay, by));
      const interArea = ix * iy;
      if (interArea <= 0) continue;
      const minArea = Math.min(aw * ah, bw * bh);
      if (minArea > 0 && interArea / minArea >= OVERLAP_MIN_RATIO) {
        const top = (Number(a.zIndex) || 0) >= (Number(b.zIndex) || 0) ? a : b;
        const other = top === a ? b : a;
        seenOverlap.add(pairId);
        out.push({
          id: pairId,
          severity: 'warn',
          zoneId: top.id,
          title: `Overlapping text: ${zoneLabel(top)}`,
          detail: `“${zoneLabel(top)}” and “${zoneLabel(other)}” sit on top of each other — the text will be hard to read. Move one apart.`,
          i18n: { title: 'reviewOverlapTitle', detail: 'reviewOverlapBody', values: { name: zoneLabel(top), other: zoneLabel(other) } },
        });
      }
    }
  }

  // Locked zones: keep the diagnosis, drop the one-tap fix, say why.
  const lockedIds = new Set(zones.filter((z) => z.locked).map((z) => z.id));
  for (const sug of out) {
    if (sug.zoneId && lockedIds.has(sug.zoneId) && sug.fix) {
      delete sug.fix;
      sug.detail += ' This element is locked — unlock it to move or resize it.';
    }
  }

  // warnings before tips
  out.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'warn' ? -1 : 1));
  return out;
}
