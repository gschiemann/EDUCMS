/**
 * Page links kept INSIDE a widget's config (2026-12-03).
 *
 * A zone's own tap is `touchAction`. Four touch widgets also keep a page link
 * in `defaultConfig`, and the screen follows it:
 *   - a Button list row: `buttons[i].goToPage`, or an older row's
 *     `buttons[i].action` of type `goto-scene`;
 *   - a Button saved before "When tapped" moved to the zone: `action` of type
 *     `goto-scene`;
 *   - a Directory search entry: `entries[i].goToPage` (2026-12-11);
 *   - a Floor map pin: `pins[i].goToPage` (2026-12-11).
 * (Directory search and Floor map are `TOUCH_POINT` variants.)
 * When the page is deleted these must be cleared like a zone `touchAction`,
 * or the tap lands on a page that no longer exists (a blank screen). When the
 * board is copied they must point at the copy's pages, or be cleared.
 *
 * The builder applies the same rule to its own copy
 * (apps/web/src/components/template-builder/pages.ts `configWithoutPageLinks`)
 * — keep the two in step.
 */

function gotoSceneTarget(action: unknown): string {
  const a = action as { type?: unknown; target?: unknown } | null | undefined;
  return a && typeof a === 'object' && a.type === 'goto-scene' && typeof a.target === 'string' ? a.target.trim() : '';
}

/** The `goto-scene` target that means Back, "the page the visitor came from"
 *  (the player's PREVIOUS_PAGE, apps/web/src/app/player/touchPageHistory.ts).
 *  It names no page: delete and copy leave it exactly as it is. */
const PREVIOUS_PAGE = '__previous__';

/** The lists inside a config whose items keep a page link: Button list rows
 *  (`goToPage`, or an older row's own `action`), Directory search entries and
 *  Floor map pins (`goToPage` only). */
const LINK_LISTS: ReadonlyArray<readonly [string, boolean]> = [
  ['buttons', true],
  ['entries', false],
  ['pins', false],
];

/**
 * Every page link inside `config` passed through `retarget`: the same id back
 * keeps the link, another id points it there, '' removes it (the row, entry or
 * pin keeps everything else). Ids are compared trimmed (the widgets trim what
 * they open); Back and an empty link are never touched.
 *
 * `changed` counts the links that changed (a row with both a `goToPage` and
 * its own action counts once per link); `cleared` is how many of those were
 * removed. `changed` 0 means `config` is the object passed in.
 */
function retargetSceneLinksInConfig(config: unknown, retargetPage: (target: string) => string): { config: unknown; changed: number; cleared: number } {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return { config, changed: 0, cleared: 0 };
  const cfg = config as Record<string, unknown>;
  let next: Record<string, unknown> | null = null;
  let changed = 0;
  let cleared = 0;
  const retarget = (t: string): string => {
    if (!t || t === PREVIOUS_PAGE) return t;
    const to = retargetPage(t);
    if (to !== t) {
      changed += 1;
      if (!to) cleared += 1;
    }
    return to;
  };
  const own = gotoSceneTarget(cfg.action);
  if (own) {
    const to = retarget(own);
    if (to !== own) {
      next = { ...cfg };
      if (to) next.action = { ...(cfg.action as Record<string, unknown>), target: to };
      else delete next.action;
    }
  }
  const retargetItem = (item: unknown, withAction: boolean): unknown => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    const row = item as Record<string, unknown>;
    let clean: Record<string, unknown> | null = null;
    const act = withAction ? gotoSceneTarget(row.action) : '';
    if (act) {
      const to = retarget(act);
      if (to !== act) {
        clean = { ...row };
        if (to) clean.action = { ...(row.action as Record<string, unknown>), target: to };
        else delete clean.action;
      }
    }
    const page = typeof row.goToPage === 'string' ? row.goToPage.trim() : '';
    if (page) {
      const to = retarget(page);
      if (to !== page) {
        clean = clean ?? { ...row };
        if (to) clean.goToPage = to;
        else delete clean.goToPage;
      }
    }
    return clean ?? item;
  };
  for (const [key, withAction] of LINK_LISTS) {
    const list = cfg[key];
    if (!Array.isArray(list)) continue;
    const rows = list.map((item: unknown) => retargetItem(item, withAction));
    if (rows.some((r, i) => r !== list[i])) next = { ...(next ?? cfg), [key]: rows };
  }
  return { config: next ?? config, changed, cleared };
}

/**
 * `config` without any link to `sceneId`, and how many links were removed.
 * `cleared` 0 means nothing changed and `config` is the object passed in.
 */
export function clearSceneLinksInConfig(config: unknown, sceneId: string): { config: unknown; cleared: number } {
  if (!sceneId) return { config, cleared: 0 };
  const out = retargetSceneLinksInConfig(config, (t) => (t === sceneId ? '' : t));
  return { config: out.config, cleared: out.cleared };
}

/**
 * `config` for a copy of the board: every page link points at `ids.get(old)`.
 * A link `ids` does not name is removed — a copy must never keep a link to a
 * page of the board it was copied from (or to a page that no longer exists).
 * `ids` may map page ids to names (an export) or names to ids (an import).
 */
export function remapSceneLinksInConfig(config: unknown, ids: ReadonlyMap<string, string>): { config: unknown; changed: number; cleared: number } {
  return retargetSceneLinksInConfig(config, (t) => ids.get(t) || '');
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

/**
 * Every page id a link inside `config` names (Back and empty links excluded),
 * in the order they appear; a page named by two links is listed twice.
 * Used to tell, before a restore, which pages a version's links need.
 */
export function sceneLinkTargetsInConfig(config: unknown): string[] {
  const out: string[] = [];
  retargetSceneLinksInConfig(config, (t) => {
    out.push(t);
    return t;
  });
  return out;
}
