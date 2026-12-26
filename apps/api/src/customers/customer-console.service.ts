import { HttpException, HttpStatus, Injectable, Logger, Optional } from '@nestjs/common';
import { assertPoolCapacity, customerTree, poolUsage } from '../license/license-pool';
import { withDbRetry } from '../prisma/with-db-retry';
import { randomBytes } from 'crypto';
import { AppRole, Prisma } from '@cms/database';
import { isReservedTenantSlug, isVertical } from '@cms/api-types';
import { slugForNewTenant } from '../tenants/tenant-slug';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { LicenseService } from '../license/license.service';
import { SessionRefreshService } from '../auth/session-refresh.service';
import { RedisService } from '../realtime/redis.service';
import { SampleDataService } from '../sample-data/sample-data.service';
import { StarterBoardService } from '../onboarding/starter-board.service';
import { hashToken, INVITE_TTL_MS } from '../onboarding/onboarding.service';
import { derivePalette } from '../branding/color-utils';
import { assertStillUnclaimed, hasBeenClaimed } from './claimed-organisation.policy';
import { OrgSuspensionGate } from './org-suspension.interceptor';
import { SupportAccessService, type Principal } from '../support-access/support-access.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  assertPatchAllowed,
  cardCheckoutAllowed,
  changedFields,
  customerStatusOf,
  filterSortPage,
  invoiceIsOverdue,
  isInvoiceBilled,
  licenseDataFromPatch,
  hasLiveCardSubscription,
  licenseSnapshot,
  normalizeInvoiceWrite,
  parseCreateCustomer,
  parseInvoice,
  paidTerm,
  parseLicensePatch,
  parsePaidYear,
  PolicyError,
  renewalDateOf,
  STARTER_EMAIL_DOMAIN,
  type CustomerRow,
  type ListQuery,
} from './customer-console.policy';

/** Throw a policy error as the HTTP error the console shows. */
export function asHttp(e: unknown): never {
  if (e instanceof PolicyError) {
    throw new HttpException({ code: e.code, message: e.message }, e.status);
  }
  throw e;
}

const notFound = () =>
  new HttpException({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found.' }, HttpStatus.NOT_FOUND);

/** The web origin the one-time owner link points at. Same resolution as the invite links. */
export function webBaseUrl(): string {
  return (
    process.env.PUBLIC_WEB_URL ||
    process.env.NEXT_PUBLIC_WEB_URL ||
    process.env.ALLOWED_ORIGINS?.split(',')[0]?.trim() ||
    ''
  ).replace(/\/$/, '');
}

export function claimUrlFor(token: string): string {
  return `${webBaseUrl()}/claim-account/${token}`;
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/**
 * CUSTOMER MANAGEMENT CONSOLE — the data side. SUPER_ADMIN-only callers (see
 * SuperCustomersController); every write is one transaction with its AuditLog
 * row, and every AuditLog row on a license carries `before` / `after` / `changed`.
 */
/**
 * Organisations that are never customers and never belong in the customer
 * roster: the security-event sink and the "VenueOS automated checks" org the
 * CI production smoke signs into (seeded as Springfield; renamed 2026-10-11).
 */
const NOT_CUSTOMER_SLUGS = new Set(['__system__', 'springfield-district']);

@Injectable()
export class CustomerConsoleService {
  private readonly logger = new Logger(CustomerConsoleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly license: LicenseService,
    private readonly gate: OrgSuspensionGate,
    @Optional() private readonly sampleData?: SampleDataService,
    @Optional() private readonly starterBoard?: StarterBoardService,
    @Optional() private readonly supportAccess?: SupportAccessService,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly sessions?: SessionRefreshService,
  ) {}

  // ─── List ────────────────────────────────────────────────────────────────

  /**
   * Every top-level organisation, filtered / sorted / paged on the server.
   * Four queries regardless of page: the tenant tree (light select), paired
   * screens per tenant, open invoices per organisation, and the newest audit
   * row per tenant (one index probe each on audit_logs(tenant_id, created_at)).
   * At hundreds — low thousands — of tenants that is a few milliseconds of
   * work, and it lets every filter (seats over limit, renewal due, status)
   * be exact across the WHOLE roster rather than the current page.
   */
  async list(q: ListQuery, now = new Date()) {
    const rows = await this.buildRows(now);
    return filterSortPage(rows, q, now);
  }

  private async buildRows(now: Date): Promise<CustomerRow[]> {
    const client = this.prisma.client;
    const tenants: any[] = await client.tenant.findMany({
      select: {
        id: true, parentId: true, name: true, slug: true, vertical: true, createdAt: true, archivedAt: true,
        license: {
          select: {
            tier: true, status: true, billingMode: true, seatLimit: true, monthlyPriceCents: true,
            packageName: true, packagePriceCents: true, pooledSeats: true,
            renewalDate: true, currentPeriodEnd: true, expiresAt: true, stripeSubscriptionId: true,
          },
        },
      },
    });
    const ids = tenants.map((t) => t.id);
    const [screens, invoices, activity] = await Promise.all([
      (client.screen.groupBy as any)({
        by: ['tenantId'],
        where: { tenantId: { not: null }, pairedAt: { not: null } },
        _count: { _all: true },
      }) as Promise<any[]>,
      client.customerInvoice.findMany({
        where: { status: { in: ['SENT', 'PAST_DUE'] } },
        select: { tenantId: true, amountCents: true, status: true, dueAt: true },
      }),
      ids.length
        ? (client.$queryRaw<Array<{ id: string; last: Date | null }>>(
            Prisma.sql`SELECT t.id, (SELECT max(a.created_at) FROM audit_logs a WHERE a.tenant_id = t.id) AS last
                       FROM unnest(${ids}::text[]) AS t(id)`,
          ) as Promise<Array<{ id: string; last: Date | null }>>)
        : Promise.resolve([] as Array<{ id: string; last: Date | null }>),
    ]);

    const byId = new Map(tenants.map((t) => [t.id, t]));
    const rootOf = (id: string): string => {
      let cur = byId.get(id);
      const seen = new Set<string>();
      while (cur?.parentId) {
        if (seen.has(cur.id)) throw new HttpException({ code: 'CUSTOMER_TREE_INVALID', message: 'Invalid organization hierarchy.' }, 409);
        seen.add(cur.id);
        const parent = byId.get(cur.parentId);
        if (!parent) break;
        cur = parent;
      }
      return cur?.id ?? id;
    };
    const seats = new Map<string, number>();
    for (const s of screens) {
      if (!s.tenantId) continue;
      const root = rootOf(s.tenantId);
      seats.set(root, (seats.get(root) ?? 0) + (s._count?._all ?? 0));
    }
    const locations = new Map<string, number>();
    for (const t of tenants) {
      if (t.parentId && !t.archivedAt) {
        const root = rootOf(t.id);
        locations.set(root, (locations.get(root) ?? 0) + 1);
      }
    }
    const lastActivity = new Map<string, number>();
    for (const a of activity) {
      if (!a.last) continue;
      const root = rootOf(a.id);
      const t = new Date(a.last).getTime();
      if (t > (lastActivity.get(root) ?? 0)) lastActivity.set(root, t);
    }
    const open = new Map<string, { cents: number; overdue: number }>();
    for (const inv of invoices) {
      const root = rootOf(inv.tenantId);
      const cur = open.get(root) ?? { cents: 0, overdue: 0 };
      cur.cents += inv.amountCents;
      if (invoiceIsOverdue(inv, now)) cur.overdue += 1;
      open.set(root, cur);
    }

    return tenants
      .filter((t) => !t.parentId && !NOT_CUSTOMER_SLUGS.has(t.slug))
      .map((t): CustomerRow => {
        const lic = t.license ?? null;
        const inv = open.get(t.id) ?? { cents: 0, overdue: 0 };
        const last = lastActivity.get(t.id);
        return {
          id: t.id,
          name: t.name,
          slug: t.slug,
          vertical: t.vertical,
          createdAt: new Date(t.createdAt).toISOString(),
          archived: !!t.archivedAt,
          plan: lic?.tier ?? null,
          billingMode: lic?.billingMode ?? null,
          licenseStatus: lic?.status ?? null,
          status: customerStatusOf(lic, inv.overdue > 0, now),
          seatLimit: lic ? lic.seatLimit : null,
          seatsUsed: seats.get(t.id) ?? 0,
          locations: locations.get(t.id) ?? 0,
          monthlyPriceCents: lic?.monthlyPriceCents ?? null,
          packageName: lic?.packageName ?? null,
          packagePriceCents: lic?.packagePriceCents ?? null,
          pooledSeats: lic?.pooledSeats === true,
          renewalDate: iso(renewalDateOf(lic)),
          expiresAt: iso(lic?.expiresAt),
          autoRenews: hasLiveCardSubscription(lic),
          lastActivityAt: last ? new Date(last).toISOString() : null,
          openInvoiceCents: inv.cents,
          overdueInvoices: inv.overdue,
        };
      });
  }

  // ─── Detail ──────────────────────────────────────────────────────────────

  /** Loads a top-level organisation or answers 404. A school / location id is not a customer. */
  private async loadOrg(id: string, client: any = this.prisma.client) {
    const org = await client.tenant.findUnique({
      where: { id },
      select: { id: true, parentId: true, name: true, slug: true, vertical: true, createdAt: true, archivedAt: true, license: true },
    });
    if (!org) throw notFound();
    if (org.parentId) {
      throw new HttpException(
        { code: 'CUSTOMER_NOT_TOP_LEVEL', message: 'That is a location inside another organization.', rootId: (await this.license.orgAccount(id)).rootTenantId },
        HttpStatus.BAD_REQUEST,
      );
    }
    return org;
  }

  async detail(id: string, now = new Date()) {
    const org = await this.loadOrg(id);
    const client = this.prisma.client;
    const tree = await customerTree(client, id);
    const children = tree.slice(1);
    const treeIds = tree.map((t) => t.id);
    const [screens, invoices, users, starterInvites, recent, branding] = await Promise.all([
      (client.screen.groupBy as any)({
        by: ['tenantId'],
        where: { tenantId: { in: treeIds }, pairedAt: { not: null } },
        _count: { _all: true },
      }) as Promise<any[]>,
      client.customerInvoice.findMany({ where: { tenantId: id }, orderBy: { createdAt: 'desc' }, take: 200 }),
      client.user.findMany({
        where: { tenantId: { in: treeIds }, deletedAt: null, role: { in: [AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN] } },
        select: { id: true, email: true, role: true, status: true, firstName: true, lastName: true, tenantId: true, mustSetupCredentials: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
        take: 50,
      }),
      client.userInvite.findMany({
        where: { tenantId: id, email: { endsWith: `@${STARTER_EMAIL_DOMAIN}` } },
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: { id: true, expiresAt: true, acceptedAt: true, createdAt: true, userId: true, user: { select: { email: true, mustSetupCredentials: true, status: true } } },
      }),
      client.auditLog.findMany({
        where: { tenantId: id, OR: [{ action: { startsWith: 'CUSTOMER_' } }, { action: { startsWith: 'LICENSE_' } }] },
        orderBy: { createdAt: 'desc' },
        take: 25,
        select: { id: true, action: true, details: true, createdAt: true, user: { select: { email: true } } },
      }),
      client.tenantBranding.findUnique({ where: { tenantId: id }, select: { displayName: true, palette: true, logoUrl: true } }),
    ]);
    const seatsByTenant = new Map<string, number>(screens.map((s: any) => [s.tenantId, s._count?._all ?? 0]));
    const seatsUsed = treeIds.reduce((n, t) => n + (seatsByTenant.get(t) ?? 0), 0);
    const lic = org.license ?? null;
    const overdue = invoices.some((i: any) => invoiceIsOverdue(i, now));
    const starter = starterInvites[0] ?? null;
    const starterState = !starter
      ? null
      : starter.user?.mustSetupCredentials === false
        ? 'set_up'
        : starter.acceptedAt
          ? 'claimed'
          : starter.expiresAt.getTime() < now.getTime()
            ? 'expired'
            : 'pending';
    const palette = (branding?.palette ?? null) as any;
    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      vertical: org.vertical,
      createdAt: iso(org.createdAt),
      archived: !!org.archivedAt,
      status: customerStatusOf(lic, overdue, now),
      seatsUsed,
      license: lic
        ? {
            packageName: lic.packageName ?? null,
            packagePriceCents: lic.packagePriceCents ?? null,
            pooledSeats: lic.pooledSeats === true,
            plan: lic.tier,
            status: lic.status,
            billingMode: lic.billingMode,
            seatLimit: lic.seatLimit,
            monthlyPriceCents: lic.monthlyPriceCents,
            renewalDate: iso(renewalDateOf(lic)),
            contractRenewalDate: iso(lic.renewalDate),
            // Set by "Paid – 12 months"; a typed renewal date alone leaves it empty.
            expiresAt: iso(lic.expiresAt),
            poNumber: lic.poNumber,
            notes: lic.notes,
            suspendedAt: iso(lic.suspendedAt),
            suspendReason: lic.suspendReason,
            stripeManaged: !!lic.stripeSubscriptionId && lic.status !== 'CANCELLED' && lic.billingMode === 'CARD',
            // 2026-10-12 — AI on our keys (the VenueOS + AI plan). The console toggles it for
            // invoice / PO / comp; a card customer's comes from their Stripe price.
            aiIncluded: lic.aiIncluded === true,
          }
        : null,
      cardCheckout: cardCheckoutAllowed(lic),
      locations: children.map((c) => ({ id: c.id, parentId: c.parentId, depth: c.depth, name: c.name, slug: c.slug, archived: !!c.archivedAt, seatsUsed: seatsByTenant.get(c.id) ?? 0, allocatedSeats: c.allocatedSeats })),
      pool: lic?.pooledSeats ? { committedSeats: tree.reduce((n, t) => n + Math.max(t.allocatedSeats ?? 0, seatsByTenant.get(t.id) ?? 0), 0), seatLimit: lic.seatLimit } : null,
      admins: users.map((u: any) => ({
        id: u.id,
        email: u.email.endsWith(`@${STARTER_EMAIL_DOMAIN}`) ? null : u.email,
        name: [u.firstName, u.lastName].filter(Boolean).join(' ') || null,
        role: u.role,
        status: u.status,
        awaitingSetup: !!u.mustSetupCredentials,
        atLocation: u.tenantId !== id,
      })),
      starterLogin: starter
        ? {
            state: starterState,
            createdAt: iso(starter.createdAt),
            expiresAt: iso(starter.expiresAt),
            claimedAt: iso(starter.acceptedAt),
            ownerEmail: starter.user && !starter.user.email.endsWith(`@${STARTER_EMAIL_DOMAIN}`) ? starter.user.email : null,
          }
        : null,
      invoices: invoices.map((i: any) => this.invoiceView(i, now)),
      branding: branding ? { displayName: branding.displayName, primary: palette?.primary ?? null, accent: palette?.accent ?? null, logoUrl: branding.logoUrl } : null,
      activity: recent.map((r: any) => ({ id: r.id, action: r.action, at: iso(r.createdAt), by: r.user?.email ?? null, details: safeJson(r.details) })),
    };
  }

  invoiceView(i: any, now = new Date()) {
    return {
      id: i.id,
      number: i.number,
      amountCents: i.amountCents,
      currency: i.currency,
      poNumber: i.poNumber,
      periodStart: iso(i.periodStart),
      periodEnd: iso(i.periodEnd),
      sentAt: iso(i.sentAt),
      dueAt: iso(i.dueAt),
      paidAt: iso(i.paidAt),
      status: i.status,
      overdue: invoiceIsOverdue(i, now),
      notes: i.notes,
      attachment: i.pdfStoragePath ? { fileName: i.pdfFileName, sizeBytes: i.pdfSizeBytes, uploadedAt: iso(i.pdfUploadedAt) } : null,
    };
  }

  // ─── License edit ────────────────────────────────────────────────────────

  async updateLicense(id: string, body: unknown, actorId: string | null) {
    let patch;
    try {
      patch = parseLicensePatch(body);
    } catch (e) {
      asHttp(e);
    }
    return withDbRetry(() => this.prisma.client.$transaction(async (tx: any) => {
      const org = await this.loadOrg(id, tx);
      const current = org.license ?? null;
      try {
        assertPatchAllowed(current, patch);
      } catch (e) {
        asHttp(e);
      }
      const data = licenseDataFromPatch(patch);
      // A paid term (markPaidYear) ends on its renewal date. Moving that date by hand moves the end
      // with it, so an extension given here is not refused at the old date.
      if (patch.renewalDate !== undefined && current?.expiresAt && current?.renewalDate &&
          current.expiresAt.getTime() === current.renewalDate.getTime()) {
        data.expiresAt = patch.renewalDate;
      }
      const merged = { ...current, ...data };
      if (merged.pooledSeats) {
        if (!['INVOICE', 'PURCHASE_ORDER', 'COMP'].includes(merged.billingMode)) throw new HttpException({ code: 'CUSTOMER_POOL_BILLING_INVALID', message: 'Corporate pools require invoice, purchase order, or complimentary billing.' }, 409);
        const tree = await customerTree(tx, id);
        if (tree.slice(1).some((t) => t.license)) throw new HttpException({ code: 'CUSTOMER_LOCATION_LICENSE_EXISTS', message: 'Resolve individual location licenses before enabling a corporate pool.' }, 409);
        const { used } = await poolUsage(tx, tree);
        assertPoolCapacity(tree, used, merged.seatLimit);
      } else if (current?.pooledSeats) {
        const tree = await customerTree(tx, id);
        if (tree.some((t) => t.allocatedSeats != null)) throw new HttpException({ code: 'CUSTOMER_POOL_HAS_ALLOCATIONS', message: 'Clear all location allocations before disabling the corporate pool.' }, 409);
        const { used } = await poolUsage(tx, tree);
        if (tree.slice(1).some((t) => (used.get(t.id) ?? 0) > 0)) throw new HttpException({ code: 'CUSTOMER_POOL_HAS_PAIRED_LOCATIONS', message: 'Unpair location screens before disabling the corporate pool.' }, 409);
      }
      if (merged.billingMode === 'COMP') { data.monthlyPriceCents = 0; data.packagePriceCents = null; }
      const before = licenseSnapshot(current);
      const lic = current
        ? await tx.license.update({ where: { tenantId: id }, data })
        : await tx.license.create({
            data: {
              tenantId: id,
              // A first license from the console: the owner is setting it up by hand, so it is
              // invoice-billed annual by default unless the edit says otherwise.
              tier: 'ANNUAL',
              billingMode: 'INVOICE',
              status: 'ACTIVE',
              seatLimit: 0,
              ...data,
            },
          });
      const after = licenseSnapshot(lic);
      await tx.auditLog.create({
        data: {
          tenantId: id,
          userId: actorId,
          action: 'CUSTOMER_LICENSE_UPDATED',
          targetType: 'License',
          targetId: lic.id,
          details: JSON.stringify({ before, after, changed: changedFields(before, after) }),
        },
      });
      return { ok: true, license: after };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }), { label: 'customer-license' });
  }

  // ─── Suspend / reactivate ────────────────────────────────────────────────

  async setSuspended(id: string, suspend: boolean, reason: unknown, actorId: string | null) {
    const why = typeof reason === 'string' ? reason.trim().slice(0, 500) || null : null;
    const result = await this.prisma.client.$transaction(async (tx: any) => {
      const org = await this.loadOrg(id, tx);
      const current = org.license ?? null;
      if (!current) {
        throw new HttpException(
          { code: 'CUSTOMER_NO_LICENSE', message: 'Set up this customer’s license before suspending it.' },
          HttpStatus.CONFLICT,
        );
      }
      if (suspend && current.status === 'SUSPENDED') {
        throw new HttpException({ code: 'CUSTOMER_ALREADY_SUSPENDED', message: 'This customer is already suspended.' }, HttpStatus.CONFLICT);
      }
      if (!suspend && current.status !== 'SUSPENDED') {
        throw new HttpException({ code: 'CUSTOMER_NOT_SUSPENDED', message: 'This customer is not suspended.' }, HttpStatus.CONFLICT);
      }
      const before = licenseSnapshot(current);
      const lic = await tx.license.update({
        where: { tenantId: id },
        data: suspend
          ? { status: 'SUSPENDED', suspendedAt: new Date(), suspendReason: why }
          : { status: 'ACTIVE', suspendedAt: null, suspendReason: null },
      });
      const after = licenseSnapshot(lic);
      await tx.auditLog.create({
        data: {
          tenantId: id,
          userId: actorId,
          action: suspend ? 'CUSTOMER_SUSPENDED' : 'CUSTOMER_REACTIVATED',
          targetType: 'License',
          targetId: lic.id,
          details: JSON.stringify({ before, after, changed: changedFields(before, after), reason: why }),
        },
      });
      return { ok: true, license: after };
    });
    this.gate.invalidate();
    return result;
  }

  // ─── Invoices ────────────────────────────────────────────────────────────

  async createInvoice(id: string, body: unknown, actorId: string | null, now = new Date()) {
    let input;
    try {
      input = normalizeInvoiceWrite(parseInvoice(body, 'create'), now);
    } catch (e) {
      asHttp(e);
    }
    try {
      return await this.prisma.client.$transaction(async (tx: any) => {
        const org = await this.loadOrg(id, tx);
        if (!isInvoiceBilled(org.license?.billingMode)) {
          throw new HttpException(
            { code: 'CUSTOMER_NOT_INVOICE_BILLED', message: 'Invoices are recorded only for customers billed by invoice or purchase order.' },
            HttpStatus.CONFLICT,
          );
        }
        const inv = await tx.customerInvoice.create({
          data: {
            tenantId: id,
            number: input.number!,
            amountCents: input.amountCents!,
            poNumber: input.poNumber !== undefined ? input.poNumber : org.license?.poNumber ?? null,
            periodStart: input.periodStart ?? null,
            periodEnd: input.periodEnd ?? null,
            sentAt: input.sentAt !== undefined ? input.sentAt : now,
            dueAt: input.dueAt ?? null,
            paidAt: input.paidAt ?? null,
            status: input.status ?? 'SENT',
            notes: input.notes ?? null,
            createdById: actorId,
          },
        });
        await tx.auditLog.create({
          data: {
            tenantId: id,
            userId: actorId,
            action: 'CUSTOMER_INVOICE_CREATED',
            targetType: 'CustomerInvoice',
            targetId: inv.id,
            details: JSON.stringify({ before: null, after: invoiceSnapshot(inv) }),
          },
        });
        return this.invoiceView(inv, now);
      });
    } catch (e: any) {
      throw duplicateInvoice(e);
    }
  }

  async updateInvoice(id: string, invoiceId: string, body: unknown, actorId: string | null, now = new Date()) {
    let input;
    try {
      input = normalizeInvoiceWrite(parseInvoice(body, 'update'), now);
    } catch (e) {
      asHttp(e);
    }
    try {
      return await this.prisma.client.$transaction(async (tx: any) => {
        await this.loadOrg(id, tx);
        // TENANT ISOLATION: the invoice must belong to the customer in the URL. An id from
        // another customer answers 404, exactly like an id that does not exist.
        const current = await tx.customerInvoice.findFirst({ where: { id: invoiceId, tenantId: id } });
        if (!current) {
          throw new HttpException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice not found.' }, HttpStatus.NOT_FOUND);
        }
        const before = invoiceSnapshot(current);
        const data: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(input)) if (v !== undefined) data[k] = v;
        const updated = await tx.customerInvoice.update({ where: { id: current.id, tenantId: id }, data });
        const after = invoiceSnapshot(updated);
        await tx.auditLog.create({
          data: {
            tenantId: id,
            userId: actorId,
            action: 'CUSTOMER_INVOICE_UPDATED',
            targetType: 'CustomerInvoice',
            targetId: updated.id,
            details: JSON.stringify({ before, after, changed: changedFields(before, after) }),
          },
        });
        return this.invoiceView(updated, now);
      });
    } catch (e: any) {
      throw duplicateInvoice(e);
    }
  }

  // ─── Paid 12 months ──────────────────────────────────────────────────────

  /**
   * The owner says a customer paid for 12 months: the license is turned on and runs to the new end
   * date, and the invoice it settles (if any) is marked paid, in one transaction with the audit rows.
   * After the end date no NEW screen pairs (LicenseService.assertSeatAvailable); screens already
   * paired keep playing and emergency alerts are never gated by billing.
   */
  async markPaidYear(id: string, body: unknown, actorId: string | null, now = new Date()) {
    let input;
    try {
      input = parsePaidYear(body);
    } catch (e) {
      asHttp(e);
    }
    const refuse = (code: string, message: string, status = HttpStatus.CONFLICT): never => {
      throw new HttpException({ code, message }, status);
    };
    // Serializable: two clicks at once cannot both read the same end date and sell two years.
    const result = await withDbRetry(() => this.prisma.client.$transaction(async (tx: any) => {
      const org = await this.loadOrg(id, tx);
      const current = org.license ?? null;
      if (!current) return refuse('CUSTOMER_NO_LICENSE', 'Save this customer’s license (number of screens) first.');
      if (hasLiveCardSubscription(current)) {
        return refuse('CUSTOMER_CARD_SUBSCRIPTION_ACTIVE', 'This customer has a live card subscription in Stripe. Cancel it in Stripe before billing them by invoice.');
      }
      if (current.billingMode === 'COMP') return refuse('CUSTOMER_COMPLIMENTARY', 'This customer is complimentary. Change the billing method to Invoice first.');
      const seen = input.currentRenewalDate?.getTime() ?? null;
      const endMoved = input.currentExpiresAt !== undefined &&
        (input.currentExpiresAt?.getTime() ?? null) !== (current.expiresAt?.getTime() ?? null);
      if (endMoved || seen !== (current.renewalDate?.getTime() ?? null)) {
        return refuse('CUSTOMER_TERM_CHANGED', 'The renewal date changed since this page loaded. Check it, then try again.');
      }

      // Only a term that was paid is extended. A renewal date typed by hand has no end date.
      const { start, end } = paidTerm(current.expiresAt ?? null, now);
      const before = licenseSnapshot(current);
      const lic = await tx.license.update({
        where: { tenantId: id },
        data: {
          status: 'ACTIVE',
          suspendedAt: null,
          suspendReason: null,
          tier: 'ANNUAL',
          billingMode: isInvoiceBilled(current.billingMode) ? current.billingMode : 'INVOICE',
          renewalDate: end,
          expiresAt: end,
        },
      });
      const after = licenseSnapshot(lic);

      let invoice: any = null;
      if (input.invoiceId) {
        // TENANT ISOLATION: the invoice must belong to the customer in the URL.
        const open = await tx.customerInvoice.findFirst({ where: { id: input.invoiceId, tenantId: id } });
        if (!open) return refuse('INVOICE_NOT_FOUND', 'Invoice not found.', HttpStatus.NOT_FOUND);
        if (open.status === 'PAID' || open.status === 'VOID') return refuse('INVOICE_NOT_OPEN', 'That invoice is already paid or void.');
        invoice = await tx.customerInvoice.update({
          where: { id: open.id, tenantId: id },
          data: { status: 'PAID', paidAt: now, periodStart: start, periodEnd: end },
        });
        const was = invoiceSnapshot(open);
        const is = invoiceSnapshot(invoice);
        await tx.auditLog.create({
          data: {
            tenantId: id,
            userId: actorId,
            action: 'CUSTOMER_INVOICE_UPDATED',
            targetType: 'CustomerInvoice',
            targetId: invoice.id,
            details: JSON.stringify({ before: was, after: is, changed: changedFields(was, is) }),
          },
        });
      }
      await tx.auditLog.create({
        data: {
          tenantId: id,
          userId: actorId,
          action: 'CUSTOMER_PAID_YEAR',
          targetType: 'License',
          targetId: lic.id,
          details: JSON.stringify({ before, after, changed: changedFields(before, after), termStart: iso(start), termEnd: iso(end), invoice: invoice?.number ?? null }),
        },
      });
      return { ok: true, termStart: iso(start), termEnd: iso(end), license: after };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }), { label: 'customer-paid-year' });
    this.gate.invalidate();
    return result;
  }

  // ─── Create customer + starter owner login ───────────────────────────────

  async createCustomer(body: unknown, actorId: string | null) {
    let input;
    try {
      input = parseCreateCustomer(body, (v) => isVertical(v));
    } catch (e) {
      asHttp(e);
    }
    const slug = input.slug ?? slugForNewTenant(input.name);
    if (isReservedTenantSlug(slug) || (await this.prisma.client.tenant.findUnique({ where: { slug }, select: { id: true } }))) {
      throw new HttpException({ code: 'CUSTOMER_SLUG_TAKEN', message: 'That account URL is already taken — choose another.', slug }, HttpStatus.CONFLICT);
    }
    const token = randomBytes(32).toString('base64url');
    const placeholderHash = await this.auth.hashPassword(randomBytes(32).toString('base64url'));
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
    const palette = input.primaryColor ? derivePalette(input.primaryColor, input.accentColor ?? undefined) : null;

    let created: { tenantId: string; ownerId: string };
    try {
      created = await this.prisma.client.$transaction(async (tx: any) => {
        const tenant = await tx.tenant.create({ data: { name: input.name, slug, vertical: input.vertical } });
        const lic = await tx.license.create({
          data: {
            tenantId: tenant.id,
            packageName: input.packageName,
            packagePriceCents: input.packagePriceCents,
            pooledSeats: input.pooledSeats,
            tier: input.plan,
            billingMode: input.billingMode,
            status: 'ACTIVE',
            seatLimit: input.seatLimit,
            monthlyPriceCents: input.monthlyPriceCents,
            poNumber: input.poNumber,
            renewalDate: input.renewalDate,
            notes: input.notes,
          },
        });
        if (input.displayName || input.logoUrl || palette) {
          await tx.tenantBranding.create({
            data: { tenantId: tenant.id, displayName: input.displayName ?? input.name, logoUrl: input.logoUrl, ...(palette ? { palette: palette as any } : {}) },
          });
        }
        const owner = await this.createStarterOwner(tx, tenant.id, token, expiresAt, actorId, input);
        await tx.auditLog.create({
          data: {
            tenantId: tenant.id,
            userId: actorId,
            action: 'CUSTOMER_CREATED',
            targetType: 'Tenant',
            targetId: tenant.id,
            // Never the token — only that a single-use owner link was issued, and until when.
            details: JSON.stringify({
              name: input.name,
              slug,
              vertical: input.vertical,
              license: { before: null, after: licenseSnapshot(lic) },
              branding: { displayName: input.displayName, logoUrl: input.logoUrl, primary: input.primaryColor, accent: input.accentColor },
              starterOwnerUserId: owner.id,
              starterLinkExpiresAt: expiresAt.toISOString(),
            }),
          },
        });
        return { tenantId: tenant.id, ownerId: owner.id };
      });
    } catch (e: any) {
      if (e?.code === 'P2002') {
        throw new HttpException({ code: 'CUSTOMER_SLUG_TAKEN', message: 'That account URL is already taken — choose another.', slug }, HttpStatus.CONFLICT);
      }
      throw e;
    }

    // Same first-run content a self-signup gets: vertical sample data + a first real board. Both
    // are fire-and-forget and swallow their own errors (see OnboardingService.signup) — a seed
    // failure must never fail the account the owner just created.
    void this.sampleData?.seedForNewTenant(created.tenantId, created.ownerId, input.vertical);
    void this.starterBoard?.seedForNewTenant(created.tenantId, created.ownerId, input.vertical, input.name);

    return {
      id: created.tenantId,
      slug,
      starterLink: { url: claimUrlFor(token), expiresAt: expiresAt.toISOString() },
    };
  }

  /**
   * The starter owner: a DISTRICT_ADMIN with a placeholder email nobody can receive, a random
   * password nobody knows, `mustSetupCredentials` (so the first sign-in is forced through
   * first-login setup: their own email + their own password) and `mfaRequired` (so every sign-in
   * after that one requires two-step). The ONLY way into it is the single-use link.
   */
  private async createStarterOwner(
    tx: any,
    tenantId: string,
    token: string,
    expiresAt: Date,
    actorId: string | null,
    names: { ownerFirstName?: string | null; ownerLastName?: string | null },
  ) {
    const email = `owner-${randomBytes(6).toString('hex')}@${STARTER_EMAIL_DOMAIN}`;
    const owner = await tx.user.create({
      data: {
        tenantId,
        email,
        passwordHash: await this.auth.hashPassword(randomBytes(32).toString('base64url')),
        role: AppRole.DISTRICT_ADMIN,
        status: 'INVITED',
        mustSetupCredentials: true,
        mfaRequired: true,
        canTriggerPanic: true,
        firstName: names.ownerFirstName ?? null,
        lastName: names.ownerLastName ?? null,
      },
    });
    await tx.userInvite.create({
      data: {
        tenantId,
        email,
        role: AppRole.DISTRICT_ADMIN,
        tokenHash: hashToken(token),
        // UserInvite.invitedById is required; a SUPER_ADMIN always has an id here.
        invitedById: actorId as string,
        userId: owner.id,
        expiresAt,
        createdAt: new Date(),
      },
    });
    return owner;
  }

  /**
   * A fresh single-use owner link. Re-issues for the starter owner that has not finished setup
   * (every earlier link for it, and every set-up session one of them opened, ends), or — for an organisation that has none, e.g. one
   * that signed up on its own and lost its admin — creates a new starter owner.
   */
  async issueStarterLink(id: string, actorId: string | null, actor?: Principal | null) {
    // ── V-4 (2026-10-11 launch security re-audit) ─────────────────────────
    // A starter link mints a session as an ORG ADMIN. `/api/v1/super/**` is
    // exempt from the support-access gate, so without this check a super admin
    // could walk into any customer that has already claimed its organisation
    // without the customer's approval. Once an owner has finished setup, a new
    // link needs the same thing every other support action needs: an active
    // grant (or break-glass, or an internal org). Brand-new provisioning and
    // an organisation whose first administrator never finished stay open —
    // that is the console's job. The decision is audited either way.
    // The same decision opens the console's other set-up actions (CustomerBusinessService).
    const claimed = await hasBeenClaimed(this.prisma.client, id);
    let supportGrantId: string | null = null;
    let supportBasis: string | null = null;
    const denied = () =>
      this.prisma.client.auditLog
        .create({
          data: {
            tenantId: id,
            userId: actorId,
            action: 'CUSTOMER_STARTER_LINK_DENIED',
            targetType: 'Tenant',
            targetId: id,
            details: JSON.stringify({ reason: 'claimed-org-without-support-access' }),
          },
        })
        .catch(() => undefined);
    if (claimed) {
      const decision = this.supportAccess && actor ? await this.supportAccess.reach(actor, id) : null;
      if (!decision?.allowed) {
        await denied();
        throw SupportAccessService.refusal();
      }
      supportGrantId = decision.grantId;
      supportBasis = decision.basis;
    }

    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
    let issuedOwnerId = '';
    let claimedMeanwhile = false;
    let reissuedFor: string | null = null;
    await this.prisma.client.$transaction(async (tx: any) => {
      await this.loadOrg(id, tx);
      if (!claimed) {
        // Asked again inside the write: an owner who finishes at this very moment wins.
        await assertStillUnclaimed(tx, id).catch((e) => {
          claimedMeanwhile = e instanceof HttpException && e.getStatus() === 403;
          throw e;
        });
      }
      const pending = await tx.user.findFirst({
        where: { tenantId: id, deletedAt: null, mustSetupCredentials: true, email: { endsWith: `@${STARTER_EMAIL_DOMAIN}` } },
        orderBy: { createdAt: 'desc' },
      });
      let ownerId: string;
      let reissued = false;
      if (pending && pending.status !== 'DISABLED') {
        // Held first, and only while it still waits: an owner who is finishing over an earlier link
        // either has finished (and no link is made) or is refused by `complete-setup` after this.
        const held = await tx.user.updateMany({
          where: { id: pending.id, tenantId: id, deletedAt: null, mustSetupCredentials: true, status: { in: ['INVITED', 'ACTIVE'] } },
          data: { mustSetupCredentials: true },
        });
        if (held.count !== 1) {
          throw new HttpException(
            { code: 'STARTER_OWNER_CHANGED', message: 'This owner account changed a moment ago. Reload the page and try again.' },
            HttpStatus.CONFLICT,
          );
        }
        // Every earlier link for this owner stops working: expired, and unbound from the user
        // (UserInvite.userId is unique, and a link with no user can never be redeemed).
        await tx.userInvite.updateMany({
          where: { tenantId: id, userId: pending.id },
          data: { userId: null, expiresAt: new Date() },
        });
        await tx.accountSetupLink.updateMany({
          where: { tenantId: id, userId: pending.id, usedAt: null, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await tx.userInvite.create({
          data: {
            tenantId: id,
            email: pending.email,
            role: pending.role,
            tokenHash: hashToken(token),
            invitedById: actorId as string,
            userId: pending.id,
            expiresAt,
            // Set-up sessions older than this are over (`complete-setup` compares).
            createdAt: new Date(),
          },
        });
        ownerId = pending.id;
        reissued = true;
        reissuedFor = pending.id;
      } else {
        ownerId = (await this.createStarterOwner(tx, id, token, expiresAt, actorId, {})).id;
      }
      issuedOwnerId = ownerId;
      await tx.auditLog.create({
        data: {
          tenantId: id,
          userId: actorId,
          action: 'CUSTOMER_STARTER_LINK_ISSUED',
          targetType: 'User',
          targetId: ownerId,
          ...(supportGrantId ? { supportGrantId } : {}),
          details: JSON.stringify({
            reissued,
            expiresAt: expiresAt.toISOString(),
            claimedOrg: claimed,
            supportBasis,
            supportGrantId,
          }),
        },
      });
    }).catch(async (e: unknown) => {
      if (claimedMeanwhile) await denied();
      throw e;
    });
    // Whoever opened an earlier link may still hold its session. `complete-setup` refuses it by the
    // new link's date whatever happens here; this ends it everywhere else too.
    if (reissuedFor) {
      await this.redis
        ?.markUserTokensInvalid(reissuedFor)
        .catch((e: any) => this.logger.warn(`ending set-up sessions of ${reissuedFor} failed: ${e?.message ?? e}`));
      try {
        await this.sessions?.revokeAllForUser(reissuedFor, 'starter-link-replaced');
      } catch (e: any) {
        this.logger.warn(`ending kept sessions of ${reissuedFor} failed: ${e?.message ?? e}`);
      }
    }
    // V-4: an already-claimed organisation hears about it — a new admin-level
    // sign-in link exists. Best-effort; never blocks the link.
    if (claimed && this.notifications) {
      await this.notifications
        .notify({
          tenantId: id,
          kind: 'INFO',
          title: 'VenueOS support created an owner sign-in link',
          body: 'A one-time sign-in link for a new organization owner was issued under your support access approval. If you did not expect this, revoke support access in Settings.',
          link: '/settings/people',
          dedupeKey: `starter-link:${issuedOwnerId}:${expiresAt.getTime()}`,
        })
        .catch(() => undefined);
    }
    return { url: claimUrlFor(token), expiresAt: expiresAt.toISOString() };
  }

  // ─── Claim (public; the link works until its account is finished) ───────

  private async findClaimable(token: string) {
    if (!token || token.length > 200) return null;
    const invite: any = await this.prisma.client.userInvite.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: true, tenant: { select: { name: true } } },
    });
    if (!invite || !invite.email?.endsWith(`@${STARTER_EMAIL_DOMAIN}`)) return null;
    return invite;
  }

  /**
   * Is the account behind this link still waiting for its own email and password? A link that was
   * replaced is no longer bound to an account, so it is not.
   */
  private awaitsSetup(invite: any): boolean {
    const user = invite.user;
    return (
      !!user &&
      !user.deletedAt &&
      user.tenantId === invite.tenantId &&
      String(user.email).toLowerCase() === String(invite.email).toLowerCase() &&
      user.mustSetupCredentials === true &&
      (user.status === 'INVITED' || user.status === 'ACTIVE')
    );
  }

  async claimPreview(token: string) {
    const invite = await this.findClaimable(token);
    const invalid = new HttpException({ code: 'CLAIM_LINK_INVALID', message: 'This link is not valid.' }, HttpStatus.NOT_FOUND);
    if (!invite) throw invalid;
    // Used up = the account is finished, or the link was opened and can no longer be.
    const finished = invite.user?.mustSetupCredentials === false;
    if (finished || (invite.acceptedAt && !this.awaitsSetup(invite))) throw new HttpException({ code: 'CLAIM_LINK_USED', message: 'This link has already been used.' }, HttpStatus.GONE);
    if (invite.expiresAt.getTime() < Date.now()) {
      throw new HttpException({ code: 'CLAIM_LINK_EXPIRED', message: 'This link has expired. Ask VenueOS for a new one.' }, HttpStatus.GONE);
    }
    return { organizationName: invite.tenant?.name ?? '', expiresAt: invite.expiresAt.toISOString() };
  }

  /**
   * Open a starter-owner link: a sign-in that first-login setup takes over (the session carries
   * `msc`, so the API refuses everything but setup until the person has set their own email +
   * password). The link carries on where the person left off, as often as they open it, until those
   * are saved or it expires or is replaced; after that it never opens again. `acceptedAt` is the
   * FIRST opening. Fail-closed: every mismatch is the same "no longer valid".
   */
  async claim(token: string) {
    const invite = await this.findClaimable(token);
    const invalid = new HttpException({ code: 'CLAIM_LINK_INVALID', message: 'This link is no longer valid.' }, HttpStatus.BAD_REQUEST);
    if (!invite) throw invalid;
    if (invite.expiresAt.getTime() < Date.now()) throw invalid;
    if (!this.awaitsSetup(invite)) throw invalid;
    const user = invite.user;

    const live = await this.prisma.client.$transaction(async (tx: any) => {
      // Race-safe: both writes ask again for what was read above, so a link that was replaced, or
      // an account that was finished or switched off a moment ago, does not open.
      const now = new Date();
      const activated = await tx.user.updateMany({
        where: {
          id: user.id, tenantId: invite.tenantId, email: user.email,
          mustSetupCredentials: true, deletedAt: null, status: { in: ['INVITED', 'ACTIVE'] },
        },
        data: { status: 'ACTIVE' },
      });
      if (activated.count !== 1) throw invalid;
      // The account first, then its link: the order `issueStarterLink` takes them in.
      const opened = await tx.userInvite.updateMany({
        where: { id: invite.id, tenantId: invite.tenantId, userId: user.id, expiresAt: { gt: now } },
        data: { acceptedAt: invite.acceptedAt ?? now },
      });
      if (opened.count !== 1) throw invalid;
      const u = await tx.user.findFirst({ where: { id: user.id, tenantId: invite.tenantId } });
      await tx.auditLog.create({
        data: {
          tenantId: invite.tenantId,
          userId: user.id,
          action: 'CUSTOMER_STARTER_LINK_CLAIMED',
          targetType: 'User',
          targetId: user.id,
          details: JSON.stringify({ inviteId: invite.id }),
        },
      });
      return u;
    });
    // Session times are whole seconds, and one from the very second a link was made counts as the
    // replaced link's (`complete-setup`). Somebody this quick is let in when that second is over.
    const early = (Math.floor(invite.createdAt.getTime() / 1000) + 1) * 1000 - Date.now();
    if (early > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(early, 1000)));
    // `skipPolicyGate`: this is an account-CREATION path in exactly the sense LoginOptions
    // documents — the starter account has no password anyone knows and no second factor yet, and
    // this page has no enrollment UI. The session is 1 hour, the API holds it to first-login setup
    // (msc), and `mfaRequired` on the row puts the very next sign-in through two-step enrollment.
    const session = await this.auth.login(live, false, { skipPolicyGate: true });
    // Finishing the account, or replacing this link, ends every session made before it. One that was
    // being made at that very moment is not handed out.
    const still = await this.findClaimable(token);
    if (!still || still.user?.id !== user.id || !this.awaitsSetup(still)) throw invalid;
    return session;
  }

  // ─── Customer-facing billing account ─────────────────────────────────────

  /** What the customer's own Billing page needs to decide between card checkout and "billed by invoice". */
  async billingAccount(tenantId: string, now = new Date()) {
    const acct = await this.license.orgAccount(tenantId);
    const gov = acct.governing;
    const invoiceBilled = isInvoiceBilled(gov?.billingMode);
    const invoices = invoiceBilled
      ? await this.prisma.client.customerInvoice.findMany({
          where: { tenantId: acct.rootTenantId, status: { not: 'VOID' } },
          orderBy: { createdAt: 'desc' },
          take: 50,
        })
      : [];
    return {
      billingMode: gov?.billingMode ?? null,
      cardCheckout: cardCheckoutAllowed(gov),
      invoiceBilled,
      comp: gov?.billingMode === 'COMP',
      poNumber: invoiceBilled ? gov?.poNumber ?? null : null,
      renewalDate: iso(renewalDateOf(gov)),
      // The end of the plan; null when only a renewal date was typed.
      expiresAt: iso(gov?.expiresAt),
      invoices: invoices.map((i: any) => ({
        id: i.id,
        attachment: i.pdfStoragePath ? { fileName: i.pdfFileName, sizeBytes: i.pdfSizeBytes, uploadedAt: iso(i.pdfUploadedAt) } : null,
        number: i.number,
        amountCents: i.amountCents,
        currency: i.currency,
        sentAt: iso(i.sentAt),
        dueAt: iso(i.dueAt),
        paidAt: iso(i.paidAt),
        status: i.status,
        overdue: invoiceIsOverdue(i, now),
      })),
    };
  }
}

function invoiceSnapshot(i: any) {
  return {
    number: i.number,
    amountCents: i.amountCents,
    status: i.status,
    poNumber: i.poNumber ?? null,
    sentAt: iso(i.sentAt),
    dueAt: iso(i.dueAt),
    paidAt: iso(i.paidAt),
    periodStart: iso(i.periodStart),
    periodEnd: iso(i.periodEnd),
    notes: i.notes ?? null,
  };
}

function duplicateInvoice(e: any) {
  if (e?.code === 'P2002') {
    return new HttpException({ code: 'INVOICE_NUMBER_TAKEN', message: 'That invoice number is already recorded.' }, HttpStatus.CONFLICT);
  }
  return e;
}

function safeJson(s: string | null) {
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}
