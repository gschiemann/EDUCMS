/**
 * A template's category in words. The database holds keys (`MENUS_POS`,
 * `CUSTOM`, `LOBBY_WELCOME`); nobody should read one.
 */

/** The `templatesPage` translator. */
type TemplatesT = { (key: string): string; has(key: string): boolean };

/** Keys whose word is not just the key with its underscores removed. */
const KEY_LABELS: Record<string, string> = {
  MENU: 'Menus',
  MENUS_POS: 'Menus',
  CAFETERIA_MENU: 'Cafeteria',
  HALLWAY_DISPLAY: 'Hallway',
  LOBBY_WELCOME: 'Welcome',
};

/**
 * A category tab's word in the reader's language. The tab sets are per vertical
 * and carry English labels (packages/api-types); a label the catalogue does not
 * know — a category somebody else named — is shown as it came.
 */
export function categoryTabLabel(t: unknown, label: string): string {
  const say = t as TemplatesT;
  const key = `tab.${label.toLowerCase().replace(/[^a-z]+/g, '-')}`;
  return say.has(key) ? say(key) : label;
}

/**
 * The English word for a raw category key (`MEMBER_EDUCATION` →
 * `Member education`). Only used when the caller hasn't resolved the
 * tenant's own vertical-aware label — never as a substitute for it.
 */
export function categoryDisplayName(key: string): string {
  const known = KEY_LABELS[key];
  if (known) return known;
  const s = (key || '').replace(/_/g, ' ').trim().toLowerCase();
  if (!s) return 'Template';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** The account's own word for a key, else the general one, translated. */
export function categoryName(
  t: unknown,
  key: string,
  categories: ReadonlyArray<{ key: string; label: string }> = [],
): string {
  return categoryTabLabel(t, categories.find((c) => c.key === key)?.label || categoryDisplayName(key));
}
