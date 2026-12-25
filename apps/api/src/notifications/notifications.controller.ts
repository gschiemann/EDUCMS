import { Body, Controller, Get, HttpException, HttpStatus, Logger, Optional, Param, Post, Put, Query, Req, Request, UseGuards } from '@nestjs/common';
import type { Request as ExpressRequest } from 'express';
import { isCustomerNotificationKind } from '@cms/api-types';
import { verifyDeviceForScreen } from '../screens/device-auth';
import { RedisService } from '../realtime/redis.service';
import { Throttle, SkipThrottle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { DenyDevicePrincipalGuard } from '../auth/deny-device-principal.guard';
import { requireTenantIdStrict } from '../auth/require-tenant';
import { NotificationsService } from './notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { buildCustomerInbox } from './customer-inbox';
import { ScreenAttentionService } from './screen-attention/screen-attention.service';
import { resolveAlertMode } from './customer-alerts/customer-alert-policy';

const ALERT_EMAIL_ROLES: ReadonlySet<string> = new Set(['DISTRICT_ADMIN', 'SCHOOL_ADMIN']);
const ALERT_EMAIL_LOCALES: ReadonlySet<string> = new Set(['en', 'es', 'zh']);

// A screen credential never reads or changes the admin inbox or anyone's
// alert-email preference; the player's only notifications route is
// `POST help` on NotificationsPublicController below.
@Controller('api/v1/notifications')
@UseGuards(JwtAuthGuard, DenyDevicePrincipalGuard)
export class NotificationsController {
  private readonly logger = new Logger(NotificationsController.name);

  constructor(
    private readonly service: NotificationsService,
    private readonly prisma: PrismaService,
    // 2026-10-24 — down / resting / dormant for screen-health rows. Optional
    // so a context without it still answers (every offline row reads as down).
    @Optional() private readonly attention?: ScreenAttentionService,
  ) {}

  /**
   * The bell. Everyone — the owner included, on a customer's dashboard —
   * gets the CUSTOMER inbox (`customer-inbox.ts`): no owner-only kinds, one
   * row per screen, unread only while there is still something to do. A
   * SUPER_ADMIN reads the raw table with `?audience=owner`.
   */
  @Get()
  async list(@Request() req: any, @Query('limit') limit?: string, @Query('audience') audience?: string) {
    const userId = req.user.id;
    // 2026-07-25 — a tenant-less token (device JWT) used to reach Prisma as
    // `tenantId: undefined`, which DROPS the filter and returns EVERY tenant's
    // notifications. Reject it before any DB call.
    const tenantId = requireTenantIdStrict(req);
    const parsedLimit = limit ? parseInt(limit, 10) : 20;
    const raw = async () => {
      const [items, unreadCount] = await Promise.all([
        this.service.listForUser({ tenantId, userId, limit: parsedLimit }),
        this.service.unreadCount(tenantId, userId),
      ]);
      return { items, unreadCount };
    };
    if (audience === 'owner' && req.user?.role === 'SUPER_ADMIN') return raw();
    try {
      return await buildCustomerInbox(
        { prisma: this.prisma, attention: this.attention ?? null },
        { tenantId, userId, limit: Number.isFinite(parsedLimit) ? parsedLimit : 20 },
      );
    } catch (e) {
      // The bell must never 500. Fall back to the raw rows minus the
      // owner-only kinds — noisier, but nothing a customer must see is lost.
      this.logger.warn(`[notifications] customer inbox failed, raw fallback: ${(e as Error)?.message ?? e}`);
      const { items, unreadCount } = await raw();
      const kept = (items as Array<{ kind: string; isRead: boolean }>).filter((n) => isCustomerNotificationKind(n.kind));
      const hiddenUnread = (items as Array<{ kind: string; isRead: boolean }>).filter(
        (n) => !isCustomerNotificationKind(n.kind) && !n.isRead,
      ).length;
      return { items: kept, unreadCount: Math.max(0, unreadCount - hiddenUnread) };
    }
  }

  @Post(':id/read')
  async markRead(@Request() req: any, @Param('id') id: string) {
    return this.service.markRead(id, requireTenantIdStrict(req), req.user.id);
  }

  @Post('read-all')
  async markAll(@Request() req: any) {
    return this.service.markAllRead(requireTenantIdStrict(req), req.user.id);
  }

  // ── Alert emails (2026-10-23) — the person's own switch + language ───────
  // Customer alert emails (screen offline / not showing content / emergency
  // record copies) go to admins; ON by default. These two routes read and set
  // the signed-in person's own preference — nobody else's.

  @Get('alert-emails')
  async getAlertEmails(@Request() req: any) {
    requireTenantIdStrict(req);
    // ten-ok: the caller's OWN row (id = the authenticated principal), never a client-supplied id
    const user = await this.prisma.client.user.findFirst({
      where: { id: String(req.user?.id ?? ''), deletedAt: null },
      select: { role: true, alertEmailsEnabled: true, alertEmailLocale: true },
    });
    if (!user) throw new HttpException({ code: 'ALERT_EMAILS_USER_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    // The sender's resolved mode (CUSTOMER_ALERT_EMAILS_MODE, with the
    // CUSTOMER_ALERT_EMAILS_DISABLED kill switch over it). Only `on` reaches
    // customers; in `shadow` (the default) and `off` nothing is sent to this
    // person, so the dashboard must not promise an email. Read-only: this
    // route never changes what is sent.
    const mode = resolveAlertMode();
    return {
      enabled: user.alertEmailsEnabled,
      locale: user.alertEmailLocale ?? null,
      // Only admins receive alert emails; the dashboard shows the switch to them.
      eligible: ALERT_EMAIL_ROLES.has(user.role),
      mode,
      live: mode === 'on',
    };
  }

  @Put('alert-emails')
  async setAlertEmails(@Request() req: any, @Body() body: { enabled?: unknown; locale?: unknown }) {
    requireTenantIdStrict(req);
    const data: { alertEmailsEnabled?: boolean; alertEmailLocale?: string | null } = {};
    if (body?.enabled !== undefined) {
      if (typeof body.enabled !== 'boolean') {
        throw new HttpException({ code: 'ALERT_EMAILS_INVALID', message: 'enabled must be true or false' }, HttpStatus.BAD_REQUEST);
      }
      data.alertEmailsEnabled = body.enabled;
    }
    if (body?.locale !== undefined) {
      if (body.locale !== null && !ALERT_EMAIL_LOCALES.has(String(body.locale))) {
        throw new HttpException({ code: 'ALERT_EMAILS_INVALID', message: 'locale must be en, es or zh' }, HttpStatus.BAD_REQUEST);
      }
      data.alertEmailLocale = body.locale === null ? null : String(body.locale);
    }
    if (Object.keys(data).length === 0) {
      throw new HttpException({ code: 'ALERT_EMAILS_INVALID', message: 'Nothing to change' }, HttpStatus.BAD_REQUEST);
    }
    const userId = String(req.user?.id ?? '');
    // The new setting and its audit row land together, or neither does.
    await this.prisma.client.$transaction(async (tx) => {
      // ten-ok: the caller's OWN row (id = the authenticated principal), never a client-supplied id
      const before = await tx.user.findFirst({
        where: { id: userId, deletedAt: null },
        select: { tenantId: true, alertEmailsEnabled: true, alertEmailLocale: true },
      });
      if (!before) throw new HttpException({ code: 'ALERT_EMAILS_USER_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
      const switchChanged = data.alertEmailsEnabled !== undefined && data.alertEmailsEnabled !== before.alertEmailsEnabled;
      const languageChanged = data.alertEmailLocale !== undefined && data.alertEmailLocale !== before.alertEmailLocale;
      if (switchChanged || languageChanged) {
        await tx.auditLog.create({
          data: {
            // The organisation whose alerts this person is mailed about.
            tenantId: before.tenantId,
            userId,
            action: 'USER_ALERT_EMAILS_CHANGED',
            targetType: 'User',
            targetId: userId,
            details: JSON.stringify({
              ...(switchChanged ? { enabled: data.alertEmailsEnabled, previousEnabled: before.alertEmailsEnabled } : {}),
              ...(languageChanged ? { locale: data.alertEmailLocale, previousLocale: before.alertEmailLocale } : {}),
            }),
          },
        });
      }
      // ten-ok: the caller's OWN row (id = the authenticated principal), never a client-supplied id
      const res = await tx.user.updateMany({ where: { id: userId, deletedAt: null }, data });
      if (res.count !== 1) throw new HttpException({ code: 'ALERT_EMAILS_USER_NOT_FOUND', message: 'Not found' }, HttpStatus.NOT_FOUND);
    });
    return this.getAlertEmails(req);
  }

}

// Phase D1 — touch builder "request help" action endpoint.
//
// Sibling controller without the class-level JwtAuthGuard: the kiosk proves
// itself with its DEVICE credential instead of a person's session.
//
// 2026-10-11 (launch security re-audit V-6): this used to take NO credential
// at all — anyone who knew a screen id (it is visible on screens and in player
// URLs) could drop an attacker-written title + body into that tenant's admin
// inbox ("IT: re-enter your password at ..."). Now:
//   - the caller must present the device credential OF THAT SCREEN
//     (`verifyDeviceForScreen`, strict: paired + proven); anything else is 401;
//   - the wording is constrained: the operator-authored title/body from the
//     board config is kept only as plain text with links, addresses and
//     control characters removed, length-capped, and always carries the
//     screen's real name. A device can no longer ship a clickable lure.
// Rate-limited 10/min/IP plus a 5-min dedupe bucket per screen, as before.
const HELP_DEFAULT_TITLE = 'Visitor needs assistance';
const HELP_DEFAULT_BODY = 'A kiosk visitor tapped “request help.”';

/** As much of what a board sends as is read: the title keeps 80 characters of it, the message 300. */
const HELP_TEXT_READ = 2000;

/** Plain words only: no URLs, bare domains, email addresses or control characters. */
export function constrainHelpText(raw: unknown, max: number, fallback: string): string {
  let s = String(raw ?? '').slice(0, HELP_TEXT_READ);
  s = s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ');
  s = s.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S*/gi, ' ');
  s = s.replace(/\bwww\.\S*/gi, ' ');
  // A whole word with "x@x.x" in it, looked at from its start only.
  s = s.replace(/(?<!\S)\S[^\s@]*@\S+\.\S+/g, ' ');
  s = s.replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/\S*)?/gi, ' ');
  s = s.replace(/\s+/g, ' ').trim().slice(0, max).trim();
  return s || fallback;
}

@Controller('api/v1/notifications')
export class NotificationsPublicController {
  constructor(
    private readonly service: NotificationsService,
    private readonly prisma: PrismaService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('help')
  async requestHelp(
    @Req() req: ExpressRequest,
    @Body() body: { screenId?: string; tenantId?: string; title?: string; body?: string },
  ) {
    const screenId = String(body?.screenId ?? '').trim();
    if (!screenId) {
      throw new HttpException({ code: 'NOTIFICATIONS_SCREEN_ID_REQUIRED', message: 'screenId required' }, HttpStatus.BAD_REQUEST);
    }
    // V-6: the screen must prove it is that screen. The verifier also resolves
    // the tenant from the live screen row; the body's tenantId is ignored.
    const auth = await verifyDeviceForScreen({ prisma: this.prisma as any, redis: (this.redis ?? null) as any }, req as any, screenId, {
      // Paired screens only: an unpaired screen has no tenant to notify.
      allowUnpaired: false,
    });
    if (!auth.ok || !auth.tenantId) {
      throw new HttpException({ code: 'NOTIFICATIONS_DEVICE_AUTH_REQUIRED', message: 'This screen is not signed in.' }, HttpStatus.UNAUTHORIZED);
    }
    const screen = await this.prisma.client.screen.findFirst({
      where: { id: screenId, tenantId: auth.tenantId },
      select: { id: true, tenantId: true, name: true },
    });
    if (!screen?.tenantId) return { ok: true };
    const title = constrainHelpText(body?.title, 80, HELP_DEFAULT_TITLE);
    const detail = constrainHelpText(body?.body, 300, HELP_DEFAULT_BODY);
    const bucket = Math.floor(Date.now() / (5 * 60_000));
    await this.service.notify({
      tenantId: screen.tenantId,
      kind: 'INFO',
      title: `${title} — ${screen.name}`,
      body: detail,
      link: `/screens`,
      dedupeKey: `touch-help:${screenId}:${bucket}`,
    }).catch(() => { /* best-effort: notification table off is OK */ });
    return { ok: true };
  }
}
