/**
 * screenEventCopy — one plain-English name per screen-history event.
 *
 * Extracted from ProofDrawer (2026-08-31) so the Network Atlas device drawer
 * reads the SAME words for the same event. Two copies of this map is how a
 * product ends up telling an operator two different stories about one row.
 *
 * Engineer-speak is banned on every surface that renders these: an operator
 * reading their own screen's history should never meet the wire vocabulary.
 */

import type { ScreenEventKind } from '@/hooks/use-api';
import type { FleetT } from './fleetCommand';

/** Every kind with a line of its own under `fleetCommand.event.*`. */
const KNOWN: Record<ScreenEventKind, true> = {
  'refresh-requested': true,
  'auto-refresh-requested': true,
  'refresh-acked': true,
  'repair-required': true,
  'credential-restored': true,
  'app-relaunch': true,
  'page-reload': true,
  'update-applied': true,
  'ota-download': true,
  'ota-install': true,
  'ota-installed': true,
  'ota-failed': true,
  'emergency-start': true,
  'emergency-clear': true,
  'engine-start': true,
  'engine-stop': true,
  'engine-swap': true,
  'rendition-swap': true,
  'display-schedule': true,
};

/**
 * Never blank: an unrecognised kind still gets an honest, non-technical line.
 * `t` is `useTranslations('fleetCommand')`.
 */
export function eventCopy(kind: ScreenEventKind, t: FleetT): string {
  return t(`event.${KNOWN[kind] ? kind : 'unknown'}`);
}
