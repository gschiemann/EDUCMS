'use client';

/**
 * use-deployed-bundle — what bundle is this deployment serving right now?
 * (2026-09-21)
 *
 * ── WHY A HOOK, AND WHY NOW ─────────────────────────────────────────────
 * Three dashboard surfaces each carried their own byte-identical copy of
 * this fetch (the Screens page, Fleet Command Center, and the mobile fleet
 * view). That was survivable while the answer was one field. It stopped
 * being survivable the moment the answer became TWO fields that must be read
 * together: a copy that reads only `sha` grades every screen against an
 * identity the player does not reload on, which is exactly the bug this
 * change exists to kill ("App current 5/18" on a healthy fleet — Greg,
 * 2026-09-21: "why does every screen say resync on it"). One definition, so
 * a surface cannot silently keep half of it.
 *
 * ── THE TWO FIELDS ──────────────────────────────────────────────────────
 *   sha       — the git commit. Moves on EVERY commit, including ones that
 *               cannot change a single downloaded byte.
 *   bundleId  — a hash of the client-bundle build inputs
 *               (apps/web/scripts/build-info.cjs). Moves only when what the
 *               browser downloads can actually differ, and is therefore the
 *               identity the player decides to reload on.
 * `deriveBundleSkew` prefers `bundleId` when both sides report one and falls
 * back to `sha` otherwise — see `components/screens/bundleSkew.ts`.
 *
 * ── FAIL CLOSED ─────────────────────────────────────────────────────────
 * Both values stay null until a 2xx parses. A null deployed identity grades
 * every row 'unknown', which renders NOTHING — never a fleet-wide "out of
 * date" accusation off a failed fetch. `bundleId` is independently nullable:
 * a build that never ran the prebuild step reports `sha` only, and the skew
 * comparison falls back to it exactly as it behaved before this hook.
 *
 * ── CADENCE ─────────────────────────────────────────────────────────────
 * ONCE on mount, no interval — deliberately (plus once per deploy that the
 * app-wide watcher's own check reports — see `DEPLOYED_BUILD_EVENT`). The app-wide StaleBundleWatcher
 * owns mid-session deploys, and the mobile-performance standard forbids
 * adding pollers to always-mounted dashboard chrome. Do not turn this into a
 * timer.
 */

import { useEffect, useRef, useState } from 'react';
import { parseBundleHistory, type BundleHistory } from '@/components/screens/bundleSkew';

/**
 * Fired by the app-wide StaleBundleWatcher (`components/layout`) each time its
 * own visible-only check reads `/api/build-info`, with the deployed `sha`.
 * When that differs from what this hook holds, the hook reads the build again
 * — ONE extra request per deploy per open Screens tab, never a timer of its
 * own (2026-12-11). Why it matters now: the pending-vs-missed verdict looks
 * the screen's commit up in the build's history, and a tab still holding the
 * previous deploy's history would not find a screen that already took the
 * newer build — and would read it as "older than the whole window".
 */
export const DEPLOYED_BUILD_EVENT = 'venueos:deployed-build';

export interface DeployedBundle {
  /** Deployed git commit SHA (short form), or null if unknown. */
  sha: string | null;
  /** Deployed client-bundle identity, or null if this build stamped none. */
  bundleId: string | null;
  /**
   * When each recent build was replaced (2026-12-11, `scripts/build-info.cjs`)
   * — what lets the Screens page tell an update still waiting for its window
   * from one a screen has missed. Null until read, on a build that stamped
   * none, and while a newer deploy is being re-read: null keeps every pending
   * update quiet, never a false "missed".
   */
  history: BundleHistory | null;
}

const UNKNOWN: DeployedBundle = { sha: null, bundleId: null, history: null };

export function useDeployedBundle(): DeployedBundle {
  const [deployed, setDeployed] = useState<DeployedBundle>(UNKNOWN);
  const shaRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let generation = 0;
    const load = async () => {
      const mine = ++generation;
      try {
        const r = await fetch('/api/build-info?history=1', { cache: 'no-store' });
        if (!r.ok || cancelled || mine !== generation) return;
        const j = await r.json();
        if (cancelled || mine !== generation) return;
        // Each field independently: a payload with a sha and no bundleId is
        // the normal shape for a build that skipped the prebuild step, and
        // must still deliver the sha.
        const sha = typeof j?.sha === 'string' ? j.sha : null;
        shaRef.current = sha;
        setDeployed({
          sha,
          bundleId: typeof j?.bundleId === 'string' ? j.bundleId : null,
          history: parseBundleHistory(j?.bundleHistory),
        });
      } catch {
        /* fail closed — no chip beats a false accusation */
      }
    };
    void load();

    const onDeployed = (e: Event) => {
      const sha = (e as CustomEvent<{ sha?: unknown }>).detail?.sha;
      if (typeof sha !== 'string' || !sha || sha === shaRef.current) return;
      shaRef.current = sha;
      // Until the new build is read, no history: quiet, never "missed".
      setDeployed((d) => (d.history ? { ...d, history: null } : d));
      void load();
    };
    try { window.addEventListener(DEPLOYED_BUILD_EVENT, onDeployed); } catch { /* no window */ }
    return () => {
      cancelled = true;
      try { window.removeEventListener(DEPLOYED_BUILD_EVENT, onDeployed); } catch { /* no window */ }
    };
  }, []);

  return deployed;
}
