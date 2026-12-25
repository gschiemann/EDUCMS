/**
 * The organisation's brand colours in the manifest (`brandPalette`).
 *
 * A template's "Brand primary" and "Brand accent" are stored as CSS variables;
 * the player sets those variables from this key, on the template only. Which
 * brand a template is drawn in is one shared rule: `template-brand.ts` in
 * @cms/api-types.
 *
 * Read on the NORMAL content branch only, on a rebuild only, and only when the
 * content holds a template: any other screen keeps its exact payload and ETag
 * and costs no query. Every value is a stored colour (no clock, nothing per
 * request), and `TenantBranding` is manifest-fed, so a branding write reaches
 * a screen on its next poll.
 */
import { templateBrandPalette, type TemplateBrandPalette } from '@cms/api-types';

export interface ManifestBrandDb {
  tenantBranding?: {
    findUnique(args: {
      where: { tenantId: string };
      select: { palette: true };
    }): Promise<{ palette?: unknown } | null>;
  };
}

/** One playlist of the payload being built. */
interface BuiltPlaylist {
  template?: unknown;
  items?: ReadonlyArray<{ kind?: unknown }>;
}

/** Does this payload draw a template at all (a template playlist or a template slide)? */
export function manifestHasTemplate(playlists: readonly BuiltPlaylist[]): boolean {
  return playlists.some((pl) => !!pl.template || (pl.items ?? []).some((it) => it?.kind === 'template'));
}

const LAST_READ_MAX = 1_000;
const lastRead = new Map<string, TemplateBrandPalette | null>();

/**
 * FAILURE DIRECTION: a read that fails answers with the last palette read for
 * this organisation and `fresh: false`. The manifest is never refused over a
 * colour, a database blip does not repaint a wall, and the caller keeps the
 * build for a minute only, so the colours are read again soon and a lasting
 * failure is not read on every poll.
 */
export async function loadManifestBrandPalette(
  db: ManifestBrandDb,
  tenantId: string | null | undefined,
): Promise<{ palette: TemplateBrandPalette | null; fresh: boolean }> {
  if (!tenantId || !db.tenantBranding) return { palette: null, fresh: true };
  try {
    const row = await db.tenantBranding.findUnique({ where: { tenantId }, select: { palette: true } });
    const palette = templateBrandPalette(row?.palette);
    lastRead.delete(tenantId);
    lastRead.set(tenantId, palette);
    if (lastRead.size > LAST_READ_MAX) lastRead.delete(lastRead.keys().next().value as string);
    return { palette, fresh: true };
  } catch {
    return { palette: lastRead.get(tenantId) ?? null, fresh: false };
  }
}
