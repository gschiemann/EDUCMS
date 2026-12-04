/**
 * /[schoolId]/settings/usb — preserved old URL (handoff §8).
 *
 * There are no USB settings any more. This route re-exports
 * /[schoolId]/settings/player/offline, which sends the visitor to Playlists
 * (`?from=usb`, where a one-line hint says "Download to USB" is on every
 * playlist). `registry.ts` lists `usb` under HIDDEN_ROUTE_SECTIONS so the
 * shell still knows which page the address belonged to.
 */
export { default } from '../player/offline/page';
