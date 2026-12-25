/**
 * BrandingController — scrape / preview / adopt / read / revert.
 *
 * Public endpoints:
 *   POST /api/v1/branding/scrape        — auth required, previews only
 *   POST /api/v1/branding/adopt         — auth + admin role, persists
 *   GET  /api/v1/branding/me            — auth required, current tenant
 *   DELETE /api/v1/branding/me          — auth + admin, revert
 *   POST /api/v1/branding/derive-palette — auth, palette math only
 *
 * Unauthenticated demo endpoint:
 *   POST /api/v1/branding/demo/scrape   — public, rate-limited by IP,
 *     never persists, no audit log tenant resolution — lets the
 *     marketing `/demo/branding` page work without an account.
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpException,
  HttpStatus,
  Logger,
  Param,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';

import { PrismaService } from '../prisma/prisma.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RbacGuard } from '../auth/rbac.guard';
import { RequireRoles } from '../auth/roles.decorator';
import { hasTenantId } from '../auth/require-tenant';
import { AppRole, Prisma } from '@cms/database';
import { SupabaseStorageService } from '../storage/supabase-storage.service';

import { BrandingScraperService, BrandingPreview, sanitizeFontFamilyName } from './branding-scraper.service';
import { BrandingRateLimiter } from './branding-rate-limiter';
import { clientIpFromRequest } from '../security/client-ip';
import { FetchTooLargeError, safeFetch, SsrfError } from './safe-fetch';
import { derivePalette, parseColor, ensureContrast, contrastRatio, bestTextOn, deriveReadableShades, readableShadeAdjustments, ContrastReport } from './color-utils';
import { brandFontsCssUrl } from './google-fonts';
import { LogoTooDetailedException, sanitizeLogoSvg } from './sanitize-svg';
import { selectVectorLogo } from './select-vector-logo';
import { isSvgDocument, normalizeLogoImage, svgForStorage } from './logo-image';
import { isLogoBackground, resolveStoredLogoBackground } from './logo-colors';
import {
  BrandLike,
  appendStampedBrand,
  brandKitSnapshot,
  emptyIdentityCounts,
  patchTemplateBackground,
  patchZoneIdentity,
  patchZoneStyle,
  previousBrands,
  replaceBrandKit,
  sameBrandKit,
  styleFromBrand,
} from './brand-identity';

import { createHash } from 'crypto';

/** Closed set for TenantBranding.appearanceMode. NULL/absent reads as 'branded'. */
function isAppearanceMode(v: unknown): v is 'branded' | 'neutral' {
  return v === 'branded' || v === 'neutral';
}

/**
 * What the public by-slug answer holds: how a sign-in page or a player frame
 * should look, and nothing else. A fixed list, so a column added to
 * TenantBranding later is private until someone adds it here.
 */
const PUBLIC_BRANDING_FIELDS = {
  displayName: true,
  tagline: true,
  logoUrl: true,
  logoSvgInline: true,
  faviconUrl: true,
  ogImageUrl: true,
  palette: true,
  fontHeading: true,
  fontBody: true,
  fontHeadingUrl: true,
  fontBodyUrl: true,
  appearanceMode: true,
} as const satisfies Prisma.TenantBrandingSelect;

/** A reason written for the person who pasted a logo address; shown to them as it is. */
class PastedLogoError extends Error {}

/**
 * Why a pasted logo address was not used, in the words its sender may read: a
 * sentence of ours, or the one public text every SsrfError carries. Any other
 * failure gets a fixed sentence. The detail belongs in the server log.
 */
function pastedLogoReason(e: unknown): string {
  if (e instanceof PastedLogoError || e instanceof LogoTooDetailedException) return e.message;
  if (e instanceof SsrfError) return e.publicMessage;
  if (e instanceof FetchTooLargeError) return 'that image is larger than 2 MB';
  return 'we could not use that image. Upload the image file instead';
}

@Controller('api/v1/branding')
export class BrandingController {
  private readonly logger = new Logger(BrandingController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly scraper: BrandingScraperService,
    private readonly limiter: BrandingRateLimiter,
    private readonly storage: SupabaseStorageService,
  ) {}

  // ── Authed scrape: preview only, no persistence ─────────────────
  @Post('scrape')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async scrape(@Request() req: any, @Body() body: { url: string }) {
    const tenantId = req.user.tenantId;
    return this.runScrape(body?.url, tenantId, req.user.id);
  }

  // ── Public demo scrape: aggressive throttle, no persistence ─────
  @Post('demo/scrape')
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  async demoScrape(@Body() body: { url: string }, @Request() req: any) {
    if (!body?.url) throw new HttpException({ code: 'BRANDING_URL_REQUIRED', message: 'url is required' }, HttpStatus.BAD_REQUEST);
    try {
      // H-12 (2026-10-11): per-address hourly ceiling first, then the shared
      // "demo" bucket. Signed-in onboarding uses /branding/scrape, untouched.
      this.limiter.checkDemoIp(clientIpFromRequest(req));
      this.limiter.check('__demo__');
      const preview = await this.scraper.scrape(body.url);
      // Sanitize: strip the heavy rawSnapshot for public demo to reduce
      // scrape-abuse info leak and network cost. The UI doesn't need it.
      const { rawSnapshot, ...safe } = preview;
      return safe;
    } catch (e: any) {
      return this.handleScrapeError(e);
    }
  }

  // ── Adopt: persists a BrandingPreview (possibly tweaked by the user) ──
  @Post('adopt')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async adopt(@Request() req: any, @Body() body: AdoptBody) {
    const tenantId = req.user.tenantId;
    if (!body) throw new HttpException({ code: 'BRANDING_BODY_REQUIRED', message: 'body required' }, HttpStatus.BAD_REQUEST);

    // Re-host the logo + favicon to Supabase so we never hotlink.
    let logoUrl: string | null = null;
    let logoSvgInline: string | null = null;
    // undefined = not part of this adopt (the stored value stays).
    let faviconUrl: string | null | undefined;
    let ogImageUrl: string | null | undefined;
    /** Operator-facing reason the logo is not what they picked. Null = it is. */
    let logoWarning: string | null = null;

    // ── THE APPLIED-vs-SELECTED FIX (2026-08-25) ───────────────────
    //
    // Operator, with a screenshot: the wizard showed the real brand mark
    // (a lotus) CHECKED, while the sidebar avatar rendered Pinterest's
    // circular P. Root cause was RIGHT HERE, and it was two bugs:
    //
    //  (1) Field-wise `??` fall-through. The old code read
    //        url       = logoOverride?.url       ?? logos[0]?.url
    //        svgInline = logoOverride?.svgInline ?? logos[0]?.svgInline
    //      Those are INDEPENDENT fallbacks. Pin a RASTER candidate (which
    //      has no svgInline) and `chosenSvg` silently fell through to
    //      candidate #0's inline SVG — a different mark entirely. The SVG
    //      branch below runs FIRST and wins, so the pinned raster never
    //      got a chance. A pin must be treated as ONE candidate: both
    //      fields come from the same object, or neither does.
    //
    //  (2) See `hasPinnedLogo` below — the cross-candidate vector scan
    //      used to run before the pinned raster and took ANY .svg in the
    //      list, pin or no pin.
    const pinnedLogo = body.logoOverride ?? body.logos?.[0] ?? null;
    const hasPinnedLogo = !!body.logoOverride;
    const chosenLogo = pinnedLogo?.url ?? null;
    let chosenSvg = pinnedLogo?.svgInline ?? null;

    // Diagnostic — so we can see exactly what the client is sending.
    // Enough signal to tell apart "body corrupted in transit" from
    // "client is sanitizing before POST" from "scraper returned junk".
    this.logger.log(
      `[adopt] tenant=${tenantId} ` +
      `overrideUrl=${body.logoOverride?.url?.slice(0,60) || '(none)'} ` +
      `overrideSvgLen=${(body.logoOverride?.svgInline || '').length} ` +
      `logos[0].svgLen=${(body.logos?.[0]?.svgInline || '').length} ` +
      `logos.count=${body.logos?.length ?? 0} ` +
      `chosenSvgLen=${(chosenSvg || '').length} ` +
      `chosenSvgStart=${(chosenSvg || '').slice(0, 80).replace(/\n/g, ' ')}`,
    );

    // Validate the SVG has real content BEFORE storing. Chardon's
    // scrape kept landing a ~224-byte file that was just whitespace +
    // the alt text 'Chardon Footer Logo@100' — cheerio picked up a
    // sibling <svg> that was a decorative text-only element, not the
    // real wordmark. A valid logo must contain at least one shape
    // primitive (path, circle, rect, polygon, image, use). If it
    // doesn't, fall through to the rasterized <img> candidate below.
    let chosenSvgValid = isRealSvg(chosenSvg);
    if (chosenSvg && !chosenSvgValid) {
      this.logger.warn(
        `Branding SVG rejected for tenant ${tenantId} — invalid markup (len=${chosenSvg.length}). Attempting re-scrape recovery.`,
      );
      // 2026-06-01 — the wizard sometimes ships a CORRUPTED svgInline: on
      // dominos.com it sent a 1-char "®" instead of the <svg> markup (a
      // frontend state/cache mangle between scrape → adopt; verified in the
      // [adopt] log: chosenSvgLen=1). The scraper's server-side $.html(el)
      // always yields the FULL markup, so when the chosen SVG is invalid but
      // we know the source URL, re-scrape and recover the real logo. Gated to
      // the failure case — a normal adopt with a valid SVG never re-scrapes.
      if (body.sourceUrl && /^https?:\/\//i.test(body.sourceUrl)) {
        try {
          const fresh = await this.scraper.scrape(body.sourceUrl);
          const recovered = (fresh.logos || []).find(
            (l: any) => l?.kind === 'svg-inline' && isRealSvg(l.svgInline),
          );
          if (recovered?.svgInline) {
            chosenSvg = recovered.svgInline;
            chosenSvgValid = true;
            this.logger.log(
              `[adopt] recovered a valid inline SVG via re-scrape of ${body.sourceUrl} for tenant ${tenantId} (len=${chosenSvg.length})`,
            );
          } else {
            this.logger.warn(`[adopt] re-scrape of ${body.sourceUrl} produced no valid SVG candidate — falling back to logoUrl.`);
          }
        } catch (e: any) {
          this.logger.warn(`[adopt] SVG-recovery re-scrape failed for tenant ${tenantId}: ${e?.message}`);
        }
      }
    }

    // (0) Operator-uploaded logo (data URL) wins over any scraped candidate —
    // the explicit choice + the escape hatch for sites that block our scraper
    // (Cloudflare-protected dominos.com returns "Not Found" for its own logo).
    if (body.logoDataUrl) {
      try {
        logoUrl = await this.uploadLogoDataUrl(tenantId, body.logoDataUrl);
        // SVG uploads also kept inline for crisp sidebar render.
        if (/^data:image\/svg\+xml/i.test(body.logoDataUrl)) {
          try {
            const svg = Buffer.from(body.logoDataUrl.split(',')[1] || '', 'base64').toString('utf8');
            if (isSvgDocument(svg)) logoSvgInline = sanitizeLogoSvg(svg);
          } catch { /* best-effort inline */ }
        }
      } catch (e: any) {
        if (e instanceof LogoTooDetailedException) throw e;
        this.logger.warn(`[adopt] uploaded logo failed for tenant ${tenantId}: ${e?.message}`);
      }
    }

    const cleaned = !logoUrl && chosenSvgValid ? this.cleanChosenSvg(chosenSvg, hasPinnedLogo) : null;
    if (cleaned !== null) {
      // Both storage paths use the SANITIZED SVG:
      //
      // 1) logoSvgInline — rendered by admins via dangerouslySetInnerHTML.
      //
      // 2) logoUrl — a file in the public branding-logos bucket, served as
      //    image/svg+xml. Its URL can be opened directly as a document, not
      //    only through <img>, so it must never hold unsanitized markup.
      if (cleaned !== chosenSvg) {
        this.logger.warn(
          `Branding SVG sanitized for tenant ${tenantId} — unsafe markup stripped (user ${req.user.id})`,
        );
      }
      logoSvgInline = cleaned;
      try {
        logoUrl = await this.rehost(cleaned, `branding/${tenantId}/logo.svg`, 'image/svg+xml');
      } catch (e: any) {
        this.logger.warn(`Inline SVG logo upload failed, falling back to inline: ${e?.message}`);
      }
    }
    // VECTOR-PRESERVATION (task #223, the Domino's bug). Before we fall
    // back to a raster, scan EVERY scraped candidate for a vector logo
    // (inline SVG or a `.svg` URL) and keep it as a vector. The chosen
    // candidate's inline SVG can be rejected (corrupt-in-transit or a
    // text-only wordmark) OR the operator may have pinned a raster while a
    // crisp SVG sits further down the list — both used to rasterize the
    // logo and ship a pixelated wordmark to a 4K wall. Only runs when the
    // primary SVG branch above didn't already produce a logo.
    //
    // BUG (2) — the vector scan below scans EVERY candidate for an inline
    // SVG or a `.svg` URL and takes the first one, in score order. That is
    // the right default (it upgrades a rasterized wordmark to a crisp
    // vector — the Domino's fix, task #223), but it MUST NOT out-vote an
    // explicit operator pin: with a Pinterest `.svg` anywhere in the list,
    // pinning the real lotus PNG still stored Pinterest.
    //
    // So when the operator pinned a candidate, rehost THAT first and only
    // fall through to the cross-candidate vector scan if the pin produced
    // nothing usable. With no pin (the template-adopt path, or a straight
    // "adopt what you found"), the original vector-first order is kept.
    if (!logoUrl && hasPinnedLogo && chosenLogo) {
      try {
        // rehostUrl preserves image/svg+xml, so a pinned .svg stays vector.
        logoUrl = await this.rehostUrl(chosenLogo, `branding/${tenantId}/logo`);
        this.logger.log(`[adopt] honored the operator's pinned logo for tenant ${tenantId}`);
      } catch (e: any) {
        if (e instanceof LogoTooDetailedException) throw e;
        this.logger.warn(`[adopt] pinned logo rehost failed for tenant ${tenantId}: ${e?.message}`);
      }
    }

    // ── A PICK IS NEVER SUBSTITUTED (2026-09-28, Greg's Brookfield demo) ──
    //
    // "it should do exactly what i pick every single time." He picked
    // Brookfield's "B"; the pin failed to store (Storage refused the icon's
    // MIME type) and everything below quietly saved the site's first vector
    // candidate — the wordmark — instead, reporting SUCCESS. The scans that
    // follow exist for an adopt WITHOUT a pin ("adopt what you found": the
    // template path, a straight scrape). With a pin, a logo we could not store
    // means the operator's current logo stays and they are TOLD — never a
    // different mark than the one they chose.
    if (!logoUrl && !hasPinnedLogo) {
      const vector = await this.pickVectorLogoCandidate(
        body.logos,
        `branding/${tenantId}`,
        isRealSvg,
        tenantId,
      );
      if (vector) {
        logoUrl = vector.logoUrl;
        if (!logoSvgInline && vector.logoSvgInline) logoSvgInline = vector.logoSvgInline;
      }
    }

    // Also try the raster logoUrl as a fallback OR primary (when no vector
    // candidate existed). If logoUrl is already set from the SVG/vector
    // branch, skip — the vector wins.
    if (!logoUrl && !hasPinnedLogo && chosenLogo) {
      try {
        logoUrl = await this.rehostUrl(chosenLogo, `branding/${tenantId}/logo`);
      } catch (e: any) {
        // Do NOT fall back to storing the raw source URL: if we couldn't
        // fetch it as an image server-side (404 / bot-block / non-image),
        // it won't render in the browser either — storing it just recreates
        // the broken-logo bug. Leave logoUrl unset; the candidate loop below
        // (or manual upload) takes over.
        this.logger.warn(`Primary logo rehost failed for tenant ${tenantId}: ${e?.message}`);
      }
    }

    // If NO new logo was produced, preserve whatever the tenant already
    // has stored. Matters when the user opens /settings/branding (which
    // pre-fills the wizard with their existing logoUrl) and clicks
    // Adopt to tweak ONLY colors or displayName — we shouldn't wipe
    // their logo just because the wizard didn't re-scrape.
    if (!logoUrl) {
      try {
        const existing = await this.prisma.client.tenantBranding.findUnique({
          where: { tenantId },
          select: { logoUrl: true, logoSvgInline: true },
        });
        if (existing?.logoUrl) {
          logoUrl = existing.logoUrl;
          if (!logoSvgInline && existing.logoSvgInline) logoSvgInline = existing.logoSvgInline;
          this.logger.log(`[adopt] preserving existing logoUrl for tenant ${tenantId}`);
          // Greg, 2026-09-16: "still wont replace the fucking logo". He picked
          // the Kings mark, the wizard sent it, cdn.nba.com timed out inside
          // safeFetch, we silently kept the OLD file and answered SUCCESS.
          // The server knew; the operator could not. Say it.
          logoWarning =
            'We could not fetch that logo from the site, so your previous logo is still in place. Upload the image file instead.';
        }
      } catch { /* best-effort */ }
    }
    // A pick that could not be stored and nothing to fall back on: still say so
    // (the tenant is left on the product mark, which is honest — and warned).
    if (!logoUrl && hasPinnedLogo && !logoWarning) {
      logoWarning =
        'We could not fetch that logo from the site, so no logo was set. Upload the image file instead.';
    }

    // If the SVG was rejected AND we had other logo candidates, try
    // them in score order. The client's logoOverride may have pinned
    // the bad one — fall back to the next best candidate on the server
    // so branding still succeeds without a re-scrape.
    if (!logoUrl && !hasPinnedLogo && Array.isArray(body.logos)) {
      // Skip whatever we already tried (candidate #0) rather
      // than blindly slicing off index 0 — with a pin, index 0 is a
      // candidate we have NOT tried yet and deserves a turn.
      const alreadyTried = new Set<string>([chosenLogo || '']);
      for (const cand of body.logos) {
        if (!cand?.url || alreadyTried.has(cand.url)) continue;
        // Skip favicons (.ico) — these are 16-32px icons designed for
        // browser tabs, not logos. Rendering one inside a 44px sidebar
        // tile looks like a blurry broken thumbnail. Chardon's scrape
        // returned an .ico in position #2 and my earlier fallback
        // loop happily stored it as the logo — that was the bug that
        // made the sidebar look empty.
        if (/\.(ico|icns)(\?|#|$)/i.test(cand.url)) {
          this.logger.log(`Logo fallback: skipping favicon candidate ${cand.url}`);
          continue;
        }
        try {
          logoUrl = await this.rehostUrl(cand.url, `branding/${tenantId}/logo-fb`);
          this.logger.log(`Logo fallback: used candidate #${body.logos.indexOf(cand)} (${cand.kind || '?'})`);
          break;
        } catch { /* try next */ }
      }
    }

    if (body.favicon) faviconUrl = await this.rehostOrNull(body.favicon, `branding/${tenantId}`, 'favicon');
    if (body.ogImage) ogImageUrl = await this.rehostOrNull(body.ogImage, `branding/${tenantId}`, 'og-image');

    // Derive the final palette from whatever primary the user settled on,
    // in case they tweaked it after the scrape. The WCAG nudge in
    // `derivePalette` runs first, then `body.palette` overrides — and
    // we re-enforce contrast AFTER the spread so a client-side spread
    // can't ship "yellow on white" to the DB. P0-6 (2026-05-27).
    const finalPrimary = body.palette?.primary ?? '#4f46e5';
    const finalAccent = body.palette?.accent;
    const palette = enforcePaletteContrast({ ...derivePalette(finalPrimary, finalAccent), ...(body.palette || {}) });

    // ── Logo backdrop (the wizard's 3rd picker, 2026-08-25) ────────
    // Rides inside the existing `palette` Json column — a new KEY, not a
    // new column, so there is NO schema migration. The value is a client
    // round-trip, so validate it against the enum and drop anything else
    // (paletteToCssVars only emits hex-shaped keys, so a junk value could
    // never reach CSS — but it must not reach the DB either).
    const requestedLogoBg = (body.palette as any)?.logoBackground ?? (body as any)?.logoBackground;
    // When no valid choice came from the client, MEASURE the mark we are about
    // to store rather than falling to the "unknown ink" default of 'primary'.
    // Greg, 2026-09-16: "it doesnt bring the logo either" — a near-black mark
    // was being chipped onto a near-black primary, so it was invisible.
    const resolvedLogoBg = resolveStoredLogoBackground({
      requested: requestedLogoBg,
      svgInline: logoSvgInline,
      primaryHex: (palette as any)?.primary ?? null,
    });
    if (resolvedLogoBg) {
      (palette as any).logoBackground = resolvedLogoBg;
    } else {
      delete (palette as any).logoBackground;
    }

    // VisionCore hardening (2026-07-21): a mangled family name (")",
    // "var(--hover-font") must never be persisted. The adopt body is a
    // client round-trip of the preview, so re-sanitize at the persist
    // boundary — not only at scrape time.
    const fontHeading = sanitizeFontFamilyName(body.fonts?.heading?.googleFont ?? body.fonts?.heading?.family ?? null);
    const fontBody = sanitizeFontFamilyName(body.fonts?.body?.googleFont ?? body.fonts?.body?.family ?? null);
    // The stylesheet address follows from those two names; `body.fontsCssUrl`
    // is the preview's own copy and is not read.
    const fontsCssUrl = brandFontsCssUrl(fontHeading, fontBody);

    const record = await this.prisma.client.tenantBranding.upsert({
      where: { tenantId },
      create: {
        tenantId,
        displayName: identityText(body.displayName),
        tagline: identityText(body.tagline),
        logoUrl,
        logoSvgInline,
        faviconUrl: faviconUrl ?? null,
        ogImageUrl: ogImageUrl ?? null,
        palette: palette as any,
        fontHeading,
        fontBody,
        fontHeadingUrl: fontsCssUrl,
        fontBodyUrl: fontsCssUrl,
        heroImages: (body.heroImages ?? []) as any,
        sourceUrl: body.sourceUrl ?? null,
        scrapedAt: body.scrapedAt ? new Date(body.scrapedAt) : new Date(),
        confidenceScores: (body.confidence ?? undefined) as any,
        rawSnapshot: (body.rawSnapshot ?? undefined) as any,
      },
      update: {
        displayName: identityText(body.displayName),
        tagline: identityText(body.tagline),
        logoUrl: logoUrl ?? undefined,
        // A NEW logo replaces the inline SVG too: a raster pick has none (null),
        // and `?? undefined` used to leave the PREVIOUS brand's SVG on the row
        // for every surface that prefers inline markup. Untouched only when no
        // logo was produced at all.
        logoSvgInline: logoUrl ? logoSvgInline : undefined,
        faviconUrl,
        ogImageUrl,
        palette: palette as any,
        fontHeading,
        fontBody,
        fontHeadingUrl: fontsCssUrl,
        fontBodyUrl: fontsCssUrl,
        heroImages: (body.heroImages ?? []) as any,
        sourceUrl: body.sourceUrl ?? undefined,
        scrapedAt: body.scrapedAt ? new Date(body.scrapedAt) : new Date(),
        confidenceScores: (body.confidence ?? undefined) as any,
        rawSnapshot: (body.rawSnapshot ?? undefined) as any,
      },
    });

    await this.prisma.client.auditLog.create({
      data: {
        action: 'ADOPT_BRANDING',
        targetType: 'tenant',
        targetId: tenantId,
        tenantId,
        userId: req.user.id,
        details: JSON.stringify({ sourceUrl: body.sourceUrl, confidence: body.confidence }),
      },
    });

    return { ok: true, branding: record, logoWarning };
  }

  /**
   * Per-template Brand Kit adopt — completely separate from the global
   * `/branding/adopt` endpoint. Writes ONLY to `Template.brandKit`
   * (a JSON column), never touches `TenantBranding`, never repaints
   * the dashboard chrome.
   *
   * Bug fix (2026-04-27): the template builder's "Detect brand"
   * button used to call /branding/adopt, which silently re-skinned
   * the entire CMS dashboard. Operator caught this immediately:
   * "you are suppose to bring in colors, logos, etc TO US ON THE
   * CUSTOM TEMPLATE MAKER but what you really do is update the
   * overall page brand from the template … those are two separate
   * things."
   *
   * Same body shape as /branding/adopt so the panel can pass the
   * scrape preview straight through. Same logo-rehost + SVG
   * sanitize logic via the shared `processBrandingAssets` helper.
   * Different storage path (`branding/templates/${id}/...`) so
   * per-template logos are isolated from the tenant's global logo.
   *
   * RBAC: any role allowed to edit templates (matches templates
   * controller's update path — CONTRIBUTOR can save drafts).
   */
  @Post('templates/:templateId/adopt')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  async adoptTemplateBranding(
    @Request() req: any,
    @Param('templateId') templateId: string,
    @Body() body: AdoptBody,
  ) {
    const tenantId = req.user.tenantId;
    if (!body) throw new HttpException({ code: 'BRANDING_BODY_REQUIRED', message: 'body required' }, HttpStatus.BAD_REQUEST);
    if (!templateId) throw new HttpException({ code: 'BRANDING_TEMPLATE_ID_REQUIRED', message: 'templateId required' }, HttpStatus.BAD_REQUEST);

    // Confirm the template exists and is in the caller's tenant.
    // System presets are intentionally exempt — they're shared across
    // all tenants and shouldn't carry tenant-specific brand data.
    const tpl = await this.prisma.client.template.findFirst({
      where: { id: templateId, tenantId },
      select: { id: true, name: true, isSystem: true, brandKit: true },
    });
    if (!tpl) {
      throw new HttpException({ code: 'BRANDING_TEMPLATE_NOT_FOUND', message: 'Template not found' }, HttpStatus.NOT_FOUND);
    }
    if (tpl.isSystem) {
      throw new HttpException({ code: 'BRANDING_SYSTEM_TEMPLATE_NOT_ALLOWED', message: 'System preset templates can\'t carry a per-template brand kit. Duplicate the preset first, then customize the copy.' }, HttpStatus.BAD_REQUEST);
    }

    // Process logo + favicon + palette through the shared helper.
    // Same SVG sanitization, same SSRF-safe rehost, scoped to a
    // template-specific Supabase prefix so a template's logo doesn't
    // collide with the tenant-global logo.
    const assets = await this.processBrandingAssets(
      body,
      `branding/templates/${templateId}`,
      tpl.brandKit as any,
    );

    // Never persist a mangled family name (")", "var(--hover-font") — the body
    // is a client round-trip.
    const fontHeading = sanitizeFontFamilyName(body.fonts?.heading?.googleFont ?? body.fonts?.heading?.family ?? null);
    const fontBody = sanitizeFontFamilyName(body.fonts?.body?.googleFont ?? body.fonts?.body?.family ?? null);
    // Built from those names, as in adopt; `body.fontsCssUrl` is not read.
    const fontsCssUrl = brandFontsCssUrl(fontHeading, fontBody);
    const brandKit = {
      palette: assets.palette,
      logoUrl: assets.logoUrl,
      logoSvgInline: assets.logoSvgInline,
      faviconUrl: assets.faviconUrl,
      fontHeading,
      fontBody,
      fontHeadingUrl: fontsCssUrl,
      fontBodyUrl: fontsCssUrl,
      displayName: identityText(body.displayName),
      // The detected tagline: the editor stamps it onto the canvas, so the
      // snapshot must carry it or the next rebrand reads it as hand-typed.
      tagline: identityText(body.tagline),
      sourceUrl: body.sourceUrl ?? null,
      scrapedAt: body.scrapedAt ? new Date(body.scrapedAt).toISOString() : new Date().toISOString(),
    };
    // The kit this one replaces (and its history) stays recognisable: its
    // values may still be on zones the operator has not re-branded.
    const nextKit = replaceBrandKit(brandKit, tpl.brandKit);

    // Codex T05 (2026-09-13): the audit row used to be `.catch(() => {})` — a
    // privileged change that reported success with no record when the log
    // failed (§16). Mutation + audit are one transaction now: no record, no change.
    const updated = await this.prisma.client.$transaction(async (tx) => {
      const row = await tx.template.update({
        where: { id: templateId, tenantId },
        data: { brandKit: nextKit as any },
        select: { id: true, name: true, brandKit: true, updatedAt: true },
      });
      await tx.auditLog.create({
        data: {
          action: 'ADOPT_TEMPLATE_BRAND_KIT',
          targetType: 'template',
          targetId: templateId,
          tenantId,
          userId: req.user.id,
          details: JSON.stringify({
            templateName: tpl.name,
            sourceUrl: body.sourceUrl,
            confidence: body.confidence,
          }),
        },
      });
      return row;
    });

    return { ok: true, brandKit: updated.brandKit, template: { id: updated.id, name: updated.name } };
  }

  /**
   * Clear a template's brand kit. Doesn't touch the global tenant
   * branding. Allowed for the same roles that can adopt.
   */
  @Delete('templates/:templateId/brand-kit')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  async clearTemplateBranding(
    @Request() req: any,
    @Param('templateId') templateId: string,
  ) {
    const tenantId = req.user.tenantId;
    const tpl = await this.prisma.client.template.findFirst({
      where: { id: templateId, tenantId },
      select: { id: true, name: true, isSystem: true },
    });
    if (!tpl) throw new HttpException({ code: 'BRANDING_TEMPLATE_NOT_FOUND', message: 'Template not found' }, HttpStatus.NOT_FOUND);

    // Prisma JSON columns require an explicit `Prisma.JsonNull`
    // sentinel to clear a value — the type rejects bare `null`.
    // Imported from @cms/database which re-exports the prisma
    // namespace.
    // Codex T05: mutation + audit in one transaction (see adoptTemplateBranding).
    await this.prisma.client.$transaction(async (tx) => {
      await tx.template.update({
        where: { id: templateId, tenantId },
        data: { brandKit: Prisma.JsonNull },
      });
      await tx.auditLog.create({
        data: {
          action: 'CLEAR_TEMPLATE_BRAND_KIT',
          targetType: 'template',
          targetId: templateId,
          tenantId,
          userId: req.user.id,
          details: JSON.stringify({ templateName: tpl.name }),
        },
      });
    });

    return { ok: true };
  }

  /**
   * The editor's "Brand this template" stamped the ORGANISATION brand onto
   * this template's canvas. Record it in Template.brandKit's `stamped`
   * history (the snapshot itself is kept), so the next Settings > Brand
   * "Apply to templates" recognises those values as brand-owned and replaces
   * them. Without this the zones held brand B under snapshot A, and a rebrand
   * to C left every B value in place.
   *
   * Reads the brand from TenantBranding, never from the body: the client
   * cannot plant values it would like a later rebrand to overwrite. Appends,
   * so an operator who discards the canvas change is still covered.
   * Same roles as the per-template adopt; mutation + audit in one transaction.
   */
  @Post('templates/:templateId/stamped')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequireRoles(
    AppRole.SUPER_ADMIN,
    AppRole.DISTRICT_ADMIN,
    AppRole.SCHOOL_ADMIN,
    AppRole.CONTRIBUTOR,
  )
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async recordTemplateBrandStamp(
    @Request() req: any,
    @Param('templateId') templateId: string,
  ) {
    const tenantId = req.user.tenantId;
    if (!templateId) throw new HttpException({ code: 'BRANDING_TEMPLATE_ID_REQUIRED', message: 'templateId required' }, HttpStatus.BAD_REQUEST);
    const tpl = await this.prisma.client.template.findFirst({
      where: { id: templateId, tenantId },
      select: { id: true, name: true, isSystem: true, brandKit: true },
    });
    if (!tpl) throw new HttpException({ code: 'BRANDING_TEMPLATE_NOT_FOUND', message: 'Template not found' }, HttpStatus.NOT_FOUND);
    if (tpl.isSystem) {
      throw new HttpException({ code: 'BRANDING_SYSTEM_TEMPLATE_NOT_ALLOWED', message: 'System preset templates can\'t carry a per-template brand kit. Duplicate the preset first, then customize the copy.' }, HttpStatus.BAD_REQUEST);
    }
    const branding = await this.prisma.client.tenantBranding.findUnique({ where: { tenantId } });
    if (!branding) {
      throw new HttpException({ code: 'BRANDING_NOT_CONFIGURED', message: 'No brand kit configured for this tenant.' }, HttpStatus.BAD_REQUEST);
    }

    const next = appendStampedBrand(tpl.brandKit, branding as BrandLike);
    if (!next || sameBrandKit(next, tpl.brandKit)) {
      return { ok: true, changed: false, brandKit: tpl.brandKit ?? null };
    }
    const updated = await this.prisma.client.$transaction(async (tx) => {
      const row = await tx.template.update({
        where: { id: templateId, tenantId },
        data: { brandKit: next as any },
        select: { id: true, brandKit: true },
      });
      await tx.auditLog.create({
        data: {
          action: 'RECORD_TEMPLATE_BRAND_STAMP',
          targetType: 'template',
          targetId: templateId,
          tenantId,
          userId: req.user.id,
          details: JSON.stringify({ templateName: tpl.name, displayName: branding.displayName ?? null }),
        },
      });
      return row;
    });
    return { ok: true, changed: true, brandKit: updated.brandKit };
  }

  // ── Get current tenant branding (for SSR + settings page) ───────
  @Get('me')
  @UseGuards(JwtAuthGuard)
  async getMine(@Request() req: any) {
    const tenantId = req.user.tenantId;
    if (!hasTenantId(tenantId)) return null; // SDW-01: no tenant, no branding row
    const b = await this.prisma.client.tenantBranding.findUnique({ where: { tenantId } });
    return b ?? null;
  }

  // ── Revert to defaults ──────────────────────────────────────────
  // ── Manual branding override — escape hatch when the scraper can't
  // produce a usable logo (common: SVG uses external <image> refs the
  // sanitizer strips, or the site serves only a favicon). Admin pastes
  // a displayName + primary color + uploads a logo file or pastes a
  // URL, and we upsert tenant_branding directly. No scraping, no
  // guessing, no cross-tenant bleed — the tenantId comes from the
  // caller's JWT, not from the body.
  @Post('me/manual')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async manualAdopt(
    @Request() req: any,
    @Body() body: {
      displayName?: string;
      tagline?: string;
      primaryHex?: string;
      accentHex?: string;
      logoDataUrl?: string;   // data:image/png;base64,...  (uploaded file)
      logoUrl?: string;       // https://.../logo.png      (pasted URL)
      // Settings Command Center (2026-09-01) — 'branded' | 'neutral'.
      // Omitted = leave whatever is stored alone (this endpoint is also the
      // wizard's manual-adopt path, which knows nothing about appearance).
      appearanceMode?: string;
    },
  ) {
    const tenantId = req.user.tenantId;
    if (!tenantId) throw new HttpException({ code: 'BRANDING_NO_TENANT_SCOPE', message: 'No tenant scope on session' }, HttpStatus.FORBIDDEN);

    // Application appearance — validated against the closed set, never
    // free-text. `undefined` means "not part of this request".
    let appearanceMode: string | undefined;
    if (body?.appearanceMode !== undefined) {
      if (!isAppearanceMode(body.appearanceMode)) {
        throw new HttpException(
          { code: 'BRANDING_INVALID_APPEARANCE_MODE', message: "appearanceMode must be 'branded' or 'neutral'" },
          HttpStatus.BAD_REQUEST,
        );
      }
      appearanceMode = body.appearanceMode;
    }

    // Palette — derive from primary (+ optional accent) the same way
    // the scraper-adopt path does, so themes look consistent.
    const primary = parseColor(body?.primaryHex || '#4f46e5')?.hex || '#4f46e5';
    const accent = body?.accentHex ? (parseColor(body.accentHex)?.hex || null) : null;
    const palette: any = derivePalette(primary, accent || undefined);
    // 2026-08-25 — this path rebuilds the palette from scratch, which would
    // silently DROP the operator's logo-background choice (it lives as a key
    // inside the same Json column). Carry the stored value forward unless
    // this request explicitly sets a new one.
    const requestedLogoBg = (body as any)?.logoBackground;
    if (isLogoBackground(requestedLogoBg)) {
      palette.logoBackground = requestedLogoBg;
    } else {
      try {
        const prior = await this.prisma.client.tenantBranding.findUnique({
          where: { tenantId },
          select: { palette: true, logoSvgInline: true },
        });
        // MEASURE the mark before falling back to the stored guess. This path
        // only ever carried the prior value forward, so a backdrop chosen when
        // the mark was unmeasurable ('primary' — the "unknown ink" default)
        // survived every later edit, even once the markup was in hand. That is
        // how a near-black mark stayed chipped onto a dark primary through
        // four adopts. `adopt` got this on 2026-09-16; this path was missed.
        const measured = resolveStoredLogoBackground({
          svgInline: prior?.logoSvgInline ?? null,
          primaryHex: (palette as any)?.primary ?? null,
        });
        const priorBg = (prior?.palette as any)?.logoBackground;
        if (measured) palette.logoBackground = measured;
        else if (isLogoBackground(priorBg)) palette.logoBackground = priorBg;
      } catch { /* best-effort — a missing row just means no prior choice */ }
    }

    // Prior appearance mode, read only so the audit row can state what
    // actually CHANGED (§19.6). NULL is a real stored value meaning 'branded'.
    let priorAppearance: string = 'branded';
    if (appearanceMode !== undefined) {
      try {
        const prior = await this.prisma.client.tenantBranding.findUnique({
          where: { tenantId },
          select: { appearanceMode: true },
        });
        priorAppearance = prior?.appearanceMode || 'branded';
      } catch { /* best-effort — treated as the default */ }
    }

    let logoUrl: string | null = null;

    // (1) Uploaded file — data URL. Decode, rehost to Supabase.
    if (body.logoDataUrl && /^data:image\/[a-z+.-]+;base64,/.test(body.logoDataUrl)) {
      try {
        const match = body.logoDataUrl.match(/^data:(image\/[a-z+.-]+);base64,(.+)$/)!;
        const mimeType = match[1];
        const b64 = match[2];
        const buf = Buffer.from(b64, 'base64');
        if (buf.byteLength > 2 * 1024 * 1024) {
          throw new HttpException({ code: 'BRANDING_LOGO_TOO_LARGE', message: 'Logo too large (max 2MB)' }, HttpStatus.BAD_REQUEST);
        }
        const img = await normalizeLogoImage(buf, mimeType);
        const hash = createHash('sha256').update(img.body).digest('hex').slice(0, 12);
        const path = `branding/${tenantId}/manual-${hash}.${img.ext}`;
        // uploadLogo (not upload) — task #223. The general `assets` bucket
        // doesn't allow image/svg+xml; this error message explicitly offers
        // SVG below, so it must land in the branding-logos bucket.
        logoUrl = await this.storage.uploadLogo(path, img.body, img.contentType);
      } catch (e: any) {
        this.logger.warn(`Manual logo upload failed for tenant ${tenantId}: ${e?.message}`);
        throw new HttpException({ code: 'BRANDING_LOGO_UPLOAD_FAILED', message: `Logo upload failed: ${e?.message}` }, HttpStatus.BAD_REQUEST);
      }
    } else if (body.logoUrl) {
      // (2) Pasted URL — rehost so we don't hotlink.
      try {
        const r = await safeFetch(body.logoUrl, { maxBytes: 2 * 1024 * 1024, timeoutMs: 8000 });
        if (r.status < 200 || r.status >= 300) {
          throw new PastedLogoError(`image URL returned HTTP ${r.status}`);
        }
        if (!looksLikeImage(r.body, r.contentType)) {
          throw new PastedLogoError('that URL did not return an image — paste a direct link to a PNG/JPG/SVG');
        }
        // Whatever the operator pastes is what they get: icons are converted to
        // PNG (a favicon URL used to be refused here while the wizard offered
        // the same file as a pickable logo).
        const img = await normalizeLogoImage(r.body, r.contentType);
        const hash = createHash('sha256').update(img.body).digest('hex').slice(0, 12);
        const path = `branding/${tenantId}/manual-${hash}.${img.ext}`;
        // uploadLogo (not upload) — task #223, same reasoning as the data-URL
        // branch above: a pasted `.svg` URL must land in the branding-logos
        // bucket, which allows image/svg+xml.
        logoUrl = await this.storage.uploadLogo(path, img.body, img.contentType);
      } catch (e: any) {
        this.logger.warn(`Manual logo URL rehost failed for tenant ${tenantId}: ${e?.message}`);
        throw new HttpException({ code: 'BRANDING_LOGO_URL_FETCH_FAILED', message: `Logo URL fetch failed: ${pastedLogoReason(e)}` }, HttpStatus.BAD_REQUEST);
      }
    }

    const record = await this.prisma.client.tenantBranding.upsert({
      where: { tenantId },
      create: {
        tenantId,
        displayName: identityText(body.displayName),
        tagline: identityText(body.tagline),
        logoUrl,
        palette: palette as any,
        appearanceMode: appearanceMode ?? null,
        sourceUrl: 'manual://admin',
        scrapedAt: new Date(),
      },
      update: {
        displayName: identityPatch(body.displayName),
        tagline: identityPatch(body.tagline),
        ...(logoUrl ? { logoUrl } : {}),
        palette: palette as any,
        // `undefined` leaves the stored value untouched — the wizard's
        // manual-adopt path never sends this field.
        appearanceMode,
        sourceUrl: 'manual://admin',
        scrapedAt: new Date(),
      },
    });

    await this.prisma.client.auditLog.create({
      data: {
        action: 'ADOPT_BRANDING_MANUAL',
        targetType: 'tenant',
        targetId: tenantId,
        tenantId,
        userId: req.user.id,
        details: JSON.stringify({ displayName: body.displayName, hasLogo: !!logoUrl, primary, appearanceMode }),
      },
    });

    // A separate, greppable row when the appearance policy actually flipped —
    // "changed" is the auditable event, not "was included in a save" (§19.6).
    if (appearanceMode !== undefined && appearanceMode !== priorAppearance) {
      await this.prisma.client.auditLog.create({
        data: {
          action: 'BRANDING_APPEARANCE_MODE_CHANGED',
          targetType: 'tenant',
          targetId: tenantId,
          tenantId,
          userId: req.user.id,
          details: JSON.stringify({ from: priorAppearance, to: appearanceMode }),
        },
      }).catch(() => { /* audit best-effort; the save already succeeded */ });
    }

    return { ok: true, branding: record };
  }

  @Delete('me')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async deleteMine(@Request() req: any) {
    const tenantId = req.user.tenantId;
    await this.prisma.client.tenantBranding.deleteMany({ where: { tenantId } });
    await this.prisma.client.auditLog.create({
      data: {
        action: 'REVERT_BRANDING',
        targetType: 'tenant',
        targetId: tenantId,
        tenantId,
        userId: req.user.id,
        details: '{}',
      },
    });
    return { ok: true };
  }

  // ── AI brand voice (Slice 1b, 2026-06-16) ──────────────────────
  // Narrow update of just TenantBranding.brandVoice — the per-tenant tone
  // every AI copy surface honors. Doesn't touch palette/logo (unlike the
  // heavy /me/manual adopt). Empty string clears it back to null.
  @Post('me/voice')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async setBrandVoice(@Request() req: any, @Body() body: { brandVoice?: string }) {
    const tenantId = req.user.tenantId;
    if (!tenantId) throw new HttpException({ code: 'BRANDING_NO_TENANT_SCOPE', message: 'No tenant scope on session' }, HttpStatus.FORBIDDEN);
    const voice = typeof body?.brandVoice === 'string' ? body.brandVoice.trim().slice(0, 600) : '';
    await this.prisma.client.tenantBranding.upsert({
      where: { tenantId },
      update: { brandVoice: voice || null } as any,
      create: { tenantId, brandVoice: voice || null } as any,
    });
    await this.prisma.client.auditLog.create({
      data: {
        action: 'BRANDING_VOICE_UPDATED',
        targetType: 'tenant',
        targetId: tenantId,
        tenantId,
        userId: req.user.id,
        details: JSON.stringify({ set: !!voice, length: voice.length }),
      },
    }).catch(() => { /* audit best-effort */ });
    return { ok: true, brandVoice: voice || null };
  }

  // ── Application appearance (Settings Command Center, 2026-09-02) ──
  // A NARROW write of just TenantBranding.appearanceMode. Deliberately not
  // routed through /me/manual: that path rebuilds the whole palette from
  // `primaryHex`, so an appearance-only save there would silently re-derive
  // (and could drift) a brand the operator never touched.
  //
  // 'branded' with no stored row is the default state, so it creates nothing.
  @Post('me/appearance')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async setAppearanceMode(@Request() req: any, @Body() body: { appearanceMode?: string }) {
    const tenantId = req.user.tenantId;
    if (!tenantId) throw new HttpException({ code: 'BRANDING_NO_TENANT_SCOPE', message: 'No tenant scope on session' }, HttpStatus.FORBIDDEN);
    if (!isAppearanceMode(body?.appearanceMode)) {
      throw new HttpException(
        { code: 'BRANDING_INVALID_APPEARANCE_MODE', message: "appearanceMode must be 'branded' or 'neutral'" },
        HttpStatus.BAD_REQUEST,
      );
    }
    const next = body.appearanceMode;

    const prior = await this.prisma.client.tenantBranding.findUnique({
      where: { tenantId },
      select: { id: true, appearanceMode: true },
    });
    // NULL is a real stored value meaning 'branded' (see the migration).
    const priorMode = prior?.appearanceMode || 'branded';

    if (!prior && next === 'branded') {
      // Nothing stored and nothing to store — do NOT create a bare branding
      // row just to record the default.
      return { ok: true, appearanceMode: 'branded', changed: false };
    }

    if (prior) {
      await this.prisma.client.tenantBranding.update({
        where: { tenantId },
        data: { appearanceMode: next } as any,
      });
    } else {
      await this.prisma.client.tenantBranding.create({
        data: { tenantId, appearanceMode: next } as any,
      });
    }

    if (priorMode !== next) {
      await this.prisma.client.auditLog.create({
        data: {
          action: 'BRANDING_APPEARANCE_MODE_CHANGED',
          targetType: 'tenant',
          targetId: tenantId,
          tenantId,
          userId: req.user.id,
          details: JSON.stringify({ from: priorMode, to: next }),
        },
      }).catch(() => { /* audit best-effort; the save already succeeded */ });
    }

    return { ok: true, appearanceMode: next, changed: priorMode !== next };
  }

  // ── Palette math only (used by manual tweaker) ──────────────────
  @Post('derive-palette')
  @UseGuards(JwtAuthGuard)
  derive(@Body() body: { primaryHex: string; accentHex?: string }) {
    const p = parseColor(body?.primaryHex || '');
    if (!p) throw new HttpException({ code: 'BRANDING_INVALID_PRIMARY_HEX', message: 'Invalid primaryHex' }, HttpStatus.BAD_REQUEST);
    const a = body.accentHex ? parseColor(body.accentHex) : null;
    return derivePalette(p.hex, a?.hex);
  }

  /**
   * One-click "apply our brand to every template I own."
   *
   * The Canva differentiator. Their Brand Kit only applies per-design
   * — operators have to open every design and re-apply. We re-skin
   * every template in the tenant in one transaction:
   *   - Background: bgColor ← palette.surface (or surfaceAlt) when
   *     unset OR when mode='override'.
   *   - Per-zone defaultConfig: ALL zones get cfg.color, fontFamily
   *     (heading), bold/italic/underline reset to defaults — these
   *     keys flow into the universal scoped <style> override on the
   *     player render so every text descendant inherits the brand.
   *   - Identity (2026-11-23): the organisation name, tagline, initials
   *     and logo go into the board text fields / logo slots and into the
   *     keys each themed widget's renderer reads (LOGO, HS_*, MS_*,
   *     FITNESS_*, ANIMATED_* — the WIDGET_IDENTITY_KEYS registry in
   *     @cms/api-types; brand-identity.ts).
   *
   * Two modes:
   *   - 'fill-blanks' (default, safe): set keys that are unset, keys that
   *     still hold what the template's previous brand (its Template.brandKit
   *     snapshot) stamped, and identity keys that still show the widget's
   *     own placeholder (a preset's sample name nobody typed) — so a rebrand
   *     replaces the old brand and the sample text, while anything typed by
   *     hand stays.
   *   - 'override' (bold): force the brand on every zone, replacing
   *     existing colors/fonts/name/tagline/logo. Demo-friendly.
   *
   * Every template's brandKit becomes the new brand's snapshot, in the
   * same transaction as the patches and the audit row. Each zone write is
   * constrained to the caller's own (non-preset) template and must hit
   * exactly one row, or the whole transaction rolls back.
   *
   * System presets are EXCLUDED — those are the gold-standard
   * canonical templates and shouldn't drift per-tenant. Only custom
   * (cloned) templates get re-skinned.
   *
   * Audit-logged with the count of templates touched.
   */
  @Post('apply-to-templates')
  @UseGuards(JwtAuthGuard, RbacGuard)
  @RequireRoles(AppRole.SUPER_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN)
  async applyBrandToTemplates(
    @Request() req: any,
    @Body() body: { mode?: 'fill-blanks' | 'override' },
  ) {
    const tenantId = req.user.tenantId;
    const userId = req.user.id;
    const mode = body?.mode === 'override' ? 'override' : 'fill-blanks';

    const branding = await this.prisma.client.tenantBranding.findUnique({
      where: { tenantId },
    });
    if (!branding) {
      throw new HttpException({ code: 'BRANDING_NOT_CONFIGURED', message: 'No brand kit configured for this tenant. Paste your school URL on the Brand Kit panel first.' }, HttpStatus.BAD_REQUEST);
    }
    // Rebrand rule (brand-identity.ts): a field is written when it is blank,
    // OR when it still equals what this template's PREVIOUS brand (its own
    // Template.brandKit snapshot) produced — so a second brand replaces the
    // first brand's colours, fonts, name, tagline, initials and logo, while
    // anything an operator typed by hand survives 'fill-blanks'. An identity
    // key that still shows its widget's own placeholder (registry in
    // @cms/api-types) is replaced too, snapshot or not, except a GENERIC one
    // ('WILDCATS', 'WHS') on a template a brand has already named: that word
    // was typed. Otherwise a template with no snapshot gets blanks only.
    const style = styleFromBrand(branding as BrandLike, true);
    // `appliedDefaults`: this pass stamps the default ink / surface where the
    // palette has none, so the next rebrand must recognise those defaults.
    const snapshot = brandKitSnapshot(branding, new Date(), { appliedDefaults: true });

    const templates = await this.prisma.client.template.findMany({
      where: { tenantId, isSystem: false },
      include: { zones: true },
    });

    if (templates.length === 0) {
      return { count: 0, mode, message: 'No custom templates to re-skin. System presets are intentionally left alone.' };
    }

    let zonesPatched = 0;
    let templatesWithPreviousBrand = 0;
    const identity = emptyIdentityCounts();

    await this.prisma.client.$transaction(async (tx) => {
      for (const tpl of templates) {
        // The snapshot plus its `stamped` history (what the editor's "Brand
        // this template" stamped with the organisation brand, and earlier
        // snapshots). A per-template detected kit counts too: a rebrand
        // replaces it (the Settings copy says so).
        const previous = previousBrands((tpl as any).brandKit);
        if (previous.length > 0) templatesWithPreviousBrand += 1;

        // Background: override, no background at all, or still the previous
        // brand's (its primary→accent gradient, or its flat surface). When the
        // palette has BOTH primary AND accent the brand paints a gradient
        // (2026-05-26 audit fix); monochrome palettes get the flat surface.
        const bgPatch = patchTemplateBackground(
          { bgColor: tpl.bgColor ?? null, bgGradient: tpl.bgGradient ?? null, bgImage: tpl.bgImage ?? null },
          style,
          previous,
          mode,
        );
        // The new brand becomes this template's brand snapshot, so the NEXT
        // rebrand can recognise what this one stamped (tagline included); the
        // old snapshot and its history ride along as history. Skipped when
        // nothing changes (the same brand applied again).
        const nextKit = replaceBrandKit(snapshot, (tpl as any).brandKit);
        if (Object.keys(bgPatch).length > 0 || !sameBrandKit(nextKit, (tpl as any).brandKit)) {
          await tx.template.update({
            where: { id: tpl.id, tenantId },
            data: { ...bgPatch, brandKit: nextKit as any },
          });
        }

        // Zone-level: the universal text-style keys BuilderZone's scoped
        // <style> override reads (color, fontFamily), accentColor (60+
        // restaurant / retail / sports / fitness widgets), and cfg.brand —
        // the token map EXTERNAL_HTML boards forward as `?brand=` to the
        // shim's applyBrand() (2026-06-08: boards ignore color/fontFamily).
        // Then the identity: name / tagline / initials / logo.
        for (const z of tpl.zones) {
          const cfg = (() => {
            try {
              const parsed = z.defaultConfig ? JSON.parse(z.defaultConfig as any) : {};
              return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
            } catch { return {}; }
          })();
          const styled = patchZoneStyle({ widgetType: z.widgetType, cfg }, style, previous, mode);
          const named = patchZoneIdentity({ widgetType: z.widgetType, cfg: styled.cfg }, branding as BrandLike, previous, mode);
          if (!styled.changed && named.changed.length === 0) continue;
          for (const f of named.changed) identity[f] += 1;
          // The zone is written only through its parent template's tenant
          // scope (the template was read with { tenantId, isSystem: false }),
          // so a zone id can never reach another tenant's or a preset's zone.
          // Anything but exactly one row aborts the whole rebrand: the
          // transaction rolls back with the audit row (an invariant failure,
          // so a plain 500 the exception filter reports, not a user message).
          const written = await tx.templateZone.updateMany({
            where: { id: z.id, templateId: tpl.id, template: { tenantId, isSystem: false } },
            data: { defaultConfig: JSON.stringify(named.cfg) },
          });
          if (written.count !== 1) {
            throw new Error(`apply-to-templates: zone ${z.id} of template ${tpl.id} wrote ${written.count} rows, expected 1`);
          }
          zonesPatched += 1;
        }
      }
      // Codex T05: the audit row rides in the SAME transaction as the zone
      // patches — a bulk brand change with no record must not commit.
      await tx.auditLog.create({
        data: {
          action: 'BRANDING_APPLY_TO_TEMPLATES',
          targetType: 'tenant',
          targetId: tenantId,
          tenantId,
          userId,
          details: JSON.stringify({
            mode,
            templateCount: templates.length,
            zonesPatched,
            templatesWithPreviousBrand,
            identityZonesPatched: identity,
          }),
        },
      });
      // A rebrand rewrites nearly every zone, one update at a time: the 5 s
      // interactive-transaction default fails a tenant with a few dozen
      // templates (P2028) half-way through a demo.
    }, { timeout: 30_000, maxWait: 10_000 });

    // 2026-05-26 — operator: "it says it applied to 5 templates but i
    // have no idea what templates". Return the list of name+id pairs
    // so the wizard's success toast can show "Applied to: Welcome
    // Board, Cafeteria Menu, Hallway Schedule, ..." with deep-links
    // back to each template's editor.
    const templateList = templates.map((t) => ({
      id: t.id,
      name: t.name || 'Untitled',
    }));

    return {
      count: templates.length,
      zonesPatched,
      identityZonesPatched: identity,
      mode,
      templates: templateList,
      message: `Applied your brand to ${templates.length} template${templates.length === 1 ? '' : 's'} (${zonesPatched} zones updated).`,
    };
  }

  // ── Public unauthenticated "current branding by slug" for SSR of
  // the login page + public player chrome. The answer is exactly
  // PUBLIC_BRANDING_FIELDS. Useful when the Next.js server needs to
  // paint themed login pages before auth.
  @Get('public/by-slug/:slug')
  async publicBySlug(@Request() req: any) {
    const slug = (req.params?.slug || '').toLowerCase().trim();
    if (!slug || !/^[a-z0-9-]{1,64}$/.test(slug)) {
      throw new HttpException({ code: 'BRANDING_INVALID_SLUG', message: 'Invalid slug' }, HttpStatus.BAD_REQUEST);
    }
    const t = await this.prisma.client.tenant.findUnique({
      where: { slug },
      select: { branding: { select: PUBLIC_BRANDING_FIELDS } },
    });
    if (!t?.branding) return null;
    const row = t.branding as Record<string, unknown>;
    return Object.fromEntries(Object.keys(PUBLIC_BRANDING_FIELDS).map((field) => [field, row[field] ?? null]));
  }

  // ──────────────────────────────────────────────────────────────
  // INTERNAL HELPERS
  // ──────────────────────────────────────────────────────────────

  private async runScrape(url: string | undefined, tenantId: string, userId: string): Promise<BrandingPreview> {
    if (!url || typeof url !== 'string') {
      throw new HttpException({ code: 'BRANDING_URL_REQUIRED', message: 'url is required' }, HttpStatus.BAD_REQUEST);
    }
    this.limiter.check(tenantId);

    try {
      const preview = await this.scraper.scrape(url);
      await this.prisma.client.auditLog.create({
        data: {
          action: 'BRANDING_SCRAPE',
          targetType: 'tenant',
          targetId: tenantId,
          tenantId,
          userId,
          details: JSON.stringify({ url, outcome: 'success', confidence: preview.confidence, durationMs: preview.durationMs }),
        },
      }).catch(() => {});
      return preview;
    } catch (e: any) {
      await this.prisma.client.auditLog.create({
        data: {
          action: 'BRANDING_SCRAPE',
          targetType: 'tenant',
          targetId: tenantId,
          tenantId,
          userId,
          details: JSON.stringify({ url, outcome: 'failed', error: e?.name, message: e?.message?.slice(0, 500) }),
        },
      }).catch(() => {});
      this.handleScrapeError(e);
      throw e; // unreachable
    }
  }

  private handleScrapeError(e: any): never {
    if (e instanceof SsrfError) {
      // SDE-01 (2026-08-04) — return the uniform `publicMessage`, never
      // `message`, which names the resolved private IP. This path IS
      // authenticated (runScrape takes a tenantId + userId), so it is the
      // milder sibling of the unauthenticated /proxy leak — but a tenant admin
      // still has no business enumerating our internal network from a branding
      // scrape, and keeping both call sites identical means the next person
      // cannot "fix" one and miss the other.
      throw new HttpException({ message: e.publicMessage, code: 'BRANDING_SSRF' }, HttpStatus.BAD_REQUEST);
    }
    if (e?.name === 'FetchTooLargeError') {
      throw new HttpException({ message: 'Page too large to scrape', code: 'BRANDING_TOO_LARGE' }, HttpStatus.PAYLOAD_TOO_LARGE);
    }
    // 2026-05-25 — Cloudflare / WAF block, detected by the scraper
    // before cheerio sees the challenge HTML. Surface a friendly,
    // actionable error instead of a generic "Scrape failed" so the
    // operator knows their options (try a sub-page, or upload
    // manually). Reported on LAUSD homepage.
    if (e?.name === 'BotProtectionError') {
      throw new HttpException(
        { message: e.message, code: 'BRANDING_BLOCKED' },
        HttpStatus.BAD_GATEWAY,
      );
    }
    if (e instanceof HttpException) throw e;
    this.logger.error(`Unhandled scraper error: ${e?.stack || e?.message || e}`);
    throw new HttpException({ message: 'Scrape failed', code: 'BRANDING_SCRAPE_FAILED' }, HttpStatus.BAD_GATEWAY);
  }

  /**
   * Re-host a remote asset URL into the branding-logos Supabase bucket
   * (task #223 — NOT the general `assets` bucket, which does not allow
   * image/svg+xml; see the LOGO_BUCKET comment in supabase-storage.service.ts).
   * Returns the public Supabase URL. SSRF-protected via safeFetch.
   */
  private async rehostUrl(sourceUrl: string, keyPrefix: string): Promise<string> {
    const r = await safeFetch(sourceUrl, { maxBytes: 2 * 1024 * 1024, timeoutMs: 6000 });
    // Never mirror an error body or a non-image as an asset. dominos.com (and
    // any bot-protected site) returns a 404 / challenge page when we fetch its
    // logo server-side; storing that recreates the broken-<img> bug. Throw so
    // the caller falls through to the next candidate or the "no logo" UX.
    if (r.status < 200 || r.status >= 300) {
      throw new Error(`rehost: ${sourceUrl.slice(0, 80)} returned HTTP ${r.status}`);
    }
    if (!looksLikeImage(r.body, r.contentType)) {
      throw new Error(
        `rehost: ${sourceUrl.slice(0, 80)} is not an image (content-type=${r.contentType || '?'}, ${r.body.length}B)`,
      );
    }
    // The FORMAT comes from the bytes, never from the server's Content-Type:
    // Brookfield serves its "B" favicon as `image/vnd.microsoft.icon`, which the
    // bucket's allow-list refuses (it has `image/x-icon`), so the pick failed.
    // Icons become PNGs; every type stored is one the bucket allows.
    const img = await normalizeLogoImage(r.body, r.contentType);
    const hash = createHash('sha256').update(img.body).digest('hex').slice(0, 12);
    const path = `${keyPrefix}-${hash}.${img.ext}`;
    return this.storage.uploadLogo(path, img.body, img.contentType);
  }

  /**
   * A favicon or og:image as it is stored: a copy in our own storage, or null
   * when it could not be copied. An address on someone else's server is never
   * kept in its place. The one address that may stay is a copy we already host
   * for this brand: Settings > Brand sends the stored one back on every
   * re-adopt, and one slow fetch must not cost the organisation its icon.
   */
  private async rehostOrNull(source: string, brandPrefix: string, name: string): Promise<string | null> {
    try {
      return await this.rehostUrl(source, `${brandPrefix}/${name}`);
    } catch (e: any) {
      this.logger.warn(`[branding] ${name} could not be copied for ${brandPrefix}: ${e?.message}`);
      return this.storage.isOwnPublicUrl(source, `${brandPrefix}/`) ? source : null;
    }
  }

  /**
   * The first logo's inline SVG, cleaned. One that holds too much is refused when
   * the operator picked it, and passed over (null) when it only came first.
   */
  private cleanChosenSvg(svg: string | null, picked: boolean): string | null {
    try {
      return sanitizeLogoSvg(svg);
    } catch (e: any) {
      if (picked || !(e instanceof LogoTooDetailedException)) throw e;
      this.logger.warn(`[branding] first logo passed over: ${e.message}`);
      return null;
    }
  }

  /** Decode a `data:image/...;base64,...` logo (the wizard's "upload your own
   *  logo" escape hatch) and store it in the branding-logos bucket (task #223
   *  — SVG data URLs must land here, not the general `assets` bucket). Shares
   *  the 2MB cap + image-sniff guard; throws on malformed / oversized /
   *  non-image input. */
  private async uploadLogoDataUrl(tenantId: string, dataUrl: string): Promise<string> {
    const m = /^data:(image\/[a-z0-9+.-]+);base64,(.+)$/i.exec(dataUrl || '');
    if (!m) throw new Error('not a base64 image data URL');
    const mimeType = m[1];
    const buf = Buffer.from(m[2], 'base64');
    if (buf.byteLength === 0) throw new Error('empty image');
    if (buf.byteLength > 2 * 1024 * 1024) throw new Error('logo too large (max 2MB)');
    if (!looksLikeImage(buf, mimeType)) throw new Error('decoded bytes are not an image');
    // Same rule as rehostUrl: the bytes decide the format (an `.ico` or a
    // `image/jpg`-labelled JPEG would otherwise be refused by the bucket).
    const img = await normalizeLogoImage(buf, mimeType);
    const hash = createHash('sha256').update(img.body).digest('hex').slice(0, 12);
    const path = `branding/${tenantId}/logo-upload-${hash}.${img.ext}`;
    return this.storage.uploadLogo(path, img.body, img.contentType);
  }

  /**
   * Store inline-SVG markup as a logo file. The name is CONTENT-ADDRESSED
   * (`…/logo-<hash>.svg`), never a fixed `…/logo.svg`: storage sends
   * `cache-control: max-age=31536000` on the premise that a name never changes
   * its bytes, so overwriting one fixed name left every browser and CDN edge
   * that had already loaded it showing the PREVIOUS logo for up to a year —
   * "I picked the new logo and it kept the old one" (Greg, 2026-09-28).
   */
  private async rehost(content: string, path: string, contentType: string): Promise<string> {
    // Belt and braces: an SVG written to the public bucket is always the
    // sanitized document, whatever the caller passed (sanitizing twice is a
    // no-op on already-clean markup).
    if (/^image\/svg\+xml/i.test(contentType)) {
      content = svgForStorage(sanitizeLogoSvg(content));
      if (!content || !isSvgDocument(content)) throw new Error('SVG logo empty after sanitization');
    }
    const body = Buffer.from(content, 'utf-8');
    const hash = createHash('sha256').update(body).digest('hex').slice(0, 12);
    const addressed = path.replace(/(\.[a-z0-9]+)$/i, `-${hash}$1`);
    return this.storage.uploadLogo(addressed, body, contentType);
  }

  /**
   * Prefer a VECTOR logo over a raster one when the scrape captured a
   * vector — the Domino's bug (task #223): the operator's pinned SVG was
   * rejected (corrupt-in-transit or a text-only wordmark with no shape
   * primitive), so adopt fell straight through to the raster og:image and
   * the crisp scalable wordmark was lost. A logo that renders pixelated on
   * a 4K wall is the most visible "this looks cheap" failure on a signage
   * product.
   *
   * Scans EVERY candidate (not just position #1) for a vector and rehosts
   * it before any raster fallback runs:
   *   1) inline SVG that passes the same isRealSvg shape-primitive gate — we
   *      sanitize it for the inline-render path AND store the raw SVG as the
   *      <img>-served asset (same dual-trust model as the main adopt path).
   *   2) a candidate whose URL is a `.svg` (or `isSvg` flag) — rehostUrl
   *      preserves the `image/svg+xml` content-type, so it stays vector.
   *
   * Returns the rehosted vector logoUrl + (for inline SVGs) the sanitized
   * inline markup, or null when no vector candidate exists. Pure-ish: only
   * touches storage; never persists.
   */
  private async pickVectorLogoCandidate(
    logos: AdoptBody['logos'],
    keyPrefix: string,
    isRealSvg: (s: string | null) => boolean,
    tenantId: string,
  ): Promise<{ logoUrl: string; logoSvgInline: string | null } | null> {
    // Pure selection lives in select-vector-logo.ts (unit-tested in
    // isolation — no NestJS / DOMPurify in the test path). Here we just do
    // the I/O for whatever it picked.
    const choice = selectVectorLogo(logos, isRealSvg);
    if (!choice) return null;

    if (choice.kind === 'inline') {
      try {
        const cleaned = sanitizeLogoSvg(choice.svgInline);
        // The stored file and the inline copy are both the sanitized SVG.
        const url = await this.rehost(cleaned, `${keyPrefix}/logo.svg`, 'image/svg+xml');
        this.logger.log(`[adopt] preserved vector logo (inline SVG) for tenant ${tenantId}`);
        return { logoUrl: url, logoSvgInline: cleaned };
      } catch (e: any) {
        this.logger.warn(`[adopt] inline-SVG vector rehost failed for tenant ${tenantId}: ${e?.message}`);
        return null;
      }
    }

    // URL-referenced SVG — rehostUrl preserves the image/svg+xml mime.
    try {
      const rehosted = await this.rehostUrl(choice.url, `${keyPrefix}/logo-vec`);
      this.logger.log(`[adopt] preserved vector logo (SVG URL) for tenant ${tenantId}`);
      return { logoUrl: rehosted, logoSvgInline: null };
    } catch (e: any) {
      this.logger.warn(`[adopt] vector-SVG-URL rehost failed for tenant ${tenantId}: ${e?.message}`);
      return null;
    }
  }

  /**
   * Shared helper used by per-template adopt (and reusable for tenant
   * adopt in a future refactor). Takes a scrape preview body, a
   * Supabase storage prefix to scope the rehosted assets, and an
   * optional existing record to fall back to if the new scrape
   * didn't produce a logo. Returns the processed assets ready to
   * persist on whichever model is calling.
   *
   * Same SVG validation + sanitization rules as the global adopt
   * path. Same logo-fallback chain (override → first → next ranked
   * candidate, skipping favicons). Just parameterized.
   */
  private async processBrandingAssets(
    body: AdoptBody,
    keyPrefix: string,
    existing?: { logoUrl?: string | null; logoSvgInline?: string | null } | null,
  ): Promise<{
    logoUrl: string | null;
    logoSvgInline: string | null;
    faviconUrl: string | null;
    palette: any;
  }> {
    let logoUrl: string | null = null;
    let logoSvgInline: string | null = null;
    let faviconUrl: string | null = null;

    const hasPinnedLogo = !!body.logoOverride;
    const chosenLogo = body.logoOverride?.url ?? body.logos?.[0]?.url ?? null;
    const chosenSvg = body.logoOverride?.svgInline ?? body.logos?.[0]?.svgInline ?? null;

    // SVG must contain at least one shape primitive — otherwise it's
    // probably a decorative text-only element the scraper picked up
    // by mistake. Same rule as the global adopt path.
    const chosenSvgValid = isRealSvg(chosenSvg);

    const cleaned = chosenSvgValid ? this.cleanChosenSvg(chosenSvg, hasPinnedLogo) : null;
    if (cleaned !== null) {
      logoSvgInline = cleaned;
      try {
        // The stored file and the inline copy are both the sanitized SVG.
        logoUrl = await this.rehost(cleaned, `${keyPrefix}/logo.svg`, 'image/svg+xml');
      } catch (e: any) {
        this.logger.warn(`[brand-kit] inline SVG upload failed for ${keyPrefix}: ${e?.message}`);
      }
    }

    // VECTOR-PRESERVATION (task #223) — same as the global adopt path:
    // prefer a scraped vector logo (inline SVG or `.svg` URL) over a raster
    // before the raster fallback, so a rejected/unpinned vector still keeps
    // its scalability on a per-template brand kit.
    if (!logoUrl) {
      const vector = await this.pickVectorLogoCandidate(body.logos, keyPrefix, isRealSvg, keyPrefix);
      if (vector) {
        logoUrl = vector.logoUrl;
        if (!logoSvgInline && vector.logoSvgInline) logoSvgInline = vector.logoSvgInline;
      }
    }

    if (!logoUrl && chosenLogo) {
      try {
        logoUrl = await this.rehostUrl(chosenLogo, `${keyPrefix}/logo`);
      } catch (e: any) {
        if (hasPinnedLogo && e instanceof LogoTooDetailedException) throw e;
        this.logger.warn(`[brand-kit] logo rehost failed for ${keyPrefix}, storing source: ${e?.message}`);
        logoUrl = chosenLogo;
      }
    }

    // Preserve previous logo if the scrape didn't produce a new one.
    if (!logoUrl && existing?.logoUrl) {
      logoUrl = existing.logoUrl;
      if (!logoSvgInline && existing.logoSvgInline) logoSvgInline = existing.logoSvgInline;
    }

    // Fallback chain — try ranked candidates beyond the top one,
    // skipping favicons (.ico) which are too small to use as logos.
    if (!logoUrl && Array.isArray(body.logos)) {
      for (const cand of body.logos.slice(1)) {
        if (!cand?.url) continue;
        if (/\.(ico|icns)(\?|#|$)/i.test(cand.url)) continue;
        try {
          logoUrl = await this.rehostUrl(cand.url, `${keyPrefix}/logo-fb`);
          break;
        } catch { /* try next */ }
      }
    }

    if (body.favicon) faviconUrl = await this.rehostOrNull(body.favicon, keyPrefix, 'favicon');

    const finalPrimary = body.palette?.primary ?? '#4f46e5';
    const finalAccent = body.palette?.accent;
    // Re-enforce WCAG contrast after the body.palette spread so a
    // client-supplied yellow doesn't slip past the nudge. P0-6.
    const palette = enforcePaletteContrast({ ...derivePalette(finalPrimary, finalAccent), ...(body.palette || {}) });
    // Logo backdrop (2026-08-25): validate the client round-trip against the
    // enum, same rule as the tenant adopt path.
    const requestedLogoBg = (body.palette as any)?.logoBackground ?? (body as any)?.logoBackground;
    if (isLogoBackground(requestedLogoBg)) (palette as any).logoBackground = requestedLogoBg;
    else delete (palette as any).logoBackground;

    return { logoUrl, logoSvgInline, faviconUrl, palette };
  }
}

/**
 * Re-enforce WCAG contrast on a palette object that may have been
 * spread-overridden by client-supplied body.palette. This guards the
 * adopt path: the client can ship a palette where they manually
 * picked a yellow primary; `derivePalette()` adjusted it, but the
 * spread `{ ...derivePalette(), ...body.palette }` reinstated the
 * raw yellow. Run a final check + tweak + report so what hits the
 * DB always passes 4.5:1 — and the original is preserved in *_raw.
 *
 * Pure function — no controller deps — so it lives outside the class
 * and is reusable by the per-template path too.
 */
// A valid logo SVG must contain at least one shape primitive (path,
// circle, rect, polygon, image, use) and be non-trivial in size —
// otherwise it's probably a decorative text-only element the scraper
// picked up by mistake. Shared by the adopt + preview paths (was two
// identical closures; hoisted 2026-08-05).
function isRealSvg(s: string | null): boolean {
  if (!s || s.length < 200) return false;
  return /<(path|circle|rect|polygon|polyline|ellipse|image|use)\b/i.test(s);
}

function enforcePaletteContrast(palette: any, target: number = 4.5): any {
  if (!palette || typeof palette !== 'object') return palette;
  const out = { ...palette };
  const adjustments: any[] = [];

  for (const key of ['primary', 'accent'] as const) {
    const bg = typeof out[key] === 'string' ? out[key] : null;
    if (!bg) continue;
    const rawKey = `${key}Raw` as const;
    const onKey = `${key}On` as const;
    // Preserve the operator's original choice. If we haven't already
    // stamped a *_raw value, save the incoming color as the raw.
    const raw = typeof out[rawKey] === 'string' ? out[rawKey] : bg;
    const ink = typeof out[onKey] === 'string' ? out[onKey] : bestTextOn(bg);
    const fromRatio = contrastRatio(bg, ink);
    const adjusted = ensureContrast(bg, ink, target);
    const toRatio = contrastRatio(adjusted, ink);
    out[key] = adjusted;
    out[rawKey] = raw;
    out[onKey] = ink;
    // Also keep the canonical inkKey in sync (primaryInk/accentInk).
    if (key === 'primary') out.primaryInk = ink;
    if (key === 'accent') out.accentInk = ink;
    adjustments.push({
      key,
      from: raw,
      to: adjusted,
      ink,
      fromRatio: +fromRatio.toFixed(2),
      toRatio: +toRatio.toFixed(2),
      target,
      adjusted: adjusted.toLowerCase() !== bg.toLowerCase() || adjusted.toLowerCase() !== raw.toLowerCase(),
      capped: toRatio < target,
    });
  }

  // VisionCore hardening (2026-07-21): (re)derive the contrast-guaranteed
  // workhorse shades from the FINAL adjusted primary/accent. These fields
  // are machine-owned derivatives — the client spread may carry stale or
  // hand-mangled values, and the web painter PREFERS persisted values, so
  // what hits the DB must always be consistent with the persisted base.
  for (const key of ['primary', 'accent'] as const) {
    const base = typeof out[key] === 'string' ? out[key] : null;
    if (!base) continue;
    const shades = deriveReadableShades(base);
    out[`${key}Mid`] = shades.mid;
    out[`${key}Strong`] = shades.strong;
    out[`${key}StrongHover`] = shades.strongHover;
    out[`${key}Stronger`] = shades.stronger;
    adjustments.push(...readableShadeAdjustments(key, base, shades));
  }

  const report: ContrastReport = {
    target,
    adjustments,
    // anyAdjusted = "did we move a color the operator picked?" — derived
    // shade rows always differ from a light base by design, so they are
    // excluded (same semantics as derivePalette's report).
    anyAdjusted: adjustments.some((a) => (a.key === 'primary' || a.key === 'accent') && a.adjusted),
    anyCapped: adjustments.some((a) => a.capped),
  };
  out.contrastReport = report;
  return out;
}

/**
 * Sniff whether fetched/decoded bytes are actually an image. The branding
 * pipeline re-hosts remote logo URLs into our bucket; without this guard an
 * upstream 404 page or a Cloudflare bot-challenge body gets stored AS the
 * "logo" and the <img> renders broken forever. (Domino's, 2026-05-31 — the
 * scrape mirrored a 9-byte text/plain "Not Found" as the logo.)
 *
 * Trust the content-type when it says image/*, else fall back to magic-byte
 * sniffing (servers mislabel images as octet-stream) + an <svg>/<?xml> head
 * check for text-based SVGs.
 */
function looksLikeImage(buf: Buffer, contentType?: string | null): boolean {
  if (contentType && /^image\//i.test(contentType)) return true;
  if (!buf || buf.length < 4) return false;
  const b = buf;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return true; // PNG
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return true; // JPEG
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return true; // GIF
  if (b[0] === 0x42 && b[1] === 0x4d) return true; // BMP
  if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return true; // WEBP
  if (b[0] === 0x00 && b[1] === 0x00 && (b[2] === 0x01 || b[2] === 0x02) && b[3] === 0x00) return true; // ICO/CUR
  return isSvgDocument(b); // SVG, decided by parsing
}

// Shape of the /adopt body — deliberately loose; the client passes back
// the same preview it received, possibly with user overrides.
/**
 * The organisation name / tagline as stored. An EMPTY string is the
 * operator's choice of none ("no tagline on my screens", owner 2026-12-11)
 * and is kept as '' so the rebrand can tell it from null, which means "never
 * set" (brand-identity.ts identityFromBrand). Trimmed; never required.
 */
export function identityText(v: unknown): string | null {
  return typeof v === 'string' ? v.trim() : null;
}

/** The same for a partial update: `undefined` (not in the request) leaves the stored value alone. */
export function identityPatch(v: unknown): string | null | undefined {
  return v === undefined ? undefined : identityText(v);
}

type AdoptBody = Partial<BrandingPreview> & {
  logoOverride?: { url?: string; svgInline?: string };
  /** Operator-uploaded logo (data:image/...;base64,...). Wins over any
   *  scraped candidate — the escape hatch for sites that block our scraper. */
  logoDataUrl?: string;
};
