/**
 * One effective alignment for the plain Text widget (TEXT / RICH_TEXT).
 *
 * Owner-reported bug (2026-12-12): the bottom bar wrote `textAlign` + `align`,
 * the Properties panel wrote `alignment`, and the two never read each other.
 * Set Right in the bar, then Left in Properties: Properties said Left while the
 * canvas, a reopened template and Preview all stayed Right, because the zone
 * style contract (text-style-contract.ts) applies `textAlign` with
 * `!important` over the widget's own `alignment`.
 *
 * Reading: `textAlign` first (it is what every surface has actually drawn
 * whenever it is set — the contract's `!important` rule wins), then
 * `alignment`, then `align`, then the widget's default, centre. A template
 * saved with any one of the keys therefore reads exactly as it renders today.
 *
 * Writing: both controls write all three keys with the same value, so a saved
 * template never carries two different answers again.
 *
 * Shipped to players (TextWidget): plain functions only, no DOM/CSS.
 */

export type TextWidgetAlignment = 'left' | 'center' | 'right' | 'justify';

const VALID = new Set<string>(['left', 'center', 'right', 'justify']);

function pick(v: unknown): TextWidgetAlignment | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  return VALID.has(s) ? (s as TextWidgetAlignment) : null;
}

export function textWidgetAlignment(cfg: Record<string, unknown> | null | undefined): TextWidgetAlignment {
  const c = cfg || {};
  return pick(c.textAlign) ?? pick(c.alignment) ?? pick(c.align) ?? 'center';
}

/** The patch both alignment controls write: every alias, one value. */
export function textWidgetAlignmentPatch(value: TextWidgetAlignment): { textAlign: TextWidgetAlignment; alignment: TextWidgetAlignment; align: TextWidgetAlignment } {
  return { textAlign: value, alignment: value, align: value };
}
