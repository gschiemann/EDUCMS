import type { SubmissionRow } from '@/hooks/use-api';

/** What a submission is about: its playlists by name, or how many files it holds. `t` = `reviewsPage`. */
export function submissionTitle(
  t: (key: 'filesCount' | 'submissionFallback', values?: { count: number }) => string,
  s: Pick<SubmissionRow, 'playlistNames' | 'assetIds'>,
): string {
  if (s.playlistNames?.length) return s.playlistNames.join(', ');
  return s.assetIds.length ? t('filesCount', { count: s.assetIds.length }) : t('submissionFallback');
}
