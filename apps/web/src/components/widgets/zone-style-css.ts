/**
 * The operator's text-style overrides for ONE zone, as CSS — for a surface
 * that draws a template at its design size (the builder's Preview).
 *
 * The player (app/player/page.tsx, inside the zone map) and the builder
 * canvas (BuilderZone) each build this from the same contract
 * (`text-style-contract`). Preview built none of it, so a button whose font
 * size was set to 72 drew at its default there and at 72 on the screen
 * (2026-12-02). This mirrors the PLAYER's flavour — same rules, same order —
 * because Preview's promise is "what the screen will show".
 */
import { buildTextStyleRules, buildFieldOnlyStyleRules, textBoxRadius } from './text-style-contract';
import { cssStringValue } from '@/components/template-builder/css-string-value';
import { zoneBackgroundFillsBox } from './zone-background';

function bgRule(config: Record<string, unknown>): string | null {
  const bg = typeof config.bgColor === 'string' && config.bgColor.trim();
  if (!bg || bg === 'transparent' || bg === 'inherit') return null;
  return `background-color: ${bg} !important; background: ${bg} !important; background-image: none !important`;
}

/**
 * @param zoneSelector a selector matching the zone's own box, e.g.
 *                     `[data-preview-zone="abc"]`
 */
export function buildZoneStyleCss(zoneSelector: string, widgetType: string | undefined, config: unknown): string {
  const cfg = (config && typeof config === 'object' ? config : {}) as Record<string, unknown>;
  const chunks: string[] = [];
  const zoneRules = buildTextStyleRules(cfg);
  if (zoneRules.length) chunks.push(`${zoneSelector} *:not(svg):not(svg *) { ${zoneRules.join('; ')} }`);
  // A tap tile paints its own disc / pill (zone-background.ts).
  const bg = zoneBackgroundFillsBox(widgetType, cfg) ? bgRule(cfg) : null;
  if (bg) chunks.push(`${zoneSelector}, ${zoneSelector} *:not(svg):not(svg *) { ${bg} }`);
  const radius = textBoxRadius(widgetType, cfg);
  if (radius) chunks.push(`${zoneSelector} { border-radius: ${radius} !important }`);
  const perField = cfg._styles && typeof cfg._styles === 'object' ? (cfg._styles as Record<string, unknown>) : {};
  for (const [fieldKey, fieldStyle] of Object.entries(perField)) {
    const rules = buildTextStyleRules(fieldStyle);
    const fieldOnly = buildFieldOnlyStyleRules(fieldStyle);
    if (!rules.length && !fieldOnly.length) continue;
    // A field key is saved data: escape everything that could end the quoted
    // attribute value — the backslash first of all, or `\"` in a key would
    // close the string — with the escaper the builder canvas already uses.
    const sel = `${zoneSelector} [data-field="${cssStringValue(fieldKey)}"]`;
    if (rules.length) chunks.push(`${sel}, ${sel} *:not(svg):not(svg *) { ${rules.join('; ')} }`);
    if (fieldOnly.length) chunks.push(`${sel} { ${fieldOnly.join('; ')} }`);
  }
  return chunks.join('\n');
}
