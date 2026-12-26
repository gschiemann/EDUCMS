/**
 * Submissions as the server sends them (GET /submissions and /submissions/:id,
 * `apps/api/src/submissions/submissions.controller.ts`), and the address bar as
 * Next's router sees it.
 */
import { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
for (const name of ['pushState', 'replaceState'] as const) {
  const original = window.history[name].bind(window.history);
  // What Next's router does: a changed address re-renders useSearchParams.
  window.history[name] = (...args: Parameters<History['pushState']>) => {
    original(...args);
    listeners.forEach((l) => l());
  };
}
/** Stands in for `next/navigation`'s useSearchParams. */
export const useSearch = () => new URLSearchParams(
  useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => window.location.search),
);

export const file = (id: string, status = 'PUBLISHED', mimeType = 'image/jpeg') => ({
  id, originalName: `${id}.jpg`, fileUrl: `https://files.example.test/${id}.jpg`, mimeType, status,
});
export const item = (id: string, asset: any, over: any = {}) => ({
  id: `item-${id}`, asset, templateId: null, template: null, durationMs: 10_000, daysOfWeek: null, timeStart: null, timeEnd: null, ...over,
});
export const rule = (id: string, screenName: string, over: any = {}) => ({
  id, playlistId: 'pl', mode: 'replace', startTime: '2026-01-01T00:00:00Z', endTime: null, daysOfWeek: null, timeStart: null, timeEnd: null,
  screen: { id: screenName, name: screenName }, screenGroup: null, ...over,
});
export function submission(over: any = {}) {
  const row = {
    id: 'sub-1', tenantId: 'cafe', submittedById: 'leo', submittedBy: { id: 'leo', email: 'leo.with.a.long.name@riverside-grill.example' }, status: 'PENDING',
    note: null, reviewerNote: null, notifyUserIds: [], assetIds: [], playlistIds: ['pl'], scheduleIds: ['r1'],
    decidedAt: null, decidedById: null, decidedBy: null, createdAt: '2026-12-26T09:00:00Z', playlistNames: ['Winter drinks'], ...over,
  };
  const detail = {
    ...row, revision: 'rev-1', nothingToShowPlaylistIds: [], assets: [],
    playlists: [{ id: 'pl', name: 'Winter drinks', template: null, items: [item('a', file('mulled-wine', 'PENDING_APPROVAL'))] }],
    schedules: [rule('r1', 'Counter')], ...over,
  };
  return { row, detail };
}
/** The page's `params`, already there: `use()` does not have to wait for them. */
export const pageParams = () => Object.assign(Promise.resolve({ schoolId: 'cafe' }), { status: 'fulfilled', value: { schoolId: 'cafe' } });
