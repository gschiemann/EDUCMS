/**
 * INJ-003 (2026-08-02) — the live-bound content gate.
 *
 * ─── The hole this closes ────────────────────────────────────────────
 *
 * `schedules.controller.create()` states the product rule plainly:
 *
 *     "CONTRIBUTOR (Editor) schedules are ALWAYS staged as drafts — they
 *      cannot push content live directly."
 *
 * That gate only ever intercepted the creation of a NEW schedule. It said
 * nothing about EDITING content a schedule is ALREADY pointing at. Both
 * `PUT /templates/:id/zones` and `PUT /playlists/:id/items` allow
 * CONTRIBUTOR and checked only tenant ownership (+ `isSystem` on
 * templates) — so an Editor could take a board that was already on a wall,
 * rewrite it, and have the change reach every screen at the next manifest
 * poll with zero review. Same "push content live directly", through the
 * back door, and it is what made the content-injection chain reachable
 * without an admin ever clicking anything.
 *
 * ─── What "live-bound" means ─────────────────────────────────────────
 *
 * Traced against `packages/database/prisma/schema.prisma` and the manifest
 * resolver's own query (`screens.controller.ts`), a schedule puts a playlist
 * on a screen or on a screen group, and a playlist shows a template in two
 * ways. A touched button can then open another template on top of it:
 *
 *     Schedule ──▶ Playlist ─┬─ Playlist.templateId ─────▶ Template ─┐
 *                            └─ PlaylistItem.templateId ─▶ Template ─┤
 *                                                                    │
 *              a button on it opens another one ──▶ Template ◀───────┘
 *
 * A template is live when ANY of these leads to it: it is the playlist's own
 * template, it is a slide in a playlist that mixes files and templates, or a
 * visitor opens it from a live template (followed back as many steps as there
 * are). The pages of a touch template belong to that one template. Playlists
 * do not hold other playlists, and folders only sort files.
 *
 * The resolver additionally filters `startTime <= now` and
 * `endTime >= now OR endTime IS NULL`. We deliberately DROP the
 * `startTime <= now` half (a schedule that goes live at 3pm will publish
 * this content with no further review, so an edit to it is just as
 * un-reviewed) but KEEP the end-of-window half: a schedule whose window
 * has already ENDED can never reach a screen again, and freezing every
 * template a contributor ever bound to an expired campaign would make
 * last season's boards permanently un-editable by their own author. See
 * the residual-risk note at the bottom of this file.
 *
 * A publish that waits for a screen's copy of a video (`pendingMedia`) counts
 * as live for the same reason as a later start: it switches itself on.
 *
 * ─── Why this REJECTS instead of auto-filing a Submission ────────────
 *
 * The obvious "correct" move is to route the edit into the existing
 * submit-for-review queue (`submissions.controller.ts`) the way
 * `schedules.controller.stageScheduleForReview()` does. It was
 * evaluated in full and does not work here, for reasons that are about
 * the data model, not effort:
 *
 *   1. `Submission` (schema.prisma:1482) carries exactly three content
 *      dimensions — `assetIds`, `playlistIds`, `scheduleIds`. There is no
 *      template dimension and, more fundamentally, no payload column: the
 *      queue references content that ALREADY EXISTS in a not-yet-published
 *      state. It publishes by flipping `Asset.status` and
 *      `Schedule.isActive` (submissions.controller.ts:284-324). It has
 *      nowhere to PARK a proposed zone array, because a zone save is a
 *      destructive in-place delete-all-and-recreate.
 *
 *   2. The copy-on-write variant (clone the template + its playlist, stage
 *      an inactive Schedule, bundle THAT into a Submission, let approval
 *      flip it live) does fit the queue's shape — but it silently switches
 *      the id the operator's builder is editing. The builder would keep
 *      PUTting to the original id and keep re-reading the original,
 *      un-edited row, so every reload would look like "my changes
 *      vanished" — the exact silent-data-loss UX class this codebase has
 *      been burned by. Making it correct requires the client to follow the
 *      server's identity switch, i.e. changes in `apps/web`, which is
 *      outside this change's blast radius.
 *
 *   3. Even if 2 were solved, the reviewer could not actually REVIEW it:
 *      `GET /submissions/:id` embeds assets / playlists / schedules, and
 *      the review screen renders those. A proposed template layout would
 *      be approved blind. A review queue that cannot show the reviewer
 *      what they are approving is worse than an honest block.
 *
 * The correct full fix is a follow-up with a real schema dimension
 * (`Submission.templateIds` + a pending-payload pointer — `TemplateVersion`
 * already stores exactly the right `zones`/`meta` JSON shape) plus a
 * reviewer diff view. Until that exists, this gate is the honest
 * enforcement: the Editor is told precisely what is blocking them and what
 * to do instead, and no un-reviewed byte reaches a screen.
 *
 * ─── Residual risk (documented, accepted) ────────────────────────────
 *
 * A schedule whose window has expired is treated as not-live, so an Editor
 * may edit content bound only to expired schedules. If an admin later
 * EXTENDS that schedule's window, they re-publish content whose edits were
 * never reviewed. That is an admin publish decision (the admin IS the
 * approver) and every such edit is audit-logged, so it is a
 * defence-in-depth gap behind a hard precondition, not an open door.
 */

import { HttpException, HttpStatus } from '@nestjs/common';
import { AppRole } from '@cms/database';
import { playlistEmergencyUse } from '../emergency/emergency-content-use';

/** The three roles that ARE the approvers — they bypass the gate. */
const APPROVER_ROLES: ReadonlySet<string> = new Set<string>([
  AppRole.SUPER_ADMIN,
  AppRole.DISTRICT_ADMIN,
  AppRole.SCHOOL_ADMIN,
]);

/**
 * True when this actor must NOT be able to change already-live content.
 *
 * Deliberately fail-CLOSED: anything that is not one of the three approver
 * roles is gated, rather than testing `role === CONTRIBUTOR`. If a new
 * non-admin role is ever added to a route's `@RequireRoles`, it inherits
 * the restriction instead of silently inheriting the hole. This also
 * covers the machine identity (`kind: 'api-key'`, `jwt-auth.guard.ts:46`),
 * whose role comes from the key's own grant.
 */
export function actorNeedsApprovalToEditLiveContent(user: any): boolean {
  return !APPROVER_ROLES.has(String(user?.role ?? ''));
}

/** What is holding this content live, for a human-readable 403. */
export interface LiveBinding {
  /** Why it counts as live: a published schedule, or emergency content. */
  reason: 'schedule' | 'emergency';
  /** The pinning schedule — null when the binding is an emergency one. */
  scheduleId: string | null;
  /** Screen or group name when we can resolve one — for the error copy. */
  target: string | null;
}

/**
 * Schedules that put content on a screen without anyone deciding again:
 * published, or published and waiting for the screen's copy of a video, and
 * either open-ended or not yet past their end. Mirrors the manifest resolver's
 * `isActive` + end-of-window filter (`screens.controller.ts`).
 *
 * The waiting ones are the rows the sweep in
 * `schedules/media-publication.service.ts` switches on by itself. A row whose
 * copy failed carries `pendingMediaError` and stays off until somebody
 * publishes again, so it does not count.
 */
function liveScheduleWindow(now: Date) {
  return {
    AND: [
      { OR: [{ isActive: true }, { pendingMedia: true, pendingMediaError: null }] },
      { OR: [{ endTime: null }, { endTime: { gte: now } }] },
    ],
  };
}

function shapeBinding(row: any): LiveBinding | null {
  if (!row) return null;
  return {
    reason: 'schedule',
    scheduleId: row.id,
    target: row.screen?.name ?? row.screenGroup?.name ?? null,
  };
}

/**
 * EMERGENCY BINDING — the second way content reaches a screen, and the one
 * a Schedule lookup can never see.
 *
 * Panic content is bound by ID on the tenant row
 * (`Tenant.panicLockdownPlaylistId` / `panicWeatherPlaylistId` /
 * `panicEvacuatePlaylistId` / … / `emergencyPlaylistId`, plus the portrait
 * twins — schema.prisma:35-59) and by `Screen.emergency*PlaylistId`
 * (schema.prisma:859-861). NONE of those create a `Schedule` row, so a
 * schedule-only gate leaves the single most load-bearing content in the
 * product — what every screen shows during a real lockdown — writable by a
 * non-approver.
 *
 * Rather than enumerate ~20 nullable tenant/screen columns (a list that
 * silently rots the moment a new panic type is added), key off the flag the
 * schema already defines for exactly this: `Playlist.isProtected` — "owned
 * by the system (e.g. emergency content bound to
 * Tenant.panicLockdownPlaylistId)… managed only through that surface"
 * (schema.prisma:1058-1065). It is set by the panic-content endpoints when
 * they create the playlist, so it is true for precisely the rows that need
 * this protection.
 *
 * Note this is NOT window-scoped: emergency content is "live" the instant a
 * panic button is pressed, so it is always treated as live.
 *
 * The flag alone is not enough: an ordinary playlist chosen as emergency
 * content never carries it. So both lookups below also ask
 * `playlistEmergencyUse`, which owns the column lists in one place.
 */
const EMERGENCY_BINDING: LiveBinding = { reason: 'emergency', scheduleId: null, target: null };

const BINDING_SELECT = {
  id: true,
  screen: { select: { name: true } },
  screenGroup: { select: { name: true } },
};

/**
 * What is holding any of these playlists live. They are the caller's own: read
 * by id AND tenantId, or found through a tenant-scoped query.
 *
 * Emergency use comes first: it needs no schedule. `isProtected` is set only
 * on playlists the panic-content surface creates. An admin can also pick an
 * ORDINARY playlist as emergency content (the organization's panic and drill
 * defaults, one screen's emergency or drill playlist, a live override), and
 * none of those set the flag. So ask the one shared answer the deletion and
 * re-mux guards already use (`emergency-content-use.ts`, the same column lists
 * the never-evict tier is built from). It looks wider than this tenant on
 * purpose and fails closed: a check that cannot run is a reason to leave the
 * content alone. Nothing found there is returned.
 */
async function bindingOfPlaylists(
  prisma: any,
  tenantId: string,
  playlistIds: string[],
  now: Date,
): Promise<LiveBinding | null> {
  if (playlistIds.length === 0) return null;
  if (await playlistEmergencyUse(prisma.client, playlistIds)) return EMERGENCY_BINDING;
  const row = await prisma.client.schedule.findFirst({
    where: { tenantId, playlistId: { in: playlistIds }, ...liveScheduleWindow(now) },
    select: BINDING_SELECT,
  });
  return shapeBinding(row);
}

/**
 * What is holding this PLAYLIST live: emergency ownership first (it can
 * never be reviewed away), then a schedule.
 *
 * `isProtected` is passed in by the caller because the write paths have
 * already loaded the playlist row — no extra query.
 */
export async function findLivePlaylistBinding(
  prisma: any,
  tenantId: string,
  playlistId: string,
  opts: { isProtected?: boolean; now?: Date } = {},
): Promise<LiveBinding | null> {
  if (opts.isProtected) return EMERGENCY_BINDING;
  return bindingOfPlaylists(prisma, tenantId, [playlistId], opts.now ?? new Date());
}

/**
 * ONE WRITER PER PLAYLIST (2026-12-26). The gate above is asked, then the write
 * happens; an approval that commits in between put an Editor's save on the wall
 * with nobody having seen it. So the Editor's save and the approval take this
 * lock for their playlists and ask their question again behind it: the save
 * finds the playlist live and is refused, or the approval finds another
 * revision and is refused.
 *
 * Advisory, like `lockScheduleTargets`: no table row is held, released at
 * COMMIT or ROLLBACK, taken in sorted order. The approval takes its screens
 * first, then these, then its own row. A client without raw SQL (a unit-test
 * fake) has nothing to lock.
 */
export async function lockPlaylists(tx: any, tenantId: string, playlistIds: readonly string[]): Promise<void> {
  if (typeof tx?.$executeRawUnsafe !== 'function' || !playlistIds.length) return;
  await tx.$executeRawUnsafe(
    // Ordered by the lock numbers, each once (as lockScheduleTargets does).
    `SELECT pg_advisory_xact_lock(h)
       FROM (SELECT DISTINCT hashtextextended(k, 0) AS h FROM unnest($1::text[]) AS k ORDER BY h) AS ordered`,
    playlistIds.map((id) => `playlist:${tenantId}:${id}`),
  );
}

/**
 * Button actions that put another template on the screen: the ones the
 * player's `dispatchTouchAction` turns into a template change.
 */
const OPENS_TEMPLATE: ReadonlySet<string> = new Set(['goto-template', 'navigate', 'show']);

/**
 * Does a button on this widget open one of `templateIds`? A widget carries one
 * tap action of its own (`touchAction`); an HTML board carries one per wired
 * button (`actionOverrides` in its settings). Settings that cannot be read
 * hold no button: the screen reads them the same way.
 */
function zoneOpensTemplate(
  zone: { touchAction?: unknown; defaultConfig?: string | null },
  templateIds: ReadonlySet<string>,
): boolean {
  const opens = (action: any): boolean =>
    !!action && OPENS_TEMPLATE.has(action.type) && templateIds.has(action.target);
  if (opens(zone.touchAction)) return true;
  try {
    const wired = JSON.parse(zone.defaultConfig || '{}')?.actionOverrides;
    return !!wired && typeof wired === 'object' && Object.values(wired).some(opens);
  } catch {
    return false;
  }
}

/**
 * This template and every template of the tenant that leads to it through its
 * buttons, followed back step by step. Each round looks only for templates not
 * found yet, so links that form a circle end.
 *
 * The query narrows by text (a saved logo address can contain a template's id
 * too); `zoneOpensTemplate` then reads the action itself.
 */
async function templatesLeadingTo(
  prisma: any,
  tenantId: string,
  templateId: string,
): Promise<string[]> {
  const found = new Set<string>([templateId]);
  let latest = [templateId];
  while (latest.length > 0) {
    const zones: Array<{ templateId: string; touchAction: unknown; defaultConfig: string | null }> =
      await prisma.client.templateZone.findMany({
        where: {
          template: { tenantId },
          templateId: { notIn: [...found] },
          OR: latest.flatMap((id) => [
            { touchAction: { path: ['target'], equals: id } },
            { defaultConfig: { contains: id } },
          ]),
        },
        select: { templateId: true, touchAction: true, defaultConfig: true },
      });
    const targets = new Set(latest);
    latest = [...new Set(zones.filter((z) => zoneOpensTemplate(z, targets)).map((z) => z.templateId))];
    for (const id of latest) found.add(id);
  }
  return [...found];
}

/**
 * What is holding this TEMPLATE live: emergency use first (a template that
 * renders the lockdown board is live the moment someone presses panic,
 * schedule or no schedule), then a schedule. Looked up through every playlist
 * of the tenant that shows the template or one that leads to it, as the
 * playlist's own template or as a slide; see the chain in this file's header.
 */
export async function findLiveTemplateBinding(
  prisma: any,
  tenantId: string,
  templateId: string,
  now: Date = new Date(),
): Promise<LiveBinding | null> {
  const shown = { in: await templatesLeadingTo(prisma, tenantId, templateId) };
  const playlists: Array<{ id: string }> = await prisma.client.playlist.findMany({
    where: { tenantId, OR: [{ templateId: shown }, { items: { some: { templateId: shown } } }] },
    select: { id: true },
  });
  return bindingOfPlaylists(prisma, tenantId, playlists.map((p) => p.id), now);
}

/**
 * The 403. `code: 'REQUIRES_APPROVAL'` is the machine-readable contract;
 * the message is what the operator actually reads in the save toast, so it
 * names the blocking screen when we know it and states the unblocking move
 * (Duplicate — a route a CONTRIBUTOR already has:
 * `POST /templates/:id/duplicate`).
 */
export function requiresApprovalException(
  kind: 'template' | 'playlist',
  binding: LiveBinding,
): HttpException {
  const message =
    binding.reason === 'emergency'
      ? `This ${kind} holds emergency (panic) content, so only an admin can change it. ` +
        `Manage it from Settings → Emergency.`
      : `This ${kind} is live${binding.target ? ` on “${binding.target}”` : ' on screens'} right now, ` +
        `so an Editor cannot change it directly. Duplicate it, edit the copy, and send that for review — ` +
        `or ask an admin to make the change.`;
  return new HttpException(
    {
      code: 'REQUIRES_APPROVAL',
      message,
      kind,
      reason: binding.reason,
      scheduleId: binding.scheduleId,
      target: binding.target,
    },
    HttpStatus.FORBIDDEN,
  );
}

/**
 * Forensic trail for a blocked publish attempt (Standard Audit Surface
 * §16 — a privileged action that was DENIED is exactly the row a district
 * security review asks for). Best-effort: a logging failure must never
 * turn a clean 403 into a 500.
 */
export async function auditBlockedLiveEdit(
  prisma: any,
  req: any,
  kind: 'template' | 'playlist',
  targetId: string,
  binding: LiveBinding,
): Promise<void> {
  try {
    await prisma.client.auditLog.create({
      data: {
        tenantId: req?.user?.tenantId,
        userId: req?.user?.id ?? req?.user?.userId ?? null,
        action: 'CONTENT_EDIT_BLOCKED_REQUIRES_APPROVAL',
        targetType: kind === 'template' ? 'Template' : 'Playlist',
        targetId,
        details: JSON.stringify({
          role: req?.user?.role ?? null,
          reason: binding.reason,
          scheduleId: binding.scheduleId,
          target: binding.target,
        }),
      },
    });
  } catch {
    /* best-effort — never mask the 403 */
  }
}
