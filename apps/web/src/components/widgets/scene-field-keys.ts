/**
 * The full-scene widgets (MS_* and FITNESS_*) read every editable string by
 * its FLAT dotted key — `config['school.name']`, `config['agenda.0.icon']` —
 * not as a nested object. Inline editing must save that key.
 */
export const usesFlatFieldKeys = (widgetType: string): boolean => /^(MS_|FITNESS_)/.test(widgetType);

/**
 * An earlier inline edit saved those same fields nested
 * (`{ school: { name } }`). Give each nested string its flat key so the text
 * still draws. A flat key already on the config wins.
 */
export function withNestedFieldValues(widgetType: string, config: Record<string, unknown>): Record<string, unknown> {
  if (!usesFlatFieldKeys(widgetType)) return config;
  let out = config;
  const walk = (value: unknown, path: string) => {
    if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(v, `${path}.${k}`);
    } else if (typeof value === 'string' && !(path in config)) {
      if (out === config) out = { ...config };
      out[path] = value;
    }
  };
  for (const [k, v] of Object.entries(config)) {
    if (v && typeof v === 'object') walk(v, k);
  }
  return out;
}
