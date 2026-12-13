/**
 * A copy of a whole board: every page, every widget on its own page, and every
 * page link pointed at the COPY's pages (owner-reported bug, 2026-12-12).
 *
 * "Duplicate" (POST /templates/:id/duplicate) and "Use this template" on a
 * system board stored in the database (POST /templates/from-preset/:id) copied
 * only the zones. A touch kiosk's pages (`TemplateScene`) were not copied, each
 * zone's page (`sceneId`) and its own tap (`touchAction`) were dropped, and the
 * page links kept inside widgets were cleared, so the copy of a multi-page
 * kiosk opened as one flat page with every widget of every page on it and no
 * button that went anywhere.
 *
 * The plan is built in memory before anything is written: the copy's page ids
 * are chosen here, every link is pointed at them, and the caller writes the
 * template, its pages and its zones in ONE nested create (atomic: all of it or
 * none of it). A zone whose stored config does not parse cannot be copied
 * faithfully, so the plan refuses instead of writing it empty.
 */
import { randomUUID } from 'crypto';
import { HttpException, HttpStatus } from '@nestjs/common';
import { remapSceneLinksInConfig } from './scene-links';

/** The `goto-scene` target that means Back; it names no page (scene-links.ts). */
const PREVIOUS_PAGE = '__previous__';

export type SourcePage = {
  id: string;
  name: string;
  sortOrder: number;
  isDefault: boolean;
};
export type SourceZone = {
  id?: string;
  name: string;
  widgetType: string;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  sortOrder: number;
  defaultConfig: string | null;
  sceneId?: string | null;
  touchAction?: unknown;
  locked?: boolean | null;
};

export type ZoneCopy = {
  name: string;
  widgetType: string;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  sortOrder: number;
  defaultConfig: string | null;
  touchAction?: Record<string, unknown>;
  locked: boolean;
};

export type TemplateCopyPlan = {
  /** The copy's id, chosen up front so a page's zones can name it. */
  templateId: string;
  /** Source page id → the copy's page id. */
  pageIds: Map<string, string>;
  /** Zones on no page (shown on every page), for `zones: { create }`. */
  sharedZones: ZoneCopy[];
  /** Pages with their own zones, for `scenes: { create }`. */
  scenes: Array<{
    id: string;
    name: string;
    sortOrder: number;
    isDefault: boolean;
    zones: { create: Array<ZoneCopy & { templateId: string }> };
  }>;
  counts: {
    pages: number;
    zones: number;
    pageLinksRemapped: number;
    pageLinksCleared: number;
  };
};

function gotoSceneTarget(action: unknown): string {
  const a = action as { type?: unknown; target?: unknown } | null | undefined;
  return a &&
    typeof a === 'object' &&
    a.type === 'goto-scene' &&
    typeof a.target === 'string'
    ? a.target.trim()
    : '';
}

/**
 * A zone's own tap for the copy: a "Go to page" points at the copy's page; one
 * whose page the source no longer has is cleared (it already went nowhere);
 * every other action (a URL, Back, another template) is kept as it is.
 */
export function remapTouchAction(
  action: unknown,
  pageIds: ReadonlyMap<string, string>,
): { action: unknown; changed: boolean; cleared: boolean } {
  if (action == null) return { action: null, changed: false, cleared: false };
  const target = gotoSceneTarget(action);
  if (!target || target === PREVIOUS_PAGE)
    return { action, changed: false, cleared: false };
  const to = pageIds.get(target);
  if (!to) return { action: null, changed: true, cleared: true };
  return {
    action: { ...(action as Record<string, unknown>), target: to },
    changed: true,
    cleared: false,
  };
}

/**
 * The copy of `source`'s pages and zones. `configFor` turns a zone's stored
 * config (parsed) into the copy's config before its page links are remapped
 * (the duplicate fills brand blanks there).
 */
export function planTemplateCopy(
  source: { scenes?: SourcePage[] | null; zones: SourceZone[] },
  configFor: (
    parsed: Record<string, unknown>,
    zone: SourceZone,
  ) => Record<string, unknown> = (p) => p,
  /** The copy's id when the caller must choose it (copy-idempotency.ts). */
  copyId?: string | null,
): TemplateCopyPlan {
  const templateId = copyId || randomUUID();
  const pages = [...(source.scenes ?? [])].sort(
    (a, b) => a.sortOrder - b.sortOrder,
  );
  const pageIds = new Map<string, string>();
  for (const p of pages) pageIds.set(p.id, randomUUID());
  // Exactly one start page, as the source has it; a source with pages but none
  // marked (an older row) starts on its first page, as the player does.
  const startId = pages.find((p) => p.isDefault)?.id ?? pages[0]?.id;

  const counts = {
    pages: pages.length,
    zones: 0,
    pageLinksRemapped: 0,
    pageLinksCleared: 0,
  };
  const byPage = new Map<string, Array<ZoneCopy & { templateId: string }>>();
  const sharedZones: ZoneCopy[] = [];
  const unreadable: string[] = [];

  for (const z of source.zones) {
    let parsed: Record<string, unknown> = {};
    if (typeof z.defaultConfig === 'string' && z.defaultConfig.trim()) {
      try {
        const v: unknown = JSON.parse(z.defaultConfig);
        if (v !== null && (typeof v !== 'object' || Array.isArray(v))) {
          unreadable.push(z.name);
          continue;
        }
        parsed = (v as Record<string, unknown> | null) ?? {};
      } catch {
        unreadable.push(z.name);
        continue;
      }
    }
    const configured = configFor(parsed, z);
    const links = remapSceneLinksInConfig(configured, pageIds);
    counts.pageLinksRemapped += links.changed - links.cleared;
    counts.pageLinksCleared += links.cleared;
    const cfg = links.config as Record<string, unknown>;
    const tap = remapTouchAction(z.touchAction, pageIds);
    if (tap.changed && !tap.cleared) counts.pageLinksRemapped += 1;
    if (tap.cleared) counts.pageLinksCleared += 1;
    const copy: ZoneCopy = {
      name: z.name,
      widgetType: z.widgetType,
      x: z.x,
      y: z.y,
      width: z.width,
      height: z.height,
      zIndex: z.zIndex,
      sortOrder: z.sortOrder,
      defaultConfig: Object.keys(cfg).length ? JSON.stringify(cfg) : null,
      ...(tap.action != null
        ? { touchAction: tap.action as Record<string, unknown> }
        : {}),
      locked: z.locked === true,
    };
    counts.zones += 1;
    const page = z.sceneId ? pageIds.get(z.sceneId) : undefined;
    if (z.sceneId && !page) {
      // The FK makes this impossible; if it ever happens the zone would land
      // on every page of the copy, which is not what the source shows.
      throw new HttpException(
        {
          code: 'TEMPLATE_DUPLICATE_INCOMPLETE',
          message: `The widget "${z.name}" is on a page this template does not have, so it cannot be copied.`,
        },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    if (page) {
      const list = byPage.get(page) ?? [];
      list.push({ ...copy, templateId });
      byPage.set(page, list);
    } else {
      sharedZones.push(copy);
    }
  }

  if (unreadable.length > 0) {
    throw new HttpException(
      {
        code: 'TEMPLATE_DUPLICATE_INCOMPLETE',
        message: `This template cannot be copied: the settings of ${unreadable.length === 1 ? 'the widget' : 'the widgets'} ${unreadable.map((n) => `"${n}"`).join(', ')} cannot be read. Open the template, fix or remove ${unreadable.length === 1 ? 'it' : 'them'}, and try again.`,
        widgets: unreadable,
      },
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }

  const scenes = pages.map((p) => {
    const id = pageIds.get(p.id)!;
    return {
      id,
      name: p.name,
      sortOrder: p.sortOrder,
      isDefault: p.id === startId,
      zones: { create: byPage.get(id) ?? [] },
    };
  });
  return { templateId, pageIds, sharedZones, scenes, counts };
}

/**
 * After the write: the copy must hold every page and every zone of the plan.
 * A nested create is atomic, so this only fails if something dropped rows
 * silently; then the copy is not handed back as if it were whole.
 */
export function assertCopyComplete(
  plan: TemplateCopyPlan,
  created: { zones?: unknown[] | null; scenes?: unknown[] | null },
): void {
  const zones = created.zones?.length ?? 0;
  const pages = created.scenes?.length ?? 0;
  if (zones !== plan.counts.zones || pages !== plan.counts.pages) {
    throw new HttpException(
      {
        code: 'TEMPLATE_DUPLICATE_INCOMPLETE',
        message: `The copy is incomplete (${pages} of ${plan.counts.pages} pages, ${zones} of ${plan.counts.zones} widgets). It was not kept; try again.`,
      },
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }
}
