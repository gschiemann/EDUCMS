/**
 * A place in the page for "Report a problem" (2026-12-04).
 *
 * The floating button is fixed to a corner, so on a phone it always sits on
 * top of something: right-aligned row actions in one corner, left-aligned
 * filters in the other. A page can offer a slot instead; while one exists the
 * button is drawn there, in the flow of the page, and nothing floats.
 *
 * A module-level store read with useSyncExternalStore, so neither side needs
 * a provider and the always-mounted button gains no effect of its own.
 */
let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();

/** Ref callback for the element that hosts the button (null on unmount). */
export function registerBugReportSlot(el: HTMLElement | null): void {
  if (slot === el) return;
  slot = el;
  listeners.forEach((l) => l());
}

export function subscribeBugReportSlot(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getBugReportSlot(): HTMLElement | null {
  return slot;
}

export function getServerBugReportSlot(): null {
  return null;
}
