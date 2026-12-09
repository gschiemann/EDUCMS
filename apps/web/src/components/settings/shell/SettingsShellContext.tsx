"use client";

/**
 * Settings Command Center — page contract + dirty-state coordination.
 *
 * Handoff §19.2: each category page provides title/description, scope,
 * editor content, dirty/save state, optional context modules and an
 * optional section status. The page registers those through
 * <SettingsPageFrame>; the shell (layout.tsx) reads them here to render the
 * shared header, the context rail and the dirty navigation guard (§9.2).
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import type { SettingsSectionId } from './registry';
import { registerUnsavedWork } from '@/lib/unsaved-work';
import { InsideSettingsShellContext, GuardedNavigateContext } from './inside-shell';

export type SettingsScopeKind = 'account' | 'organization' | 'location';
export type SettingsSectionStatus = 'attention' | 'error' | null;

export interface SettingsSearchItem {
  /** Field / setting label shown in the palette. */
  label: string;
  /** Extra synonyms. */
  keywords?: readonly string[];
  /** Anchor id inside the editor (scrolled into view + focused). */
  anchor?: string;
  /** Absolute href when the item lives on a nested route. */
  href?: string;
}

export interface SettingsSaveState {
  /** true, or a count of pending changes for "Save N changes". */
  dirty: boolean | number;
  saving?: boolean;
  onSave?: () => void | Promise<void>;
  onDiscard?: () => void;
}

/**
 * A form that lives inside a page (a card, a section) and saves with the page.
 *
 * ONE SAVE RULE (redesign R3, 2026-12-04): a text form never carries its own
 * Save button on a Settings page. It registers here, and the shell's one
 * Save / Discard bar, the leave-page prompt and the unsaved-work registry all
 * see it. `onSave` REJECTS when the save fails (or the input is not valid
 * yet): the bar then says so and the page stays dirty.
 */
export interface SettingsSaveParticipant {
  /** true, or a count of pending changes. */
  dirty: boolean | number;
  saving?: boolean;
  onSave: () => void | Promise<void>;
  onDiscard: () => void;
}

export interface SettingsPageRegistration {
  section: SettingsSectionId;
  title: string;
  description?: string;
  /** Breadcrumb tail for nested routes, e.g. "SSO". */
  subtitle?: string;
  scope?: { kind: SettingsScopeKind; label: string };
  /** Contextual secondary action rendered left of Discard/Save. */
  headerAction?: ReactNode;
  save?: SettingsSaveState;
  /** Context-rail modules (§6.6). Rendered in the rail ≥1280px, drawer below. */
  context?: ReactNode;
  searchItems?: readonly SettingsSearchItem[];
}

interface DirtyPrompt {
  href: string;
}

interface SettingsShellContextValue {
  page: SettingsPageRegistration | null;
  registerPage: (reg: SettingsPageRegistration | null) => void;
  statuses: Partial<Record<SettingsSectionId, SettingsSectionStatus>>;
  setSectionStatus: (id: SettingsSectionId, status: SettingsSectionStatus) => void;
  /** Navigate, running the dirty guard first. Use instead of router.push inside Settings. */
  navigate: (href: string) => void;
  dirtyPrompt: DirtyPrompt | null;
  resolveDirtyPrompt: (choice: 'save' | 'discard' | 'stay') => Promise<void>;
  /**
   * The page's own `save` and every registered form, as one state. Null when
   * nothing on the page can be saved (so no bar is drawn at all).
   */
  save: SettingsSaveState | null;
  /** The last Save did not go through. Cleared by the next Save or Discard. */
  saveFailed: boolean;
  /** Save everything that is dirty. Rejects when any part fails. */
  saveAll: () => Promise<void>;
  /** Put every dirty form back to what the server has. */
  discardAll: () => void;
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;
  /**
   * What had focus when the search was opened. Recorded by the setter,
   * because by the time the palette's own effects run its input has already
   * taken focus.
   */
  paletteOpenerRef: React.RefObject<HTMLElement | null>;
}

const SettingsShellContext = createContext<SettingsShellContextValue | null>(null);

/**
 * The STABLE half of the shell — registration only. Every function here is
 * a `useCallback` with no deps, so this context's value never changes after
 * mount and a consumer never re-renders because the page state moved.
 *
 * WHY (2026-09-02, found by three category agents independently):
 * `SettingsPageFrame` read `registerPage` off the full context. Registering
 * sets provider state → the full context value changes → the frame (a
 * consumer) re-renders → its parent page re-renders too when it consumes the
 * same context → inline `context` / `save` / `searchItems` props get new
 * identities → the frame's effect fires → registerPage → … until React threw
 * "Maximum update depth exceeded". Reading registration from a context that
 * cannot change breaks the cycle at the frame; `registerPage` bailing out on
 * a field-wise identical registration breaks it for a page that memoises.
 */
interface SettingsShellActions {
  registerPage: (reg: SettingsPageRegistration | null) => void;
  /** Page-side status reporting (index dot). Stable. */
  setSectionStatus: (id: SettingsSectionId, status: SettingsSectionStatus) => void;
  /** Dirty-guarded navigation. Stable (reads the live registration via a ref). */
  navigate: (href: string) => void;
  /** A form inside the page joins (or, with null, leaves) the shared Save. Stable. */
  registerSaveParticipant: (id: string, participant: SettingsSaveParticipant | null) => void;
}
const SettingsShellActionsContext = createContext<SettingsShellActions | null>(null);

const REGISTRATION_FIELDS = [
  'section', 'title', 'description', 'subtitle', 'headerAction', 'context', 'searchItems',
] as const;

/** Field-wise identity compare — cheap, and exactly what a memoised page produces. */
function sameRegistration(a: SettingsPageRegistration | null, b: SettingsPageRegistration | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  for (const k of REGISTRATION_FIELDS) if (a[k] !== b[k]) return false;
  if (a.scope?.kind !== b.scope?.kind || a.scope?.label !== b.scope?.label) return false;
  const sa = a.save, sb = b.save;
  if (!!sa !== !!sb) return false;
  if (sa && sb) {
    if (sa.dirty !== sb.dirty || sa.saving !== sb.saving || sa.onSave !== sb.onSave || sa.onDiscard !== sb.onDiscard) return false;
  }
  return true;
}

export function isDirty(save?: Pick<SettingsSaveState, 'dirty'> | null): boolean {
  if (!save) return false;
  return typeof save.dirty === 'number' ? save.dirty > 0 : !!save.dirty;
}

function dirtyCount(save?: Pick<SettingsSaveState, 'dirty'> | null): number {
  if (!save) return 0;
  return typeof save.dirty === 'number' ? Math.max(0, save.dirty) : save.dirty ? 1 : 0;
}

function sameParticipant(a: SettingsSaveParticipant | undefined, b: SettingsSaveParticipant | null): boolean {
  if (!a || !b) return !a && !b;
  return a.dirty === b.dirty && !!a.saving === !!b.saving && a.onSave === b.onSave && a.onDiscard === b.onDiscard;
}

export function SettingsShellProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [page, setPage] = useState<SettingsPageRegistration | null>(null);
  const [statuses, setStatuses] = useState<Partial<Record<SettingsSectionId, SettingsSectionStatus>>>({});
  const [dirtyPrompt, setDirtyPrompt] = useState<DirtyPrompt | null>(null);
  const [participants, setParticipants] = useState<Readonly<Record<string, SettingsSaveParticipant>>>({});
  const [saveFailed, setSaveFailed] = useState(false);
  const [savingAll, setSavingAll] = useState(false);
  const [paletteOpen, setPaletteOpenState] = useState(false);
  const paletteOpenerRef = useRef<HTMLElement | null>(null);
  const setPaletteOpen = useCallback((open: boolean) => {
    if (open && typeof document !== 'undefined') paletteOpenerRef.current = document.activeElement as HTMLElement | null;
    setPaletteOpenState(open);
  }, []);
  // The guard reads the LATEST registration without re-subscribing.
  const pageRef = useRef<SettingsPageRegistration | null>(null);
  pageRef.current = page;
  const participantsRef = useRef(participants);
  participantsRef.current = participants;
  /** Is anything on the page unsaved — the page's own save or any form in it? */
  const anyDirtyRef = useRef<() => boolean>(() => false);
  anyDirtyRef.current = () =>
    isDirty(pageRef.current?.save) || Object.values(participantsRef.current).some((p) => isDirty(p));
  // Focus is returned to the control that started a blocked navigation
  // when the operator chooses "Stay here" (§9.2).
  const initiatorRef = useRef<HTMLElement | null>(null);

  const registerPage = useCallback((reg: SettingsPageRegistration | null) => {
    // Returning the previous state makes React skip the re-render entirely.
    setPage((prev) => (sameRegistration(prev, reg) ? prev : reg));
  }, []);

  const setSectionStatus = useCallback((id: SettingsSectionId, status: SettingsSectionStatus) => {
    setStatuses((prev) => (prev[id] === status ? prev : { ...prev, [id]: status }));
  }, []);

  const registerSaveParticipant = useCallback((id: string, participant: SettingsSaveParticipant | null) => {
    setParticipants((prev) => {
      if (sameParticipant(prev[id], participant)) return prev;
      const next = { ...prev };
      if (participant) next[id] = participant;
      else delete next[id];
      return next;
    });
  }, []);

  /**
   * Save the page's own form, then every dirty form inside it, in the order
   * they registered. Every part is attempted even when an earlier one fails,
   * so one bad field does not hold back the rest; the call then REJECTS, and
   * whatever failed is still dirty and shows its own message.
   */
  const saveAll = useCallback(async () => {
    setSaveFailed(false);
    setSavingAll(true);
    let failed = false;
    try {
      const own = pageRef.current?.save;
      if (own?.onSave && isDirty(own)) {
        try { await own.onSave(); } catch { failed = true; }
      }
      for (const part of Object.values(participantsRef.current)) {
        if (!isDirty(part)) continue;
        try { await part.onSave(); } catch { failed = true; }
      }
    } finally {
      setSavingAll(false);
    }
    if (failed) {
      setSaveFailed(true);
      throw new Error('settings-save-failed');
    }
  }, []);

  const discardAll = useCallback(() => {
    setSaveFailed(false);
    const own = pageRef.current?.save;
    if (isDirty(own)) own?.onDiscard?.();
    for (const part of Object.values(participantsRef.current)) {
      if (isDirty(part)) part.onDiscard();
    }
  }, []);

  const navigate = useCallback(
    (href: string) => {
      if (anyDirtyRef.current()) {
        initiatorRef.current = (typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null);
        setDirtyPrompt({ href });
        return;
      }
      router.push(href);
    },
    [router],
  );

  // The page-facing half. Every member is a stable useCallback, so a page
  // that reads ONLY this context never re-renders because the shell's
  // registration/state moved — which is what makes inline frame props safe.
  const actions = useMemo<SettingsShellActions>(
    () => ({ registerPage, setSectionStatus, navigate, registerSaveParticipant }),
    [registerPage, setSectionStatus, navigate, registerSaveParticipant],
  );

  const resolveDirtyPrompt = useCallback(
    async (choice: 'save' | 'discard' | 'stay') => {
      const prompt = dirtyPrompt;
      setDirtyPrompt(null);
      if (!prompt) return;
      if (choice === 'stay') {
        initiatorRef.current?.focus?.();
        initiatorRef.current = null;
        return;
      }
      if (choice === 'save') {
        try {
          await saveAll();
        } catch {
          // The page keeps its input and shows its own error summary (§13.1);
          // never navigate away from a failed save.
          return;
        }
        router.push(prompt.href);
        return;
      }
      discardAll();
      router.push(prompt.href);
    },
    [dirtyPrompt, router, saveAll, discardAll],
  );

  // Browser-level guard (refresh / close tab / external link) while dirty.
  // The same answer feeds the unsaved-work registry, so a deploy never
  // reloads a dirty settings page on its own (StaleBundleWatcher).
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (!anyDirtyRef.current()) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    const unregister = registerUnsavedWork(() => anyDirtyRef.current());
    return () => {
      window.removeEventListener('beforeunload', handler);
      unregister();
    };
  }, []);

  // One state for the bar. `dirty` is the number of pending changes.
  const ownSave = page?.save;
  const save = useMemo<SettingsSaveState | null>(() => {
    const parts = Object.values(participants);
    if (!ownSave && parts.length === 0) return null;
    const all = ownSave ? [ownSave, ...parts] : parts;
    const count = all.reduce((n, p) => n + dirtyCount(p), 0);
    // A count only when every dirty part reports one; `true` otherwise, so the
    // button never claims "Save 1 change" for a form that only knows "dirty".
    const counted = all.every((p) => !isDirty(p) || typeof p.dirty === 'number');
    return {
      dirty: counted ? count : count > 0,
      saving: savingAll || !!ownSave?.saving || parts.some((p) => !!p.saving),
      onSave: saveAll,
      onDiscard: discardAll,
    };
  }, [ownSave, participants, savingAll, saveAll, discardAll]);

  // A failed save stops being news once nothing is dirty any more.
  const nothingDirty = !isDirty(save);
  useEffect(() => {
    if (nothingDirty) setSaveFailed(false);
  }, [nothingDirty]);

  const value = useMemo<SettingsShellContextValue>(
    () => ({
      page,
      registerPage,
      statuses,
      setSectionStatus,
      navigate,
      dirtyPrompt,
      resolveDirtyPrompt,
      save,
      saveFailed,
      saveAll,
      discardAll,
      paletteOpen,
      setPaletteOpen,
      paletteOpenerRef,
    }),
    [page, registerPage, statuses, setSectionStatus, navigate, dirtyPrompt, resolveDirtyPrompt, save, saveFailed, saveAll, discardAll, paletteOpen, setPaletteOpen],
  );

  return (
    <InsideSettingsShellContext.Provider value>
      <SettingsShellActionsContext.Provider value={actions}>
        <GuardedNavigateContext.Provider value={navigate}>
          <SettingsShellContext.Provider value={value}>{children}</SettingsShellContext.Provider>
        </GuardedNavigateContext.Provider>
      </SettingsShellActionsContext.Provider>
    </InsideSettingsShellContext.Provider>
  );
}

/** Registration only — never re-renders the caller when page state changes. */
export function useSettingsShellActions(): SettingsShellActions {
  const ctx = useContext(SettingsShellActionsContext);
  if (!ctx) {
    throw new Error('useSettingsShellActions must be used inside /[schoolId]/settings (SettingsShellProvider)');
  }
  return ctx;
}

export function useSettingsShell(): SettingsShellContextValue {
  const ctx = useContext(SettingsShellContext);
  if (!ctx) {
    throw new Error('useSettingsShell must be used inside /[schoolId]/settings (SettingsShellProvider)');
  }
  return ctx;
}

/**
 * A form inside a Settings page joins the page's one Save / Discard bar.
 *
 *   const { managed } = useSettingsSave('screen-pin', { dirty, saving, onSave, onDiscard });
 *   …
 *   {!managed && <Button onClick={onSave}>Save</Button>}
 *
 * `managed` is true inside the Settings shell: draw NO Save button of your
 * own. Outside it (the card reused on another page) it is false and the card
 * keeps its own button. `onSave` must reject when the save fails or the input
 * is not valid yet, and show its own message next to the field.
 *
 * The callbacks may be new functions every render: the registration holds a
 * stable wrapper, so it only re-registers when `dirty` or `saving` moves.
 */
export function useSettingsSave(id: string, participant: SettingsSaveParticipant): { managed: boolean } {
  const actions = useContext(SettingsShellActionsContext);
  const register = actions?.registerSaveParticipant;
  const latest = useRef(participant);
  latest.current = participant;
  const stable = useRef({
    onSave: () => latest.current.onSave(),
    onDiscard: () => latest.current.onDiscard(),
  });
  const { dirty, saving } = participant;
  useEffect(() => {
    register?.(id, { dirty, saving, onSave: stable.current.onSave, onDiscard: stable.current.onDiscard });
  }, [register, id, dirty, saving]);
  useEffect(() => () => register?.(id, null), [register, id]);
  return { managed: !!register };
}

/** Non-throwing variant for components that may render outside Settings. */
export function useOptionalSettingsShell(): SettingsShellContextValue | null {
  return useContext(SettingsShellContext);
}
