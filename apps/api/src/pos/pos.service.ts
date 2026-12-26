/**
 * PosService — provider connections + catalog sync.
 *
 * Sprint 8d (2026-05-03). Tenant-scoped CRUD for POS integrations.
 * Provider-specific catalog sync lives in
 * `apps/api/src/pos/providers/<id>.ts` and is invoked from the
 * cron job (separate file). This service handles connect / disconnect
 * / status, plus exposing the synced PosMenuItem catalog to widgets.
 *
 * MIRRORS streaming.service.ts — same envelope-encryption helper,
 * same per-row data key pattern, same provider-catalog validation.
 *
 * 2026-05-25 — Square wired end-to-end (OAuth + catalog poll +
 * webhook + idempotency + audit). See providers/square.ts.
 */
import { Injectable, Logger, NotFoundException, BadRequestException, ForbiddenException, ConflictException } from '@nestjs/common';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { POS_PROVIDERS, getPosProvider, type PosConnectionDto } from '@cms/api-types';
import { sealCredentials, openCredentials } from '../streaming/creds-cipher';
import { type CatalogSnapshot } from './providers/square';
import { getConnector, posOAuthConfigured, posOAuthSandbox, type PosConnector } from './providers/registry';
import { isPosCredentialRejection, isPosRefreshRejection, posReconnectReason } from './pos-sync-retry';
import { MenuService } from './menu.service';
import { menuFeed } from './menu-feed';
import { discoverToastRestaurants, parseToastCredentials, toastMenusChanged } from './providers/toast';
import {
  loadConciergePosContext,
  loadPosBoundMenu,
} from './concierge-pos-context';

/** Minimum length of an operator-supplied custom-webhook secret. */
export const MIN_CUSTOM_WEBHOOK_SECRET_LENGTH = 32;

/** A new custom-webhook secret: 32 random bytes, base64url (43 chars). */
export function generateCustomWebhookSecret(): string {
  return randomBytes(32).toString('base64url');
}

/** A provider store/merchant id is already connected to another tenant. */
export class PosStoreAlreadyConnectedError extends ConflictException {
  constructor(providerName: string) {
    super({
      code: 'POS_STORE_ALREADY_CONNECTED',
      message: `This ${providerName} account is already connected to another organization. Disconnect it there first, or contact support.`,
    });
  }
}

@Injectable()
export class PosService {
  private readonly logger = new Logger(PosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly menu: MenuService,
  ) {}

  // ─── Catalog ──────────────────────────────────────────────────────
  listProviders() {
    return POS_PROVIDERS.map((p) => {
      // Self-serve sign-in is real only when this deploy holds the provider's
      // OAuth app (and, for Square / Clover, points at the live service). The
      // tile reads these instead of promising "Set up yourself" regardless.
      const connector = getConnector(p.id);
      const selfServeOAuth = p.auth === 'oauth2' && p.integrationTier === 'DIRECT' && !!connector;
      return {
        id: p.id,
        name: p.name,
        scope: p.scope,
        integrationTier: p.integrationTier,
        blurb: p.blurb,
        iconEmoji: p.iconEmoji,
        iconUrl: p.iconUrl,
        auth: p.auth,
        docsUrl: p.docsUrl,
        websiteUrl: p.websiteUrl,
        pricingNote: p.pricingNote,
        bestFor: p.bestFor,
        capabilities: p.capabilities,
        salesLedOnly: p.salesLedOnly,
        tierReason: p.tierReason,
        ...(selfServeOAuth && connector
          ? { oauthConfigured: posOAuthConfigured(connector.envPrefix), oauthSandbox: posOAuthSandbox(p.id) }
          : {}),
      };
    });
  }

  /**
   * What the AI Concierge may say about this location's POS (2026-09-22): its own
   * and its chain parent's connections, each menu's sections with bindable item
   * counts, and what each provider honestly keeps live. See concierge-pos-context.ts.
   */
  async conciergePosContext(tenantId: string) {
    return loadConciergePosContext({ prisma: this.prisma, menu: this.menu }, tenantId);
  }

  /**
   * The menu a POS-bound board's rows are checked against in the builder
   * (2026-09-23): its connection — only if it is this location's own or its
   * chain parent's — and that connection's catalog for this location. See
   * concierge-pos-context.ts loadPosBoundMenu.
   */
  async posBoundMenu(tenantId: string, connectionId: unknown) {
    return loadPosBoundMenu(
      { prisma: this.prisma, menu: this.menu },
      tenantId,
      connectionId,
    );
  }

  async discoverToastStores(credentials: Record<string, unknown>) {
    try { return await discoverToastRestaurants(credentials); }
    catch (err: any) { throw new BadRequestException(err?.message || 'Toast store discovery failed.'); }
  }

  // ─── Connections ──────────────────────────────────────────────────
  async listConnections(tenantId: string): Promise<PosConnectionDto[]> {
    const rows = await (this.prisma.client as any).posProviderConnection.findMany({
      where: { tenantId },
      include: { _count: { select: { items: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r: any) => ({
      id: r.id,
      providerId: r.providerId,
      providerName: getPosProvider(r.providerId)?.name || r.providerId,
      displayName: r.displayName || undefined,
      status: r.status,
      statusReason: r.statusReason || undefined,
      lastSyncedAt: r.lastSyncedAt?.toISOString(),
      itemCount: r._count?.items ?? 0,
      locationCount: 0, // populated when locationsSync runs
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async createConnection(opts: {
    tenantId: string;
    userId: string;
    providerId: string;
    displayName?: string;
    credentials: Record<string, unknown>;
    /** Sample data made this, not a person: the audit row says so and the activity feed leaves it out. */
    sample?: boolean;
  }) {
    const provider = getPosProvider(opts.providerId);
    if (!provider) throw new BadRequestException(`Unknown POS provider: ${opts.providerId}`);
    if (provider.integrationTier === 'CLOSED') {
      throw new ForbiddenException(
        `${provider.name} does not have a public API for third-party CMS integration. ${provider.tierReason || ''}`,
      );
    }
    // Reject partner providers without a live handler at the API boundary.
    // Toast is the exception: its machine-client connector is registered,
    // though operators still need Toast API access and restaurant GUIDs.
    // A dead PENDING row would otherwise pollute the connections list.
    if (provider.integrationTier === 'PARTNER' && opts.providerId !== 'toast') {
      throw new ForbiddenException(
        `${provider.name} is a partner integration that isn't live yet. ${provider.tierReason || 'Contact sales for activation.'}`,
      );
    }
    // Per-provider auth-shape validation (minimal — handlers do deeper validation).
    let creds = opts.credentials || {};
    if (opts.providerId === 'toast') {
      try { creds = { ...parseToastCredentials(creds) }; }
      catch (err: any) { throw new BadRequestException(err?.message || 'Invalid Toast credentials.'); }
    }
    // Cycle-2 BUG-003 fix (2026-05-03) — reject oauth2 connect attempts
    // server-side. Frontend already disables the Connect button, but
    // double-check at the API boundary so a curl/Postman call cannot
    // create empty PENDING rows that pollute the connections list.
    //
    // 2026-05-25: Square OAuth is wired; 2026-06-02: Clover / Shopify /
    // Lightspeed too (see pos-oauth.controller.ts + providers/registry.ts).
    // OAuth connections are created via the `/pos/oauth/:provider/callback`
    // path, not via this generic credential-bag endpoint — so the oauth2
    // guard stays and just points the caller at the Connect button.
    if (provider.auth === 'oauth2') {
      throw new BadRequestException(
        `Use the Connect-with-${provider.name} button — ${provider.name} uses OAuth, not direct credentials.`,
      );
    }
    if (provider.auth === 'apiKey' && !(creds as any).apiKey) {
      throw new BadRequestException('apiKey required for this provider.');
    }
    if (provider.auth === 'partnerKey' && !(creds as any).partnerKey) {
      throw new BadRequestException('partnerKey required for this provider.');
    }
    // Custom webhook: the shared secret is generated here (32 random bytes,
    // base64url) and returned ONCE in `generatedWebhookSecret`. An operator
    // who supplies their own must give at least MIN_CUSTOM_WEBHOOK_SECRET_LENGTH
    // characters. Existing connections are untouched — their stored secret
    // keeps verifying exactly as before.
    let generatedWebhookSecret: string | undefined;
    if (provider.auth === 'webhook') {
      const supplied = (creds as any).webhookSecret;
      if (supplied === undefined || supplied === null || supplied === '') {
        generatedWebhookSecret = generateCustomWebhookSecret();
        creds = { ...creds, webhookSecret: generatedWebhookSecret };
      } else if (typeof supplied !== 'string' || supplied.length < MIN_CUSTOM_WEBHOOK_SECRET_LENGTH) {
        throw new BadRequestException(
          `webhookSecret must be at least ${MIN_CUSTOM_WEBHOOK_SECRET_LENGTH} characters — leave it blank to have one generated.`,
        );
      }
    }
    const sealed = sealCredentials(creds);
    const created = await (this.prisma.client as any).posProviderConnection.create({
      data: {
        tenantId: opts.tenantId,
        providerId: opts.providerId,
        displayName: opts.displayName,
        encryptedCreds: sealed.encryptedCreds,
        encryptedDataKey: sealed.encryptedDataKey,
        status: 'PENDING',  // becomes ACTIVE after first successful sync
        createdByUserId: opts.userId,
      },
    });
    await this.audit(opts.tenantId, opts.userId, 'POS_CONNECTION_CREATED', created.id, {
      providerId: opts.providerId,
      ...(opts.providerId === 'toast' ? { restaurantCount: parseToastCredentials(creds).restaurants.length } : {}),
      ...(generatedWebhookSecret ? { webhookSecretGenerated: true } : {}),
      ...(opts.sample ? { sample: true } : {}),
    });
    return generatedWebhookSecret ? { ...created, generatedWebhookSecret } : created;
  }

  async deleteConnection(tenantId: string, id: string, actorUserId?: string | null) {
    const conn = await (this.prisma.client as any).posProviderConnection.findFirst({
      where: { id, tenantId },
    });
    if (!conn) throw new NotFoundException('POS connection not found.');
    // 2026-05-23 launch audit P1: same secret-purge class as streaming
    // connections — encrypted POS OAuth credentials. Audit-log the
    // delete in the same transaction so partial state is impossible.
    await this.prisma.client.$transaction(async (tx: any) => {
      await tx.posProviderConnection.delete({ where: { id: conn.id, tenantId } });
      await tx.auditLog.create({
        data: {
          tenantId,
          userId: actorUserId ?? null,
          action: 'POS_CONNECTION_DELETED',
          targetType: 'PosProviderConnection',
          targetId: id,
          details: JSON.stringify({
            providerId: conn.providerId,
            displayName: conn.displayName,
          }),
        },
      });
    });
  }

  async decryptCredentials(tenantId: string, id: string): Promise<Record<string, unknown>> {
    const conn = await (this.prisma.client as any).posProviderConnection.findFirst({
      where: { id, tenantId },
    });
    if (!conn) throw new NotFoundException('POS connection not found.');
    return openCredentials({
      encryptedCreds: conn.encryptedCreds,
      encryptedDataKey: conn.encryptedDataKey,
    });
  }

  // ─── Catalog read ─────────────────────────────────────────────────

  /** Live menu items for a tenant — used by the menu-board widget. */
  async listMenuItems(tenantId: string, opts?: { connectionId?: string; category?: string; locationId?: string; providerId?: string }) {
    const where: any = { tenantId, available: true };
    if (opts?.connectionId) where.connectionId = opts.connectionId;
    else if (opts?.providerId) {
      const connections = await (this.prisma.client as any).posProviderConnection.findMany({ where: { tenantId, providerId: opts.providerId, status: 'ACTIVE' }, select: { id: true } });
      where.connectionId = { in: connections.map((connection: any) => connection.id) };
    }
    if (opts?.category) where.category = opts.category;
    if (opts?.locationId) where.locationId = opts.locationId;
    const rows = await (this.prisma.client as any).posMenuItem.findMany({
      where,
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
      take: opts?.connectionId ? 1000 : 200,
    });
    return rows.map((r: any) => ({
      id: r.id,
      externalId: r.externalId,
      name: r.name,
      description: r.description || undefined,
      priceCents: r.priceCents,
      salePriceCents: r.salePriceCents || undefined,
      category: r.category || undefined,
      imageUrl: r.imageUrl || undefined,
      badges: r.badges || [],
      available: r.available,
      updatedAt: r.syncedAt.toISOString(),
    }));
  }

  /**
   * The menu a board in the builder's preview shows: resolved by the same code,
   * for the same location and chain, as GET /screens/:id/menu resolves it for a
   * screen of this tenant. (`listMenuItems` above is the raw synced list the
   * item pickers offer; a screen does not read it.)
   */
  async previewMenu(
    tenantId: string,
    opts: { connectionId?: string; providerId?: string; category?: string; includeUnavailable?: boolean },
  ) {
    // ten-ok: the caller's OWN tenant row, read only to find its chain parent.
    const me = await this.prisma.client.tenant.findUnique({
      where: { id: tenantId },
      select: { parentId: true },
    });
    const resolved = await this.menu.resolveMenuForLocation(tenantId, {
      catalogTenantId: me?.parentId || tenantId,
      includeUnavailable: opts.includeUnavailable === true,
      connectionId: opts.connectionId || undefined,
      providerId: opts.providerId || undefined,
    });
    return menuFeed(resolved, opts.category);
  }

  /** Distinct categories with item counts — drives the PosCategoryPicker
   *  in the template editor so an admin can scope a menu board to e.g.
   *  "Burgers" or "On Tap" instead of dumping every item from every
   *  category onto a single screen.
   *
   *  Sprint 8d follow-up (2026-05-03). Built when the picker landed in
   *  PropertiesPanel — without this endpoint the picker silently fell
   *  back to the "no categories" empty state. */
  async listCategories(tenantId: string) {
    const rows = await (this.prisma.client as any).posMenuItem.groupBy({
      by: ['category'],
      where: { tenantId, available: true },
      _count: { _all: true },
    });
    return rows
      .filter((r: any) => r.category)
      .map((r: any) => ({
        // Use the category name as both id + name — POS providers don't
        // expose stable category ids consistently, and operators pick by
        // human-readable name in the picker anyway.
        id: r.category as string,
        name: r.category as string,
        itemCount: r._count?._all ?? 0,
      }))
      .sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name));
  }

  /** Provider-aware sync runner. Square has a real handler (2026-05-25);
   *  every other provider still returns the friendly "not yet
   *  implemented" status until its handler lands. */
  async triggerSync(tenantId: string, id: string, actorUserId?: string | null) {
    const conn = await (this.prisma.client as any).posProviderConnection.findFirst({
      where: { id, tenantId },
    });
    if (!conn) throw new NotFoundException('POS connection not found.');

    // Any provider with a registered connector (square, clover, shopify,
    // lightspeed, …) syncs through the same generic path. Providers without
    // one (custom-webhook push, or a PARTNER provider not yet built) fall
    // through to the honest "not yet implemented" status.
    if (getConnector(conn.providerId)) {
      return this.syncConnection(tenantId, conn, actorUserId ?? null);
    }

    return {
      status: 'pending',
      message: `Sync handler for ${getPosProvider(conn.providerId)?.name || conn.providerId} is not yet implemented. Catalog auto-syncs run nightly once the per-provider handler ships.`,
    };
  }

  // ─── Multi-location: POS stores → our location tenants ─────────────

  /** List the synced POS locations for a connection, with each store's
   *  current mapping to one of our location tenants (null = unmapped). */
  async listConnectionLocations(tenantId: string, connectionId: string) {
    const conn = await (this.prisma.client as any).posProviderConnection.findFirst({
      where: { id: connectionId, tenantId },
      select: { id: true },
    });
    if (!conn) throw new NotFoundException('POS connection not found.');
    return (this.prisma.client as any).posLocation.findMany({
      where: { connectionId, tenantId },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        externalId: true,
        name: true,
        address: true,
        locationTenantId: true,
        isActive: true,
      },
    });
  }

  /**
   * Map a synced POS store to one of our (child) location tenants — the key
   * wiring that lets the POS drive that store's per-location pricing. Pass
   * `null` to unmap. The target tenant MUST be the caller's tenant or a child
   * of it (prevents writing another customer's store mapping).
   */
  async mapConnectionLocation(
    tenantId: string,
    connectionId: string,
    locationId: string,
    locationTenantId: string | null,
    actorUserId: string | null,
  ) {
    const loc = await (this.prisma.client as any).posLocation.findFirst({
      where: { id: locationId, connectionId, tenantId },
      select: { id: true, locationTenantId: true },
    });
    if (!loc) throw new NotFoundException('POS location not found.');

    if (locationTenantId) {
      const target = await (this.prisma.client as any).tenant.findUnique({
        where: { id: locationTenantId },
        select: { id: true, parentId: true },
      });
      const ok = !!target && (target.id === tenantId || target.parentId === tenantId);
      if (!ok) {
        throw new ForbiddenException(
          'Target location must be your tenant or one of its locations.',
        );
      }
      const alreadyMapped = await (this.prisma.client as any).posLocation.findFirst({
        where: { tenantId, connectionId, locationTenantId, id: { not: locationId } },
        select: { id: true },
      });
      if (alreadyMapped) throw new BadRequestException('Another POS store is already mapped to that screen location.');
    }

    const connection = await (this.prisma.client as any).posProviderConnection.findFirst({
      where: { id: connectionId, tenantId },
    });
    const updated = await this.prisma.client.$transaction(async (tx: any) => {
      const row = await tx.posLocation.update({
        where: { id: locationId, tenantId },
        data: { locationTenantId },
        select: { id: true, externalId: true, name: true, locationTenantId: true },
      });
      if (connection?.providerId === 'toast' && loc.locationTenantId && loc.locationTenantId !== locationTenantId) {
        // A remap must not leave the old store's Toast price attached to its
        // former screen location. Preserve any operator-authored overrides.
        const otherStore = await tx.posLocation.findFirst({
          where: { tenantId, connectionId, locationTenantId: loc.locationTenantId, id: { not: locationId } },
          select: { id: true },
        });
        if (!otherStore) {
          const catalog = await tx.menuCatalog.findFirst({ where: { tenantId, connectionId }, select: { id: true } });
          if (catalog) {
            const items = await tx.menuItem.findMany({ where: { tenantId, catalogId: catalog.id }, select: { id: true } });
            if (items.length) await tx.menuLocationOverride.deleteMany({
              where: { tenantId, locationTenantId: loc.locationTenantId, source: 'toast', menuItemId: { in: items.map((item: any) => item.id) } },
            });
          }
        }
      }
      await tx.auditLog.create({ data: {
        tenantId, userId: actorUserId, action: 'POS_LOCATION_MAPPED', targetType: 'PosLocation', targetId: locationId,
        details: JSON.stringify({ connectionId, locationTenantId, previousLocationTenantId: loc.locationTenantId }),
      } });
      return row;
    });
    // Location overrides are produced during a full menu ingest. Refresh now
    // so the newly mapped screen gets its own prices without waiting for a
    // future menu publication (the metadata poll would skip an unchanged menu).
    if (connection?.providerId === 'toast' && locationTenantId) {
      const result = await this.syncConnection(tenantId, connection, actorUserId);
      if (result.status !== 'ok') throw new BadRequestException(`Store mapped, but Toast refresh failed: ${result.message}`);
    }
    return updated;
  }

  /**
   * Persist an OAuth result as a PosProviderConnection. Called by
   * PosOAuthController after any provider's callback succeeds. Bypasses the
   * `auth === 'oauth2'` guard in `createConnection` because we control the
   * credential shape end-to-end — this is the trusted server-side path, not
   * a user-supplied creds blob.
   *
   * `storeId` is the provider's per-merchant identifier (Square/Clover
   * merchantId, Lightspeed domainPrefix, Shopify shop). We persist it under
   * BOTH `storeId` (the generic key syncConnection reads) and `merchantId`
   * (Square's legacy key — keeps `findConnectionByMerchantId` + any existing
   * encrypted Square creds working unchanged).
   */
  async upsertConnection(opts: {
    tenantId: string;
    userId: string;
    providerId: string;
    displayName?: string;
    accessToken: string;
    refreshToken: string;
    expiresAt: string | null;
    storeId: string;
    scope: string[];
  }) {
    const provider = getPosProvider(opts.providerId);
    if (!provider) throw new BadRequestException(`${opts.providerId} provider missing from catalog`);
    // One merchant account, one tenant: refuse to bind a store id that is
    // already connected to a different tenant.
    if (await this.findOtherTenantForStore(opts.providerId, opts.storeId, opts.tenantId)) {
      throw new PosStoreAlreadyConnectedError(provider.name);
    }
    const creds = {
      accessToken: opts.accessToken,
      refreshToken: opts.refreshToken,
      storeId: opts.storeId,
      merchantId: opts.storeId, // legacy key — Square readers + findConnectionByMerchantId
    };
    const sealed = sealCredentials(creds);
    const expiresAt = opts.expiresAt ? new Date(opts.expiresAt) : null;
    const scope = opts.scope?.join(' ') || null;

    // Same row per (tenant, provider) so re-authorize updates in place.
    const existing = await (this.prisma.client as any).posProviderConnection.findFirst({
      where: { tenantId: opts.tenantId, providerId: opts.providerId },
    });
    if (existing) {
      const updated = await (this.prisma.client as any).posProviderConnection.update({
        where: { id: existing.id, tenantId: opts.tenantId },
        data: {
          displayName: opts.displayName ?? existing.displayName,
          encryptedCreds: sealed.encryptedCreds,
          encryptedDataKey: sealed.encryptedDataKey,
          status: 'ACTIVE',
          statusReason: null,
          expiresAt,
          scope,
        },
      });
      await this.audit(opts.tenantId, opts.userId, 'POS_CONNECTION_REAUTH', updated.id, {
        providerId: opts.providerId,
        storeId: opts.storeId,
      });
      return updated;
    }

    const created = await (this.prisma.client as any).posProviderConnection.create({
      data: {
        tenantId: opts.tenantId,
        providerId: opts.providerId,
        displayName: opts.displayName,
        encryptedCreds: sealed.encryptedCreds,
        encryptedDataKey: sealed.encryptedDataKey,
        status: 'ACTIVE',
        expiresAt,
        scope,
        createdByUserId: opts.userId,
      },
    });
    await this.audit(opts.tenantId, opts.userId, 'POS_CONNECTION_CREATED', created.id, {
      providerId: opts.providerId,
      storeId: opts.storeId,
    });
    return created;
  }

  /** Check Toast's lightweight publication timestamp before a full catalog sync. */
  async syncToastIfChanged(conn: any): Promise<boolean> {
    if (conn.providerId !== 'toast') throw new Error('Toast metadata check requires a Toast connection.');
    const creds = openCredentials({
      encryptedCreds: conn.encryptedCreds,
      encryptedDataKey: conn.encryptedDataKey,
    });
    const lastSyncedAt = conn.lastSyncedAt ? new Date(conn.lastSyncedAt) : null;
    if (!await toastMenusChanged(creds, lastSyncedAt)) return false;
    const result = await this.syncConnection(conn.tenantId, conn, null);
    return result.status === 'ok';
  }

  /**
   * Fetch the merchant's POS catalog and upsert into PosMenuItem /
   * PosCategory rows. Called by the sync cron + the manual "Sync now"
   * button + the webhook receiver (when a catalog event arrives).
   *
   * Refreshes the OAuth token transparently if it's within 1h of
   * expiry. Persists the refreshed token back to the connection.
   */
  async syncConnection(
    tenantId: string,
    conn: any,
    actorUserId: string | null,
  ): Promise<{ status: 'ok' | 'error'; itemCount: number; categoryCount: number; message: string }> {
    const providerName = getPosProvider(conn.providerId)?.name || conn.providerId;
    const connector = getConnector(conn.providerId);
    if (!connector) {
      const msg = `No sync handler registered for ${providerName}.`;
      await this.markConnectionError(tenantId, conn.id, msg);
      return { status: 'error', itemCount: 0, categoryCount: 0, message: msg };
    }

    let creds: Record<string, any>;
    try {
      creds = openCredentials({
        encryptedCreds: conn.encryptedCreds,
        encryptedDataKey: conn.encryptedDataKey,
      });
    } catch (err: any) {
      const msg = `Decrypt failed: ${err?.message || err}`;
      await this.markConnectionError(tenantId, conn.id, msg);
      return { status: 'error', itemCount: 0, categoryCount: 0, message: msg };
    }

    let accessToken = String(creds.accessToken || '');
    let refreshToken = String(creds.refreshToken || '');
    // storeId = the provider's per-merchant id (Square/Clover merchantId,
    // Lightspeed domainPrefix, Shopify shop). Square persisted it as
    // `merchantId` historically; new providers use `storeId`. Read both so
    // existing Square connection rows keep working unchanged.
    const storeId = String(creds.storeId || creds.merchantId || '');

    // Refresh proactively if we're within 1h of expiry — but only for
    // providers whose tokens expire (Shopify offline tokens never do, so
    // connector.refreshable is false and we skip).
    const expiresAtMs = conn.expiresAt ? new Date(conn.expiresAt).getTime() : 0;
    const refreshWindowMs = 60 * 60 * 1000;
    const canRefresh = Boolean(connector.refreshable && refreshToken);
    // 'rejected' = the provider refused the refresh token; 'failed' = the
    // refresh could not be completed for a reason that may clear by itself.
    let refreshOutcome: 'none' | 'ok' | 'rejected' | 'failed' = 'none';
    const refreshTokens = async (): Promise<void> => {
      try {
        const refreshed = await connector.refreshAccessToken(refreshToken, storeId);
        accessToken = refreshed.accessToken;
        refreshToken = refreshed.refreshToken;
        const nextStoreId = refreshed.storeId || storeId;
        const newCreds = {
          accessToken,
          refreshToken,
          storeId: nextStoreId,
          merchantId: nextStoreId, // legacy key
        };
        const sealed = sealCredentials(newCreds);
        await (this.prisma.client as any).posProviderConnection.update({
          where: { id: conn.id, tenantId },
          data: {
            encryptedCreds: sealed.encryptedCreds,
            encryptedDataKey: sealed.encryptedDataKey,
            expiresAt: refreshed.expiresAt ? new Date(refreshed.expiresAt) : null,
          },
        });
        refreshOutcome = 'ok';
      } catch (err: any) {
        refreshOutcome = isPosRefreshRejection(err) ? 'rejected' : 'failed';
        this.logger.warn(`${providerName} token refresh failed for conn=${conn.id}: ${err?.message || err}`);
        // Continue with the old token — it might still be valid.
      }
    };
    if (canRefresh && expiresAtMs && expiresAtMs - Date.now() < refreshWindowMs) {
      await refreshTokens();
    }

    // Sync provider locations (multi-location chains) so the operator can
    // map each store → one of our location tenants. Fail-soft: a location
    // API hiccup must never block the core catalog sync below.
    try {
      await this.syncLocations(conn, connector, accessToken, creds);
      if (conn.providerId === 'toast') await this.autoMapToastLocations(tenantId, conn.id, actorUserId);
    } catch (err: any) {
      if (conn.providerId === 'toast') {
        const message = `Toast store setup failed: ${err?.message || err}`;
        await this.markConnectionError(tenantId, conn.id, message);
        return { status: 'error', itemCount: 0, categoryCount: 0, message };
      }
      this.logger.warn(`${providerName} location sync failed for conn=${conn.id}: ${err?.message || err}`);
    }

    let snapshot: CatalogSnapshot | undefined;
    let fetchError: any;
    try {
      snapshot = await connector.fetchCatalog(accessToken, { storeId, credentials: creds });
    } catch (err: any) {
      fetchError = err;
    }
    // A rejected access token gets one refresh and one more fetch before the
    // connection is declared in need of a reconnect — the stored expiry can be
    // missing or wrong, so the proactive refresh above may not have run.
    if (!snapshot && isPosCredentialRejection(fetchError) && canRefresh && refreshOutcome === 'none') {
      await refreshTokens();
      if ((refreshOutcome as string) === 'ok') {
        try {
          snapshot = await connector.fetchCatalog(accessToken, { storeId, credentials: creds });
        } catch (err: any) {
          fetchError = err;
        }
      }
    }
    if (!snapshot) {
      // Rejected credentials cannot recover by themselves: mark the connection
      // EXPIRED, which the scheduled sync does not retry, and say what fixes
      // it. The exception is a refresh that failed for a transient reason —
      // the next scheduled attempt may complete it.
      if (isPosCredentialRejection(fetchError) && (refreshOutcome as string) !== 'failed') {
        const message = posReconnectReason(providerName, fetchError);
        this.logger.warn(`${providerName} rejected credentials for conn=${conn.id}: ${fetchError?.message || fetchError}`);
        await this.markConnectionError(tenantId, conn.id, message, 'EXPIRED');
        return { status: 'error', itemCount: 0, categoryCount: 0, message };
      }
      const msg = `${providerName} catalog fetch failed: ${fetchError?.message || fetchError}`;
      await this.markConnectionError(tenantId, conn.id, msg);
      return { status: 'error', itemCount: 0, categoryCount: 0, message: msg };
    }

    // Upsert categories first so items can resolve category names cleanly.
    for (const cat of snapshot.categories) {
      await (this.prisma.client as any).posCategory.upsert({
        where: { connectionId_externalId: { connectionId: conn.id, externalId: cat.externalId } },
        update: { name: cat.name, sortOrder: cat.sortOrder, syncedAt: new Date() },
        create: {
          tenantId,
          connectionId: conn.id,
          externalId: cat.externalId,
          name: cat.name,
          sortOrder: cat.sortOrder,
        },
      });
    }

    for (const item of snapshot.items) {
      await (this.prisma.client as any).posMenuItem.upsert({
        where: { connectionId_externalId: { connectionId: conn.id, externalId: item.externalId } },
        update: {
          name: item.name,
          description: item.description ?? null,
          priceCents: item.priceCents,
          category: (item as any).category ?? null,
          imageUrl: item.imageUrl ?? null,
          available: item.available,
          externalUpdatedAt: item.externalUpdatedAt ?? null,
          syncedAt: new Date(),
        },
        create: {
          tenantId,
          connectionId: conn.id,
          externalId: item.externalId,
          name: item.name,
          description: item.description ?? null,
          priceCents: item.priceCents,
          category: (item as any).category ?? null,
          imageUrl: item.imageUrl ?? null,
          available: item.available,
          externalUpdatedAt: item.externalUpdatedAt ?? null,
        },
      });
    }

    // A removed Toast item must not keep its previous price on a screen.
    if (conn.providerId === 'toast') {
      await (this.prisma.client as any).posMenuItem.updateMany({
        where: { tenantId, connectionId: conn.id, externalId: { notIn: snapshot.items.map((it) => it.externalId) } },
        data: { available: false },
      });
    }

    await (this.prisma.client as any).posProviderConnection.update({
      where: { id: conn.id, tenantId },
      data: {
        lastSyncedAt: new Date(),
        lastSyncItemCount: snapshot.items.length,
        status: 'ACTIVE',
        statusReason: null,
      },
    });

    // Bridge the synced catalog into the design-once menu platform so the
    // POS DRIVES per-location pricing (MenuItem + per-location overrides that
    // resolveMenuForLocation serves). Fail-soft: a bridge error must never
    // fail the core PosMenuItem catalog sync the live pilot depends on.
    try {
      await this.menu.ingestPosCatalog(
        { id: conn.id, tenantId, providerId: conn.providerId },
        snapshot,
      );
    } catch (err: any) {
      this.logger.warn(`${providerName} menu-platform bridge failed for conn=${conn.id}: ${err?.message || err}`);
      if (conn.providerId === 'toast') {
        const message = `Toast menu sync succeeded, but location pricing could not be updated: ${err?.message || err}`;
        await this.markConnectionError(tenantId, conn.id, message);
        return { status: 'error', itemCount: snapshot.items.length, categoryCount: snapshot.categories.length, message };
      }
    }

    await this.audit(tenantId, actorUserId, 'POS_SYNC_COMPLETED', conn.id, {
      providerId: conn.providerId,
      itemCount: snapshot.items.length,
      categoryCount: snapshot.categories.length,
    });

    return {
      status: 'ok',
      itemCount: snapshot.items.length,
      categoryCount: snapshot.categories.length,
      message: `${providerName} sync complete: ${snapshot.items.length} items, ${snapshot.categories.length} categories.`,
    };
  }

  private async autoMapToastLocations(tenantId: string, connectionId: string, actorUserId: string | null) {
    const db = this.prisma.client as any;
    const stores = await db.posLocation.findMany({ where: { tenantId, connectionId, isActive: true }, select: { id: true, name: true, locationTenantId: true } });
    if (!stores.length) return;
    const children = await db.tenant.findMany({ where: { parentId: tenantId }, select: { id: true, name: true } });
    const pending = stores.filter((store: any) => !store.locationTenantId);
    const used = new Set(stores.map((store: any) => store.locationTenantId).filter(Boolean));
    const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
    for (const store of pending) {
      let target: string | undefined;
      if (stores.length === 1 && children.length <= 1) target = children[0]?.id || tenantId;
      else {
        const matches = children.filter((child: any) => normalize(child.name) === normalize(store.name) && !used.has(child.id));
        if (matches.length === 1) target = matches[0].id;
      }
      if (!target || used.has(target)) continue;
      await db.$transaction(async (tx: any) => {
        await tx.posLocation.update({ where: { id: store.id, tenantId }, data: { locationTenantId: target } });
        await tx.auditLog.create({ data: {
          tenantId, userId: actorUserId, action: 'POS_LOCATION_AUTO_MAPPED', targetType: 'PosLocation', targetId: store.id,
          details: JSON.stringify({ connectionId, locationTenantId: target }),
        } });
      });
      used.add(target);
    }
  }

  /**
   * Upsert a provider's locations/stores into PosLocation rows (multi-
   * location chains). Idempotent on (connectionId, externalId); the update
   * path deliberately does NOT touch `locationTenantId` so an operator's
   * store→location mapping is preserved across syncs. No-op for providers
   * without a `fetchLocations` connector (single-location). Returns the
   * count synced.
   */
  async syncLocations(conn: any, connector: PosConnector, accessToken: string, credentials?: Record<string, unknown>): Promise<number> {
    if (!connector.fetchLocations) return 0;
    const locations = await connector.fetchLocations(accessToken, { credentials });
    for (const loc of locations) {
      if (!loc.externalId) continue;
      const isActive = loc.status ? loc.status.toUpperCase() === 'ACTIVE' : true;
      await (this.prisma.client as any).posLocation.upsert({
        where: { connectionId_externalId: { connectionId: conn.id, externalId: loc.externalId } },
        update: {
          name: loc.name,
          address: loc.address ?? null,
          isActive,
          // NB: locationTenantId intentionally NOT updated — preserve the
          // operator's store→location mapping.
        },
        create: {
          tenantId: conn.tenantId,
          connectionId: conn.id,
          externalId: loc.externalId,
          name: loc.name,
          address: loc.address ?? null,
          isActive,
        },
      });
    }
    return locations.length;
  }

  /** Persist a sync-failure on the connection so the UI shows a useful
   *  badge instead of silently going stale. ERROR is retried by the scheduled
   *  sync (pos-sync-retry.ts); EXPIRED waits for the customer to reconnect. */
  private async markConnectionError(tenantId: string, id: string, message: string, status: 'ERROR' | 'EXPIRED' = 'ERROR') {
    try {
      await (this.prisma.client as any).posProviderConnection.update({
        where: { id, tenantId },
        data: { status, statusReason: message.slice(0, 250) },
      });
    } catch (err: any) {
      this.logger.warn(`markConnectionError failed for ${id}: ${err?.message || err}`);
    }
  }

  /** Lookup helper for the webhook path: Square webhooks arrive with a
   *  merchant id but no tenant context. We walk Square connections and
   *  decrypt — small set (one row per tenant), acceptable overhead. */
  async findConnectionByMerchantId(merchantId: string) {
    // Oldest first, so that if two rows ever carried the same merchant id the
    // answer is stable (the first tenant to connect it) rather than whatever
    // order the database happens to return.
    const rows = await (this.prisma.client as any).posProviderConnection.findMany({
      where: { providerId: 'square' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    for (const r of rows) {
      try {
        const creds = openCredentials({
          encryptedCreds: r.encryptedCreds,
          encryptedDataKey: r.encryptedDataKey,
        });
        if (creds.merchantId === merchantId) return r;
      } catch {
        /* skip — corrupt row */
      }
    }
    return null;
  }

  /**
   * The tenant (other than `tenantId`) that already holds a `providerId`
   * connection for this store/merchant id, or null. A store id identifies
   * one merchant account at the provider; it may be connected to one tenant
   * only, because inbound provider events are routed to a tenant by it.
   */
  async findOtherTenantForStore(providerId: string, storeId: string, tenantId: string): Promise<string | null> {
    if (!storeId) return null;
    const rows = await (this.prisma.client as any).posProviderConnection.findMany({
      where: { providerId, NOT: { tenantId } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    for (const r of rows) {
      try {
        const creds = openCredentials({
          encryptedCreds: r.encryptedCreds,
          encryptedDataKey: r.encryptedDataKey,
        });
        if (creds.storeId === storeId || creds.merchantId === storeId) return r.tenantId as string;
      } catch {
        /* skip — corrupt row */
      }
    }
    return null;
  }

  /**
   * Custom-webhook receiver lookup. The `custom-webhook` provider is the
   * "bring your own POS" escape hatch — the operator POSTs their catalog
   * to `/api/v1/pos/webhook/custom-webhook` with the shared
   * `X-Webhook-Secret` they set when they connected. The inbound request
   * carries NO tenant context (and we never trust a client-supplied
   * tenantId), so we resolve the connection — and therefore the tenant —
   * purely from the secret.
   *
   * We walk every `custom-webhook` connection, decrypt its stored
   * `webhookSecret`, and compare in constant time (mirrors how
   * `findConnectionByMerchantId` walks Square rows + how
   * `verifySquareSignature` uses `timingSafeEqual`). The candidate set is
   * tiny — one row per tenant via `@@unique([tenantId, providerId])` — so
   * the linear scan + per-row decrypt is acceptable, and matters less than
   * keeping the compare timing-safe.
   *
   * Returns the matching connection row, or null if no secret matches.
   * A missing/empty secret never matches.
   */
  async findCustomWebhookConnectionBySecret(secret: string | undefined | null) {
    if (!secret) return null;
    const provided = Buffer.from(String(secret), 'utf8');
    const rows = await (this.prisma.client as any).posProviderConnection.findMany({
      where: { providerId: 'custom-webhook' },
    });
    let match: any = null;
    for (const r of rows) {
      let stored: string;
      try {
        const creds = openCredentials({
          encryptedCreds: r.encryptedCreds,
          encryptedDataKey: r.encryptedDataKey,
        });
        stored = String((creds as any).webhookSecret || '');
      } catch {
        continue; // corrupt row — skip
      }
      if (!stored) continue;
      const expected = Buffer.from(stored, 'utf8');
      // timingSafeEqual throws on length mismatch — guard it. We don't
      // early-`return` on the first match so the loop cost is independent
      // of which row matched (defence-in-depth against timing leaks).
      if (provided.length === expected.length && timingSafeEqual(provided, expected)) {
        match = r;
      }
    }
    return match;
  }

  /**
   * Upsert a catalog pushed to the custom-webhook endpoint. The connection
   * (already resolved from the secret) determines the tenant — the caller
   * NEVER passes a client-supplied tenantId. Reuses the same
   * `posMenuItem.upsert` keyed on `connectionId_externalId` that
   * `syncConnection` uses, AND bridges the accepted items through
   * `MenuService.ingestPosCatalog` (fail-soft, same as `syncConnection`)
   * so pushed items reach `resolveMenuForLocation` — the device-authed
   * `GET /screens/:id/menu` real kiosks render — not just the dashboard
   * preview (P2 fix, 2026-08-04 POS sandbox test bug #3).
   *
   * Documented payload shape (matches the UI's published spec):
   *   { items: [ { id|externalId, name, priceCents|price, description?,
   *                category?, available?, imageUrl?, salePriceCents?,
   *                badges? }, ... ] }
   *
   * Price may be given as integer cents (`priceCents`) or a major-unit
   * number (`price`, e.g. 7.99 → 799). Items missing a name or id are
   * skipped (counted in `skipped`). High-write hot path during service —
   * no heavy joins, no per-item audit (mirrors the existing POS sync
   * pattern, which audits the sync as a whole, not each row).
   */
  async ingestCustomWebhookCatalog(
    conn: any,
    payload: { items?: unknown },
  ): Promise<{ upserted: number; skipped: number }> {
    const rawItems = Array.isArray((payload as any)?.items) ? (payload as any).items : null;
    if (!rawItems) {
      throw new BadRequestException('Body must be { "items": [ ... ] }.');
    }
    if (rawItems.length > 2000) {
      throw new BadRequestException('Too many items in one push (max 2000). Split into batches.');
    }

    let upserted = 0;
    let skipped = 0;
    const bridgeItems: CatalogSnapshot['items'] = [];
    for (const raw of rawItems) {
      const item = this.normalizeWebhookItem(raw);
      if (!item) {
        skipped++;
        continue;
      }
      await (this.prisma.client as any).posMenuItem.upsert({
        where: { connectionId_externalId: { connectionId: conn.id, externalId: item.externalId } },
        update: {
          name: item.name,
          description: item.description,
          priceCents: item.priceCents,
          salePriceCents: item.salePriceCents,
          category: item.category,
          imageUrl: item.imageUrl,
          badges: item.badges,
          available: item.available,
          syncedAt: new Date(),
        },
        create: {
          tenantId: conn.tenantId,
          connectionId: conn.id,
          externalId: item.externalId,
          name: item.name,
          description: item.description,
          priceCents: item.priceCents,
          salePriceCents: item.salePriceCents,
          category: item.category,
          imageUrl: item.imageUrl,
          badges: item.badges,
          available: item.available,
        },
      });
      upserted++;
      bridgeItems.push({
        externalId: item.externalId,
        name: item.name,
        description: item.description ?? undefined,
        priceCents: item.priceCents,
        imageUrl: item.imageUrl ?? undefined,
        category: item.category ?? undefined,
        available: item.available,
      });
    }

    // ten-ok: inbound custom-POS webhook — there is no request actor. `conn` was
    // resolved by the caller from the per-connection webhook SECRET, so the row IS
    // the authenticated principal and its own tenantId is what every menu-item write
    // above is scoped to. Re-deriving a tenant predicate from the same row would add
    // no boundary.
    await (this.prisma.client as any).posProviderConnection.update({
      where: { id: conn.id },
      data: {
        lastSyncedAt: new Date(),
        lastSyncItemCount: upserted,
        status: 'ACTIVE',
        statusReason: null,
      },
    });

    // Bridge the pushed items into the design-once menu platform, exactly as
    // syncConnection does for the OAuth providers. Without this, a legacy
    // { items: [...] } push only writes PosMenuItem rows — visible in the
    // dashboard preview (/pos/items) but ABSENT from resolveMenuForLocation,
    // i.e. the device-authed GET /screens/:id/menu real kiosks render
    // ("works in preview, dead on the wall" — P2, 2026-08-04 sandbox test).
    // Fail-soft: a bridge error must never fail the accepted catalog push.
    if (bridgeItems.length > 0) {
      try {
        await this.menu.ingestPosCatalog(
          { id: conn.id, tenantId: conn.tenantId, providerId: conn.providerId || 'custom-webhook' },
          { items: bridgeItems, categories: [] },
        );
      } catch (err: any) {
        this.logger.warn(
          `custom-webhook menu-platform bridge failed for conn=${conn.id}: ${err?.message || err}`,
        );
      }
    }

    return { upserted, skipped };
  }

  /** Coerce one inbound webhook item into our PosMenuItem shape, or null
   *  if it lacks the minimum (a stable id + a name). Tolerant of both
   *  `priceCents` (int) and `price` (major-unit number). */
  private normalizeWebhookItem(raw: any): {
    externalId: string;
    name: string;
    description: string | null;
    priceCents: number;
    salePriceCents: number | null;
    category: string | null;
    imageUrl: string | null;
    badges: string[];
    available: boolean;
  } | null {
    if (!raw || typeof raw !== 'object') return null;
    const externalId = String(raw.externalId ?? raw.id ?? '').trim();
    const name = String(raw.name ?? '').trim();
    if (!externalId || !name) return null;

    const priceCents = this.coercePriceCents(raw.priceCents, raw.price);
    const salePriceCents =
      raw.salePriceCents != null || raw.salePrice != null
        ? this.coercePriceCents(raw.salePriceCents, raw.salePrice)
        : null;

    const badges = Array.isArray(raw.badges)
      ? raw.badges.map((b: unknown) => String(b)).filter(Boolean).slice(0, 12)
      : [];

    return {
      externalId,
      name,
      description: raw.description != null ? String(raw.description) : null,
      priceCents,
      salePriceCents,
      category: raw.category != null ? String(raw.category) : null,
      imageUrl: raw.imageUrl != null ? String(raw.imageUrl) : null,
      badges,
      // Default to available unless explicitly false.
      available: raw.available === false ? false : true,
    };
  }

  /** Accept either integer cents or a major-unit number/string; return a
   *  non-negative integer cent count (0 on anything unparseable). */
  private coercePriceCents(cents: unknown, major: unknown): number {
    if (typeof cents === 'number' && Number.isFinite(cents)) {
      return Math.max(0, Math.round(cents));
    }
    if (typeof cents === 'string' && cents.trim() !== '' && Number.isFinite(Number(cents))) {
      return Math.max(0, Math.round(Number(cents)));
    }
    const m = typeof major === 'string' ? Number(major) : major;
    if (typeof m === 'number' && Number.isFinite(m)) {
      return Math.max(0, Math.round(m * 100));
    }
    return 0;
  }

  /** Webhook idempotency — INSERT into ProcessedPosEvent. Returns true
   *  if this is the first time we've seen the (tenant, provider, eventId);
   *  false if it's a duplicate replay.
   *
   *  The dedup key MUST be scoped by `tenantId` (P1 cross-tenant fix,
   *  2026-07-03). `eventId` is free-form operator input on the
   *  custom-webhook path (a counter, unix-second, or a literal like
   *  `menu-update`), so two different tenants routinely emit the SAME
   *  eventId. A tenant-agnostic `${providerId}:${eventId}` key made
   *  Tenant B's push collide with Tenant A's row → B's menu/price/auto-86
   *  push was silently dropped as a "duplicate" and B's live screens kept
   *  showing stale/sold-out items. Composing the tenant into the primary
   *  key isolates each tenant's dedup namespace. `id` is an
   *  application-composed STRING primary key — no Prisma migration needed. */
  async claimWebhookEvent(
    tenantId: string,
    providerId: string,
    eventId: string,
    eventType: string,
  ): Promise<boolean> {
    try {
      await (this.prisma.client as any).processedPosEvent.create({
        data: {
          id: `${tenantId}:${providerId}:${eventId}`,
          providerId,
          eventType,
        },
      });
      return true;
    } catch (err: any) {
      // P2002 = unique constraint violation = already processed.
      if (err?.code === 'P2002') return false;
      throw err;
    }
  }

  /** Common audit-log helper for POS lifecycle actions. */
  private async audit(
    tenantId: string,
    userId: string | null,
    action: string,
    targetId: string,
    details: Record<string, unknown>,
  ) {
    try {
      await this.prisma.client.auditLog.create({
        data: {
          tenantId,
          userId,
          action,
          targetType: 'PosProviderConnection',
          targetId,
          details: JSON.stringify(details),
        },
      });
    } catch (err: any) {
      this.logger.warn(`audit ${action} failed: ${err?.message || err}`);
    }
  }
}
