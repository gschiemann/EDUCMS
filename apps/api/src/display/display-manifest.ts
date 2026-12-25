/**
 * The player manifest's `display` block (2026-08-13).
 *
 * ⚠️ READ packages/database/CLAUDE.md → "Manifest content cache (2026-07-30)" BEFORE TOUCHING
 * THIS FILE. The manifest is served from a per-screen in-process cache and
 * carries an ETag hashed over the whole payload minus `generatedAt`. Two
 * rules follow, and both are load-bearing:
 *
 *   1. EVERY FIELD IN THIS BLOCK MUST BE STABLE. No clock reads, no "ms
 *      until the next off window", no telemetry echo, nothing per-request.
 *      A single volatile field changes the hash on every poll, every screen
 *      re-downloads its full manifest instead of 304-ing, and the 25 GB/mo
 *      Supabase egress bill this cache was built to kill comes straight
 *      back. The player owns "what time is it"; the server only says what
 *      the windows ARE.
 *
 *   2. THE BLOCK DERIVES EXACTLY ONE THING FROM `Screen.displayCapabilities`
 *      — WHICH SCHEDULE ARRAY A WINDOW LANDS IN. Nothing else. That column
 *      is written by a device report and stays registered in
 *      SCREEN_TELEMETRY_ONLY_FIELDS, so a boot-time report still cannot
 *      thrash the manifest cache; what closes the staleness hole instead is
 *      a TARGETED per-screen invalidation fired only when the verdict
 *      actually CHANGES (`DisplayService.recordCapabilities` →
 *      `invalidateManifestCache(screenId)` + `invalidateDisplayManifestBlock`
 *      ). Verdict changes are rare; identical re-reports are the normal
 *      traffic and invalidate nothing.
 *
 *      THIS RULE USED TO READ "MUST NOT VARY" AND IT COST A PANEL
 *      (2026-08-25). Under it the scheduled off consulted no verdict at all,
 *      so the manifest armed a hardware blank on `device-admin` hardware the
 *      MANUAL path had just been taught to refuse — and a G43 latched dark.
 *      The safety property and the cache property are not actually in
 *      conflict; treating them as if they were is what left the gate open.
 *
 *      Everything ELSE in the block stays verdict-independent, and the
 *      reasoning that put it there is unchanged: vendor-recipe MATCHING
 *      still happens on the device against its own Build.* identity — we
 *      ship the catalog, it picks.
 *
 * The queries below are memoised per screen against the manifest content
 * rev, because the EMERGENCY and SPORTS manifest branches return BEFORE the
 * manifest hot cache and would otherwise pay them on every 5 s poll. Any
 * write to DisplaySchedule / DisplayVendorRecipe bumps the rev via the
 * Prisma `$use` hook (both models are in MANIFEST_FED_MODELS), so an
 * operator's edit is visible on the next poll, not after a TTL. What is
 * memoised is the UNROUTED read (windows + catalog); the hard/soft routing
 * is re-applied on every call from the LIVE screen row, which `getManifest`
 * re-reads every poll anyway — so the memo can never serve a stale routing.
 */

import { Logger } from '@nestjs/common';

import {
  MIN_SAFE_BRIGHTNESS_PERCENT,
  readStoredDisplayVerdict,
  resolveDisplayScheduleOffPath,
  type DisplayManifestBlock,
  type DisplayScheduleManifestEntry,
  type DisplayVendorRecipeManifestEntry,
} from '@cms/api-types';

import { vendorBacklightFlagFor } from './vendor-backlight-flag';
import { alertWatchWatchdogModeFor } from './alert-watch-watchdog-flag';
import { webpageFitFlagFor } from './webpage-fit-flag';

const logger = new Logger('DisplayManifest');

/** Minimal Prisma surface — keeps this unit-testable without Nest. */
export interface DisplayManifestPrisma {
  client: {
    displaySchedule: { findMany: (args: any) => Promise<any[]> };
    displayVendorRecipe: { findMany: (args: any) => Promise<any[]> };
  };
}

export interface DisplayManifestScreen {
  id: string;
  tenantId: string | null;
  screenGroupId: string | null;
  /**
   * The LIVE `Screen.displayCapabilities` document (a Prisma Json column —
   * could be anything; `readStoredDisplayVerdict` is tolerant by design).
   *
   * Optional so an older call site cannot fail to compile — but absent is
   * NOT neutral here, it is the safest reading: no verdict resolves to the
   * soft path, which is what a screen that has never reported gets anyway.
   */
  displayCapabilities?: unknown;
}

/**
 * What the memo actually holds: the DB read, BEFORE the hard/soft routing.
 *
 * The routing is deliberately outside the memo. It depends on the screen's
 * live verdict, and `getManifest` reads the full Screen row on every poll —
 * so re-deriving it per call costs one pure function and makes a stale
 * routing unrepresentable. Caching the finished block instead is how the
 * "manifest must not vary with the verdict" rule ended up being enforced by
 * accident rather than on purpose.
 */
interface UnroutedParts {
  windows: DisplayScheduleManifestEntry[];
  vendorRecipes: DisplayVendorRecipeManifestEntry[];
}

interface CacheEntry {
  parts: UnroutedParts;
  rev: number;
  at: number;
}

/**
 * Short backstop TTL. The rev check is the real invalidation; this only
 * bounds the window in which a *raw-SQL* edit (which bypasses the Prisma
 * hook, same caveat as the manifest hot cache itself) stays invisible.
 */
const DISPLAY_BLOCK_TTL_MS = 60_000;
const DISPLAY_BLOCK_MAX_ENTRIES = 1_000;
/** Defensive cap — the catalog is a handful of SKUs, not a content feed. */
export const DISPLAY_RECIPE_CATALOG_LIMIT = 50;
/** A screen with more than this many on/off windows is a misconfiguration. */
export const DISPLAY_SCHEDULE_LIMIT = 50;

const blockCache = new Map<string, CacheEntry>();

/**
 * Last successfully-read parts per screen, kept independently of the
 * rev-checked memo above and never expired.
 *
 * This exists because this builder is now reachable from the EMERGENCY
 * manifest branch. A transient DB failure there must not be able to (a) 500
 * the life-safety manifest, or (b) hand a fleet an empty `display` block
 * that could disarm its blank/wake alarms. On a failed read we serve the
 * last known-good parts — same "known-good beats nothing" discipline the
 * player applies to cached content — and only fall through to `null` when
 * we have genuinely never built one for this screen.
 *
 * ⚠️ IT HOLDS THE UNROUTED PARTS, NOT A FINISHED BLOCK (2026-08-25). If it
 * held the block, a DB blip on the poll after a verdict changed would serve
 * the PREVIOUS routing — i.e. re-arm a hard window on a panel we had just
 * decided must never receive one, from a cache entry that never expires.
 * Routing the parts fresh on the way out costs nothing and makes that
 * unreachable.
 */
const lastGoodParts = new Map<string, UnroutedParts>();

/** Test seam + a hard reset for anything that mutates recipes out-of-band. */
export function clearDisplayManifestCache(): void {
  blockCache.clear();
}

/**
 * Drop ONE screen's memo. Called by `DisplayService.recordCapabilities` when
 * a device reports a verdict that actually CHANGED — the targeted
 * invalidation that lets this block depend on the verdict without taking
 * `displayCapabilities` off SCREEN_TELEMETRY_ONLY_FIELDS (which would bump
 * the process-wide content rev on every boot report and re-create the
 * 25 GB/mo egress the cache exists to kill).
 *
 * Mostly belt-and-braces: the routing is re-derived per call from the live
 * screen row, so the memo cannot serve a stale routing on its own. This
 * keeps the two caches invalidated by the same event rather than leaving one
 * correct only by argument.
 */
export function invalidateDisplayManifestBlock(screenId: string): void {
  blockCache.delete(screenId);
}

/** Test seam. Production never discards known-good state deliberately. */
export function _resetDisplayManifestLastGood(): void {
  lastGoodParts.clear();
}

/** Normalise a DB row into the stable manifest entry shape. */
export function toManifestSchedule(
  row: {
    id: string;
    daysOfWeek: number[] | null;
    onTime: string;
    offTime: string;
    timezone: string;
  },
  scope: 'screen' | 'group',
): DisplayScheduleManifestEntry {
  return {
    id: row.id,
    // Sorted so two logically-identical rows can never hash differently
    // just because they were written in a different click order.
    daysOfWeek: [...(row.daysOfWeek ?? [])].sort((a, b) => a - b),
    onTime: row.onTime,
    offTime: row.offTime,
    timezone: row.timezone,
    scope,
  };
}

/**
 * PRECEDENCE: a per-screen window OVERRIDES its group's windows.
 *
 * THE BUG THIS CLOSES (2026-08-13 review, P2). The query returns both the
 * screen-pinned rows and the group's rows, and they used to be concatenated
 * with nothing saying which was more specific — so the player armed BOTH.
 * Operator sets the Gym group to 07:00/22:00, then adds a per-screen
 * 07:00/23:30 row on the main board for a late event: the group's 22:00 blank
 * still fires and the board goes dark 90 minutes into the event, with the
 * operator believing the override took. The existing playlist `Schedule`
 * model solves the same case with `priority`; this is the same idea expressed
 * as specificity, which needs no new column and no operator decision.
 *
 * The rule is ALL-OR-NOTHING on purpose: any screen-level row suppresses
 * EVERY group-level row, rather than merging per weekday. A partial merge
 * ("the group still owns Tuesdays") is exactly the surprise that produced the
 * dark board — an override the operator wrote must be the whole answer.
 */
export function resolveSchedulePrecedence(
  rows: Array<{
    id: string;
    screenId: string | null;
    daysOfWeek: number[] | null;
    onTime: string;
    offTime: string;
    timezone: string;
  }>,
): DisplayScheduleManifestEntry[] {
  const screenRows = rows.filter((r) => r.screenId);
  const chosen = screenRows.length > 0 ? screenRows : rows;
  const scope: 'screen' | 'group' = screenRows.length > 0 ? 'screen' : 'group';
  return chosen.map((r) => toManifestSchedule(r, scope));
}

/**
 * Route one screen's resolved windows onto the hard or the soft array.
 *
 * ONE screen, ONE answer — never per row. A schedule is a statement about
 * WHEN, and the mechanism is a fact about the PANEL; mixing them per row
 * would let one window be armed hard and its sibling soft on the same box,
 * which is a state no operator asked for and nobody could reason about.
 *
 * A GROUP schedule therefore resolves per MEMBER: the same DB rows come out
 * hard on a proven panel and soft on the `device-admin` panel bolted next to
 * it. That mixed group is not a corner case — it is the exact shape of the
 * group that produced the 2026-08-25 incident.
 */
export function routeScheduleWindows(
  windows: DisplayScheduleManifestEntry[],
  displayCapabilities: unknown,
): Pick<DisplayManifestBlock, 'schedules' | 'softSchedules'> {
  const verdict = readStoredDisplayVerdict(displayCapabilities ?? null);
  const hard = resolveDisplayScheduleOffPath(verdict) === 'hard-power';
  // The two arrays are DISJOINT and their union is always `windows` — the
  // property every deploy-skew argument in this fix rests on.
  return {
    schedules: hard ? windows : [],
    softSchedules: hard ? [] : windows,
  };
}

/** Assemble the wire block from memo-able parts + the live routing. */
function assembleBlock(
  parts: UnroutedParts,
  displayCapabilities: unknown,
  screenId: string,
  env: Record<string, string | undefined> = process.env,
): DisplayManifestBlock {
  const block: DisplayManifestBlock = {
    ...routeScheduleWindows(parts.windows, displayCapabilities),
    brightness: {
      // Server-tunable so the floor can move without an APK release. The
      // player enforces its own native floor too — belt and braces on a
      // screen nobody can reach.
      minSafePercent: MIN_SAFE_BRIGHTNESS_PERCENT,
      // Scheduled/automatic paths NEVER blank the panel to 0. Only an
      // explicit operator action carrying allowBlack can, and that goes
      // through POST /display-control, not through this block.
      allowBlack: false,
    },
    vendorRecipes: parts.vendorRecipes,
  };
  // Player 1.1.52 — the vendor-backlight KILL SWITCH, present (and exactly
  // `false`) only for a screen `PLAYER_VENDOR_BACKLIGHT` names. Deterministic
  // per (screen, env), so it is as stable as the rest of the block; omitted
  // for every other screen so nobody else's ETag moves.
  if (vendorBacklightFlagFor(screenId, env) === false) block.vendorBacklight = false;
  // Manager wave 5 (2026-11-08) — the alert-watch watchdog's mode, present only
  // for a screen `MANAGER_ALERT_WATCH_WATCHDOG` names (`on` / `observe`). Same
  // discipline as the key above: deterministic, omitted for everyone else.
  const alertWatchWatchdog = alertWatchWatchdogModeFor(screenId, env);
  if (alertWatchWatchdog) block.alertWatchWatchdog = alertWatchWatchdog;
  // The native web overlay's fit-to-width KILL SWITCH, present (exactly
  // `false`) only for a screen `PLAYER_WEBPAGE_FIT` names. Same discipline.
  if (webpageFitFlagFor(screenId, env) === false) block.webpageFit = false;
  return block;
}

/**
 * Build the `display` block for one screen.
 *
 * Returns `null` for a screen with no tenant (unpaired) — there is nothing
 * tenant-scoped to serve and emitting an empty block would only add bytes.
 */
export async function buildDisplayManifestBlock(
  prisma: DisplayManifestPrisma,
  screen: DisplayManifestScreen,
  contentRev: number,
): Promise<DisplayManifestBlock | null> {
  if (!screen.tenantId) return null;

  const cached = blockCache.get(screen.id);
  if (
    cached &&
    cached.rev === contentRev &&
    Date.now() - cached.at < DISPLAY_BLOCK_TTL_MS
  ) {
    // Memo hit on the DB read only — the routing is still derived from the
    // verdict on THIS request.
    return assembleBlock(cached.parts, screen.displayCapabilities, screen.id);
  }

  // A schedule targets EXACTLY ONE thing — this screen, or the group it is
  // in. The group clause is only added when the screen actually has a group:
  // Prisma reads `{ screenGroupId: null }` as "every row whose group IS
  // null", and every screen-pinned row carries a null group — so a groupless
  // screen would otherwise inherit every screen-pinned schedule in the
  // table. Same trap, same fix as the playlist Schedule query in
  // screens.controller.getManifest. Tenant-scoped as defence in depth.
  const targetOr: any[] = [{ screenId: screen.id }];
  if (screen.screenGroupId)
    targetOr.push({ screenGroupId: screen.screenGroupId });

  let scheduleRows: any[];
  let recipeRows: any[];
  try {
    [scheduleRows, recipeRows] = await Promise.all([
      prisma.client.displaySchedule.findMany({
        where: { tenantId: screen.tenantId, isActive: true, OR: targetOr },
        select: {
          id: true,
          // Needed by resolveSchedulePrecedence to tell a screen-pinned row
          // from an inherited group row. NOT emitted into the manifest.
          screenId: true,
          daysOfWeek: true,
          onTime: true,
          offTime: true,
          timezone: true,
        },
        // Deterministic order — the payload is hashed, so an unordered read
        // could flip the ETag between polls for identical data.
        orderBy: { id: 'asc' },
        take: DISPLAY_SCHEDULE_LIMIT,
      }),
      prisma.client.displayVendorRecipe.findMany({
        where: { isActive: true },
        select: { vendorId: true, priority: true, recipe: true },
        orderBy: [{ priority: 'desc' }, { vendorId: 'asc' }],
        take: DISPLAY_RECIPE_CATALOG_LIMIT,
      }),
    ]);
  } catch (e) {
    // FAIL SAFE — this builder is reachable from the EMERGENCY manifest
    // branch. A pool blip must never cost a screen its lockdown alert, and
    // must never look like "this screen has no display schedule" (which
    // could disarm its overnight blank/wake alarms). Serve the last
    // known-good READ; only a screen we have never built one for gets null.
    // NOT memoised, so the very next poll retries the read.
    //
    // The routing is re-derived even here, from the verdict on THIS request
    // — a DB blip must not be able to resurrect a hard window for a panel
    // whose verdict has since said it must never get one.
    const known = lastGoodParts.get(screen.id) ?? null;
    logger.warn(
      `[display] manifest block read failed for screen=${screen.id} ` +
        `(serving ${known ? 'last known-good' : 'null'}): ${e}`,
    );
    return known ? assembleBlock(known, screen.displayCapabilities, screen.id) : null;
  }

  const parts: UnroutedParts = {
    windows: resolveSchedulePrecedence(scheduleRows),
    // ── `display.vendorRecipes` — THE agreed wire name (2026-08-13, P0-3).
    // The device (DisplayConfigParser) reads THIS key and matches the rows
    // against its own Build.* identity; it used to read `display.recipe`, so
    // every recipe an operator saved reached the glass as null. The full
    // contract — array, already ordered most-specific-first by the query's
    // `priority desc, vendorId asc`, first MATCHING row wins, a rejected
    // match does NOT fall through — is documented on DisplayManifestBlock in
    // packages/api-types/src/display-control.ts. Do not rename either end
    // without the other.
    vendorRecipes: recipeRows.map((r) => ({
      vendorId: r.vendorId,
      priority: r.priority ?? 0,
      recipe: r.recipe,
    })),
  };

  // EVICT THE OLDEST, NEVER WIPE THE MAP. Both of these used to `.clear()`.
  // With >1000 screens on one replica and a district-wide lockdown in
  // progress, every screen takes the EMERGENCY branch — which returns BEFORE
  // the manifest hot cache and therefore calls this builder on every 5 s
  // poll. The map refilled to 1000 in ~4 s and was wiped, so the hit rate
  // collapsed toward zero and the LIFE-SAFETY manifest path paid two extra
  // indexed queries per screen per poll against connection_limit=10. Worse,
  // the same wipe emptied `lastGoodParts` — the DB-failure fail-safe — at
  // exactly the fleet size that needs it. Same eviction as the house cache
  // (manifest-hot-cache.ts setManifestCache).
  blockCache.set(screen.id, { parts, rev: contentRev, at: Date.now() });
  if (blockCache.size > DISPLAY_BLOCK_MAX_ENTRIES) {
    const oldest = blockCache.keys().next().value;
    if (oldest) blockCache.delete(oldest);
  }
  lastGoodParts.set(screen.id, parts);
  if (lastGoodParts.size > DISPLAY_BLOCK_MAX_ENTRIES) {
    const oldest = lastGoodParts.keys().next().value;
    if (oldest) lastGoodParts.delete(oldest);
  }
  return assembleBlock(parts, screen.displayCapabilities, screen.id);
}
