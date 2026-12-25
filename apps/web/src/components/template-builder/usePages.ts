"use client";

/**
 * usePages — one set of page actions for every page surface: the page strip
 * under the canvas, the Pages tab, and Properties' "When tapped → Go to page
 * → + New page…". Pages are `TemplateScene` rows (see pages.ts); every write
 * is the existing scenes API, and the server list is mirrored into the
 * builder store so the canvas filter and the go-to-page pickers agree.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useBuilderStore } from './useBuilderStore';
import { beginDesignWork, designStillOpen } from './upload-intent';
import { useTemplateScenes, useCreateScene, useUpdateScene, useDeleteScene } from '@/hooks/use-api';
import { appConfirm } from '@/components/ui/app-dialog';
import { isInteractiveTemplate, nextPageName, reorderPages, sortPages, startPage, configPageLinks, zonesAfterPageDelete, zonesLinkingTo, zonesOnPage } from './pages';
import { designSaveBody } from './save-request';
import { apiFetch } from '@/lib/api-client';
import { writeGuarded, WriteUnconfirmed } from '@/lib/guarded-write';
import { designMatches } from '@/lib/copy-operation';

/** Templates whose first page is being (or has been) made — one Home per template, however many surfaces call usePages. */
const homeRequested = new Set<string>();

/**
 * Page deletes (`templateId:sceneId`) that got no answer and may still land.
 * A later delete of the same page judges a stale refusal against the
 * template instead of saying somebody else saved (guarded-write.ts).
 */
const unansweredDeletes = new Set<string>();

/** The template as read back no longer has the page. */
function pageGone(now: unknown, sceneId: string): boolean {
  const scenes = (now as { scenes?: unknown } | null | undefined)?.scenes;
  return Array.isArray(scenes) && !scenes.some((sc) => (sc as { id?: unknown } | null)?.id === sceneId);
}

export function usePages() {
  const t = useTranslations('builderPages');
  const tTouch = useTranslations('touchBuild');
  const isSystem = useBuilderStore((s) => s.isSystem);
  const interactive = useBuilderStore((s) => isInteractiveTemplate(s));
  const templateId = useBuilderStore((s) => s.templateId);
  const scenes = useBuilderStore((s) => s.scenes);
  const activeSceneId = useBuilderStore((s) => s.activeSceneId);
  const setScenes = useBuilderStore((s) => s.setScenes);
  const setActiveSceneId = useBuilderStore((s) => s.setActiveSceneId);

  const { data: serverScenes, isFetching } = useTemplateScenes(templateId);
  const createScene = useCreateScene(templateId);
  const updateScene = useUpdateScene(templateId);
  const deleteScene = useDeleteScene(templateId);
  const [error, setError] = useState<string | null>(null);

  // Mirror the server list into the store (canvas filter, pickers).
  useEffect(() => {
    if (Array.isArray(serverScenes)) setScenes(serverScenes);
  }, [serverScenes, setScenes]);

  // 2026-12-02 — a touch template always has a Home page. Turning touch on
  // (the switch, or dropping a button) used to leave ZERO pages: the strip
  // showed only "Shared" and "Add page", the first page was "Page 1", and no
  // page was the start page. The first page is now made once, named Home,
  // marked as the start page, and given the widgets already on the board —
  // so the next page added starts empty instead of repeating them.
  //
  // Only for a blank board (a touch template just created) or when touch
  // was switched on in THIS session. Opening an existing touch template that
  // already has widgets and no pages changes nothing: its widgets stay on
  // every page and "Add page" works as it always did.
  useEffect(() => {
    if (!templateId || isSystem || !interactive) return;
    if (!Array.isArray(serverScenes) || serverScenes.length > 0) return;
    if (homeRequested.has(templateId)) return;
    const now = useBuilderStore.getState();
    const blank = now.zones.every((z) => z.widgetType === 'EMPTY');
    const switchedOnHere = now.isTouchEnabled && !now.touchOnAtOpen;
    if (!blank && !switchedOnHere) return;
    homeRequested.add(templateId);
    void (async () => {
      try {
        const design = beginDesignWork();
        const made = await createScene.mutateAsync({ name: tTouch('homePage') });
        if (!made?.id) { homeRequested.delete(templateId); return; }
        try { await updateScene.mutateAsync({ sceneId: made.id, patch: { isDefault: true } }); } catch { /* shown as the start page anyway: it is the only page */ }
        const st = useBuilderStore.getState();
        if (!designStillOpen(design)) return;
        if (!st.scenes.some((s) => s.id === made.id)) st.setScenes([...st.scenes, { ...made, isDefault: true }]);
        const loose = st.zones.filter((z) => !z.sceneId).map((z) => z.id);
        // Not an edit (2026-12-11): no undo step, and a blank board stays
        // "saved" — it used to ask "Leave without saving?" before the user
        // had done anything, and the first Ctrl+Z took the placeholder off Home.
        if (loose.length) st.adoptZonesIntoPage(loose, made.id);
        st.setActiveSceneId(made.id);
      } catch {
        homeRequested.delete(templateId); // "Add page" still works; try again next time
      }
    })();
    // The mutations are stable per templateId; re-running on their identity would only re-check the guard.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templateId, isSystem, interactive, serverScenes]);

  const pages = useMemo(() => sortPages(scenes || []), [scenes]);
  const start = useMemo(() => startPage(scenes || []), [scenes]);

  /** Create a page. `open` (default) switches the canvas to it — "Add page"
   *  in Slides / Canva. Returns the new page id, or null. */
  const addPage = useCallback(async (opts?: { open?: boolean }): Promise<string | null> => {
    setError(null);
    if (!templateId) { setError(t('saveFirst')); return null; }
    // The page is made on the server first. It is shown (and opened) only in
    // the design that asked for it — never another design opened meanwhile, a
    // reload, or one the builder left (upload-intent.ts); there it simply
    // arrives with that design's own page list when it is next opened.
    const design = beginDesignWork();
    try {
      const current = useBuilderStore.getState().scenes || [];
      const made = await createScene.mutateAsync({ name: nextPageName(current, (n) => t('pageN', { n })) });
      if (!designStillOpen(design)) return null;
      if (made?.id) {
        // Show it at once — the refetch will confirm it.
        const now = useBuilderStore.getState().scenes || [];
        if (!now.some((s) => s.id === made.id)) setScenes([...now, made]);
        if (opts?.open !== false) setActiveSceneId(made.id);
        return made.id;
      }
      return null;
    } catch {
      setError(t('errCreate'));
      return null;
    }
  }, [templateId, createScene, setScenes, setActiveSceneId, t]);

  const renamePage = useCallback(async (sceneId: string, name: string): Promise<boolean> => {
    const clean = name.trim();
    if (!clean) { setError(t('emptyName')); return false; }
    setError(null);
    // Confirming the name that is already there (Enter or the check button
    // without typing) closes the editor and sends nothing: looking at a name
    // is not renaming it.
    if (useBuilderStore.getState().scenes.find((s) => s.id === sceneId)?.name === clean) return true;
    try {
      await updateScene.mutateAsync({ sceneId, patch: { name: clean } });
      return true;
    } catch {
      setError(t('errRename'));
      return false;
    }
  }, [updateScene, t]);

  const movePage = useCallback(async (sceneId: string, dir: -1 | 1) => {
    setError(null);
    const writes = reorderPages(useBuilderStore.getState().scenes || [], sceneId, dir);
    if (!writes.length) return;
    // Optimistic: the strip reorders under the operator's finger.
    const byId = new Map(writes.map((w) => [w.sceneId, w.sortOrder]));
    setScenes((useBuilderStore.getState().scenes || []).map((s) => (byId.has(s.id) ? { ...s, sortOrder: byId.get(s.id)! } : s)));
    try {
      for (const w of writes) await updateScene.mutateAsync({ sceneId: w.sceneId, patch: { sortOrder: w.sortOrder } });
    } catch {
      setError(t('errMove'));
    }
  }, [updateScene, setScenes, t]);

  const makeStartPage = useCallback(async (sceneId: string) => {
    setError(null);
    try {
      await updateScene.mutateAsync({ sceneId, patch: { isDefault: true } });
    } catch {
      setError(t('errStart'));
    }
  }, [updateScene, t]);

  const deletePage = useCallback(async (sceneId: string) => {
    setError(null);
    const st = useBuilderStore.getState();
    const page = (st.scenes || []).find((s) => s.id === sceneId);
    if (!page) return;
    if (page.id === startPage(st.scenes || [])?.id) { setError(t('cantDeleteStart')); return; }
    // 2026-12-12 (owner-reported bug) — the dialog below counts the editor's
    // copy of the page, but the delete acts on what is SAVED. With an unsaved
    // "move to Shared" the dialog said "This page is empty" and the saved
    // widget was destroyed. So: save first, and the server is sent the count
    // the operator confirmed (it refuses a different one).
    if (st.isDirty) { setError(t('deleteSaveFirst')); return; }
    const count = zonesOnPage(st.zones, sceneId).length;
    // 2026-12-02 — say what is lost, and which buttons stop working. The
    // widgets used to MOVE onto the start page (five of them piled on Home)
    // and the buttons that opened this page silently went dead.
    // A Button list row that opens the page is named too ("Menu › Lunch"): it
    // is a button to the person reading this, and it goes dead the same way.
    const linked: string[] = [];
    for (const z of zonesLinkingTo(st.zones, sceneId)) {
      if ((z.sceneId ?? null) === sceneId) continue; // deleted with the page
      const tap = z.touchAction as { type?: string; target?: string } | null | undefined;
      if (tap?.type === 'goto-scene' && tap.target === sceneId) linked.push(z.name);
      for (const link of configPageLinks(z.defaultConfig)) {
        if (link.target !== sceneId) continue;
        linked.push(link.row >= 0 && link.label ? `${z.name} › ${link.label}` : z.name);
      }
    }
    const parts = [count > 0 ? tTouch('deleteRemoves', { count }) : t('deleteEmpty')];
    if (linked.length > 0) {
      parts.push(tTouch('deleteLinked', { count: linked.length, names: linked.slice(0, 4).map((n) => `“${n}”`).join(', ') }));
    }
    parts.push(tTouch('deleteNoUndo'));
    const ok = await appConfirm({
      title: t('deleteTitle', { name: page.name }),
      message: parts.join(' '),
      tone: 'danger',
      confirmLabel: t('delete'),
    });
    if (!ok) return;
    const design = beginDesignWork();
    // 2026-12-19 (the sibling of the 2026-12-15 defect found in review) — the
    // delete names the revision, so it is never resent blind (use-api.ts
    // `guardedWrite`). When it gets no answer the template is read back and
    // judged (guarded-write.ts): still at the revision it named → sent once
    // more; moved and the page is gone → it landed; moved and the page is
    // still there → changed elsewhere (deleteStale); unreadable → "could not
    // confirm". A delete that landed is adopted as its own revision only when
    // the template holds exactly this editor's design without the page;
    // otherwise somebody else also wrote, and the next Save asks.
    const named = st.serverUpdatedAt ?? undefined;
    const pending = `${st.templateId}:${sceneId}`;
    const body = designSaveBody(st);
    const expected = { settings: body.settings, zones: zonesAfterPageDelete(body.zones, sceneId) };
    try {
      const send = () => deleteScene.mutateAsync({ sceneId, expectZones: count, expectedUpdatedAt: st.serverUpdatedAt });
      let res: { updatedAt?: unknown } | undefined;
      let adopt = true;
      if (named) {
        const out = await writeGuarded({
          named,
          send,
          readBack: () => apiFetch(`/templates/${st.templateId}`),
          holds: (now) => pageGone(now, sceneId),
          unansweredBefore: unansweredDeletes.has(pending),
          onUnanswered: () => unansweredDeletes.add(pending),
        });
        res = out.answer as { updatedAt?: unknown } | undefined;
        if (out.via === 'read-back') adopt = designMatches(out.answer, expected);
      } else {
        res = await send();
      }
      unansweredDeletes.delete(pending);
      // Another design (or a reload) is open now: its pages and its save
      // baseline are its own. The delete is in the server's copy, which that
      // design gets when it is next opened.
      if (!designStillOpen(design)) return;
      // Same change the API just made, before the refetch lands — otherwise
      // the store's own reconciliation would re-home the widgets instead.
      const store = useBuilderStore.getState();
      store.removePage(sceneId);
      // 2026-12-12 (owner-reported bug) — the delete is a design revision.
      // The editor held the revision it was based on (the server checked) and
      // has nothing unsaved (checked above), so it adopts the new one: its own
      // next Save must not be refused as "someone else changed this".
      if (adopt && typeof res?.updatedAt === 'string') store.setServerUpdatedAt(res.updatedAt);
    } catch (err) {
      if (err instanceof WriteUnconfirmed) {
        setError(t('deleteUnconfirmed'));
        return;
      }
      const e = err as { code?: string; body?: { code?: string; storedZoneCount?: unknown } } | null;
      const stored = e?.body?.storedZoneCount;
      const code = e?.code ?? e?.body?.code;
      if (code === 'TEMPLATE_SCENE_DELETE_COUNT_MISMATCH' && typeof stored === 'number') {
        setError(t('deleteCountChanged', { count: stored }));
      } else if (code === 'TEMPLATE_STALE') {
        setError(t('deleteStale'));
      } else {
        setError(t('errDelete'));
      }
    }
  }, [deleteScene, t, tTouch]);

  return {
    templateId,
    pages,
    /** The page a screen opens on (the marked one, or the first). */
    startPageId: start?.id ?? null,
    activeSceneId,
    setActiveSceneId,
    isFetching,
    busy: createScene.isPending || updateScene.isPending || deleteScene.isPending,
    adding: createScene.isPending,
    error,
    clearError: () => setError(null),
    addPage,
    renamePage,
    movePage,
    makeStartPage,
    deletePage,
  };
}
