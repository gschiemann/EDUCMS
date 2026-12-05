/**
 * statusCopy.ts — the Screens page's status words as catalogue references.
 *
 * `deriveScreenStatus` is pure (no React, no `t`), so each descriptor carries
 * its English AND a catalogue reference (`OpsMessage`); the row renders
 * `t(key, values)` when a reference exists. Before this file most states only
 * had English, so a Spanish or Chinese operator read "Offline", "Content
 * behind" or "Can’t confirm picture yet" next to translated chrome.
 *
 * `STATUS_COPY_EN` must equal en.json, and es / zh must carry every key —
 * `__tests__/statusCopy.test.ts` holds them together.
 */
import type { OpsMessage } from '../contentDownload';

export const STATUS_COPY_EN = {
  'screens.status.alertUnconfirmed': 'Showing alert · server contact lost',
  'screens.status.alertUnconfirmedDetail':
    'This screen is holding an emergency alert it has not been able to re-confirm with the server. Holding is correct — but an all-clear cannot reach it until it reconnects.',
  'screens.status.notPainting': 'No picture confirmed',
  'screens.status.notPaintingDetail':
    'The screen is answering, but it has not confirmed a picture for over five minutes. Send it a resync; if that does not help, someone should look at the panel.',
  'screens.status.mediaStalled': 'Video stuck · fixing itself',
  'screens.status.mediaStalledDetail':
    'The screen is alive, but its current video has not advanced. The player is recovering on its own — reload, then skip the item.',
  'screens.status.revoked': 'Access removed',
  'screens.status.revokedDetail': 'This screen’s access was revoked. Pair it again to bring it back.',
  'screens.status.pending': 'Waiting for first check-in',
  'screens.status.pendingDetail': 'This screen is paired but has not checked in yet. Finish setup on the device.',
  'screens.status.offline': 'Offline',
  'screens.status.offlineDetailNoAge': 'This screen is not answering. Check its power and network at the site.',
  'screens.status.repairRequired': 'Device trust needs repair',
  'screens.status.repairRequiredDetail':
    'The screen is using a temporary credential, so the server cannot accept its picture reports or update acknowledgements. Open Actions and tap Restore trust. The screen must prove its credential on its next check-in before recovery is confirmed.',
  'screens.status.contentBehind': 'Content behind',
  'screens.status.contentBehindEvidence': 'Reported: update not confirmed',
  'screens.status.appUpdating': 'Web player update available',
  'screens.status.appUpdatingEvidence': 'Content is playing on the previous player build',
  'screens.status.appUpdatingDetail':
    'A newer web player is available. It applies when playback is idle or an operator refreshes this screen. Live content keeps playing. This is separate from the installed Android app version.',
  'screens.status.confirming': 'Confirming picture…',
  'screens.status.confirmingDetail':
    'The screen paused its picture check-ins a moment ago — usually a reload or an update in progress. This becomes an alert only if it stays quiet past five minutes.',
  'screens.status.staleChronicDetail':
    'This screen has not confirmed a picture in over 48 hours. Long-idle screens and older player versions both land here — worth a look when convenient.',
  'screens.status.paused': 'Paused on the screen',
  'screens.status.pausedDetail':
    'Someone paused playback on the screen itself (remote: Back, then Stop). The scheduled content is still assigned and plays again as soon as Resume is pressed on the screen.',
  'screens.status.idle': 'Screen on · nothing scheduled',
  'screens.status.idleDetail': 'The screen is on and working — there is just no content scheduled for it yet.',
  'screens.status.unknown': 'Can’t confirm picture yet',
  'screens.status.unknownDetail':
    'This screen’s player app is too old to confirm its picture, or it just paired. Not a failure — update the player app to get picture confirmations.',
  'screens.status.current': 'Current',
  'screens.status.currentDetail': 'This screen is running the latest app version and confirmed a fresh picture.',
} as const;

export type StatusCopyKey = keyof typeof STATUS_COPY_EN;

/** One fixed status line: its English and its catalogue reference. */
export function statusCopy(key: StatusCopyKey): { en: string; message: OpsMessage } {
  return { en: STATUS_COPY_EN[key], message: { key } };
}

/**
 * An age a sentence can carry in any language: the catalogue messages that
 * take one select on `unit` and pluralise on `count`. `unit: 'none'` means
 * the age is unknown (the message's `other` branch says "a moment").
 */
export type AgeUnit = 'second' | 'minute' | 'hour' | 'day' | 'none';

export function ageParts(atMs: number | null | undefined, now: number): { unit: AgeUnit; count: number } {
  if (atMs == null || !Number.isFinite(atMs)) return { unit: 'none', count: 0 };
  const sec = Math.floor((now - atMs) / 1000);
  if (sec < 0) return { unit: 'none', count: 0 };
  if (sec < 60) return { unit: 'second', count: sec };
  const min = Math.floor(sec / 60);
  if (min < 60) return { unit: 'minute', count: min };
  const hr = Math.floor(min / 60);
  if (hr < 24) return { unit: 'hour', count: hr };
  return { unit: 'day', count: Math.floor(hr / 24) };
}

/** Row action verbs → catalogue keys (`ActionVerb` stays the English enum). */
export const ACTION_KEYS = {
  Resync: 'screens.action.resync',
  Retry: 'screens.action.retry',
  Troubleshoot: 'screens.action.troubleshoot',
  'Re-pair': 'screens.action.repair',
  'Set up': 'screens.action.setUp',
  View: 'screens.action.view',
} as const;

/** Filter chips → catalogue keys. */
export const FILTER_KEYS = {
  all: 'screens.filter.all',
  attention: 'screens.filter.attention',
  'content-behind': 'screens.filter.contentBehind',
  'push-delayed': 'screens.filter.pushDelayed',
  offline: 'screens.filter.offline',
} as const;
