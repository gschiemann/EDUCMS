/**
 * The address a notification opens. A decision on a submission used to be sent
 * with a link to `/submissions/<id>`, a page that never existed; those
 * notifications are still in people's lists (2026-12-26).
 */
export function notificationHref(link: string, place: string | null | undefined): string {
  const path = link.replace(/^\/submissions\/([^/?#]+)$/, '/reviews?id=$1');
  return path.startsWith('/') && place ? `/${place}${path}` : path;
}
