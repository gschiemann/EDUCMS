/**
 * Text that does not fit its box (owner-reported bug, 2026-12-12).
 *
 * A text box whose text needs more room than the box has saved with no
 * warning, and the screen drew it clipped: with the widget's vertical
 * centring, the first and last lines were wholly outside the box. Review now
 * reports it, measured from the real layout (text-fit-measure.tsx, loaded
 * only while the Review tab is open). This module is the pure half: which
 * widgets are checked, what the corrections write, how a locked or dismissed
 * widget is treated.
 *
 * Checked: TEXT and RICH_TEXT (both drawn by TextWidget, its themed styles
 * included) — the widgets that draw operator text in a box that clips it.
 * Not checked: the engine text (`sizeMode: 'absolute'`, which scales itself to
 * fit), tickers (they scroll on purpose) and the other text-bearing widgets;
 * see the handoff for the list.
 */
import type { Zone } from './types';

/** The widget types whose text is checked. */
export const TEXT_FIT_WIDGETS: ReadonlySet<string> = new Set(['TEXT', 'RICH_TEXT']);

/**
 * Widget config key: the operator chose to keep this widget's cut-off text
 * ("Keep it cut off" in Review). Saved with the widget like any other config.
 */
export const TEXT_FIT_KEEP_KEY = '_keepCutOffText';

type Cfg = Record<string, unknown>;
const cfgOf = (z: Pick<Zone, 'defaultConfig'>): Cfg =>
  (z.defaultConfig && typeof z.defaultConfig === 'object' ? z.defaultConfig : {}) as Cfg;

export function isTextFitDismissed(cfg: unknown): boolean {
  return !!cfg && typeof cfg === 'object' && (cfg as Cfg)[TEXT_FIT_KEEP_KEY] === true;
}

/** Is this widget's text checked? */
export function isTextFitCandidate(z: Pick<Zone, 'widgetType' | 'defaultConfig'>): boolean {
  if (!TEXT_FIT_WIDGETS.has(String(z.widgetType || '').toUpperCase())) return false;
  const cfg = cfgOf(z);
  if (cfg.sizeMode === 'absolute') return false; // the engine text fits itself
  return !isTextFitDismissed(cfg);
}

/**
 * Which key sets the size the screen draws this text at: a size set on the
 * text field itself (`_styles.content.fontSize`) wins over the widget's own
 * (text-style-contract: per-field rules are more specific).
 */
export function effectiveFontSizeKey(cfg: Cfg): 'fontSize' | '_styles.content.fontSize' {
  const styles = cfg._styles as Record<string, Cfg> | undefined;
  const own = styles && typeof styles === 'object' ? styles.content : undefined;
  return own && typeof own === 'object' && typeof own.fontSize === 'number' ? '_styles.content.fontSize' : 'fontSize';
}

/** The config with the text drawn at `px`. */
export function withFontSize(cfg: Cfg, px: number): Cfg {
  if (effectiveFontSizeKey(cfg) === 'fontSize') return { ...cfg, fontSize: px };
  const styles = cfg._styles as Record<string, Cfg>;
  return { ...cfg, _styles: { ...styles, content: { ...styles.content, fontSize: px } } };
}

/** The config with the cut-off text kept on purpose. */
export function keepCutOffPatch(cfg: unknown): Cfg {
  return { ...((cfg && typeof cfg === 'object' ? cfg : {}) as Cfg), [TEXT_FIT_KEEP_KEY]: true };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * The box grown to `need` (percent of the screen), kept inside the screen: it
 * grows right and down from where it is, and moves left / up only as far as
 * it must. Null when the box would have to be larger than the screen.
 */
export function boxFitPatch(
  z: Pick<Zone, 'x' | 'y' | 'width' | 'height'>,
  need: { width: number; height: number } | null,
): { x: number; y: number; width: number; height: number } | null {
  if (!need) return null;
  const width = Math.max(Number(z.width) || 0, need.width);
  const height = Math.max(Number(z.height) || 0, need.height);
  if (width > 100 + 1e-6 || height > 100 + 1e-6) return null;
  const x = Math.min(Number(z.x) || 0, 100 - width);
  const y = Math.min(Number(z.y) || 0, 100 - height);
  return { x: round1(Math.max(0, x)), y: round1(Math.max(0, y)), width: round1(width), height: round1(height) };
}

/** What the measuring found for one widget. */
export interface TextFitMeasurement {
  zoneId: string;
  /** Some line of text is drawn partly or wholly outside a box that clips it. */
  cut: boolean;
  /** The largest whole-pixel size at which the text fits; null when none does. */
  fitFontSize: number | null;
  /** The smallest box (percent of the screen) the text fits in; null when even the screen is too small. */
  fitBox: { width: number; height: number } | null;
}

export interface TextFitSuggestion {
  id: string;
  severity: 'warn';
  zoneId: string;
  sceneId?: string;
  title: string;
  detail: string;
  i18n: { title: string; detail: string; values: Record<string, string | number> };
  locked: boolean;
  /** "Shrink text to fit" — one zone patch (one Undo step). */
  shrink?: Partial<Zone>;
  /** "Make the box fit" — one geometry patch (one Undo step). */
  grow?: Partial<Zone>;
  /** No box inside the screen fits the text. */
  growImpossible?: boolean;
  /** "Keep it cut off" — remembers the choice with the widget. */
  keep?: Partial<Zone>;
}

function labelOf(z: Zone): string {
  const n = (z.name || '').trim();
  return n || String(z.widgetType || 'Text').replace(/_/g, ' ').toLowerCase();
}

/** Review findings for the widgets whose text is cut off. */
export function textFitSuggestions(zones: readonly Zone[], measurements: readonly TextFitMeasurement[]): TextFitSuggestion[] {
  const out: TextFitSuggestion[] = [];
  for (const m of measurements) {
    if (!m.cut) continue;
    const z = zones.find((zz) => zz.id === m.zoneId);
    if (!z || !isTextFitCandidate(z)) continue;
    const name = labelOf(z);
    const locked = !!z.locked;
    const cfg = cfgOf(z);
    const grow = boxFitPatch(z, m.fitBox);
    const s: TextFitSuggestion = {
      id: `textfit:${z.id}`, severity: 'warn', zoneId: z.id,
      ...(z.sceneId ? { sceneId: z.sceneId } : {}),
      title: `Text is cut off: ${name}`,
      detail: 'This text does not fit its box, so the screen cuts lines off.',
      i18n: { title: 'reviewTextCutTitle', detail: 'reviewTextCutBody', values: { name } },
      locked,
    };
    if (!locked) {
      if (m.fitFontSize != null) s.shrink = { defaultConfig: withFontSize(cfg, m.fitFontSize) };
      if (grow) s.grow = grow;
      else s.growImpossible = true;
      s.keep = { defaultConfig: keepCutOffPatch(cfg) };
    }
    out.push(s);
  }
  return out;
}
