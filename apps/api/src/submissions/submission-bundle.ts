/**
 * What a submission would put on the screens, read ONE way for the person who
 * looks at it (`GET /submissions/:id`) and for the decision (`POST …/approve`).
 *
 * WHY (2026-12-26, a customer's second week). An Editor made a playlist with a
 * photo of their own and sent it for review. The photo itself was still waiting
 * in another queue; the submission did not say so and the decision did not
 * look. "Approve & publish" switched the running content off and a playlist on
 * whose only file no screen may show: a black screen, and the Editor was told
 * "Content is now live."
 *
 * Two rules follow.
 *   1. Approving a submission approves the files in it, so the reviewer is
 *      shown every one of them, the waiting ones marked.
 *   2. What goes live is what the reviewer saw. The page sends back the
 *      `revision` it was given. A playlist, a file, a template or a schedule
 *      that changed since gives another one, and nothing is written.
 */

import { createHash } from 'crypto';
import { AppRole } from '@cms/database';
import { PLAYLIST_ITEM_TEMPLATE_SELECT } from '../playlists/playlist-template-select';

/**
 * `updatedAt` stands for the whole design: every write to a template, its zones
 * or its scenes moves it, also for what the reviewer's preview leaves out (what
 * a button does, the idle reset, the brand kit).
 */
const TEMPLATE_SELECT = { ...PLAYLIST_ITEM_TEMPLATE_SELECT, updatedAt: true } as const;

/** Comma-separated column → ids. */
export const fromCsv = (s: string | null | undefined): string[] =>
  (s || '').split(',').map((x) => x.trim()).filter(Boolean);
/** Ids → comma-separated column, each once. */
export const toCsv = (ids: readonly string[] | undefined | null): string =>
  [...new Set((ids || []).map((s) => s.trim()).filter(Boolean))].join(',');

export interface BundledFile {
  id: string;
  originalName: string | null;
  fileUrl: string;
  status: string;
}

export interface BundledItem {
  id: string;
  assetId: string | null;
  templateId: string | null;
  durationMs: number;
  sequenceOrder: number;
  daysOfWeek: string | null;
  timeStart: string | null;
  timeEnd: string | null;
  transitionType: string | null;
  muted: boolean;
  asset: BundledFile | null;
  template: unknown;
}

export interface BundledPlaylist {
  id: string;
  name: string;
  templateId: string | null;
  items: BundledItem[];
  template: unknown;
}

export interface BundledSchedule {
  id: string;
  playlistId: string;
  screenId: string | null;
  screenGroupId: string | null;
  mode: string;
  daysOfWeek: string | null;
  timeStart: string | null;
  timeEnd: string | null;
  priority: number;
  startTime: Date;
  endTime: Date | null;
  mutedOverride: boolean | null;
}

export interface SubmissionBundle {
  /** Files sent for review by themselves. */
  assets: BundledFile[];
  /** The playlists sent for review and the ones the schedules play. */
  playlists: BundledPlaylist[];
  schedules: BundledSchedule[];
}

const WAITING = 'PENDING_APPROVAL';
/** What a screen may show once this submission is approved. */
const SHOWABLE: ReadonlySet<string> = new Set(['PUBLISHED', WAITING]);

export async function readSubmissionBundle(
  client: any,
  tenantId: string,
  sub: { assetIds: string | null; playlistIds: string | null; scheduleIds: string | null },
): Promise<SubmissionBundle> {
  const assetIds = fromCsv(sub.assetIds);
  const scheduleIds = fromCsv(sub.scheduleIds);
  const schedules: BundledSchedule[] = scheduleIds.length
    ? await client.schedule.findMany({
        where: { id: { in: scheduleIds }, tenantId },
        include: {
          playlist: { select: { id: true, name: true } },
          screen: { select: { id: true, name: true } },
          screenGroup: { select: { id: true, name: true } },
        },
        orderBy: { id: 'asc' },
      })
    : [];
  const playlistIds = [...new Set([...fromCsv(sub.playlistIds), ...schedules.map((s) => s.playlistId)])];
  const [assets, playlists] = await Promise.all([
    assetIds.length
      ? client.asset.findMany({ where: { id: { in: assetIds }, tenantId }, orderBy: { id: 'asc' } })
      : [],
    playlistIds.length
      ? client.playlist.findMany({
          where: { id: { in: playlistIds }, tenantId },
          include: {
            items: {
              include: { asset: true, template: { select: TEMPLATE_SELECT } },
              orderBy: { sequenceOrder: 'asc' },
            },
            template: { select: TEMPLATE_SELECT },
          },
          orderBy: { id: 'asc' },
        })
      : [],
  ]);
  return { assets, playlists, schedules };
}

/** The files nobody has approved yet that go live with this submission, each once. */
export function filesWaiting(bundle: SubmissionBundle): BundledFile[] {
  const all = [...bundle.assets, ...bundle.playlists.flatMap((p) => p.items.flatMap((i) => (i.asset ? [i.asset] : [])))];
  return [...new Map(all.filter((a) => a.status === WAITING).map((a) => [a.id, a] as const)).values()];
}

/**
 * The playlists that would go on a screen with nothing a screen may show: they
 * are empty, or every file in them was rejected. Publishing one switches the
 * running content off and leaves the screen black.
 */
export function playlistsWithNothingToShow(bundle: SubmissionBundle): BundledPlaylist[] {
  const scheduled = new Set(bundle.schedules.map((s) => s.playlistId));
  return bundle.playlists.filter(
    (p) => scheduled.has(p.id) && !p.templateId && !p.items.some((i) => i.templateId || (i.asset && SHOWABLE.has(i.asset.status))),
  );
}

/**
 * One value for everything the reviewer decides about. Left out on purpose:
 * names, and a waiting file that somebody approved in the meantime — neither
 * makes the decision a different one.
 */
export function bundleRevision(bundle: SubmissionBundle): string {
  const file = (a: BundledFile) => [a.id, a.fileUrl, SHOWABLE.has(a.status)];
  const seen = {
    assets: bundle.assets.map(file),
    playlists: bundle.playlists.map((p) => [
      p.id,
      p.templateId,
      p.template,
      p.items.map((i) => [
        i.asset ? file(i.asset) : i.assetId,
        i.templateId,
        i.template,
        i.durationMs,
        i.daysOfWeek,
        i.timeStart,
        i.timeEnd,
        i.transitionType,
        i.muted,
      ]),
    ]),
    schedules: bundle.schedules.map((s) => [
      s.id,
      s.playlistId,
      s.screenId,
      s.screenGroupId,
      s.mode,
      s.daysOfWeek,
      s.timeStart,
      s.timeEnd,
      s.priority,
      s.startTime,
      s.endTime,
      s.mutedOverride,
    ]),
  };
  return createHash('sha256').update(JSON.stringify(seen)).digest('hex').slice(0, 32);
}

/**
 * Of these schedules, the ones an Editor staged and no admin has approved:
 * waiting for review, sent back, or never sent (the request that files the
 * submission can fail after the draft was saved).
 */
export async function unapprovedDrafts(tx: any, tenantId: string, scheduleIds: string[]): Promise<string[]> {
  if (!scheduleIds.length) return [];
  const requests: Array<{ status: string; scheduleIds: string | null }> = await tx.submission.findMany({
    where: { tenantId, OR: scheduleIds.map((id) => ({ scheduleIds: { contains: id } })) },
    select: { status: true, scheduleIds: true },
  });
  const named = (approved: boolean) =>
    new Set(requests.filter((r) => (r.status === 'APPROVED') === approved).flatMap((r) => fromCsv(r.scheduleIds)));
  const approved = named(true);
  const undecidedOrRejected = named(false);
  const open = scheduleIds.filter((id) => !approved.has(id));
  const neverSent = open.filter((id) => !undecidedOrRejected.has(id));
  const staged: Array<{ targetId: string | null }> = neverSent.length
    ? await tx.auditLog.findMany({
        where: { tenantId, action: 'SCHEDULE_CREATED', targetId: { in: neverSent }, user: { role: AppRole.CONTRIBUTOR } },
        select: { targetId: true },
      })
    : [];
  const byEditor = new Set(staged.map((a) => a.targetId));
  return open.filter((id) => undecidedOrRejected.has(id) || byEditor.has(id));
}

/**
 * ONE OPEN REQUEST PER PERSON AND PLAYLIST (2026-12-26). One "Send for review"
 * used to leave two or more rows in the queue: the approval gate filed one per
 * schedule and the page then filed its own for all of them. Approving one and
 * rejecting the leftover told the Editor that content already on the wall had
 * been rejected.
 *
 * So a request joins the open one its author already has for the same playlist:
 * the ids are added, the newest note counts, and schedules that no longer exist
 * (a draft sent again replaces its earlier row) drop out. Runs under a lock per
 * author, because the page sends its schedules side by side. A request somebody
 * is deciding at this moment is left alone (the row is no longer PENDING) and a
 * new one is made.
 */
export async function fileSubmission(
  tx: any,
  input: {
    tenantId: string;
    userId: string;
    note: string | null;
    reviewerIds: string[];
    assetIds: string[];
    playlistIds: string[];
    scheduleIds: string[];
  },
): Promise<{ submission: any; joined: boolean }> {
  const { tenantId, userId } = input;
  if (typeof tx.$executeRaw === 'function') {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`submission:${tenantId}:${userId}`}, 0))`;
  }
  const wanted = new Set(input.playlistIds);
  const open: any[] = wanted.size
    ? (
        await tx.submission.findMany({
          where: { tenantId, submittedById: userId, status: 'PENDING' },
          orderBy: { createdAt: 'asc' },
        })
      ).filter((s: any) => fromCsv(s.playlistIds).some((id) => wanted.has(id)))
    : [];

  if (open.length) {
    const [first, ...others] = open;
    const joined = [...open.flatMap((s) => fromCsv(s.scheduleIds)), ...input.scheduleIds];
    const alive: Array<{ id: string }> = joined.length
      ? await tx.schedule.findMany({ where: { id: { in: joined }, tenantId }, select: { id: true } })
      : [];
    const aliveIds = new Set(alive.map((s) => s.id));
    const data = {
      note: input.note ?? open.map((s) => s.note).filter(Boolean).pop() ?? null,
      notifyUserIds: toCsv([...open.flatMap((s) => fromCsv(s.notifyUserIds)), ...input.reviewerIds]),
      assetIds: toCsv([...open.flatMap((s) => fromCsv(s.assetIds)), ...input.assetIds]),
      playlistIds: toCsv([...open.flatMap((s) => fromCsv(s.playlistIds)), ...input.playlistIds]),
      scheduleIds: toCsv(joined.filter((id) => aliveIds.has(id))),
    };
    const updated = await tx.submission.updateMany({ where: { id: first.id, tenantId, status: 'PENDING' }, data });
    if (updated.count) {
      if (others.length) {
        await tx.submission.deleteMany({ where: { id: { in: others.map((s) => s.id) }, tenantId, status: 'PENDING' } });
      }
      return { submission: { ...first, ...data }, joined: true };
    }
  }

  const submission = await tx.submission.create({
    data: {
      tenantId,
      submittedById: userId,
      status: 'PENDING',
      note: input.note,
      notifyUserIds: toCsv(input.reviewerIds),
      assetIds: toCsv(input.assetIds),
      playlistIds: toCsv(input.playlistIds),
      scheduleIds: toCsv(input.scheduleIds),
    },
  });
  return { submission, joined: false };
}
