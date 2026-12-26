/**
 * The few sentences said by code that is not a React component — the request
 * layer (`lib/api-client.ts`) and the failed-save toast — in the language on
 * screen. `I18nProvider` hands the catalog over whenever it changes; until
 * then, and for a sentence a catalog lacks, the English below is used.
 *
 * The English here and `requestErrors` in en.json are the same text (pinned by
 * request-errors.test.ts). Never branch on one of these sentences: branch on
 * the error's `status`, `code` or `unanswered`.
 */
export const REQUEST_ERRORS_EN = {
  notSaved: "That change didn't save — check your connection and try again.",
  offline: "Can't reach the server — check your connection and try again.",
  session: 'Your session expired — please sign in again.',
  server: 'The server had a problem saving that — please try again.',
  burst: "Several changes didn't save — connection trouble?",
  busy: 'The server is busy right now. Please try again in a moment.',
  reconnect: 'Can’t reconnect your session. Please try again.',
  sessionEnded: 'Session expired. Please log in again.',
  pendingReview: 'Part of this playlist is not approved. Decide it under Reviews, or delete that schedule.',
  screensBusy: 'Another change to these screens is being saved. Please try again in a moment.',
  fileDecided: 'Someone else has already decided this file.',
} as const;
export type RequestErrorKey = keyof typeof REQUEST_ERRORS_EN;

let active: Partial<Record<RequestErrorKey, string>> = {};

/** The whole message catalog now on screen. */
export function setRequestErrorCatalog(messages: unknown): void {
  active = (messages as { requestErrors?: typeof active } | null)?.requestErrors ?? {};
}

export function requestErrorText(key: RequestErrorKey): string {
  return active[key] || REQUEST_ERRORS_EN[key];
}

/** Refusals the web has its own words for. Any other shows the API's sentence. */
const WORDS_BY_CODE = new Map<unknown, RequestErrorKey>([
  // The API's answer when its database is overloaded; safe to try again.
  ['DATABASE_BUSY', 'busy'],
  ['SCHEDULE_TARGET_BUSY', 'screensBusy'],
  ['SCHEDULE_PENDING_REVIEW', 'pendingReview'],
  ['ASSET_NOT_PENDING', 'fileDecided'],
]);

/** What to say for a refusal's body in the language on screen, or null when only the API can say it. */
export function refusalText(body: unknown): string | null {
  const key = WORDS_BY_CODE.get((body as { code?: unknown } | null | undefined)?.code);
  return key ? requestErrorText(key) : null;
}
