/**
 * WHAT A DELETE DOES TO THE SCREENS, SAID BEFORE IT HAPPENS (2026-12-26).
 *
 * Deleting a playlist takes its schedules along, and so does deleting the only
 * file in one. Where nothing else is on, the go-dark fallback then switches an
 * older playlist back on. The dialogs said none of that: somebody deleted one
 * playlist and found two on the wall that had been replaced weeks before, and
 * somebody deleted one photo and lost the breakfast schedule with it.
 *
 * READ-ONLY. `rulesAfterRemoval` says which rules are on afterwards, the way the
 * deletes and the fallback (go-dark-fallback.ts) decide it; the rest gives them
 * names. Every read names the tenant.
 */

import { unapprovedDrafts } from '../submissions/submission-bundle';
import { rowTargetInScope, type ScreenScope } from '../user-scope/user-scope.policy';
import { BEST_FIRST, MAY_COME_BACK, type FallbackRule } from './go-dark-fallback';
import { isOnByDate, isTimeLimited } from './schedule-window-overlap';

/** What a dialog names; the rest is a number. */
const PLACES_NAMED = 5;
const PLAYLISTS_NAMED = 3;
const SCHEDULES_LISTED = 50;

/** When a rule plays, as stored. The dashboard says it in the reader's language. */
export type RuleTimes = Pick<PlacedRule, 'startTime' | 'endTime' | 'daysOfWeek' | 'timeStart' | 'timeEnd'>;

/** A screen or a group the delete changes, and what is on there afterwards. */
export interface PlaceAfterRemoval {
  name: string;
  /**
   *   nothing  nothing else is on there
   *   limited  only rules with set hours, days or an end are left there
   *   back     an older playlist is switched on again: for the place itself or,
   *            when a group has none, on `screens` of its screens their own
   *   booked   nothing of it is on there yet; its booking goes
   *
   * A place where something else plays all the time is not listed.
   */
  next: 'nothing' | 'limited' | 'back' | 'booked';
  /** back, limited: what plays there. Left out when it is not the same on all `screens`. */
  playlist?: string;
  /** limited: how many more playlists are left there. */
  others?: number;
  /** When that is, or what the booking was for. Left out when it is not one answer. */
  when?: RuleTimes;
  /** nothing, for a group: some of its screens may still have something of their own. */
  group?: true;
  /** back, for a group: this many of its screens get something of their own back, */
  screens?: number;
  /** and this many are left with nothing. */
  empty?: number;
}

export interface PlacesAfterRemoval {
  places: PlaceAfterRemoval[];
  /** Further places it changes: past the first few, or not the reader's to see by name. */
  more: number;
}

/** `GET /playlists/:id/removal` */
export interface PlaylistRemovalPreview extends PlacesAfterRemoval {
  /** Other locations with a copy. The same happens there. */
  copies: number;
}

/** `removal` of `GET /assets/:id/usage`, and `POST /assets/bulk-delete/preview` */
export interface FilesRemovalPreview extends PlacesAfterRemoval {
  /** Playlists left without a file: their schedules go. */
  playlists: Array<{ name: string; schedules: Array<{ place: string; when: RuleTimes }>; more: number }>;
  morePlaylists: number;
}

interface Reader {
  tenantId: string;
  /** Somebody limited to some screens is not told the names of the others. */
  scope?: ScreenScope | null;
  nowMs?: number;
}

/**
 * For one playlist. Who is limited to some screens may only ask for a playlist
 * that plays on nothing but those (user-scope.policy.ts), so all are theirs.
 */
export async function previewPlaylistRemoval(
  db: any,
  playlistId: string,
  { tenantId, nowMs = Date.now() }: Omit<Reader, 'scope'>,
): Promise<PlaylistRemovalPreview> {
  const [rules, copies]: [PlacedRule[], Array<{ tenantId: string }>] = await Promise.all([
    // The delete's own query, so that both walk the rules in the same order.
    db.schedule.findMany({ where: { tenantId, playlistId }, select: PLACED_RULE_SELECT }),
    db.playlist.findMany({ where: { sourcePlaylistId: playlistId, tenant: { parentId: tenantId } }, select: { tenantId: true } }),
  ]);
  const live = rules.filter((r) => isLive(r, nowMs));
  const targets = await readTargets(db, tenantId, live);
  const changes = await changesAt(db, { tenantId, nowMs, playlistIds: [playlistId], live, targets });
  return { ...await summary(db, tenantId, changes, null), copies: new Set(copies.map((c) => c.tenantId)).size };
}

/** For one or more files that go together. */
export async function previewFilesRemoval(
  db: any,
  assetIds: string[],
  { tenantId, scope, nowMs = Date.now() }: Reader,
): Promise<FilesRemovalPreview> {
  const nothing: FilesRemovalPreview = { playlists: [], morePlaylists: 0, places: [], more: 0 };
  const items: Array<{ playlistId: string }> = await db.playlistItem.findMany({
    where: { assetId: { in: assetIds }, playlist: { tenantId } },
    select: { playlistId: true },
    distinct: ['playlistId'],
  });
  const playlistIds = items.map((i) => i.playlistId);
  if (!playlistIds.length) return nothing;
  const [holding, kept, rules]: [
    Array<{ id: string; name: string; templateId: string | null; isProtected: boolean }>,
    Array<{ playlistId: string }>,
    PlacedRule[],
  ] = await Promise.all([
    // The delete's own query, so that both take the playlists in the same order.
    db.playlist.findMany({
      where: { tenantId, id: { in: playlistIds } },
      select: { id: true, name: true, templateId: true, isProtected: true },
    }),
    db.playlistItem.findMany({
      where: {
        playlistId: { in: playlistIds },
        playlist: { tenantId },
        OR: [{ assetId: null }, { assetId: { notIn: assetIds } }],
      },
      select: { playlistId: true },
      distinct: ['playlistId'],
    }),
    db.schedule.findMany({ where: { tenantId, playlistId: { in: playlistIds } }, select: PLACED_RULE_SELECT }),
  ]);
  // The delete keeps the schedules of a playlist that has a template or another
  // item, and refuses a file in a protected one.
  const keeps = new Set(kept.map((i) => i.playlistId));
  const emptied = holding.filter((p) => !p.templateId && !p.isProtected && !keeps.has(p.id));
  const live = rules.filter((r) => emptied.some((p) => p.id === r.playlistId) && isLive(r, nowMs));
  if (!live.length) return nothing;

  const targets = await readTargets(db, tenantId, live);
  const changes = await changesAt(db, { tenantId, nowMs, playlistIds: emptied.map((p) => p.id), live, targets });
  const playlists = emptied.flatMap(({ id, name }) => {
    const own = live.filter((r) => r.playlistId === id);
    if (!own.length) return [];
    const schedules = own
      .filter((r) => targets.nameOf.has(targetOf(r)) && (!scope || rowTargetInScope(scope, r)))
      .map((r) => ({ place: targets.nameOf.get(targetOf(r)) as string, when: timesOf(r) }))
      .sort((a, b) => byName(a.place, b.place))
      .slice(0, SCHEDULES_LISTED);
    return [{ name, schedules, more: own.length - schedules.length }];
  }).sort((a, b) => byName(a.name, b.name));
  return {
    playlists: playlists.slice(0, PLAYLISTS_NAMED),
    morePlaylists: Math.max(0, playlists.length - PLAYLISTS_NAMED),
    // Their bookings are named with their schedules.
    ...await summary(db, tenantId, changes.filter((c) => c.place.next !== 'booked'), scope),
  };
}

/** On, or booked for later: what somebody would miss. Paused, replaced and over is not. */
const isLive = (r: PlacedRule, nowMs: number): boolean =>
  r.isActive && !!(r.screenId || r.screenGroupId) && (!r.endTime || r.endTime.getTime() >= nowMs);

const timesOf = ({ startTime, endTime, daysOfWeek, timeStart, timeEnd }: PlacedRule): RuleTimes =>
  ({ startTime, endTime, daysOfWeek, timeStart, timeEnd });

const byName = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });

interface Targets {
  /** The screens the rules are for, and the ones in the groups they are for. */
  screens: Array<{ id: string; name: string; screenGroupId: string | null }>;
  nameOf: Map<string, string>;
}

async function readTargets(db: any, tenantId: string, rules: PlacedRule[]): Promise<Targets> {
  const screenIds = [...new Set(rules.map((r) => r.screenId).filter((id): id is string => !!id))];
  const groupIds = [...new Set(rules.map((r) => r.screenGroupId).filter((id): id is string => !!id))];
  if (!rules.length) return { screens: [], nameOf: new Map() };
  const [screens, groups]: [Targets['screens'], Array<{ id: string; name: string }>] = await Promise.all([
    db.screen.findMany({
      where: { tenantId, OR: [{ id: { in: screenIds } }, { screenGroupId: { in: groupIds } }] },
      select: { id: true, name: true, screenGroupId: true },
    }),
    db.screenGroup.findMany({ where: { tenantId, id: { in: groupIds } }, select: { id: true, name: true } }),
  ]);
  return {
    screens,
    nameOf: new Map([
      ...screens.map((s) => [targetOf({ screenId: s.id, screenGroupId: null }), s.name] as const),
      ...groups.map((g) => [targetOf({ screenId: null, screenGroupId: g.id }), g.name] as const),
    ]),
  };
}

/** A rule as the preview reads it: whom it is for, and when it plays. */
interface PlacedRule extends FallbackRule {
  isActive: boolean;
  startTime: Date;
  endTime: Date | null;
  daysOfWeek: string | null;
  timeStart: string | null;
  timeEnd: string | null;
}

const PLACED_RULE_SELECT = {
  id: true, playlistId: true, screenId: true, screenGroupId: true, priority: true, isActive: true,
  startTime: true, endTime: true, daysOfWeek: true, timeStart: true, timeEnd: true,
};

type Target = Pick<PlacedRule, 'screenId' | 'screenGroupId'>;

/** One text per target: a rule is for one screen or for one group. */
const targetOf = (r: Target): string => (r.screenId ? `screen:${r.screenId}` : `group:${r.screenGroupId}`);
const onlyScreen = (screenId: string): Target => ({ screenId, screenGroupId: null });

/**
 * READ-ONLY, before a delete: the rules that are on at these places once the
 * playlists are gone. One the delete switches back on still says `isActive: false`.
 *
 * `findFallbackRules` asks the database up to nine times per place, one after
 * the other; a dialog cannot wait for that on twenty screens. This reads all
 * places together, four queries however many there are, and then walks as the
 * deletes do: playlist by playlist, because the one that goes next still covers
 * its screens, and rule by rule, because one brought back for a group covers the
 * screens in it. removal-preview.spec.ts runs this and the real deletes on the
 * same rows.
 */
async function rulesAfterRemoval(
  tx: any,
  opts: {
    tenantId: string;
    /** The playlists that go, and their rules, in the order the delete takes them. */
    playlistIds: string[];
    removed: PlacedRule[];
    /** The screens to look at: the ones the rules are for, and the ones in their groups. */
    screens: Array<{ id: string; screenGroupId: string | null }>;
    nowMs: number;
  },
): Promise<PlacedRule[]> {
  const { tenantId, playlistIds, screens, nowMs } = opts;
  // Something booked for later takes nothing off a screen.
  const lost = opts.removed.filter((r) => r.isActive && isOnByDate(r, nowMs) && (r.screenId || r.screenGroupId));
  if (!lost.length) return [];

  const groupOf = new Map(screens.map((s) => [s.id, s.screenGroupId]));
  const forTargets = (screenIds: Array<string | null>, groupIds: Array<string | null>) => ({
    OR: [
      { screenId: { in: [...new Set(screenIds.filter(Boolean))] }, screenGroupId: null },
      { screenId: null, screenGroupId: { in: [...new Set(groupIds.filter(Boolean))] } },
    ],
  });
  const lostGroups = lost.map((r) => r.screenGroupId);
  const members = screens.filter((s) => s.screenGroupId && lostGroups.includes(s.screenGroupId));
  const [others, parked]: [PlacedRule[], PlacedRule[]] = await Promise.all([
    tx.schedule.findMany({
      where: {
        tenantId, isActive: true, playlistId: { notIn: playlistIds },
        ...forTargets(screens.map((s) => s.id), [...lostGroups, ...groupOf.values()]),
      },
      select: PLACED_RULE_SELECT,
    }),
    tx.schedule.findMany({
      where: {
        tenantId, ...MAY_COME_BACK,
        ...forTargets([...lost.map((r) => r.screenId), ...members.map((s) => s.id)], lostGroups),
      },
      orderBy: BEST_FIRST,
      select: PLACED_RULE_SELECT,
    }),
  ]);

  let on = others.filter((r) => isOnByDate(r, nowMs));
  // A screen is also covered by a rule of its group.
  const covered = (t: Target) => on.some((o) =>
    targetOf(o) === targetOf(t) || (!!t.screenId && !!o.screenGroupId && o.screenGroupId === groupOf.get(t.screenId)));
  let candidates = parked.filter((c) => isOnByDate(c, nowMs) && !covered(c));
  const drafts = new Set(await unapprovedDrafts(tx, tenantId, candidates.map((c) => c.id)));
  candidates = candidates.filter((c) => !drafts.has(c.id));

  const bringBack = (t: Target): boolean => {
    const best = covered(t) ? undefined : candidates.find((c) => targetOf(c) === targetOf(t));
    if (best) on.push(best);
    return !!best;
  };
  on = [...lost, ...on];
  for (const playlistId of playlistIds) {
    const gone = on.filter((r) => r.playlistId === playlistId);
    on = on.filter((r) => r.playlistId !== playlistId);
    candidates = candidates.filter((c) => c.playlistId !== playlistId);
    for (const r of gone) {
      if (bringBack(r) || !r.screenGroupId) continue;
      // Nothing older for the group: each of its screens gets its own.
      members.filter((s) => s.screenGroupId === r.screenGroupId).forEach((s) => bringBack(onlyScreen(s.id)));
    }
  }
  return on;
}

/** What changes at one target: the line for the dialog, and the playlist it still has to name. */
interface Change {
  target: Target;
  playlistId?: string;
  place: PlaceAfterRemoval;
}

/** One change per screen or group the rules are for; none where something else plays on. */
async function changesAt(
  db: any,
  opts: { tenantId: string; nowMs: number; playlistIds: string[]; live: PlacedRule[]; targets: Targets },
): Promise<Change[]> {
  const { tenantId, nowMs, playlistIds, live, targets } = opts;
  const on = await rulesAfterRemoval(db, { tenantId, playlistIds, removed: live, screens: targets.screens, nowMs });
  const groupOf = new Map(targets.screens.map((s) => [s.id, s.screenGroupId]));

  const changeAt = (target: string, rules: PlacedRule[]): Change | null => {
    const name = targets.nameOf.get(target);
    if (!name) return null;
    const { screenId, screenGroupId } = rules[0];
    const change = (place: Omit<PlaceAfterRemoval, 'name'>, playlistId?: string): Change =>
      ({ target: { screenId, screenGroupId }, playlistId, place: { name, ...place } });

    if (!rules.some((r) => isOnByDate(r, nowMs))) {
      const first = [...rules].sort((a, b) => a.startTime.getTime() - b.startTime.getTime())[0];
      return change({ next: 'booked', when: timesOf(first) });
    }
    const again = on.find((o) => !o.isActive && targetOf(o) === target);
    if (again) return change({ next: 'back', when: timesOf(again) }, again.playlistId);

    const left = on
      .filter((o) => targetOf(o) === target || (!!screenId && !!o.screenGroupId && o.screenGroupId === groupOf.get(screenId)))
      .sort((a, b) => (a.timeStart ?? '').localeCompare(b.timeStart ?? ''));
    if (left.some((o) => !isTimeLimited(o, nowMs))) return null;
    if (left.length) {
      const others = new Set(left.map((o) => o.playlistId)).size - 1;
      return change({ next: 'limited', others, ...(left.length === 1 ? { when: timesOf(left[0]) } : {}) }, left[0].playlistId);
    }
    if (screenId) return change({ next: 'nothing' });

    // A group nothing is scheduled for any more: what is on at each of its screens.
    const own = targets.screens.filter((s) => s.screenGroupId === screenGroupId).map((s) => on.filter((o) => o.screenId === s.id));
    const back = own.flatMap((here) => here.find((o) => !o.isActive) ?? []);
    if (back.length) {
      const empty = own.filter((here) => !here.length).length;
      const same = (of: (r: PlacedRule) => unknown) => back.every((r) => of(r) === of(back[0]));
      const onePlaylist = same((r) => r.playlistId);
      const oneTime = onePlaylist && same((r) => [r.endTime?.getTime(), r.daysOfWeek, r.timeStart, r.timeEnd].join());
      return change(
        { next: 'back', screens: back.length, ...(empty ? { empty } : {}), ...(oneTime ? { when: timesOf(back[0]) } : {}) },
        onePlaylist ? back[0].playlistId : undefined,
      );
    }
    // Where every screen has something of its own on all the time, nothing changes.
    if (own.length && own.every((here) => here.some((o) => !isTimeLimited(o, nowMs)))) return null;
    return change({ next: 'nothing', group: true });
  };

  const byTarget = new Map<string, PlacedRule[]>();
  for (const r of live) byTarget.set(targetOf(r), [...(byTarget.get(targetOf(r)) ?? []), r]);
  return [...byTarget].map(([target, rules]) => changeAt(target, rules)).filter((c): c is Change => !!c);
}

const ORDER: Array<PlaceAfterRemoval['next']> = ['nothing', 'limited', 'back', 'booked'];
const rank = (p: PlaceAfterRemoval): number => (p.empty ? 0 : ORDER.indexOf(p.next));

/** The first few by name, what matters most in front, and the number of the others. */
async function summary(db: any, tenantId: string, changes: Change[], scope: ScreenScope | null | undefined): Promise<PlacesAfterRemoval> {
  const first = changes
    .filter((c) => !scope || rowTargetInScope(scope, c.target))
    .sort((a, b) => rank(a.place) - rank(b.place) || byName(a.place.name, b.place.name))
    .slice(0, PLACES_NAMED);
  const ids = first.flatMap((c) => c.playlistId ?? []);
  const playlists: Array<{ id: string; name: string }> = ids.length
    ? await db.playlist.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, name: true } })
    : [];
  return {
    places: first.map(({ place, playlistId }) =>
      (playlistId ? { ...place, playlist: playlists.find((p) => p.id === playlistId)?.name ?? '' } : place)),
    more: changes.length - first.length,
  };
}
