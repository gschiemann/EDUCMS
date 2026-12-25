/**
 * What a playlist's pickers may offer: only what a screen plays. The player
 * leaves audio out of the rotation (player/unplayableMedia.ts `playerCanShow`,
 * the one rule), so audio is neither listed nor uploaded from here. The Media
 * Library still takes it (alert broadcasts play it).
 */
import { libraryAccept, type UploadKind } from '@/lib/upload-accept';

export { playerCanShow as playlistCanPlay } from '@/app/player/unplayableMedia';

export const PLAYLIST_UPLOAD_KINDS: readonly UploadKind[] = ['image', 'video', 'pdf'];
export const PLAYLIST_ACCEPT = libraryAccept(PLAYLIST_UPLOAD_KINDS);
