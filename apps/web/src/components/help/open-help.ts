/**
 * Opens the in-app Help Center from anywhere (the Settings search's
 * "no results" state uses it). `detail.query` pre-fills the help search.
 * A window event, so a caller needs no shared store or prop drilling and
 * the always-mounted toolbar gains no subscription of its own.
 */
export const OPEN_HELP_EVENT = 'venueos:open-help';
export interface OpenHelpDetail {
  query?: string;
  /**
   * Where focus goes when Help closes. The opener itself is usually gone by
   * then (the palette's button unmounts with the palette), so it names the
   * control that opened IT.
   */
  returnFocusTo?: HTMLElement | null;
}
