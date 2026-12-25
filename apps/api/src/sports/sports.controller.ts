import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  Request,
  UseGuards,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RbacGuard } from '../auth/rbac.guard';
import { RequireRoles, NoViewerRead } from '../auth/roles.decorator';
import { AppRole } from '@cms/database';
import { SportsService } from './sports.service';
import { SponsorsService } from './sponsors.service';
import { userActor, userCommand } from './game-command';
import { CONSOLE_SCOPES, isConsoleScope } from './sports-console-token';
import { actorNeedsApprovalToEditLiveContent } from '../submissions/live-content-gate';

/**
 * Putting a scoreboard ONTO screens is an admin's decision (a defect found
 * in review). A game carries free-form text — team names, ribbon lines,
 * overlays — and the lowest editing role's playlists and schedules are always
 * staged for an admin, yet `show` and arming `auto-push` let that same role
 * put a board on any screen in the organization, unreviewed. There is no
 * review queue for a board, so this refuses rather than stages. Same
 * fail-closed role test as the live-content gate: anything that is not one of
 * the three admin roles is refused. Running the game on screens an admin has
 * given it, taking a board down and disarming stay with the operator.
 */
function assertMayPutBoardOnScreens(req: any): void {
  if (!actorNeedsApprovalToEditLiveContent(req?.user)) return;
  throw new ForbiddenException({
    code: 'SPORTS_SCREEN_PUSH_REQUIRES_ADMIN',
    message:
      'Only an admin can put a scoreboard on screens. Ask an admin to show this game on the screens, then run it from here.',
  });
}

/** Editable fields for one roster player. The service sanitizes every
 *  value — the photo URL is produced by the existing /assets/upload. */
type RosterPlayerBody = {
  team?: string;
  name?: string;
  number?: string;
  position?: string;
  photoUrl?: string;
  stats?: Record<string, string>;
};

/**
 * VenueOS Sports — Sprint 13. The operator + admin API surface.
 *
 * Every endpoint is tenant-scoped via `req.user.tenantId`. Game-day
 * operators (CONTRIBUTOR = "Game-Day Operator" in the SPORTS vertical's
 * role labels) can run a live game; admins can do everything.
 *
 * The PUBLIC board read endpoint lives in SportsBoardController — no
 * auth, by-id-only — so a scoreboard display can render without a
 * login. Scoreboard data is inherently public.
 */
@Controller('api/v1/sports')
@UseGuards(JwtAuthGuard, RbacGuard)
export class SportsController {
  constructor(
    private readonly sports: SportsService,
    private readonly sponsors: SponsorsService,
  ) {}

  /** The sport catalog (football, basketball, …) — drives the pickers. */
  @Get('definitions')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
    AppRole.RESTRICTED_VIEWER,
  )
  listDefinitions() {
    return this.sports.listSports();
  }

  /** All games for the caller's tenant. */
  @Get('games')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
    AppRole.RESTRICTED_VIEWER,
  )
  listGames(@Request() req: any) {
    return this.sports.listGames(req.user.tenantId);
  }

  /** One game — the operator control surface loads this. */
  @Get('games/:id')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
    AppRole.RESTRICTED_VIEWER,
  )
  getGame(@Request() req: any, @Param('id') id: string) {
    return this.sports.getGame(req.user.tenantId, id);
  }

  /**
   * T2-9: Per-game sponsor delivery report — real impression counts.
   *
   * Returns actual airings per sponsor per surface (board / ribbon),
   * aggregated from SponsorImpression rows written during the game. Also
   * reports cap compliance so an operator can catch over-delivery before
   * sending a proof-of-play to the sponsor. (The broadcast scorebug is a
   * transparent OBS overlay that shows no sponsor and fires no impression,
   * so it is NOT a reported surface — see FIX 3, 2026-05-28.)
   *
   * Response shape:
   *   { gameId, gameStartedAt, gameDurationMin,
   *     sponsors: [{ sponsorId, name, board, ribbon, total, capCompliant }] }
   */
  @Get('games/:id/sponsor-report')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
    AppRole.RESTRICTED_VIEWER,
  )
  async gameSponsorReport(@Request() req: any, @Param('id') id: string) {
    const result = await this.sponsors.gameReport(req.user.tenantId, id);
    if (!result) {
      throw new NotFoundException({ code: 'SPORTS_GAME_NOT_FOUND', message: 'Game not found' });
    }
    return result;
  }

  /** Create a game for a sport. */
  @Post('games')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  createGame(
    @Request() req: any,
    @Body()
    body: {
      sport?: string;
      homeTeam?: string;
      awayTeam?: string;
      homeColor?: string;
      awayColor?: string;
      homeLogoUrl?: string;
      awayLogoUrl?: string;
      screenGroupId?: string;
      status?: string;
      // Sprint 13 — operator-picked scoreboard / ribbon / scorebug
      // template IDs. Each is optional; null falls back to the
      // hardcoded legacy layout in apps/web/src/app/board|ribbon|scorebug.
      scoreboardTemplateId?: string | null;
      ribbonTemplateId?: string | null;
      scorebugTemplateId?: string | null;
      // Sports Wave S4-1 (P1-8, 2026-07-02) — optional kickoff date/time
      // from the New Game modal's "When is it?" field. ISO string; absent
      // stays legal (no date set).
      scheduledAt?: string | null;
      // 2026-07-12 world-class audit P1 — per-game regulation period length
      // for sports that publish clock.segmentMsOptions (water polo 7:00 HS
      // vs 8:00 NCAA). Validated in the service against the sport's options.
      clockSegmentMs?: number;
      // K12-F01 — the rules profile to bind ('nfhs-basketball@2026-27');
      // absent = the sport's default. Validated in the service.
      rulesProfile?: string;
      // K12-F05 / F24 — a state-option shot clock's starting length (0 = off).
      shotClockLen?: number;
    },
  ) {
    return this.sports.createGame(req.user.tenantId, body, userActor(req));
  }

  /**
   * K12-F01 — switch a game that has not started to another rules profile
   * (409 RULES_LOCKED once it is live). Same roles as editing the game; an
   * audited game command, never the scorekeeper link's.
   */
  @Post('games/:id/rules')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  setRulesProfile(
    @Request() req: any,
    @Param('id') id: string,
    @Body()
    body: { rulesProfile?: string; shotClockLen?: number; commandId?: string },
  ) {
    const { dto, ctx } = userCommand(req, body);
    return this.sports.setRulesProfile(req.user.tenantId, id, dto, ctx);
  }

  /** Edit a game's identity — team names, colors, brand logos. */
  @Patch('games/:id')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  updateGameDetails(
    @Request() req: any,
    @Param('id') id: string,
    @Body()
    body: {
      homeTeam?: string;
      awayTeam?: string;
      homeColor?: string;
      awayColor?: string;
      homeLogoUrl?: string | null;
      awayLogoUrl?: string | null;
      // Sprint 13 — template re-assignment is editable any time.
      scoreboardTemplateId?: string | null;
      ribbonTemplateId?: string | null;
      scorebugTemplateId?: string | null;
      // Sports Wave S4-1 (P1-8) — editable any time from Setup.
      scheduledAt?: string | null;
      // Muse beta S-04 — team abbreviations.
      homeAbbrev?: string | null;
      awayAbbrev?: string | null;
    },
  ) {
    return this.sports.updateGameDetails(req.user.tenantId, id, body, userActor(req));
  }

  @Delete('games/:id')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  deleteGame(@Request() req: any, @Param('id') id: string) {
    return this.sports.deleteGame(req.user.tenantId, id, userActor(req));
  }

  /**
   * Clone a game's full presentation setup into a fresh SCHEDULED game
   * — "build one game's content, run a week of games off it." Same
   * roles as create (it creates a game).
   */
  @Post('games/:id/duplicate')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  duplicateGame(@Request() req: any, @Param('id') id: string) {
    return this.sports.duplicateGame(req.user.tenantId, id, userActor(req));
  }

  // ── live game control (operators + admins) ────────────────────

  @Patch('games/:id/score')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  adjustScore(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { team?: string; delta?: number; homeScore?: number; awayScore?: number },
  ) {
    // delta present → quick-button increment; otherwise → absolute set.
    // K12-F10: `commandId` (+ `expectedSegment` on a queued replay) ride the
    // body; userCommand splits them off and names the actor.
    const { dto, ctx } = userCommand(req, body);
    if (typeof dto.delta === 'number') {
      return this.sports.adjustScore(req.user.tenantId, id, dto, ctx);
    }
    return this.sports.setScore(req.user.tenantId, id, dto, ctx);
  }

  @Patch('games/:id/clock')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  clock(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { action?: string; ms?: number },
  ) {
    const { dto, ctx } = userCommand(req, body);
    return this.sports.clockAction(req.user.tenantId, id, dto, ctx);
  }

  /** Basketball shot clock — configure the length (24/30/35/off) or
   *  start / stop / reset the live countdown. */
  @Patch('games/:id/shot-clock')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  shotClock(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { action?: string; value?: number },
  ) {
    const { dto, ctx } = userCommand(req, body);
    return this.sports.setShotClock(req.user.tenantId, id, dto, ctx);
  }

  /** Football play clock — start / stop / reset the 40-25 countdown
   *  between snaps, independently of the game clock (K12-F06). `run: false`
   *  parks a reset (the snap, or a 25 count waiting for the ready signal). */
  @Patch('games/:id/play-clock')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  playClock(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { action?: string; value?: number; run?: boolean },
  ) {
    const { dto, ctx } = userCommand(req, body);
    return this.sports.setPlayClock(req.user.tenantId, id, dto, ctx);
  }

  /** Penalty box — hockey / lacrosse / field hockey / water polo.
   *  add a timed penalty for a team, remove one early (power-play
   *  goal), or clear the box. Penalties run / freeze with the game
   *  clock. */
  @Patch('games/:id/penalties')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  penalties(
    @Request() req: any,
    @Param('id') id: string,
    @Body()
    body: {
      action?: string;
      team?: string;
      penaltyId?: string;
      lenSec?: number;
      label?: string;
      player?: string;
      // 2026-07-12 world-class audit P1 — water polo one-tap exclusion:
      // also bump the per-player major-foul count + team EXCL stat in the
      // same write (water polo only; validated in setPenalties).
      exclusion?: boolean;
      playerName?: string;
    },
  ) {
    const { dto, ctx } = userCommand(req, body);
    return this.sports.setPenalties(req.user.tenantId, id, dto, ctx);
  }

  @Patch('games/:id/segment')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  segment(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { segment?: number; delta?: number },
  ) {
    const { dto, ctx } = userCommand(req, body);
    return this.sports.setSegment(req.user.tenantId, id, dto, ctx);
  }

  @Patch('games/:id/stats')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  stats(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { stats?: Record<string, unknown> },
  ) {
    const { dto, ctx } = userCommand(req, body);
    return this.sports.updateStats(req.user.tenantId, id, dto, ctx);
  }

  /**
   * S1-5 (P2-EndSetMacro): one-tap "End set/game" for volleyball /
   * pickleball — credits the set/game win to the leader, zeroes both
   * point scores, fires the win celebration cue, and advances the
   * segment, all in ONE transaction. Replaces the console's previous
   * four-sequential-mutation client macro (EndSetMacro), which could
   * leave a game torn mid-sequence on a failure or slow network.
   * `POST` (not `PATCH`) — an action/macro like `cue` and `timeout`
   * above, not a single-field PATCH.
   */
  @Post('games/:id/end-segment')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  endSegment(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body?: { commandId?: string },
  ) {
    const { ctx } = userCommand(req, body);
    return this.sports.endSegmentAtomic(req.user.tenantId, id, ctx);
  }

  /** Set or clear the broadcast spotlight (featured player / promo). */
  @Patch('games/:id/spotlight')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  spotlight(
    @Request() req: any,
    @Param('id') id: string,
    @Body()
    body: {
      clear?: boolean;
      visible?: boolean;
      title?: string;
      photoUrl?: string;
      subtitle?: string;
      lines?: Array<{ label?: string; value?: string }>;
    },
  ) {
    return this.sports.setSpotlight(req.user.tenantId, id, body, userActor(req));
  }

  @Patch('games/:id/status')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  status(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { status?: string },
  ) {
    const { dto, ctx } = userCommand(req, body);
    return this.sports.setStatus(req.user.tenantId, id, dto, ctx);
  }

  /**
   * K12-F13 — reopen a FINAL game for a correction. The only way out of the
   * FINAL lock: a reason is required and lands on the event trail and the
   * immutable audit log with the actor. Same roles that can end a game; the
   * scorekeeper share link cannot (it has no route here).
   */
  @Post('games/:id/reopen')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  reopen(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { reason?: string; commandId?: string },
  ) {
    const { dto, ctx } = userCommand(req, body);
    return this.sports.reopenGame(req.user.tenantId, id, dto, ctx);
  }

  /**
   * External score ingestion — accepts a pushed game state from a
   * console tap-off box or a league-feed adapter. Any subset of fields
   * may be provided; omitted fields are left unchanged. Clock fields
   * are re-anchored automatically. An INGEST GameEvent is appended for
   * the audit trail and broadcast via signed pub/sub to all surfaces.
   */
  @Post('games/:id/ingest')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  ingest(
    @Request() req: any,
    @Param('id') id: string,
    @Body()
    body: {
      homeScore?: number;
      awayScore?: number;
      clockMs?: number;
      clockRunning?: boolean;
      segment?: number;
      // K12-F14 ordering envelope (feed-order.ts) — optional.
      session?: string;
      seq?: number;
      eventId?: string;
      occurredAt?: number | string;
    },
  ) {
    const { dto, ctx } = userCommand(req, body);
    return this.sports.ingest(req.user.tenantId, id, dto, {}, ctx);
  }

  /**
   * Sprint 13 — CTS console snapshot ingest (operator-auth path).
   *
   * Sibling of the unauthenticated `POST /api/v1/sports/board/:id/
   * cts-snapshot` (which uses the x-feed-token HMAC). This guarded
   * variant accepts the operator's dashboard JWT so a future
   * operator-side test or playback tool can push synthetic snapshots
   * without provisioning a feed token. Both endpoints converge on
   * `SportsService.ingestCtsSnapshot`, which is the single source of
   * truth for the write — no behavior drift between the two paths.
   *
   * Writes ONLY to `Game.stats.cts` — the persistent operator-input
   * columns (`homeScore`, `clockMs`, etc.) stay untouched so the
   * manual chips in the Run console keep working when CTS is stale.
   */
  @Post('games/:id/cts-snapshot')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  ctsSnapshot(
    @Request() req: any,
    @Param('id') id: string,
    @Body()
    body: {
      clockMs?: number;
      clockRunning?: boolean;
      segment?: number;
      homeScore?: number;
      awayScore?: number;
      shotClock?: { ms: number; running: boolean; len?: number; at?: string };
      // T2-1 — per-side shot clocks (water polo), exclusions (3 slots per
      // side), and per-team timeouts remaining.
      homeShotClock?: { raw?: string; ms?: number; running?: boolean };
      awayShotClock?: { raw?: string; ms?: number; running?: boolean };
      homeExclusions?: ({ playerJersey: number; secondsRemaining: number } | null)[];
      awayExclusions?: ({ playerJersey: number; secondsRemaining: number } | null)[];
      homeTimeoutsRemaining?: number;
      awayTimeoutsRemaining?: number;
      horn?: boolean;
      raw?: string;
    },
  ) {
    return this.sports.ingestCtsSnapshot(id, (body || {}) as Record<string, unknown>, {
      tenantId: req.user.tenantId,
      actorUserId: req.user.id,
      source: 'cts-operator',
    });
  }

  /**
   * Feed credentials for EXTERNAL score ingestion — the operator copies this
   * URL + token into their feed vendor (Sportzcast/Scorebird console box, a
   * serial-reader bridge, or a custom script) so live score/clock flows in
   * machine-to-machine, no dashboard login. The token is a stateless
   * game-scoped HMAC (see sports-feed-token.ts); ownership is verified here
   * before we hand it out. Posts go to the PUBLIC board controller's
   * /feed route, which re-verifies the token.
   */
  @Get('games/:id/feed-credentials')
  // AUTHZ-01 (2026-08-04) — this GET's RESPONSE IS A WRITE CREDENTIAL. It mints
  // a live HMAC feed token (and prints a ready-to-run curl) for
  // POST /sports/board/:id/feed, a controller with no @UseGuards whose ONLY
  // auth is that token. RbacGuard's read-only pass-through let
  // RESTRICTED_VIEWER — the least-privileged role in the product — read this
  // and thereby drive homeScore/awayScore/clockMs/clockRunning on a physical
  // scoreboard mid-game, plus auto-fire celebration cinematics via
  // ingestByFeed's {auto:true}. CONTRIBUTOR keeps its access (feed setup is a
  // legitimate contributor task); only the viewer pass-through is closed.
  @NoViewerRead()
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  async feedCredentials(
    @Request() req: any,
    @Param('id') id: string,
    @Query('ttlSeconds') ttlSecondsRaw?: string,
  ) {
    // 2026-07-13 (audit W0-01.5): this endpoint used to hand out the
    // NON-EXPIRING bare token — reusable bearer material with no death date.
    // Every minted credential now carries a TTL (default 30 days, clamp
    // [300s, 30d] via ?ttlSeconds=). Legacy bare tokens vendors already hold
    // keep verifying at version 0 — nothing already deployed breaks; we just
    // stop ISSUING immortal credentials. For URL-only adapter boxes, request
    // ttlSeconds <= 604800 (7 days) — that's the cap the ?token= query path
    // accepts on ingest.
    //
    // Inputs-wave GUIDED (2026-08-10): ownership gate + version read + TTL
    // clamp + mint moved into SportsService.mintFeedCredentials so the mint
    // writes the SPORTS_FEED_TOKEN_MINTED AuditLog row beside its sibling
    // revoke audit (this response IS a write credential — AUTHZ-01). The
    // controller keeps only the request-derived URL assembly.
    const minted = await this.sports.mintFeedCredentials(
      req.user.tenantId,
      id,
      req.user.id,
      ttlSecondsRaw,
    );
    const host = req.get?.('host') || process.env.RAILWAY_PUBLIC_DOMAIN || 'localhost';
    const proto = (req.headers?.['x-forwarded-proto'] as string) || req.protocol || 'https';
    const ingestUrl = `${proto}://${host}/api/v1/sports/board/${id}/feed`;
    return {
      gameId: id,
      ingestUrl,
      tokenHeader: 'x-feed-token',
      token: minted.token,
      tokenTtlSeconds: minted.tokenTtlSeconds,
      expiresAt: minted.expiresAt,
      // The current feed-token version. POST games/:id/revoke-feed-token bumps
      // it, instantly invalidating every previously-issued token for this game.
      feedTokenVersion: minted.feedTokenVersion,
      // Copy-paste example for the vendor / a quick test.
      curlExample:
        `curl -X POST "${ingestUrl}" ` +
        `-H "x-feed-token: ${minted.token}" -H "Content-Type: application/json" ` +
        `-d '{"homeScore":14,"awayScore":7,"clockMs":420000,"clockRunning":true,"segment":2}'`,
      accepts: ['homeScore', 'awayScore', 'clockMs', 'clockRunning', 'segment'],
      note:
        'Any subset of fields may be sent; omitted fields are unchanged. Rate limit: 40 requests / 10s per game. ' +
        `Token expires ${minted.expiresAt} — re-copy credentials here for a fresh one. ` +
        'URL-only integrations may pass ?token= instead of the header ONLY for tokens minted with ttlSeconds <= 604800.',
    };
  }

  /**
   * Revoke the game's feed credential. Increments Game.feedTokenVersion,
   * which is folded into the feed-token HMAC — so EVERY previously-issued
   * token for this game stops verifying immediately (the per-game kill-switch
   * for a leaked or rotated vendor credential). Returns the freshly-minted
   * CURRENT token so the operator can re-copy working credentials to their
   * vendor in one step. Writes an immutable AuditLog row.
   *
   * Same role set as feed-credentials (anyone who can hand out the token can
   * revoke it). The PUBLIC board controller's /feed + /cts-snapshot re-verify
   * against the new version on the very next request.
   */
  @Post('games/:id/revoke-feed-token')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  async revokeFeedToken(@Request() req: any, @Param('id') id: string) {
    return this.sports.revokeFeedToken(req.user.tenantId, id, req.user.id);
  }

  /**
   * Phase-2 Domain SHARE — mint a scorekeeper console share link.
   *
   * Returns `{url, token, …}` for a /console/<token> page a student/
   * volunteer opens on their phone: LIMITED live-game controls (score /
   * clock / segment / timeouts / celebration cues — the exact allowlist on
   * the public SportsConsoleController), no tenant account, no
   * content-publishing rights. The token is a stateless game-scoped HMAC
   * (sports-console-token.ts) minted against the game's CURRENT
   * Game.consoleTokenVersion, always-expiring (default 24h, clamp via
   * body.ttlSeconds). Same role set as feed-credentials — this response IS
   * a write credential, so RESTRICTED_VIEWER never sees it (POST is not
   * subject to the viewer read pass-through, and the role list excludes it
   * anyway). Mint + revoke both write AuditLog rows (in the service).
   *
   * Endpoint shape mirrors the athlete share pair below: POST issues,
   * DELETE revokes.
   */
  @Post('games/:id/console-share')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  async mintConsoleShare(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { ttlSeconds?: number; scope?: string },
  ) {
    // K12-F34 — which controls the link may drive (default: all of them).
    if (body?.scope !== undefined && !isConsoleScope(body.scope)) {
      throw new BadRequestException({
        code: 'CONSOLE_SCOPE_INVALID',
        message: `scope must be one of: ${CONSOLE_SCOPES.join(', ')}`,
      });
    }
    const minted = await this.sports.mintConsoleShare(
      req.user.tenantId,
      id,
      req?.user?.id,
      typeof body?.ttlSeconds === 'number' ? body.ttlSeconds : undefined,
      isConsoleScope(body?.scope) ? body.scope : 'full',
    );
    // The scorekeeper link lives on the WEB app, not the API — build it
    // from the dashboard's Origin header (always present on a browser
    // POST). Fallback to the API host keeps curl/scripts functional.
    const host = req.get?.('host') || process.env.RAILWAY_PUBLIC_DOMAIN || 'localhost';
    const proto = (req.headers?.['x-forwarded-proto'] as string) || req.protocol || 'https';
    const origin =
      typeof req.headers?.origin === 'string' && /^https?:\/\//.test(req.headers.origin)
        ? req.headers.origin
        : `${proto}://${host}`;
    return { ...minted, url: `${origin}/console/${minted.token}` };
  }

  /**
   * Revoke EVERY outstanding scorekeeper link for the game — bumps
   * Game.consoleTokenVersion, which is folded into the console-token HMAC,
   * so all previously-issued links stop verifying on their next request.
   * Deliberately does NOT auto-mint a replacement (revoke means revoke);
   * the operator POSTs again to share a fresh link. Audited in the service.
   */
  @Delete('games/:id/console-share')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  revokeConsoleShare(@Request() req: any, @Param('id') id: string) {
    return this.sports.revokeConsoleShare(req.user.tenantId, id, req?.user?.id);
  }

  /**
   * Call a timeout for a team. Atomically: decrements home/awayTimeouts
   * (refuses with 400 if already 0), pauses the game clock, resets the
   * football play clock to 25s for football games, appends a TIMEOUT
   * GameEvent, fires a 'timeout' CUE overlay, and writes an AuditLog row.
   *
   * Body: `{ team: 'home' | 'away', type?: 'full' | 'short' }`
   */
  @Post('games/:id/timeout')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  callTimeout(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { team?: string; type?: string },
  ) {
    const { dto, ctx } = userCommand(req, body);
    return this.sports.callTimeout(req.user.tenantId, id, dto, ctx);
  }

  /**
   * T2-8: Set possession — 'home' or 'away'.
   *
   * Writes to Game.possession (dedicated column, not a stat field).
   * Atomically: updates the column, writes a POSSESSION GameEvent for
   * the forensic trail, and an AuditLog row. The operator console shows
   * a tap-to-flip POSS chip between the two score tiles; display surfaces
   * (board, ribbon, scorebug) read Game.possession first and fall back to
   * stats.possession for backward compat.
   *
   * Body: `{ team: 'home' | 'away' }`
   */
  @Post('games/:id/possession')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  setPossession(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { team?: string },
  ) {
    const { dto, ctx } = userCommand(req, body);
    return this.sports.setPossession(req.user.tenantId, id, dto, ctx);
  }

  /** Fire a cue — a sport celebration (`key`) or a custom cue
   *  (`cueId`). Every surface playing this game plays it.
   *  Optional: `audioUrl` plays a sound; `sponsorName` + `sponsorLogoUrl`
   *  overlay a co-branded attribution line ("brought to you by …"). */
  @Post('games/:id/cue')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  cue(
    @Request() req: any,
    @Param('id') id: string,
    @Body()
    body: {
      key?: string;
      cueId?: string;
      target?: string;
      audioUrl?: string;
      sponsorName?: string;
      sponsorLogoUrl?: string;
      // Lane-8 P1: scoring team for branded celebration overlay. Optional;
      // AUTO path already sets this; manual cues now can too.
      team?: 'home' | 'away';
      // 2026-05-27 — player attribution for the celebration; the
      // ribbon's RunInlineCuesBar attaches the currently-spotlit
      // player so cinematics can show "SCORED BY #12 SMITH".
      scorerName?: string;
      scorerNumber?: string;
      scorerPhotoUrl?: string;
      scorerId?: string;
    },
  ) {
    return this.sports.fireCue(req.user.tenantId, id, body, userActor(req));
  }

  // ── T2-5: live-game text overlay ─────────────────────────────

  /**
   * Fire a live-game text overlay banner. Four kinds:
   *   • penalty       — "HOLDING #44 — 10 YDS" lower-third
   *   • review        — "OFFICIAL REVIEW" persistent banner
   *   • injury        — "INJURY TIMEOUT" (auto-clears on clock start)
   *   • timeout-banner — "AWAY TIMEOUT — 2 LEFT" fly-in pill
   *
   * Body: `{ kind, payload }` where payload shape depends on kind.
   */
  @Post('games/:id/live-overlay')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  liveOverlay(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { kind?: string; payload?: Record<string, unknown> },
  ) {
    return this.sports.fireLiveOverlay(
      req.user.tenantId,
      id,
      { kind: body?.kind ?? '', payload: body?.payload },
      userActor(req),
    );
  }

  /**
   * Clear the currently-visible live overlay. Writes a clearing event;
   * the board resolves the latest LIVE_OVERLAY event so this takes
   * effect on the next 750ms poll.
   */
  @Post('games/:id/live-overlay/clear')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  clearLiveOverlay(@Request() req: any, @Param('id') id: string) {
    return this.sports.clearLiveOverlay(req.user.tenantId, id, userActor(req));
  }

  // ── T3-3: Show Control — recall a full-screen GAMEDAY scene ──────────
  // Push a scene template (Starting Lineup / Halftime Board / Sponsors / …)
  // to the board for `holdMs`, then auto-revert to the live scoreboard.

  @Post('games/:id/scene')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  recallScene(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { templateId?: string; holdMs?: number },
  ) {
    return this.sports.recallScene(
      req.user.tenantId,
      id,
      body?.templateId ?? '',
      body?.holdMs,
      userActor(req),
    );
  }

  @Post('games/:id/scene/clear')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  clearScene(@Request() req: any, @Param('id') id: string) {
    return this.sports.clearScene(req.user.tenantId, id, userActor(req));
  }

  @Post('games/:id/scene/extend')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  extendScene(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { holdMs?: number },
  ) {
    return this.sports.extendScene(req.user.tenantId, id, body?.holdMs, userActor(req));
  }

  /** Read the automatic-celebration settings (K12-F36): on / off, which of
   *  the sport's automatic cues fire, the cooldown, and the choices. */
  @Get('games/:id/auto-celebrate')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  getAutoCelebrate(@Request() req: any, @Param('id') id: string) {
    return this.sports.getAutoCelebrate(req.user.tenantId, id);
  }

  /** Change the automatic-celebration settings (K12-F36) — any subset of
   *  `enabled`, `off` (cue keys that stay quiet), `cooldownSec`. When on
   *  (default), a scoring play worth a standout cue (touchdown, three-pointer,
   *  goal, grand slam) fires it on every surface; a typed correction never. */
  @Post('games/:id/auto-celebrate')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  setAutoCelebrate(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { enabled?: boolean; off?: string[]; cooldownSec?: number },
  ) {
    return this.sports.setAutoCelebrate(req.user.tenantId, id, body ?? {}, userActor(req));
  }

  /** Set the stadium ribbon's custom message reel — operator-typed
   *  lines that scroll on the ribbon in place of the default prompts. */
  @Patch('games/:id/ribbon')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  ribbon(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { messages?: string[] },
  ) {
    return this.sports.setRibbon(req.user.tenantId, id, body, userActor(req));
  }

  /** Set which content presets ride the stadium ribbon reel — score,
   *  clock, period, game situation, crowd messages, roster, sponsors. */
  @Patch('games/:id/ribbon-presets')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  ribbonPresets(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { presets?: string[] },
  ) {
    return this.sports.setRibbonPresets(req.user.tenantId, id, body, userActor(req));
  }

  /** Set how fast the stadium ribbon reel scrolls. */
  @Patch('games/:id/ribbon-speed')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  ribbonSpeed(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { speed?: string },
  ) {
    return this.sports.setRibbonSpeed(req.user.tenantId, id, body, userActor(req));
  }

  /** Set the ribbon's full-bleed image slides — operator-uploaded
   *  images (sponsor banners, promos) that fill the whole ribbon. */
  @Patch('games/:id/ribbon-slides')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  ribbonSlides(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { slides?: string[] },
  ) {
    return this.sports.setRibbonSlides(req.user.tenantId, id, body, userActor(req));
  }

  /** Set how many times the score repeats around the stadium ribbon —
   *  one scorebug for a straight ribbon, or a recurring score for a
   *  continuous full-bowl wrap. */
  @Patch('games/:id/ribbon-score')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  ribbonScoreRepeat(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { repeat?: string },
  ) {
    return this.sports.setRibbonScoreRepeat(req.user.tenantId, id, body, userActor(req));
  }

  // ── cue deck (custom triggers) ───────────────────────────────

  /** The tenant's reusable cue deck. */
  @Get('cues')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
    AppRole.RESTRICTED_VIEWER,
  )
  listCues(@Request() req: any) {
    return this.sports.listCues(req.user.tenantId);
  }

  /** Create a custom cue (a named trigger + its takeover content). */
  @Post('cues')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  createCue(
    @Request() req: any,
    @Body() body: { name?: string; mediaUrl?: string; color?: string; durationMs?: number ; displayMode?: string },
  ) {
    return this.sports.createCue(req.user.tenantId, body || {}, userActor(req));
  }

  /** Edit a custom cue. */
  @Patch('cues/:cueId')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  updateCue(
    @Request() req: any,
    @Param('cueId') cueId: string,
    @Body() body: { name?: string; mediaUrl?: string; color?: string; durationMs?: number ; displayMode?: string },
  ) {
    return this.sports.updateCue(req.user.tenantId, cueId, body || {}, userActor(req));
  }

  /** Remove a custom cue from the deck. */
  @Delete('cues/:cueId')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  deleteCue(@Request() req: any, @Param('cueId') cueId: string) {
    return this.sports.deleteCue(req.user.tenantId, cueId, userActor(req));
  }

  // ── scoreboard-to-screen push ────────────────────────────────

  /** Tenant's screens + whether each is currently showing this game. */
  @Get('games/:id/screens')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
    AppRole.RESTRICTED_VIEWER,
  )
  gameScreens(@Request() req: any, @Param('id') id: string) {
    return this.sports.listGameScreens(req.user.tenantId, id);
  }

  /** Push this game to the selected screens on a chosen surface
   *  (BOARD scoreboard | RIBBON LED strip | SCOREBUG overlay). */
  @Post('games/:id/show')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  showOnScreens(
    @Request() req: any,
    @Param('id') id: string,
    @Body()
    body: {
      screenIds?: string[];
      surface?: string;
      force?: boolean;
      /** K12-F35 — screenId → the game the operator saw (and confirmed) on it. */
      takeover?: Record<string, string>;
    },
  ) {
    assertMayPutBoardOnScreens(req);
    return this.sports.showOnScreens(
      req.user.tenantId,
      id,
      body?.screenIds,
      body?.surface,
      body?.force,
      userActor(req),
      body?.takeover,
    );
  }

  /**
   * K12-F39 — retry a final game's failed season-stats roll-up now (the
   * server retries on its own with back-off; this skips the wait).
   */
  @Post('games/:id/stats-rollup/retry')
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  retryStatRollup(@Request() req: any, @Param('id') id: string) {
    return this.sports.retryStatRollup(req.user.tenantId, id, userActor(req));
  }

  /** Stop showing this game — on the given screens, or all of them. */
  @Post('games/:id/hide')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  hideFromScreens(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { screenIds?: string[] },
  ) {
    return this.sports.hideFromScreens(req.user.tenantId, id, body?.screenIds, userActor(req));
  }

  // ── schedule game mode (Inputs-wave SCHED) ───────────────────
  // Auto-push the game's board to the armed screens 10 minutes before
  // scheduledAt (baked lead, no knob); after FINAL the result holds for the
  // game's postgame hold (K12-F37), then the screens return to their schedule.

  /** Read the schedule-game-mode config — armed state, target screens/
   *  surface, pending fire time, and whether the board is already up. */
  @Get('games/:id/auto-push')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  getAutoPush(@Request() req: any, @Param('id') id: string) {
    return this.sports.getAutoPush(req.user.tenantId, id);
  }

  /** Arm (armed:true + screenIds [+ surface] [+ holdMin]) or disarm
   *  (armed:false) schedule game mode; `holdMin` alone changes the postgame
   *  hold (K12-F37). Arming requires the game time to be set — the board
   *  goes up 10 minutes before it. */
  @Post('games/:id/auto-push')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  setAutoPush(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { armed?: boolean; screenIds?: string[]; surface?: string; holdMin?: number },
  ) {
    // Arming is a push that lands later; disarming and the hold are not.
    if (body?.armed === true) assertMayPutBoardOnScreens(req);
    return this.sports.setAutoPush(req.user.tenantId, id, body ?? {}, userActor(req));
  }

  /** K12-F37 — end a finished game's postgame hold now: the pushed screens
   *  go back to their schedule. Audited; a no-op when nothing is held. */
  @Post('games/:id/postgame/return')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  returnPostgameScreens(@Request() req: any, @Param('id') id: string) {
    return this.sports.returnPostgameScreens(req.user.tenantId, id, userActor(req));
  }

  // ── roster ───────────────────────────────────────────────────

  /** Every player on a game's roster (home + away). */
  @Get('games/:id/roster')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
    AppRole.RESTRICTED_VIEWER,
  )
  listRoster(@Request() req: any, @Param('id') id: string) {
    return this.sports.listRoster(req.user.tenantId, id);
  }

  /** Add a player to a game's roster. */
  @Post('games/:id/roster')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  addPlayer(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: RosterPlayerBody,
  ) {
    return this.sports.addPlayer(req.user.tenantId, id, body || {}, userActor(req));
  }

  /** Bulk-import a roster from CSV text (a header row + player rows). */
  @Post('games/:id/roster/import')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  importRoster(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { csv?: string },
  ) {
    return this.sports.importRosterCsv(req.user.tenantId, id, body?.csv || '', userActor(req));
  }

  /** Edit one roster player. */
  @Patch('games/:id/roster/:playerId')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  updatePlayer(
    @Request() req: any,
    @Param('id') id: string,
    @Param('playerId') playerId: string,
    @Body() body: RosterPlayerBody,
  ) {
    return this.sports.updatePlayer(req.user.tenantId, id, playerId, body || {}, userActor(req));
  }

  /** Remove a player from the roster. */
  @Delete('games/:id/roster/:playerId')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  deletePlayer(
    @Request() req: any,
    @Param('id') id: string,
    @Param('playerId') playerId: string,
  ) {
    return this.sports.deletePlayer(req.user.tenantId, id, playerId, userActor(req));
  }

  /**
   * PHASE 2 — link a per-game roster row to a persistent SportsPerson so
   * its finalized COUNTING stats roll up into the season/career aggregates.
   * Two paths: pass `personId` to link to an existing athlete, OR pass
   * `fullName` to find-or-create one (defaults to the roster row's name).
   * These are authed writes — NOT on the public board poll.
   */
  @Post('games/:id/roster/:rosterPlayerId/link')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  linkRosterPlayer(
    @Request() req: any,
    @Param('rosterPlayerId') rosterPlayerId: string,
    @Body() body: { personId?: string; fullName?: string; teamId?: string },
  ) {
    return this.sports.linkPlayer({
      tenantId: req.user.tenantId,
      rosterPlayerId,
      personId: body?.personId,
      fullName: body?.fullName,
      teamId: body?.teamId,
    }, userActor(req));
  }

  // ── PHASE 2 — cross-game leaderboards + athlete career ─────────
  //
  // Persistent reads off the materialized aggregate tables. Authed,
  // tenant-scoped; NOT on the public board poll.

  /**
   * Cross-game stat leaderboard for one stat. `scope=SEASON` reads the
   * per-season table (optional `season=YYYY` filter); `scope=CAREER`
   * reads the career roll-up. `limit` is clamped 1..100 in the engine.
   */
  @Get('leaders')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
    AppRole.RESTRICTED_VIEWER,
  )
  getLeaders(
    @Request() req: any,
    @Query('sport') sport: string,
    @Query('statKey') statKey: string,
    @Query('scope') scope?: string,
    @Query('season') season?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedLimit = Number.parseInt(String(limit ?? ''), 10);
    return this.sports.getLeaders({
      tenantId: req.user.tenantId,
      sport: String(sport || ''),
      statKey: String(statKey || ''),
      scope: scope === 'CAREER' ? 'CAREER' : 'SEASON',
      season: season || undefined,
      limit: Number.isFinite(parsedLimit) ? parsedLimit : 10,
    });
  }

  /** One athlete's full season + career stat line. 404 if not in tenant. */
  @Get('athletes/:id/career')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
    AppRole.RESTRICTED_VIEWER,
  )
  async athleteCareer(@Request() req: any, @Param('id') id: string) {
    const result = await this.sports.getAthleteCareer({
      tenantId: req.user.tenantId,
      personId: id,
    });
    if (!result) {
      throw new NotFoundException({ code: 'SPORTS_ATHLETE_NOT_FOUND', message: 'Athlete not found' });
    }
    return result;
  }

  // ── S1: shareable public athlete profile (operator share controls) ──
  /**
   * Turn an athlete's public stats page ON (privacy opt-in for a minor) —
   * issues/rotates the unguessable share token and returns it so the console
   * can build the /athlete/:token link. Audited.
   */
  @Post('athletes/:id/share')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  shareAthlete(@Request() req: any, @Param('id') id: string) {
    return this.sports.setAthleteShare(req.user.tenantId, id, userActor(req));
  }

  /** Turn an athlete's public stats page OFF — the link 404s immediately. */
  @Delete('athletes/:id/share')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  unshareAthlete(@Request() req: any, @Param('id') id: string) {
    return this.sports.unsetAthleteShare(req.user.tenantId, id, userActor(req));
  }

  // ── Undo rail ─────────────────────────────────────────────────

  /**
   * Recent events for the undo rail. Returns the last N (default 25)
   * GameEvent rows in reverse-chronological order, annotated with
   * `undoable: boolean` so the UI can render an Undo button per row.
   *
   * RBAC: same as every other game-control endpoint (CONTRIBUTOR and
   * above). Read-only — safe to call frequently.
   */
  @Get('games/:id/events')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  getEvents(
    @Request() req: any,
    @Param('id') id: string,
    @Query('limit') limit?: string,
  ) {
    const lim = limit ? Math.min(50, Math.max(1, parseInt(limit, 10) || 25)) : 25;
    return this.sports.getEvents(req.user.tenantId, id, lim);
  }

  /**
   * T2-4: Fire the pre-game starting-lineup choreography.
   *
   * Fetches the roster for the requested team, writes a CUE GameEvent
   * with key 'pregame-intro' and the full lineup payload, and returns
   * immediately. The board page's existing 750ms cue-pump picks it up
   * and hands it to CelPregameIntroWidget for a 30-second per-player
   * cinematic scoreboard takeover.
   *
   * RBAC: same as fireCue — any operator role can fire the intro.
   */
  @Post('games/:id/pregame-intro')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  pregameIntro(
    @Request() req: any,
    @Param('id') id: string,
    @Body()
    body: {
      team?: 'home' | 'away';
      audioUrl?: string;
      slotMs?: number;
      skippable?: boolean;
    },
  ) {
    return this.sports.firePregameIntro(
      req.user.tenantId,
      id,
      body || {},
      userActor(req),
    );
  }

  /**
   * Undo a specific GameEvent by id. Synthesizes the inverse mutation
   * and applies it via the existing PATCH endpoints, then records a
   * `UNDO_<TYPE>` event with `payload.undoOf = <eventId>`.
   *
   * Returns 422 with `{ code: "BUG_NOT_UNDOABLE", reason }` for CUE,
   * system auto-advance, undo-of-undo, or pre-rail events that lack
   * prev-state in their payload.
   */
  @Post('games/:id/events/:eventId/undo')
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  undoEvent(
    @Request() req: any,
    @Param('id') id: string,
    @Param('eventId') eventId: string,
  ) {
    // K12-F09: the undo is claimed once, server-side, under `undo:<eventId>`.
    const { ctx } = userCommand(req, {});
    return this.sports.undoEvent(req.user.tenantId, id, eventId, ctx);
  }
}
