/**
 * Page links kept INSIDE a widget's config (2026-12-03).
 *
 * A zone's own tap is `touchAction`. Two touch widgets also keep a page link
 * in `defaultConfig`, and the screen follows it:
 *   - a Button list row: `buttons[i].goToPage`, or an older row's
 *     `buttons[i].action` of type `goto-scene`;
 *   - a Button saved before "When tapped" moved to the zone: `action` of type
 *     `goto-scene`.
 * When the page is deleted these must be cleared like a zone `touchAction`,
 * or the tap lands on a page that no longer exists (a blank screen).
 *
 * The builder applies the same rule to its own copy
 * (apps/web/src/components/template-builder/pages.ts `configWithoutPageLinks`)
 * — keep the two in step.
 */

function gotoSceneTarget(action: unknown): string {
  const a = action as { type?: unknown; target?: unknown } | null | undefined;
  return a && typeof a === 'object' && a.type === 'goto-scene' && typeof a.target === 'string' ? a.target : '';
}

/**
 * `config` without any link to `sceneId`, and how many links were removed.
 * `cleared` 0 means nothing changed and `config` is the object passed in.
 */
export function clearSceneLinksInConfig(config: unknown, sceneId: string): { config: unknown; cleared: number } {
  if (!config || typeof config !== 'object' || Array.isArray(config) || !sceneId) return { config, cleared: 0 };
  const cfg = config as Record<string, unknown>;
  let next: Record<string, unknown> | null = null;
  let cleared = 0;
  if (gotoSceneTarget(cfg.action) === sceneId) {
    next = { ...cfg };
    delete next.action;
    cleared += 1;
  }
  if (Array.isArray(cfg.buttons)) {
    let touched = false;
    const rows = cfg.buttons.map((b: unknown) => {
      if (!b || typeof b !== 'object' || Array.isArray(b)) return b;
      const row = b as Record<string, unknown>;
      const dropAction = gotoSceneTarget(row.action) === sceneId;
      const dropPage = row.goToPage === sceneId;
      if (!dropAction && !dropPage) return b;
      touched = true;
      cleared += 1;
      const clean = { ...row };
      if (dropAction) delete clean.action;
      if (dropPage) delete clean.goToPage;
      return clean;
    });
    if (touched) next = { ...(next ?? cfg), buttons: rows };
  }
  return { config: next ?? config, cleared };
}

/**
 * The same, for `TemplateZone.defaultConfig` as it is stored (a JSON string).
 * A value that is empty or does not parse is reported as unchanged.
 */
export function clearSceneLinksInStoredConfig(stored: string | null | undefined, sceneId: string): { stored: string; cleared: number } {
  if (typeof stored !== 'string' || !stored) return { stored: stored ?? '', cleared: 0 };
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return { stored, cleared: 0 };
  }
  const { config, cleared } = clearSceneLinksInConfig(parsed, sceneId);
  return cleared > 0 ? { stored: JSON.stringify(config), cleared } : { stored, cleared: 0 };
}
