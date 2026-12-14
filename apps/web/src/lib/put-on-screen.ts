"use client";

// E3 (CRUSH Wave E, 2026-07-03) — shared "Put on a screen" express lane.
//
// Extracted from the gallery's `putOnScreen` handler
// (apps/web/src/app/[schoolId]/templates/page.tsx, ~2026-06-30) so the
// SAME one-tap "board → live screen" flow is reachable from a second call
// site (the in-editor toolbar, E3) without duplicating the mutation /
// navigation logic: spin up a template-backed playlist (one DB row, no item
// wiring — a template playlist references the template), then hand off to the
// playlist's Content workspace with its screen picker open.
//
// 2026-12-14 — what is published is what was reviewed.
//   - The caller names the revision it showed the operator (`updatedAt`: the
//     editor's canvas, the gallery row). POST /playlists carries it as
//     `expectedTemplateUpdatedAt`; when the template was saved since, the API
//     creates nothing and answers 409 PLAYLIST_TEMPLATE_CHANGED, and this
//     returns `{ kind: 'changed' }` for the caller to show the newer version.
//     Nothing is published from here on a 409, by default or otherwise.
//   - A playlist made for a design is remembered for as long as this surface
//     is mounted: pressing again after a navigation that did not happen
//     (the operator kept editing, or stayed on the browser's "Leave site?")
//     goes on with THAT playlist — never a second one. Before it does, the
//     revision is checked again (one GET), so a design saved elsewhere in the
//     meantime is still shown first.
//   - `beforeLeave` lets the caller settle unsaved work with its own dialog
//     AFTER the playlist exists and BEFORE the page is left; answering "stay"
//     leaves the button working.
//   - The busy state never outlives the press: a navigation that the browser
//     cancels throws nothing, so the spinner is released after a short grace.
import { useCallback, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useCreatePlaylist } from '@/hooks/use-api';
import { apiFetch } from '@/lib/api-client';
import { appAlert } from '@/components/ui/app-dialog';

/** Minimal shape putOnScreen needs — callers can pass a full Template. */
export interface PutOnScreenTarget {
  id: string;
  name: string;
  /** The template revision the operator reviewed (ISO). Omitted: no check. */
  updatedAt?: string | null;
}

export type PutOnScreenOutcome =
  | { kind: 'leaving'; playlistId: string }
  /** The design was saved since `target.updatedAt`; nothing was published. */
  | { kind: 'changed'; updatedAt: string | null }
  /** `beforeLeave` answered "stay": the playlist exists and is remembered. */
  | { kind: 'stayed'; playlistId: string }
  | { kind: 'failed' }
  | { kind: 'skipped' };

export interface PutOnScreenOptions {
  /** Asked after the playlist exists and before the page is left. `false` = stay. */
  beforeLeave?: () => Promise<boolean>;
}

/** How long the button stays busy after navigating, if the page is not left. */
export const PUT_ON_SCREEN_NAV_GRACE_MS = 1500;

export const PLAYLIST_TEMPLATE_CHANGED = 'PLAYLIST_TEMPLATE_CHANGED';

/** Is this the API's "the template was saved since you reviewed it" answer? */
export function templateChangedRevision(err: unknown): { updatedAt: string | null } | null {
  const e = err as { status?: number; code?: string; body?: { updatedAt?: unknown } } | null;
  if (!e || e.status !== 409 || e.code !== PLAYLIST_TEMPLATE_CHANGED) return null;
  return { updatedAt: typeof e.body?.updatedAt === 'string' ? e.body.updatedAt : null };
}

/** Same instant, whatever ISO spelling. */
export function sameRevision(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const x = Date.parse(a);
  const y = Date.parse(b);
  return !Number.isNaN(x) && x === y;
}

/**
 * Returns `{ putOnScreen, puttingOnScreenId }`. `putOnScreen(target)` creates
 * a template-backed playlist from `target` (or reuses the one already made for
 * it here) and full-navigates to the playlist Content workspace with Add
 * screens open.
 *
 * `disabled` (e.g. RESTRICTED_VIEWER, or "nothing to publish yet") mirrors
 * the gallery's `isViewer` guard — pass the caller's own read-only check.
 */
export function usePutOnScreen(schoolId: string | undefined, disabled?: boolean) {
  const t = useTranslations('putOnScreen');
  const createPlaylist = useCreatePlaylist({ suppressGlobalError: true });
  const [puttingOnScreenId, setPuttingOnScreenId] = useState<string | null>(null);
  const busyRef = useRef(false);
  // template id → the playlist made for it by this surface.
  const createdRef = useRef(new Map<string, string>());

  const putOnScreen = useCallback(async (target: PutOnScreenTarget, opts?: PutOnScreenOptions): Promise<PutOnScreenOutcome> => {
    if (disabled || busyRef.current) return { kind: 'skipped' };
    busyRef.current = true;
    setPuttingOnScreenId(target.id);
    const release = () => { busyRef.current = false; setPuttingOnScreenId(null); };
    const expected = typeof target.updatedAt === 'string' && target.updatedAt ? target.updatedAt : undefined;
    try {
      let playlistId = createdRef.current.get(target.id);
      if (playlistId) {
        // Going on with the playlist already made: the design it follows
        // must still be the one the operator is looking at.
        if (expected) {
          const current = await apiFetch<{ updatedAt?: string }>(`/templates/${encodeURIComponent(target.id)}`);
          if (!sameRevision(current?.updatedAt, expected)) {
            release();
            return { kind: 'changed', updatedAt: current?.updatedAt ?? null };
          }
        }
      } else {
        const created = await createPlaylist.mutateAsync({
          // Keep the name recognizable so it's easy to find in the playlist list.
          name: target.name,
          templateId: target.id,
          ...(expected ? { expectedTemplateUpdatedAt: expected } : {}),
        });
        playlistId = (created as { id?: string } | undefined)?.id;
        if (!playlistId) throw new Error(t('failedBody'));
        createdRef.current.set(target.id, playlistId);
      }
      if (opts?.beforeLeave && !(await opts.beforeLeave())) {
        release();
        return { kind: 'stayed', playlistId };
      }
      // Open the created playlist with its template selected, and immediately
      // offer the existing screen picker. No schedule is written by navigation.
      window.location.href =
        `/${schoolId ?? ''}/playlists/${encodeURIComponent(playlistId)}?addScreens=1`;
      // A navigation the browser cancels ("Leave site?" → Stay) throws
      // nothing: release the button so the operator can carry on.
      setTimeout(release, PUT_ON_SCREEN_NAV_GRACE_MS);
      return { kind: 'leaving', playlistId };
    } catch (err) {
      release();
      const changed = templateChangedRevision(err);
      if (changed) return { kind: 'changed', updatedAt: changed.updatedAt };
      await appAlert({
        title: t('failedTitle'),
        message: (err as Error)?.message || t('failedBody'),
        tone: 'danger',
        confirmLabel: t('gotIt'),
      });
      return { kind: 'failed' };
    }
  }, [disabled, createPlaylist, schoolId, t]);

  return { putOnScreen, puttingOnScreenId };
}
