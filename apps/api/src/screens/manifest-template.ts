/**
 * The manifest's template payload — ONE serializer for a playlist-level
 * template (the playlist IS the template, `Playlist.templateId`) and for a
 * template SLIDE inside a mixed playlist (`PlaylistItem.templateId`,
 * templates mixed into playlists, 2026-12-11).
 *
 * The playlist-level shape moved here verbatim from the normal manifest branch
 * of `screens.controller.ts`, field for field and in the same key order, so a
 * template playlist's payload — and therefore its ETag and its `contentRev` —
 * is byte-for-byte unchanged (`manifest-template.spec.ts` pins the shape).
 * The emergency branch has its own serializer and is not touched.
 *
 * Pure: no database, no clock.
 */
import * as crypto from 'crypto';
import { ownTemplateBrandPalette } from '@cms/api-types';

/** The MIME a template slide carries: no player plays it as a file. */
export const TEMPLATE_ITEM_MIME = 'application/x-venueos-template';

export interface ManifestTemplateSource {
  id: string;
  name: string;
  screenWidth: number;
  screenHeight: number;
  bgColor: string | null;
  bgGradient: string | null;
  bgImage: string | null;
  isTouchEnabled?: boolean | null;
  idleResetMs?: number | null;
  zones: Array<{
    id: string;
    name: string;
    widgetType: string;
    x: number;
    y: number;
    width: number;
    height: number;
    zIndex: number;
    sortOrder: number;
    touchAction?: unknown;
    sceneId?: string | null;
    defaultConfig: string | null;
  }>;
  scenes?: unknown;
  brandKit?: unknown;
}

export function serializeManifestTemplate(template: ManifestTemplateSource) {
  const t = template as any;
  const ownBrand = ownTemplateBrandPalette(template.brandKit);
  return {
    id: template.id,
    name: template.name,
    screenWidth: template.screenWidth,
    screenHeight: template.screenHeight,
    bgColor: template.bgColor,
    bgGradient: template.bgGradient,
    bgImage: template.bgImage,
    // 2026-05-14 — operator: "i created a touch template and everytime i tap
    // the screen this menu pops up". isTouchEnabled + idleResetMs were stored
    // on the Template row but never serialized, so the player's
    // `playlist.template.isTouchEnabled` read undefined. Wiring them in here
    // is the whole fix.
    isTouchEnabled: !!t.isTouchEnabled,
    idleResetMs: t.idleResetMs ?? undefined,
    zones: template.zones.map((z) => ({
      id: z.id,
      name: z.name,
      widgetType: z.widgetType,
      x: z.x,
      y: z.y,
      width: z.width,
      height: z.height,
      zIndex: z.zIndex,
      sortOrder: z.sortOrder,
      // Per-zone tap dispatchers (D1) and the D2 touch-scene id the player
      // groups zones by for the active-scene render filter.
      touchAction: (z as any).touchAction ?? null,
      sceneId: (z as any).sceneId ?? null,
      defaultConfig: z.defaultConfig ? JSON.parse(z.defaultConfig) : null,
    })),
    // Scene metadata for D2 touch-navigation. Empty array for non-multi-scene
    // templates.
    scenes: Array.isArray(t.scenes) ? t.scenes : [],
    // 2026-12-25 — the colours of a brand detected for THIS template, which win
    // over the organisation's (the manifest's top-level `brandPalette`). Absent
    // when it has none of its own, so every other template's payload, ETag and
    // revision are unchanged.
    ...(ownBrand ? { brandPalette: ownBrand } : {}),
  };
}

export type ManifestTemplate = ReturnType<typeof serializeManifestTemplate>;

/**
 * A template slide's content revision: a pure hash of exactly the payload the
 * screen renders (after the typed-student-name redaction). An edit to the
 * template's zones, colours or pages changes it, so the player's apply
 * signature re-applies the slide; identical content gives the identical value,
 * so it can never destabilise the ETag.
 */
export function templateItemRev(template: unknown): string {
  return crypto.createHash('sha1').update(JSON.stringify(template ?? null)).digest('hex').slice(0, 12);
}

/**
 * One template slide as a manifest item. It carries no file: `url` is the
 * empty string (an older player bundle that does not know the kind skips it
 * as a failed image instead of throwing on a missing string) and there is no
 * hash or size, so neither the web service worker nor the APK's content store
 * ever tries to download it. `template_rev` is filled in after the redaction.
 */
export function templateManifestItem(
  pi: { id: string; templateId: string | null; durationMs: number; sequenceOrder: number; transitionType: string | null },
  template: ManifestTemplate,
) {
  return {
    item_id: pi.id,
    asset_id: null,
    kind: 'template' as const,
    template_id: pi.templateId,
    template_rev: '',
    url: '',
    duration_ms: pi.durationMs,
    sequence: pi.sequenceOrder,
    mime_type: TEMPLATE_ITEM_MIME,
    transition_type: pi.transitionType ?? null,
    template,
  };
}
