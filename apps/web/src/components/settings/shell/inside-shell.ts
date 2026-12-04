"use client";

/**
 * "Am I drawn inside the Settings shell?" — one boolean, in a module of its
 * own. `primitives.tsx` is compiled into every Settings page's chunk; reading
 * the answer from `SettingsShellContext` pulled the whole provider into each
 * of them (measured: +164 KB summed over the build). This file is a few
 * hundred bytes, and a component that reads it does not re-render when the
 * shell's own state (dirty, saving, search) changes.
 */
import { createContext, useContext } from 'react';

export const InsideSettingsShellContext = createContext(false);

export function useInsideSettingsShell(): boolean {
  return useContext(InsideSettingsShellContext);
}

/**
 * Is this account one location, with no organization above it and no
 * locations under it? Filled by `SingleLocationProvider` (the Settings
 * layout); `false` anywhere else and while the answer is not known.
 */
export const SingleLocationContext = createContext(false);

/**
 * The shell's guarded navigation ("you have unsaved changes"), or null outside
 * Settings. The kit's link-shaped `Button` goes through it, so a link on a
 * page cannot drop what was typed. A function that never changes identity.
 */
export const GuardedNavigateContext = createContext<((href: string) => void) | null>(null);

export function useGuardedNavigate(): ((href: string) => void) | null {
  return useContext(GuardedNavigateContext);
}

export function useSingleLocation(): boolean {
  return useContext(SingleLocationContext);
}
