/**
 * BrandingWizard — the flagship "paste your school's URL and watch the
 * CMS re-skin itself in real time" experience. Reused across:
 *   • /demo/branding      — public, no auth, non-persisting
 *   • /onboarding/branding — first-run wizard
 *   • /settings/branding  — re-run / tweak later
 *
 * The left pane is the scrape + manual tweaker. The right pane is a
 * live mini-admin-chrome preview that repaints on every palette change
 * within a debounced 120ms. On adopt, we POST /branding/adopt and fire
 * a `branding:update` event so BrandStyleInjector repaints the real
 * admin UI instantly.
 */
'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import DOMPurify from 'dompurify';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { apiFetch } from '@/lib/api-client';
import { API_URL } from '@/lib/api-url';
import { setBrandFontSheets } from '@/lib/brand-fonts';
import { brandWebsite, type BrandPalette, type TenantBranding } from '@/lib/branding';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Alert } from '@/components/ui/alert';
import { cn } from '@/lib/utils';
import { pushBrandingPreview } from './BrandStyleInjector';
import { useAppStore } from '@/lib/store';
import { useTenantBranding, useInvalidateTenantBranding, useApplyBrandToTemplates } from '@/hooks/use-api';
import { toast } from 'sonner';
import { savedBrandToDraft, scanCacheKey as scanCacheKeyFor } from './brand-draft';
import { BrandingLivePreview } from './BrandingLivePreview';
import { useLogoTone } from './useLogoTone';
// Option labels + hints come from the `brandingWizard.logoBackground.*`
// catalog keys (en/es/zh), not logo-backdrop's English LABELS/HINTS maps.
import {
  LOGO_BACKGROUNDS,
  logoBackdrop,
  suggestBackgroundForTone,
  isLogoBackground,
  type LogoBackground,
} from './logo-backdrop';
// 2026-05-25 — Operator chose to remove both AI sparkle icons +
// the Wand2 magic icons here. The /settings/branding page header
// has the Paintbrush; the wizard inside doesn't need to repeat
// any icon vocabulary.
// 2026-05-26 — Wand2 re-added: operator asked to relocate the
// "Apply brand to all templates" action OUT of the bottom card
// and INTO the wizard as a compact inline row above the Re-scan /
// Adopt toolbar. Wand2 = "magic auto-paint" (non-AI automation),
// matches the icon used previously in BrandingSettingsCard.
import { Search, Palette, Check, Loader2, ExternalLink, AlertTriangle, RefreshCw, Monitor, Eye, Wand2, Upload, Link2, X } from 'lucide-react';

// Scraped SVGs come from arbitrary third-party URLs — treat every one
// as hostile until proven otherwise. Server also sanitizes on adopt,
// but we must not render dirty markup even in the preview step.
const SVG_SANITIZE_OPTS = {
  USE_PROFILES: { svg: true, svgFilters: true },
  FORBID_TAGS: ['script', 'style', 'foreignObject'],
} as const;
function sanitizeSvg(raw: string): string {
  return DOMPurify.sanitize(raw, SVG_SANITIZE_OPTS as any) as unknown as string;
}

export interface BrandingWizardProps {
  /** If 'demo', we hit /branding/demo/scrape and disable the Adopt button. */
  mode: 'demo' | 'authed';
  /**
   * The saved brand, when the caller already holds it. Left out, a signed-in
   * editor reads it itself and draws nothing to edit until it knows.
   */
  initial?: Partial<BrandingPreview> | null;
  /** After a successful adopt. */
  onAdopted?: (b: any) => void;
  /**
   * Tenant vertical — drives which industry-appropriate sample URLs we
   * show under the input. Falls back to K12 (the default vertical) so
   * old call sites + demo mode still get useful examples. The verticals
   * align with packages/api-types/src/verticals.ts.
   */
  vertical?: string | null;
}

// ── Types (mirror of server BrandingPreview) ──────────────────────

export type BrandingPreview = {
  sourceUrl: string;
  finalUrl: string;
  displayName: string | null;
  tagline: string | null;
  logos: Array<{
    url: string;
    kind: string;
    score: number;
    isSvg?: boolean;
    svgInline?: string;
    width?: number;
    height?: number;
    /** The mark's own dominant colors (server-extracted). Drives the palette. */
    brandColors?: string[];
    /** Server's best-guess backdrop for THIS mark. */
    logoBackground?: LogoBackground;
    /** Why this candidate was demoted (third-party host / photo signals). */
    filterReasons?: string[];
  }>;
  favicon: string | null;
  ogImage: string | null;
  colors: Array<{ hex: string; score: number; isCustomProp?: boolean; sampleSelector?: string }>;
  palette: any;
  fonts: {
    heading: { family: string; googleFont: string | null; score: number } | null;
    body: { family: string; googleFont: string | null; score: number } | null;
    all: Array<{ family: string; googleFont: string | null; score: number }>;
  };
  fontsCssUrl: string | null;
  heroImages: Array<{ url: string }>;
  confidence: { logo: number; palette: number; fonts: number; displayName: number; overall: number };
  /** Backdrop the server picked for the top logo candidate. */
  logoBackground?: LogoBackground;
  /** Where primary/accent came from: the mark, the page, or both. */
  paletteSource?: 'logo' | 'logo+page' | 'page';
  warnings: string[];
  rawSnapshot?: unknown;
  scrapedAt: string;
  durationMs: number;
};

/**
 * Industry-specific sample URLs. Hand-curated for sites known to allow
 * static scraping (favoring `.edu`, `.org`, and brands without aggressive
 * Cloudflare/Akamai bot protection — the ones that DO block us return
 * the friendly BRANDING_BLOCKED error from branding-scraper.service.ts
 * with actionable copy, so even a sample fail is graceful).
 *
 * 2026-05-25 — operator: "im giving lausd as a sample url but that wont
 * even work so thats not great, also your only giving schools, give
 * samples based on what industry is selected." LAUSD (Cloudflare) +
 * NYC DOE (also Cloudflare) removed; per-vertical lists added below.
 *
 * Verified scrape OK on 2026-05-25 against the live demo endpoint:
 *   • lcsnc.org (K12, 48% confidence, 4 colors)
 *   • harvard.edu (K12, 82% confidence, 8 colors)
 *   • stanford.edu (K12, 86% confidence, 8 colors)
 * Other entries are best-effort picks based on the scraper's known-
 * friendly patterns; if one is blocked the operator sees the
 * "Cloudflare bot protection" message and can pick another or paste
 * their own. When adding NEW samples to this map, run the URL through
 * `POST /branding/demo/scrape` first — silent-fail URLs make the
 * feature feel broken at first impression.
 */
type SampleUrl = { label: string; url: string };
const EXAMPLES_BY_VERTICAL: Record<string, SampleUrl[]> = {
  K12: [
    { label: 'Lincoln County (NC)', url: 'https://www.lcsnc.org/' },
    { label: 'Harvard', url: 'https://www.harvard.edu/' },
    { label: 'Stanford', url: 'https://www.stanford.edu/' },
  ],
  GYM: [
    { label: 'Equinox', url: 'https://www.equinox.com/' },
    { label: 'Crunch Fitness', url: 'https://www.crunch.com/' },
    { label: 'CorePower Yoga', url: 'https://www.corepoweryoga.com/' },
  ],
  RETAIL: [
    { label: 'Patagonia', url: 'https://www.patagonia.com/' },
    { label: 'REI', url: 'https://www.rei.com/' },
    { label: 'Warby Parker', url: 'https://www.warbyparker.com/' },
  ],
  CORPORATE: [
    { label: 'IBM', url: 'https://www.ibm.com/' },
    { label: 'Salesforce', url: 'https://www.salesforce.com/' },
    { label: 'HubSpot', url: 'https://www.hubspot.com/' },
  ],
  QSR: [
    { label: 'Chipotle', url: 'https://www.chipotle.com/' },
    { label: 'Five Guys', url: 'https://www.fiveguys.com/' },
    { label: 'Shake Shack', url: 'https://www.shakeshack.com/' },
  ],
  FASHION: [
    { label: 'Madewell', url: 'https://www.madewell.com/' },
    { label: 'Everlane', url: 'https://www.everlane.com/' },
    { label: 'Bonobos', url: 'https://bonobos.com/' },
  ],
  BAR: [
    { label: 'Sam Adams', url: 'https://www.samueladams.com/' },
    { label: 'Stone Brewing', url: 'https://www.stonebrewing.com/' },
    { label: 'Dogfish Head', url: 'https://www.dogfish.com/' },
  ],
  HEALTHCARE: [
    // 2026-05-25 spot-check: mayoclinic.org returns BRANDING_BLOCKED
    // (Cloudflare bot protection). Swapped for Johns Hopkins (academic
    // medical center, lighter WAF) + One Medical (consumer health,
    // open marketing site). Cleveland Clinic / Kaiser kept; if either
    // turns out to also be blocked the operator gets the friendly
    // "bot protection" message and can try the next one.
    { label: 'Johns Hopkins', url: 'https://www.hopkinsmedicine.org/' },
    { label: 'Cleveland Clinic', url: 'https://my.clevelandclinic.org/' },
    { label: 'One Medical', url: 'https://www.onemedical.com/' },
  ],
  HOSPITALITY: [
    // 2026-05-25 spot-check: marriott.com returns BRANDING_BLOCKED
    // (Akamai bot protection). Swapped for Wyndham (lighter WAF) +
    // Kimpton (mid-scale, brand subdomain). Hyatt kept; if blocked,
    // the friendly fallback covers it.
    { label: 'Hyatt', url: 'https://www.hyatt.com/' },
    { label: 'Wyndham', url: 'https://www.wyndhamhotels.com/' },
    { label: 'Kimpton Hotels', url: 'https://www.kimptonhotels.com/' },
  ],
  RESTAURANT: [
    { label: 'Olive Garden', url: 'https://www.olivegarden.com/' },
    { label: 'Texas Roadhouse', url: 'https://www.texasroadhouse.com/' },
    { label: 'Cracker Barrel', url: 'https://www.crackerbarrel.com/' },
  ],
  SPORTS: [
    { label: 'MLB', url: 'https://www.mlb.com/' },
    { label: 'NBA', url: 'https://www.nba.com/' },
    { label: 'NCAA', url: 'https://www.ncaa.com/' },
  ],
  WORSHIP: [
    { label: 'Life.Church', url: 'https://www.life.church/' },
    { label: 'Saddleback', url: 'https://saddleback.com/' },
    { label: "The Potter's House", url: 'https://thepottershouse.org/' },
  ],
};

function examplesForVertical(vertical?: string | null): SampleUrl[] {
  const key = (vertical || 'K12').toUpperCase();
  // An industry with no samples of its own gets none, never school ones.
  return EXAMPLES_BY_VERTICAL[key] ?? [];
}

// Vertical-aware placeholder for the URL input. K12 keeps "yourschool.org";
// every other vertical gets industry-appropriate copy so the operator's
// first impression isn't a school product. Unknown → vertical-neutral.
const PLACEHOLDER_BY_VERTICAL: Record<string, string> = {
  K12: 'https://www.yourschool.org',
  GYM: 'https://www.yourgym.com',
  RETAIL: 'https://www.yourstore.com',
  FASHION: 'https://www.yourboutique.com',
  CORPORATE: 'https://www.yourcompany.com',
  QSR: 'https://www.yourrestaurant.com',
  RESTAURANT: 'https://www.yourrestaurant.com',
  BAR: 'https://www.yourbar.com',
  HEALTHCARE: 'https://www.yourpractice.com',
  HOSPITALITY: 'https://www.yourhotel.com',
  SPORTS: 'https://www.yourteam.com',
  WORSHIP: 'https://www.yourchurch.org',
};
/**
 * What a name or tagline field holds after a scan: the scanned value replaces
 * whatever was there (a rebrand starts over), unless the operator typed in
 * that field since opening the editor, or the scan found nothing.
 */
export function scannedIdentityValue(
  current: string,
  scanned: string | null | undefined,
  typedSinceOpen: boolean,
): string {
  if (typedSinceOpen) return current;
  const next = typeof scanned === 'string' ? scanned.trim() : '';
  return next || current;
}
/**
 * What the adopt payload (and the live preview) carry for the name or
 * tagline: the field as the operator left it, trimmed. An EMPTY field is a
 * choice — "no tagline on my screens" (owner, 2026-12-11: "it doesn't allow
 * me to not have one") — so it is sent as '' and never refilled from the
 * scan. The scan already proposed its value into the field
 * (scannedIdentityValue); clearing the box afterwards is the operator's
 * answer.
 */
export function adoptedIdentityValue(field: string | null | undefined): string {
  return typeof field === 'string' ? field.trim() : '';
}
/**
 * The editor's starting point before there is anything to show: no scan and no
 * saved brand. It gives a new customer the logo upload and the color pickers at
 * once; it has no website, so nothing is claimed about one (see brandWebsite).
 */
const BLANK_BRAND: BrandingPreview = {
  sourceUrl: '',
  finalUrl: '',
  displayName: null,
  tagline: null,
  logos: [],
  favicon: null,
  ogImage: null,
  colors: [],
  palette: null,
  fonts: { heading: null, body: null, all: [] },
  fontsCssUrl: null,
  heroImages: [],
  confidence: { logo: 0, palette: 0, fonts: 0, displayName: 0, overall: 0 },
  warnings: [],
  scrapedAt: '',
  durationMs: 0,
};

function placeholderForVertical(vertical?: string | null): string {
  const key = (vertical || 'K12').toUpperCase();
  return PLACEHOLDER_BY_VERTICAL[key] || 'https://www.yourwebsite.com';
}

const HEX_COLOR = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function BrandingWizard(props: BrandingWizardProps) {
  if (props.mode === 'demo' || props.initial !== undefined) return <BrandingEditor {...props} />;
  return <SavedBrandEditor {...props} />;
}

/**
 * Every editor starts from the organization's saved brand. One that starts
 * blank would save its defaults over a name, tagline and colors that exist.
 */
function SavedBrandEditor(props: BrandingWizardProps) {
  const t = useTranslations('brandingWizard');
  const { data, isError, refetch } = useTenantBranding();
  const saved = useMemo(() => (data ? savedBrandToDraft(data) : data), [data]);
  if (saved === undefined) {
    return (
      <Card className="mx-auto max-w-[560px] p-5 space-y-3">
        {isError ? (
          <>
            <Alert variant="destructive" className="text-sm">
              <AlertTriangle className="h-4 w-4" />
              {t('errors.loadFailed')}
            </Alert>
            <Button variant="outline" onClick={() => void refetch()}>{t('actions.tryAgain')}</Button>
          </>
        ) : (
          <p role="status" className="flex items-center gap-2 text-sm text-slate-600">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            {t('loadingBrand')}
          </p>
        )}
      </Card>
    );
  }
  return <BrandingEditor {...props} initial={saved} />;
}

function BrandingEditor({ mode, initial, onAdopted, vertical }: BrandingWizardProps) {
  const t = useTranslations('brandingWizard');
  const router = useRouter();
  const examples = useMemo(() => examplesForVertical(vertical), [vertical]);
  // Vertical-aware placeholder so the URL input doesn't read "yourschool.org"
  // to a gym / restaurant / retail / sports operator. Falls back to a
  // vertical-neutral hint for K12 / unknown verticals.
  const urlPlaceholder = useMemo(() => placeholderForVertical(vertical), [vertical]);
  // 2026-05-25 — operator: "i can only select the primary color from
  // [the swatches] and not the secondary, that can only be selected
  // from the picker and not from the main colors we find and present."
  // Added a toggle above the swatch grid that decides which slot the
  // NEXT swatch click writes to. Default = Primary (matches old
  // behavior). Toggle to Accent → next click fills accent. The two
  // picker rows above keep working unchanged.
  const [swatchTarget, setSwatchTarget] = useState<'primary' | 'accent'>('primary');
  // BrandStyleInjector reads the LS cache per-tenant as
  // `edu-cms-branding-cache-v1:<tenantId>` (see commit 14a91fa which
  // fixed a cross-tenant theme bleed). We must write to the same key on
  // adopt or the next route render reads nothing and paints defaults
  // (the "every deploy wipes my custom logo" bug). Fall back to the
  // legacy single key in demo mode where there is no user.
  const user = useAppStore((s) => s.user);
  // Refresh the shared `/branding/me` cache after a successful Adopt
  // so the Sidebar header, dashboard hero, BrandingSettingsCard, and
  // BrandStyleInjector repaint with the new row in lockstep — no
  // staleTime wait, no per-component fetch.
  const invalidateBranding = useInvalidateTenantBranding();
  // 2026-05-26 — scan-cache: persist the FULL BrandingPreview shape
  // (logos[], colors[], fonts.all[]) per tenant in localStorage so the
  // "Logos found" grid + "Colors discovered" swatches stay visible
  // after Adopt, after page reload, until the operator re-scrapes a
  // new URL OR resets the brand. Operator: "i adopt it and those go
  // away, dont have them go away, keep this visible always until i
  // rescan a new site or i revert the branding."
  //
  // `initial` carries the TenantBranding shape (logoUrl, palette,
  // fonts) but NOT the rich BrandingPreview (logos array, color
  // candidates). Before this cache, those rich fields lived only in
  // React state for the lifetime of the wizard mount — gone the
  // moment you closed the page.
  const scanCacheKey = scanCacheKeyFor(user?.tenantId);
  // A scan that answers after the editor closed (say, the brand was removed)
  // must not put itself back into this browser.
  const openRef = useRef(true);
  useEffect(() => {
    openRef.current = true;
    return () => { openRef.current = false; };
  }, []);
  // Read cached scan ONCE on mount; subsequent renders use React state.
  const hydratedScan = useMemo<BrandingPreview | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const raw = localStorage.getItem(scanCacheKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      // Sanity-check the shape so a corrupted cache doesn't crash render.
      if (!parsed || typeof parsed !== 'object') return null;
      if (!Array.isArray(parsed.logos) && !Array.isArray(parsed.colors)) return null;
      return parsed as BrandingPreview;
    } catch {
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // run-once on mount

  // A brand saved by hand carries a marker, not a web address: it never goes
  // into the address box.
  const [url, setUrl] = useState<string>(brandWebsite(initial?.sourceUrl) || brandWebsite(hydratedScan?.sourceUrl));
  const [scraping, setScraping] = useState(false);
  const [adopting, setAdopting] = useState(false);
  // Prefer initial (just-adopted brand from /branding/me) for palette/logo,
  // BUT merge in the cached scan results so logos[] + colors[] survive.
  const [preview, setPreview] = useState<BrandingPreview | null>(() => {
    const base = (initial as any) || null;
    if (!base && !hydratedScan) return null;
    if (!base) return hydratedScan;
    if (!hydratedScan) return base;
    return {
      ...hydratedScan,
      ...base,
      // initial wins for ALREADY-ADOPTED fields (palette, displayName)
      // hydratedScan wins for RICH-SCAN fields (logos, colors candidates,
      // fonts.all). This way the wizard shows the adopted brand on the
      // left + the picker grids on the right.
      logos: (base.logos && base.logos.length) ? base.logos : hydratedScan.logos || [],
      colors: (base.colors && base.colors.length) ? base.colors : hydratedScan.colors || [],
      fonts: base.fonts || hydratedScan.fonts || { heading: null, body: null, all: [] },
    };
  });
  const [error, setError] = useState<string | null>(null);
  // The adopt succeeded but the logo is NOT what the operator picked — the
  // server could not fetch it and kept the old one. Greg hit this four times
  // on nba.com/kings and saw nothing at all, because a preserved logo throws
  // no error. Separate from `error`: nothing failed, one thing did not change.
  const [logoNotice, setLogoNotice] = useState<string | null>(null);
  // A saved brand with no logo has none picked: a mark remembered from a scan
  // is offered, not shown as chosen, and is saved only when somebody picks it.
  const [selectedLogoIdx, setSelectedLogoIdx] = useState(() => (initial && !initial.logos?.length ? -1 : 0));
  // Manual logo escape hatch — for sites that block our scraper (e.g.
  // Cloudflare-protected dominos.com). `uploadedLogo` is a data URL from a
  // file picker (wins); `manualLogoUrl` is a pasted direct image URL.
  const [uploadedLogo, setUploadedLogo] = useState<string | null>(null);
  const [manualLogoUrl, setManualLogoUrl] = useState('');
  const [displayName, setDisplayName] = useState(initial?.displayName || '');
  const [tagline, setTagline] = useState(initial?.tagline || '');
  // Did the operator type in the name / tagline since this editor opened?
  // The fields start with the CURRENT brand, so "not empty" does not mean
  // "chosen": a scan of a new site must replace the old brand's name and
  // tagline (owner, 2026-12-11: "it should rebrand everything, like I'm
  // setting it up brand new"), and must still not clobber what was just typed.
  const nameTypedRef = useRef(false);
  const taglineTypedRef = useRef(false);
  const [primary, setPrimary] = useState<string>((initial as any)?.palette?.primary || '#4f46e5');
  const [accent, setAccent] = useState<string>((initial as any)?.palette?.accent || '#ec4899');
  // The full palette, and which pair of colors it was worked out from.
  const [derived, setDerived] = useState<{ key: string; palette: BrandPalette } | null>(() => {
    const p = initial?.palette as BrandPalette | undefined;
    return p ? { key: `${p.primary}|${p.accent}`, palette: p } : null;
  });
  const derivedPalette = derived?.palette ?? null;
  // Did the operator pick a color by hand in this editor?
  const [colorPicked, setColorPicked] = useState(false);
  // What the person picked by hand here. It outlives a scan that answers later.
  const handRef = useRef({ primary: false, accent: false, logoBg: false });
  // What a save has to carry: what differs from the saved brand by their doing.
  const changedRef = useRef({ primary: false, accent: false, logoBg: false, logo: false });
  // Was anything scanned in this editor? Then the draft is a whole new brand.
  const scannedRef = useRef(false);
  const choosePrimary = useCallback((hex: string) => {
    handRef.current.primary = true;
    changedRef.current.primary = true;
    setColorPicked(true);
    setPrimary(hex);
  }, []);
  const chooseAccent = useCallback((hex: string) => {
    handRef.current.accent = true;
    changedRef.current.accent = true;
    setColorPicked(true);
    setAccent(hex);
  }, []);
  // ── THIRD PICKER: logo background (2026-08-25) ────────────────────
  // "we should have a logo background picker but do our best to get it
  // right … just add another picker like we already have just have 3 now."
  // `logoBackground` follows the SELECTED logo's server-computed default
  // until the operator overrides it — after that `logoBgTouched` pins their
  // choice so re-picking a logo can't silently undo it.
  const [logoBackground, setLogoBackground] = useState<LogoBackground | null>(() => {
    const stored = (initial as any)?.palette?.logoBackground;
    return isLogoBackground(stored) ? stored : null;
  });
  const [logoBgTouched, setLogoBgTouched] = useState<boolean>(() =>
    isLogoBackground((initial as any)?.palette?.logoBackground),
  );

  // 2026-05-26 — Apply-to-templates (Wand2) state. Lives inside the
  // wizard now (was in BrandingSettingsCard's bottom card) so the
  // re-paint-templates action sits immediately above Re-scan / Adopt
  // where the operator's eye already is. Only rendered when `initial`
  // is set (= a brand has already been adopted — applying to templates
  // before adoption would race the Adopt POST).
  const applyBrand = useApplyBrandToTemplates();
  const [applyMode, setApplyMode] = useState<'fill-blanks' | 'override'>('fill-blanks');
  const [applyDoneMsg, setApplyDoneMsg] = useState<string | null>(null);
  const [applyErr, setApplyErr] = useState<string | null>(null);
  // 2026-05-26 — operator wants to see WHICH templates got branded,
  // not just a count. Server now returns the list; we stash it here
  // to render below the success toast.
  const [appliedTemplates, setAppliedTemplates] = useState<Array<{ id: string; name: string }>>([]);
  const isEditingAdopted = mode === 'authed' && !!initial;

  // ── Scrape handler ──────────────────────────────────────────────
  const runScrape = useCallback(async (targetUrl?: string) => {
    const u = (targetUrl ?? url).trim();
    if (!u) { setError(t('errors.pasteUrlFirst')); return; }
    // Auto-prepend https:// if missing
    const finalUrl = /^https?:\/\//i.test(u) ? u : `https://${u}`;
    setError(null);
    setScraping(true);
    try {
      // API_URL already includes /api/v1, so just append the route segment
      const path = mode === 'demo' ? '/branding/demo/scrape' : '/branding/scrape';
      const body = JSON.stringify({ url: finalUrl });
      // demo endpoint is unauth'd; skip apiFetch's auth header to avoid 401 loop
      const res = mode === 'demo'
        ? await fetch(`${API_URL}${path}`, { method: 'POST', body, headers: { 'Content-Type': 'application/json' } })
        : { ok: true, json: () => apiFetch<BrandingPreview>(path, { method: 'POST', body }) };
      const data = mode === 'demo'
        ? (res as Response).ok ? await (res as Response).json() : await (async () => { throw new Error((await (res as Response).text()) || t('errors.scanFailed')); })()
        : await (res as any).json();
      setPreview(data);
      // A scan replaces the name and tagline with the scanned site's, so a
      // rebrand rebrands everything. What the operator TYPED since opening
      // the editor is kept (a beta operator typed "Acme Stores", then scanned
      // starbucks.com for colours, and lost the name — 2026-06-26). A scan
      // that found no name or tagline leaves the field as it is.
      setDisplayName((cur) => scannedIdentityValue(cur, data.displayName, nameTypedRef.current));
      setTagline((cur) => scannedIdentityValue(cur, data.tagline, taglineTypedRef.current));
      setSelectedLogoIdx(0);
      scannedRef.current = true;
      // One rule for every field: what was picked by hand stays.
      const p = data.palette?.primary || data.colors?.[0]?.hex || '#4f46e5';
      const a = data.palette?.accent || data.colors?.[1]?.hex;
      if (!handRef.current.primary) setPrimary(p);
      if (a && !handRef.current.accent) setAccent(a);
      setDerived(data.palette ? { key: `${data.palette.primary}|${data.palette.accent}`, palette: data.palette } : null);
      // A fresh scrape re-arms the auto backdrop — the server already
      // derived the palette FROM the winning mark, so its suggestion is
      // the best first-try answer. (An operator tweak later re-pins it.)
      setLogoBgTouched(handRef.current.logoBg);
      if (!handRef.current.logoBg) {
        setLogoBackground(
          isLogoBackground(data.logoBackground)
            ? data.logoBackground
            : isLogoBackground(data.logos?.[0]?.logoBackground)
              ? data.logos[0].logoBackground!
              : null,
        );
      }
      // Persist the rich scan to localStorage so the "Logos found" +
      // "Colors discovered" grids survive page reloads and post-Adopt
      // re-renders. Operator can come back later to swap logo or pick
      // a different accent without re-scraping.
      try {
        if (openRef.current && mode === 'authed') {
          localStorage.setItem(scanCacheKey, JSON.stringify(data));
        }
      } catch {
        // QuotaExceededError, etc. — non-fatal, just lose the cache.
      }
    } catch (e: any) {
      // The draft on screen (an earlier scan, or the saved brand) stays.
      setError(t('errors.scanFailedFor', { address: finalUrl, reason: e?.message || t('errors.scanFailed') }));
    } finally {
      setScraping(false);
    }
  }, [url, mode, scanCacheKey, t]);

  const derive = useCallback(async (p: string, a: string): Promise<BrandPalette> => {
    if (mode === 'demo') {
      // Demo mode runs math client-side so we don't need auth
      const { derivePaletteClient } = await import('./palette-client');
      return derivePaletteClient(p, a) as unknown as BrandPalette;
    }
    return apiFetch<BrandPalette>('/branding/derive-palette', {
      method: 'POST',
      body: JSON.stringify({ primaryHex: p, accentHex: a }),
    });
  }, [mode]);

  // ── Debounced palette recompute when user tweaks primary/accent ──
  // An answer for colors that are no longer on screen is ignored.
  const derivedKey = derived?.key;
  useEffect(() => {
    if (!preview && !colorPicked) return;
    const key = `${primary}|${accent}`;
    if (derivedKey === key) return;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const palette = await derive(primary, accent);
        if (current) setDerived({ key, palette });
      } catch {
        if (current) setError(t('errors.paletteFailed'));
      }
    }, 120);
    return () => { current = false; clearTimeout(timer); };
  }, [primary, accent, preview, colorPicked, derivedKey, derive, t]);

  // ── Picking a logo RE-DERIVES the palette from that mark ─────────
  //
  // Operator (2026-08-25): "why do you use colors that dont look good with
  // the logo". The server ships each candidate's own dominant colors
  // (`brandColors`) and its best backdrop, computed with the exact same
  // rules the server used for the initial palette — so switching logos in
  // the wizard produces the palette the server WOULD have produced for
  // that mark. No client-side color math, therefore no way for the live
  // preview to disagree with what gets saved.
  //
  // Falls back to the page colors when a mark is monochrome or couldn't be
  // decoded, which is exactly the pre-2026-08-25 behavior.
  const chooseLogo = useCallback((i: number) => {
    setUploadedLogo(null);
    setManualLogoUrl('');
    setSelectedLogoIdx(i);
    const cand = preview?.logos?.[i];
    if (!cand) return;
    changedRef.current.logo = true;
    const marks = (cand.brandColors || []).filter((h) => /^#[0-9a-fA-F]{6}$/.test(h));
    if (marks.length >= 1) {
      handRef.current.primary = false;
      changedRef.current.primary = true;
      setPrimary(marks[0]);
      // Second mark hue if the logo has one; else the first page color that
      // isn't the new primary. Mirrors paletteFromLogoColors on the server.
      const pageAlt = (preview?.colors || [])
        .map((c) => c.hex)
        .find((h) => h.toLowerCase() !== marks[0].toLowerCase());
      const nextAccent = marks[1] || pageAlt;
      if (nextAccent) {
        handRef.current.accent = false;
        changedRef.current.accent = true;
        setAccent(nextAccent);
      }
    }
    if (!logoBgTouched && isLogoBackground(cand.logoBackground)) {
      changedRef.current.logoBg = true;
      setLogoBackground(cand.logoBackground);
    }
  }, [preview, logoBgTouched]);

  // ── Manual logo (upload) — escape hatch when the scraper is blocked
  // (Cloudflare) or returns no usable logo. dominos.com, 2026-05-31. ──
  const handleLogoFile = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-picking the same file
    if (!file) return;
    if (!/^image\//.test(file.type)) { setError(t('errors.notAnImage')); return; }
    if (file.size > 2 * 1024 * 1024) { setError(t('errors.logoTooLarge')); return; }
    const reader = new FileReader();
    reader.onload = () => {
      setError(null);
      setManualLogoUrl('');
      setUploadedLogo(typeof reader.result === 'string' ? reader.result : null);
    };
    reader.onerror = () => setError(t('errors.readFailed'));
    reader.readAsDataURL(file);
  }, [t]);

  // What the editor below works on. With nothing scanned or saved yet, a
  // signed-in operator still gets the upload field and the color pickers.
  const draft: BrandingPreview | null = preview ?? (mode === 'authed' ? BLANK_BRAND : null);
  // The website this brand was read from; '' for a brand made by hand.
  const website = brandWebsite(draft?.sourceUrl);
  const hasHandChoice =
    colorPicked || !!uploadedLogo || !!manualLogoUrl.trim() || !!displayName.trim() || !!tagline.trim();

  // ── Adopt ──────────────────────────────────────────────────────
  const adopt = useCallback(async () => {
    if (mode !== 'authed') return;
    const saved = initial ?? null;
    const changed = changedRef.current;
    const manualUrl = manualLogoUrl.trim();
    const newFile = uploadedLogo || manualUrl;
    // A scan, a logo picked from a scan, or a scan nobody has saved yet: the
    // whole draft is the brand. Otherwise only what was changed is sent.
    const whole = !!preview && (scannedRef.current || !saved || (changed.logo && !newFile));
    const nameChanged = !saved || nameTypedRef.current;
    const taglineChanged = !saved || taglineTypedRef.current;
    if (!whole && saved && !nameTypedRef.current && !taglineTypedRef.current && !newFile
      && !changed.primary && !changed.accent && !changed.logoBg) {
      onAdopted?.(saved);
      return;
    }
    // What the person did not touch is taken from the saved brand as it is now.
    const stored = saved?.palette as BrandPalette | undefined;
    const nextPrimary: string = whole || changed.primary || !stored?.primary ? primary : stored.primary;
    const nextAccent: string = whole || changed.accent || !stored?.accent ? accent : stored.accent;
    const nextLogoBg = whole || changed.logoBg || !isLogoBackground(stored?.logoBackground)
      ? logoBackground
      : stored.logoBackground;
    if (!HEX_COLOR.test(nextPrimary) || !HEX_COLOR.test(nextAccent)) {
      setError(t('errors.badColor'));
      toast.error(t('errors.badColor'));
      return;
    }
    setAdopting(true);
    setError(null);
    setLogoNotice(null);
    try {
      type Saved = { branding: TenantBranding; logoWarning?: string };
      let res: Saved;
      if (!whole) {
        // The hand-made endpoint leaves a name, tagline or logo that is not
        // sent as it is. Colors it always rewrites, so they are always sent.
        res = await apiFetch<Saved>('/branding/me/manual', {
          method: 'POST',
          body: JSON.stringify({
            displayName: nameChanged ? adoptedIdentityValue(displayName) : undefined,
            tagline: taglineChanged ? adoptedIdentityValue(tagline) : undefined,
            primaryHex: nextPrimary,
            accentHex: nextAccent,
            logoBackground: nextLogoBg ?? undefined,
            logoDataUrl: uploadedLogo ?? undefined,
            logoUrl: uploadedLogo ? undefined : manualUrl || undefined,
          }),
        });
      } else {
        // Save the colors on screen: work them out now if the preview's are
        // for an earlier pick, or are still on their way.
        let palette = derived?.key === `${nextPrimary}|${nextAccent}` ? derived.palette : null;
        if (!palette) {
          try {
            palette = await derive(nextPrimary, nextAccent);
          } catch {
            throw new Error(t('errors.paletteFailed'));
          }
        }
        const chosen = preview!.logos[selectedLogoIdx];
        const payload: Record<string, unknown> = {
          ...preview,
          displayName: adoptedIdentityValue(displayName),
          tagline: adoptedIdentityValue(tagline),
          // The backdrop rides INSIDE the palette Json — a new key on an
          // existing column, so there is no schema migration. The server
          // re-validates it against the enum before persisting.
          palette: { ...(palette || {}), ...(nextLogoBg ? { logoBackground: nextLogoBg } : {}) },
          logoBackground: nextLogoBg ?? undefined,
          // A hand-made brand has no scan to be sure about.
          ...(brandWebsite(preview!.sourceUrl) ? {} : { confidence: undefined }),
        };
        // Logo precedence: uploaded file → pasted URL → scraped candidate.
        if (uploadedLogo) {
          payload.logoDataUrl = uploadedLogo;
        } else if (manualUrl) {
          payload.logoOverride = { url: manualUrl };
        } else if (chosen) {
          payload.logoOverride = { url: chosen.url, svgInline: chosen.svgInline };
        }
        res = await apiFetch<Saved>('/branding/adopt', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      // Belt-and-suspenders: dispatch the live-update event AND seed the
      // LS cache BrandStyleInjector reads on mount. Previously, if the
      // user navigated before the event fired (e.g. onAdopted redirect),
      // the next render repainted from empty cache and fell back to
      // defaults until the next /branding/me poll. Writing the cache
      // here guarantees the next route renders with the new theme.
      //
      // KEY: scope by tenantId (matches BrandStyleInjector + Sidebar).
      // The legacy global key is ALSO written as a demo-mode fallback
      // and for tabs whose user hydration races the adopt call.
      try {
        const json = JSON.stringify(res.branding);
        const tenantId = user?.tenantId;
        if (tenantId) localStorage.setItem(`edu-cms-branding-cache-v1:${tenantId}`, json);
        else localStorage.setItem('edu-cms-branding-cache-v1', json);
      } catch {}
      if (res?.logoWarning) setLogoNotice(String(res.logoWarning));
      pushBrandingPreview(res.branding);
      // Tell the shared `/branding/me` cache to refetch so every
      // subscriber (Sidebar, dashboard hero, settings card, brand
      // style injector) gets the post-adopt row from the server — not
      // a 60-second-stale view of the pre-adopt state.
      invalidateBranding();
      onAdopted?.(res.branding);
    } catch (e: any) {
      const message = e?.message || t('errors.adoptFailed');
      setError(message);
      // The message box is at the top; the button that was pressed is not.
      toast.error(message);
    } finally {
      setAdopting(false);
    }
  }, [preview, mode, initial, derived, derive, selectedLogoIdx, displayName, tagline, primary, accent, uploadedLogo, manualLogoUrl, logoBackground, onAdopted, invalidateBranding, user?.tenantId, t]);

  // 2026-05-26 — Apply-to-templates: repaint every template the tenant
  // owns with the current palette + fonts. Fill-blanks (default) only
  // touches zones still on stock generic defaults; override force-paints
  // every zone. Same backend mutation BrandingSettingsCard used to call.
  const onApplyToTemplates = useCallback(async () => {
    setApplyDoneMsg(null);
    setApplyErr(null);
    setAppliedTemplates([]);
    try {
      const res: any = await applyBrand.mutateAsync({ mode: applyMode });
      setApplyDoneMsg(t('apply.done', { count: Number(res?.count) || 0, zones: Number(res?.zonesPatched) || 0 }));
      setAppliedTemplates(Array.isArray(res.templates) ? res.templates : []);
    } catch (e: any) {
      setApplyErr(e?.message || t('apply.failed'));
    }
  }, [applyBrand, applyMode, t]);

  // Load the scanned site's fonts into this page too for the live preview.
  // They leave with the scan that brought them (lib/brand-fonts).
  const previewFontsUrl = preview?.fontsCssUrl ?? null;
  useEffect(() => {
    setBrandFontSheets('wizard', [previewFontsUrl]);
  }, [previewFontsUrl]);
  useEffect(() => () => setBrandFontSheets('wizard', []), []);

  const previewBranding = useMemo(() => {
    // By hand, the preview follows as soon as there is something to show.
    const byHand = !preview && mode === 'authed' && (colorPicked || !!uploadedLogo || !!manualLogoUrl.trim() || !!displayName.trim() || !!tagline.trim());
    if (preview ? !derivedPalette : !byHand) return null;
    const chosen = preview?.logos[selectedLogoIdx];
    const manualUrl = manualLogoUrl.trim();
    return {
      displayName: adoptedIdentityValue(displayName),
      tagline: preview ? adoptedIdentityValue(tagline) : adoptedIdentityValue(tagline) || null,
      palette: { ...(derivedPalette || {}), ...(logoBackground ? { logoBackground } : {}) },
      logoBackground: logoBackground ?? undefined,
      // The preview must show the logo the operator will ACTUALLY get —
      // uploaded file and pasted URL both outrank the scraped candidate on
      // the adopt path, so they have to outrank it here too. Before this
      // the preview kept showing the scraped mark after an upload.
      logoUrl: uploadedLogo || manualUrl || chosen?.url,
      logoSvgInline: uploadedLogo || manualUrl ? null : chosen?.svgInline,
      faviconUrl: preview?.favicon,
      fontHeading: preview?.fonts.heading?.googleFont || preview?.fonts.heading?.family,
      fontBody: preview?.fonts.body?.googleFont || preview?.fonts.body?.family,
    };
  }, [preview, mode, colorPicked, derivedPalette, selectedLogoIdx, displayName, tagline, logoBackground, uploadedLogo, manualLogoUrl]);

  return (
    <>
    {/* Two columns only when the SPACE the editor sits in is wide enough, not
        the window: inside Settings a 1325px window leaves about half of that,
        and a second column pushed the preview off the right edge. */}
    <div className="@container">
    <div
      className={cn(
        'mx-auto max-w-[1600px] px-4 pt-8 grid grid-cols-1 @min-[960px]:grid-cols-[minmax(380px,560px)_minmax(0,1fr)] gap-6',
        // Mobile (<lg) gets bottom padding so the fixed Adopt bar
        // (rendered at the end, lg:hidden) never covers the last
        // controls. Desktop keeps the original py-8 bottom spacing.
        preview || (draft && hasHandChoice) ? 'pb-28 lg:pb-8' : 'pb-8',
      )}
    >
      {/* ── LEFT PANE — Controls ─────────────────────────────
          2026-05-29 (mobile-UX P0-7): on <lg the columns stack to one.
          Once a scan/brand exists, the live preview must come FIRST so
          the operator sees the "repaints as you tweak" moment without
          scrolling ~2 screens past every control. We reorder via
          `order-*` only when there's a preview to surface; on the blank
          first-load state the URL input stays on top. Desktop ordering
          (controls left, preview right) is untouched via lg:order-*. */}
      <div className={cn('min-w-0 space-y-4', preview ? 'order-2 @min-[960px]:order-1' : 'order-1')}>
        <Card className="p-5 space-y-4">
          <div className="flex items-center gap-2">
            {/* 2026-05-25 — Wand2 dropped here per operator: "in this
                page we have multiple icon going on that are the same
                thing, no need to two and just keep the paint brush
                one." The page header above already shows Paintbrush
                next to "Branding"; repeating an icon next to "Brand
                your CMS" is just chrome.
                An h2, not an h1: every host page (settings, onboarding,
                the public demo) already renders its own h1. */}
            <h2 className="text-xl font-bold">
              {mode === 'demo' ? t('title.demo') : t('title.authed')}
            </h2>
          </div>
          <p className="text-sm text-slate-600">
            {t('intro')}
          </p>

          <form
            onSubmit={(e) => { e.preventDefault(); runScrape(); }}
            className="flex gap-2"
          >
            <div className="flex-1 relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <Input
                spellCheck={false}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder={urlPlaceholder}
                aria-label={t('urlLabel')}
                className="pl-9"
                disabled={scraping}
                autoFocus
              />
            </div>
            <Button type="submit" disabled={scraping || !url.trim()} className="min-w-[110px]">
              {scraping ? <><Loader2 className="h-4 w-4 animate-spin mr-2" />{t('scanning')}</> : t('scan')}
            </Button>
          </form>

          {!preview && !scraping && examples.length > 0 && (
            <div className="text-xs text-slate-500 space-y-1">
              <div>
                {t('tryExample')}{' '}
                {examples.map((ex) => (
                  <button
                    key={ex.url}
                    type="button"
                    className="underline decoration-dotted text-indigo-600 hover:text-indigo-800 mr-2"
                    onClick={() => { setUrl(ex.url); runScrape(ex.url); }}
                  >
                    {ex.label}
                  </button>
                ))}
              </div>
              {/* a11y wave (2026-08-24) — text-slate-400 on white measured
                  2.63:1 via axe-core; text-slate-500 is ~4.76:1, clearing
                  WCAG AA's 4.5:1 floor for this text size. */}
              <div className="text-[11px] text-slate-500">
                {t('exampleBlocked')}
              </div>
            </div>
          )}

          {error && (
            <Alert variant="destructive" className="text-sm">
              <AlertTriangle className="h-4 w-4" />
              {error}
            </Alert>
          )}

          {/* NOT destructive: the brand WAS adopted — colors, name and fonts all
              saved. One thing did not change, and until 2026-09-16 that was
              silent. Greg picked the Kings mark four times, cdn.nba.com timed
              out inside our SSRF-pinned fetch each time, the server kept the
              previous logo and still answered SUCCESS. */}
          {logoNotice && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs font-semibold text-amber-800"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden />
              <span>{logoNotice}</span>
            </div>
          )}
        </Card>

        {draft && (
          <>
            {mode === 'authed' && !preview && !scraping && (
              <p className="text-sm text-slate-600 px-1">{t('byHand')}</p>
            )}

            {/* Confidence ("How sure we are") + warnings. Only a scan has
                anything to be sure about. */}
            {website && (
            <Card className="p-4 space-y-2">
              <div className="flex items-center justify-between">
                <div className="text-sm font-medium">{t('confidence.title')}</div>
                <Badge variant={draft.confidence.overall >= 0.75 ? 'default' : 'secondary'}>
                  {Math.round(draft.confidence.overall * 100)}%
                </Badge>
              </div>
              <div className="grid grid-cols-4 gap-2 text-xs">
                {(['logo','palette','fonts','displayName'] as const).map(k => (
                  <div key={k} className="space-y-1">
                    <div className="text-slate-500 capitalize">{t(`confidence.${k}`)}</div>
                    <ConfidenceBar value={(draft.confidence as Record<typeof k, number>)[k]} />
                  </div>
                ))}
              </div>
              {draft.warnings.length > 0 && (
                <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1.5 mt-2">
                  {draft.warnings.map((w, i) => <div key={i} className="flex gap-1"><AlertTriangle className="h-3 w-3 shrink-0 mt-0.5" />{w}</div>)}
                </div>
              )}
            </Card>
            )}

            {/* Logos. Each tile renders on a checkerboard backdrop so
                white-on-transparent wordmarks (e.g., MLB/Dodgers script)
                stay readable — the gray squares give the white pixels
                contrast. Universal fix that also handles dark logos +
                colorful logos without per-logo logic. */}
            <Card className="p-4 space-y-3">
              <div className="text-sm font-medium">
                {website || draft.logos.length > 0 ? (
                  <>{t('logos.title')} <span className="text-slate-500">({draft.logos.length})</span></>
                ) : t('logos.titleByHand')}
              </div>
              {draft.logos.length > 0 && (
                <div className="grid grid-cols-3 gap-2">
                  {draft.logos.map((l, i) => (
                    <LogoGalleryTile
                      key={i}
                      logo={l}
                      selected={!uploadedLogo && !manualLogoUrl.trim() && selectedLogoIdx === i}
                      onSelect={() => chooseLogo(i)}
                      index={i}
                    />
                  ))}
                </div>
              )}

              {/* Manual logo escape hatch. Always available — and the ONLY
                  path when a site blocks our scraper (Cloudflare returns a
                  404/challenge for the logo, e.g. dominos.com). Uploaded /
                  pasted logo wins over any scraped candidate. */}
              {(uploadedLogo || manualLogoUrl.trim()) && (
                <div className="flex items-center gap-2 rounded-lg border-2 border-indigo-400 bg-indigo-50/60 p-2">
                  <div className="h-10 w-10 shrink-0 rounded bg-white border border-slate-200 flex items-center justify-center overflow-hidden">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={uploadedLogo || manualLogoUrl.trim()}
                      alt={t('logos.yourLogoAlt')}
                      className="max-h-full max-w-full object-contain"
                    />
                  </div>
                  <div className="text-xs font-semibold text-indigo-700 flex-1 min-w-0">
                    {uploadedLogo ? t('logos.usingUploaded') : t('logos.usingPasted')}
                  </div>
                  <button
                    type="button"
                    onClick={() => { setUploadedLogo(null); setManualLogoUrl(''); }}
                    className="text-slate-400 hover:text-slate-700"
                    aria-label={t('logos.remove')}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors">
                  <Upload className="h-3.5 w-3.5" /> {t('logos.upload')}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/svg+xml,image/webp,image/gif"
                    className="hidden"
                    onChange={handleLogoFile}
                  />
                </label>
                <div className="relative flex-1 min-w-[180px]">
                  <Link2 className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 pointer-events-none" />
                  <Input
                    spellCheck={false}
                    value={manualLogoUrl}
                    onChange={(e) => { setManualLogoUrl(e.target.value); if (e.target.value) setUploadedLogo(null); }}
                    placeholder={t('logos.pastePlaceholder')}
                    className="pl-8 h-9 text-xs"
                  />
                </div>
              </div>
              {website && draft.logos.length === 0 && !uploadedLogo && !manualLogoUrl.trim() && (
                <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1.5">
                  {t('logos.noneFound')}
                </p>
              )}
            </Card>

            {/* Logo background — the THIRD picker (2026-08-25).
                Same idiom as the logo + color pickers above: a row of
                tiles, the active one ringed. Each tile renders the REAL
                chosen mark on that backdrop, so the operator is choosing
                by sight, not by label. Defaults to whatever the server
                computed for this mark ("do our best to get it right"). */}
            {(draft.logos.length > 0 || uploadedLogo || manualLogoUrl.trim()) && (
            <LogoBackgroundPicker
              logoUrl={uploadedLogo || manualLogoUrl.trim() || draft.logos[selectedLogoIdx]?.url || null}
              logoSvg={uploadedLogo || manualLogoUrl.trim() ? null : draft.logos[selectedLogoIdx]?.svgInline || null}
              value={logoBackground}
              autoFromServer={draft.logos[selectedLogoIdx]?.logoBackground ?? draft.logoBackground ?? null}
              onChange={(bg) => {
                handRef.current.logoBg = true;
                changedRef.current.logoBg = true;
                setLogoBackground(bg);
                setLogoBgTouched(true);
              }}
            />
            )}

            {/* Colors */}
            <Card className="p-4 space-y-3">
              <div className="text-sm font-medium">{t('palette.title')}</div>
              <div className="space-y-2">
                <PaletteRow label={t('palette.primary')} colorLabel={t('palette.primaryPickerLabel')} value={primary} onChange={choosePrimary} />
                <PaletteRow label={t('palette.accent')} colorLabel={t('palette.accentPickerLabel')} value={accent} onChange={chooseAccent} />
              </div>
              {draft.colors.length > 0 && (
              <div className="pt-1 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs text-slate-500">{t('palette.discovered')}</div>
                  <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-semibold">
                    <button
                      type="button"
                      onClick={() => setSwatchTarget('primary')}
                      className={cn(
                        'px-2 py-0.5 rounded transition-colors',
                        swatchTarget === 'primary'
                          ? 'bg-white text-indigo-700 shadow-sm'
                          : 'text-slate-500 hover:text-slate-700',
                      )}
                      aria-pressed={swatchTarget === 'primary'}
                    >
                      {t('palette.primary')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSwatchTarget('accent')}
                      className={cn(
                        'px-2 py-0.5 rounded transition-colors',
                        swatchTarget === 'accent'
                          ? 'bg-white text-pink-700 shadow-sm'
                          : 'text-slate-500 hover:text-slate-700',
                      )}
                      aria-pressed={swatchTarget === 'accent'}
                    >
                      {t('palette.accent')}
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {draft.colors.map((c) => {
                    const isPrimary = primary.toLowerCase() === c.hex.toLowerCase();
                    const isAccent = accent.toLowerCase() === c.hex.toLowerCase();
                    // Plain words for the tooltip: the old one read
                    // "#hex · score 12.3 · CSS var · click to set primary".
                    const setAs = swatchTarget === 'primary'
                      ? t('palette.swatchPrimary', { hex: c.hex })
                      : t('palette.swatchAccent', { hex: c.hex });
                    return (
                      <button
                        key={c.hex}
                        type="button"
                        onClick={() => {
                          if (swatchTarget === 'primary') choosePrimary(c.hex);
                          else chooseAccent(c.hex);
                        }}
                        className={cn(
                          'h-9 w-9 rounded-md border border-slate-200 hover:scale-110 transition relative',
                          isPrimary && 'ring-2 ring-indigo-500 ring-offset-2',
                          isAccent && !isPrimary && 'ring-2 ring-pink-500 ring-offset-2',
                        )}
                        style={{ background: c.hex }}
                        title={c.isCustomProp ? `${setAs} · ${t('palette.swatchFromSite')}` : setAs}
                        aria-label={setAs}
                      >
                        {/* Slot badge — shows which palette slot this swatch
                            currently fills, so the operator can SEE that
                            multiple swatches are wired up (not just primary).
                            If a swatch is BOTH primary and accent (same hex),
                            primary wins for display since it's the dominant
                            slot in the contrast checks below. */}
                        {(isPrimary || isAccent) && (
                          <span
                            className={cn(
                              'absolute -top-1 -left-1 text-[9px] font-bold w-3.5 h-3.5 rounded-full flex items-center justify-center text-white shadow',
                              isPrimary ? 'bg-indigo-600' : 'bg-pink-600',
                            )}
                            aria-hidden
                          >
                            {isPrimary ? t('palette.badgePrimary') : t('palette.badgeAccent')}
                          </span>
                        )}
                        {c.isCustomProp && (
                          <span
                            className="absolute -top-1 -right-1 text-[9px] bg-amber-400 text-amber-900 rounded-full px-1"
                            aria-hidden
                          >
                            ★
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
              )}
              {/* Contrast warnings */}
              <ContrastChecks palette={derivedPalette} />
            </Card>

            {/* Fonts */}
            {(website || draft.fonts.heading || draft.fonts.body) && (
            <Card className="p-4 space-y-2">
              <div className="text-sm font-medium">{t('fonts.title')}</div>
              <FontRow label={t('fonts.heading')} font={draft.fonts.heading} />
              <FontRow label={t('fonts.body')} font={draft.fonts.body} />
              {(!draft.fonts.heading?.googleFont && !draft.fonts.body?.googleFont) && (
                <div className="text-xs text-slate-500">{t('fonts.noGoogleMatch')}</div>
              )}
            </Card>
            )}

            {/* Identity */}
            <Card className="p-4 space-y-3">
              <div className="text-sm font-medium">{t('identity.title')}</div>
              <div className="space-y-2">
                {/* Clearing a box counts as typing: an empty name or tagline
                    is saved as "none", never refilled from the scan. */}
                <Input value={displayName} onChange={(e) => { nameTypedRef.current = true; setDisplayName(e.target.value); }} placeholder={t('identity.namePlaceholder')} aria-describedby="brand-identity-blank-hint" />
                <Input value={tagline} onChange={(e) => { taglineTypedRef.current = true; setTagline(e.target.value); }} placeholder={t('identity.taglinePlaceholder')} aria-describedby="brand-identity-blank-hint" />
                <p id="brand-identity-blank-hint" className="text-xs text-slate-500">{t('identity.blankHint')}</p>
              </div>
            </Card>

            {/* Apply brand to templates — 2026-05-26 operator: "put
                apply branding to templates right above the rescan and
                adopt branding and make the menu small to fit in with
                the rest." Only rendered when editing an already-
                adopted brand (`isEditingAdopted`) — applying before
                adoption would race the Adopt POST, and there's
                nothing to apply yet. The bottom card's
                ApplyBrandToTemplatesRow was removed in the matching
                edit to BrandingSettingsCard so this is now the single
                home for the action. Compact-row style mirrors the
                Re-scan / Adopt toolbar below: slate-50 card, p-3,
                small icons, mode toggle + apply button on one line. */}
            {isEditingAdopted && (
              <div className="bg-slate-50 rounded-md p-3 border border-slate-200 shadow-sm space-y-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <Wand2 className="h-4 w-4 text-indigo-500 shrink-0" />
                  <span className="text-xs font-bold text-slate-700 shrink-0">{t('apply.title')}</span>
                  <div className="flex-1 min-w-[120px]" />
                  <div className="inline-flex bg-white rounded-md p-0.5 border border-slate-200 shrink-0">
                    <button
                      type="button"
                      onClick={() => setApplyMode('fill-blanks')}
                      className={cn(
                        'px-2 py-1 text-[10px] font-bold rounded transition-colors',
                        applyMode === 'fill-blanks' ? 'bg-indigo-50 text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-700',
                      )}
                      title={t('apply.fillBlanksHint')}
                    >
                      {t('apply.fillBlanks')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setApplyMode('override')}
                      className={cn(
                        'px-2 py-1 text-[10px] font-bold rounded transition-colors',
                        applyMode === 'override' ? 'bg-indigo-50 text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-700',
                      )}
                      title={t('apply.overrideHint')}
                    >
                      {t('apply.override')}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={onApplyToTemplates}
                    disabled={applyBrand.isPending}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-bold rounded-md bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-60 disabled:cursor-not-allowed transition-colors shrink-0"
                  >
                    {applyBrand.isPending ? (
                      <><Loader2 className="h-3 w-3 animate-spin" /> {t('apply.applying')}</>
                    ) : (
                      <><Wand2 className="h-3 w-3" /> {t('apply.apply')}</>
                    )}
                  </button>
                </div>
                {applyDoneMsg && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-2 py-1 inline-flex items-center gap-1.5">
                      <Check className="h-3 w-3" /> {applyDoneMsg}
                    </div>
                    {/* 2026-05-26 — show WHICH templates got branded.
                        Operator: "it says it applied to 5 templates
                        but i have no idea what templates". List the
                        names with clickable deep-links into each
                        template editor so they can verify the brand
                        landed. Capped to ~15 to avoid eating the panel
                        on big tenants. */}
                    {appliedTemplates.length > 0 && (
                      <div className="text-[11px] text-emerald-700 bg-emerald-50/40 border border-emerald-100 rounded-md px-2 py-1.5">
                        <p className="font-bold mb-1 uppercase tracking-wider text-[10px]">
                          {t('apply.updatedTitle')}
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {appliedTemplates.slice(0, 15).map((tpl) => (
                            <a
                              key={tpl.id}
                              href={`/${user?.tenantId ? user.tenantId : ''}/templates/${tpl.id}`}
                              onClick={(e) => {
                                // Use router so we don't lose React Query cache
                                // on navigation. SchoolId comes from the user's
                                // currently active tenant.
                                e.preventDefault();
                                if (user?.tenantId) {
                                  router.push(`/${user.tenantId}/templates/${tpl.id}`);
                                }
                              }}
                              className="inline-flex items-center px-2 py-0.5 rounded-md bg-white border border-emerald-200 hover:border-emerald-400 hover:bg-emerald-50 text-emerald-800 font-semibold transition-colors"
                            >
                              {tpl.name}
                            </a>
                          ))}
                          {appliedTemplates.length > 15 && (
                            <span className="text-[10px] text-emerald-600 self-center">
                              {t('apply.more', { count: appliedTemplates.length - 15 })}
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
                {applyErr && (
                  <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-md px-2 py-1">
                    {applyErr}
                  </div>
                )}
              </div>
            )}

            {/* Actions — 2026-05-26 operator screenshot showed the
                Re-scan / Adopt toolbar floating over page content
                underneath. It was `sticky bottom-0` + `backdrop-blur`,
                which landed on top of the source / duration footer
                below. Switched to a normal-flow card sitting inline
                at the bottom of the left column. `backdrop-blur`
                also dropped — Chromium 83 (NovaStar Taurus) doesn't
                honor it reliably and modern engines render this fine
                with a solid bg. See apps/web/CLAUDE.md rule 10. */}
            <div className="bg-slate-50 rounded-md p-3 border border-slate-200 shadow-sm flex gap-2 items-center">
              {website && (
                <Button variant="outline" onClick={() => runScrape()} disabled={scraping}>
                  <RefreshCw className={cn('h-4 w-4 mr-1.5', scraping && 'animate-spin')} />
                  {t('actions.rescan')}
                </Button>
              )}
              <div className="flex-1" />
              {mode === 'demo' ? (
                <Button disabled title={t('actions.adoptDemoHint')}>
                  {t('actions.adoptDemo')}
                </Button>
              ) : (
                <Button onClick={adopt} disabled={adopting || (!preview && !hasHandChoice)} className="min-w-[160px]">
                  {adopting ? <><Loader2 className="h-4 w-4 animate-spin mr-2" />{t('actions.adopting')}</> : <><Check className="h-4 w-4 mr-2" />{t('actions.adopt')}</>}
                </Button>
              )}
            </div>

            {website && (
            <div className="text-xs text-slate-500 px-1">
              {t('footer.source')} <a href={draft.finalUrl} target="_blank" rel="noopener noreferrer" className="underline">{draft.finalUrl}</a>
              <ExternalLink className="inline h-3 w-3 ml-0.5" />
              {/* Seconds, one decimal (was raw "3241ms"). A preview built
                  from a saved brand was not scanned just now (durationMs 0),
                  so it says nothing about a scan time. */}
              {Number.isFinite(draft.durationMs) && draft.durationMs > 0 && (
                <>
                  {' · '}
                  {t('footer.scannedIn', { seconds: Math.round(draft.durationMs / 100) / 10 })}
                </>
              )}
            </div>
            )}
          </>
        )}
      </div>

      {/* ── RIGHT PANE — Live preview ──────────────────────
          On <lg this jumps ABOVE the controls (order-1) when a preview
          exists so the repaint is the first thing the operator sees;
          on desktop it stays in the right column and is sticky. */}
      <div className={cn('min-w-0 h-fit @min-[960px]:sticky @min-[960px]:top-6', preview ? 'order-1 @min-[960px]:order-2' : 'order-2')}>
        <div className="flex items-center gap-2 mb-3 text-sm font-medium text-slate-700">
          <Eye className="h-4 w-4" /> {t('preview.title')}
          <span className="text-xs text-slate-500">{t('preview.subtitle')}</span>
        </div>
        <Card className="p-0 overflow-hidden shadow-lg border-slate-300" data-testid="brand-live-preview">
          <BrandingLivePreview branding={previewBranding} vertical={vertical} />
        </Card>
        {/* 2026-05-25 — dropped the "Paste a URL and click Scan to
            see the CMS re-skin in real time" empty-state box per
            operator: "dump this weird box we have at the bottom."
            The form on the left side and the live preview above
            already telegraph what to do — the dashed box was
            redundant chrome. */}
      </div>

    </div>
    </div>
      {/* ── Mobile sticky Adopt bar (mobile-UX P0-7) ──────────────
          On <lg the Adopt action otherwise sits a full scroll below
          the controls. This pins it to the bottom of the viewport so
          the operator can preview-then-adopt without a 2-screen scroll.
          Only shown once a preview exists. Sits ABOVE the MobileTabBar
          (<md, min-h-56px + safe-area) by offsetting bottom; in the
          md–lg band (no tab bar) it goes flush with its own safe-area
          padding. lg:hidden so the desktop inline toolbar stays the
          single Adopt control on wide screens. */}
      {(preview || (draft && hasHandChoice)) && (
        <div
          className="lg:hidden fixed right-0 left-0 bottom-[calc(56px+env(safe-area-inset-bottom))] md:bottom-0 z-50 border-t border-slate-200 bg-white/95 backdrop-blur-md px-4 py-3 md:pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-[0_-4px_20px_rgba(0,0,0,0.06)]"
        >
          {mode === 'demo' ? (
            <Button disabled className="w-full" title={t('actions.adoptDemoHint')}>
              {t('actions.adoptDemo')}
            </Button>
          ) : (
            <Button onClick={adopt} disabled={adopting} className="w-full">
              {adopting ? (
                <><Loader2 className="h-4 w-4 animate-spin mr-2" />{t('actions.adopting')}</>
              ) : (
                <><Check className="h-4 w-4 mr-2" />{t('actions.adopt')}</>
              )}
            </Button>
          )}
        </div>
      )}
    </>
  );
}

function ConfidenceBar({ value }: { value: number }) {
  const pct = Math.round(value * 100);
  const color = value >= 0.8 ? 'bg-emerald-500' : value >= 0.55 ? 'bg-amber-500' : 'bg-red-400';
  return (
    <div className="h-1.5 bg-slate-200 rounded overflow-hidden">
      <div className={cn('h-full transition-all', color)} style={{ width: `${pct}%` }} />
    </div>
  );
}

function PaletteRow({ label, colorLabel, value, onChange }: { label: string; colorLabel: string; value: string; onChange: (hex: string) => void }) {
  return (
    <div className="flex items-center gap-2">
      <label className="text-xs text-slate-500 w-16">{label}</label>
      <input
        type="color"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 w-12 rounded border border-slate-300 cursor-pointer"
        aria-label={colorLabel}
      />
      <input
        spellCheck={false}
        type="text"
        value={value}
        onChange={(e) => {
          const v = e.target.value.trim();
          if (/^#?[0-9a-fA-F]{6}$/.test(v)) onChange(v.startsWith('#') ? v : `#${v}`);
        }}
        className="font-mono text-xs px-2 py-1 border border-slate-300 rounded w-28"
      />
    </div>
  );
}

function FontRow({ label, font }: { label: string; font: { family: string; googleFont: string | null } | null }) {
  const t = useTranslations('brandingWizard');
  if (!font) return <div className="text-xs text-slate-500">{t('fonts.noneDetected', { label })}</div>;
  return (
    <div className="flex items-center justify-between text-sm">
      <span className="text-slate-500 text-xs w-16">{label}</span>
      <span className="font-medium" style={{ fontFamily: `"${font.googleFont || font.family}", sans-serif` }}>
        {font.googleFont || font.family}
      </span>
      {/* "Google Fonts" is a product name — the same in every language. */}
      {font.googleFont ? <Badge variant="secondary" className="text-[10px]">Google Fonts</Badge> : <Badge variant="outline" className="text-[10px]">{t('fonts.system')}</Badge>}
    </div>
  );
}

function ContrastChecks({ palette }: { palette: any }) {
  const t = useTranslations('brandingWizard');
  if (!palette) return null;
  // Plain words, not WCAG jargon (was "primary → primary ink … 4.6:1 AA").
  const pairs = [
    ['primary', t('contrast.textOnPrimary'), palette.primary, palette.primaryInk],
    ['accent', t('contrast.textOnAccent'), palette.accent, palette.accentInk],
  ] as const;
  const gradeLabels = {
    AAA: t('contrast.gradeAAA'),
    AA: t('contrast.gradeAA'),
    'AA-large': t('contrast.gradeAALarge'),
    fail: t('contrast.gradeFail'),
  };
  return (
    <div className="text-xs text-slate-600 space-y-1 pt-2 border-t border-slate-200">
      {pairs.map(([id, label, a, b]) => {
        if (!a || !b) return null;
        const ratio = contrast(a, b);
        const grade = ratio >= 7 ? 'AAA' : ratio >= 4.5 ? 'AA' : ratio >= 3 ? 'AA-large' : 'fail';
        const warn = grade === 'fail' || grade === 'AA-large';
        return (
          <div key={id} className="flex items-center gap-2">
            <span className="inline-block h-3 w-3 rounded border" style={{ background: a }} />
            <span className="inline-block h-3 w-3 rounded border" style={{ background: b }} />
            <span className="flex-1">{label}</span>
            <span className={cn('font-mono', warn ? 'text-red-600 font-semibold' : 'text-emerald-700')}>{ratio.toFixed(1)}:1 · {gradeLabels[grade]}</span>
          </div>
        );
      })}
    </div>
  );
}

// Lightweight client-side contrast. Mirrors server color-utils for
// speed of iteration; WCAG 2.1 formula is standard.
function hexToRgb(hex: string) { const h = hex.replace('#',''); return { r: parseInt(h.slice(0,2),16), g: parseInt(h.slice(2,4),16), b: parseInt(h.slice(4,6),16) }; }
function channel(c: number) { const s = c/255; return s <= 0.03928 ? s/12.92 : Math.pow((s + 0.055)/1.055, 2.4); }
function luminance(hex: string) { const { r, g, b } = hexToRgb(hex); return 0.2126*channel(r) + 0.7152*channel(g) + 0.0722*channel(b); }
function contrast(a: string, b: string) { const la = luminance(a), lb = luminance(b); const [L1, L2] = la > lb ? [la, lb] : [lb, la]; return (L1 + 0.05) / (L2 + 0.05); }

/**
 * LogoGalleryTile — one card in the "Logos found" grid. The default
 * white-tile backdrop made white-on-transparent wordmarks (Dodgers
 * script, etc.) invisible (operator caught it on the MLB scrape on
 * 2026-05-25). Fix: render every tile on a subtle 4×4-px checkerboard
 * pattern so:
 *   • Light/white logos sit against the gray squares → readable
 *   • Dark logos sit against the white squares → readable
 *   • Transparent/empty PNGs reveal the pattern → user sees nothing
 *     is there (instead of looking like the tile loaded successfully)
 *
 * This is the industry-standard transparency indicator (Photoshop,
 * Figma, Sketch). For SVG logos using fill="currentColor" we still
 * force `text-slate-800` so the line art shows up against the white
 * squares.
 */
type GalleryLogo = BrandingPreview['logos'][number];
/**
 * LogoBackgroundPicker — the THIRD picker.
 *
 * Operator (2026-08-25): "we should have a logo background picker but do
 * our best to get it right … just add another picker like we already have
 * just have 3 now."
 *
 * Every tile renders the operator's ACTUAL chosen mark on that backdrop, so
 * the choice is made by sight. The default comes from the server's
 * per-candidate analysis (real ink luminance + the mark's dominant color);
 * when that is missing — a manual upload, a pasted URL, or a cached scrape
 * from before this feature — we fall back to the browser-side tone
 * heuristic, the same rule at coarser granularity.
 */
export function LogoBackgroundPicker({
  logoUrl,
  logoSvg,
  value,
  autoFromServer,
  onChange,
}: {
  logoUrl: string | null;
  logoSvg: string | null;
  value: LogoBackground | null;
  autoFromServer: LogoBackground | null;
  onChange: (bg: LogoBackground) => void;
}) {
  const t = useTranslations('brandingWizard');
  const tone = useLogoTone(logoUrl, logoSvg);
  const auto: LogoBackground = isLogoBackground(autoFromServer)
    ? autoFromServer
    : suggestBackgroundForTone(tone);
  const active: LogoBackground = isLogoBackground(value) ? value : auto;

  return (
    <Card className="p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm font-medium">{t('logoBackground.title')}</div>
        <div className="text-[11px] text-slate-500">
          {t.rich('logoBackground.picked', {
            label: t(`logoBackground.options.${auto}`),
            b: (chunks) => <span className="font-semibold">{chunks}</span>,
          })}
        </div>
      </div>
      <div className="grid grid-cols-5 gap-2">
        {LOGO_BACKGROUNDS.map((bg) => {
          const backdrop = logoBackdrop(bg, tone);
          const isActive = active === bg;
          const label = t(`logoBackground.options.${bg}`);
          return (
            <button
              key={bg}
              type="button"
              onClick={() => onChange(bg)}
              title={t(`logoBackground.hints.${bg}`)}
              aria-pressed={isActive}
              aria-label={t('logoBackground.optionLabel', { label })}
              className={cn(
                'rounded-md border-2 p-1.5 transition hover:border-indigo-400 flex flex-col items-center gap-1',
                isActive ? 'border-indigo-600 ring-2 ring-indigo-200' : 'border-slate-200',
              )}
            >
              <span
                className={cn(
                  'w-full aspect-square rounded flex items-center justify-center overflow-hidden',
                  backdrop.className,
                  backdrop.inkClass,
                  backdrop.padded ? 'p-1' : '',
                  // 'transparent' has no fill of its own — show the same
                  // light checkerboard the gallery uses so the operator can
                  // tell "no backing" from "white backing" at a glance.
                  bg === 'transparent' ? 'bg-white' : '',
                )}
                style={
                  bg === 'transparent'
                    ? {
                        backgroundImage:
                          'linear-gradient(45deg, #e2e8f0 25%, transparent 25%), ' +
                          'linear-gradient(-45deg, #e2e8f0 25%, transparent 25%), ' +
                          'linear-gradient(45deg, transparent 75%, #e2e8f0 75%), ' +
                          'linear-gradient(-45deg, transparent 75%, #e2e8f0 75%)',
                        backgroundSize: '8px 8px',
                        backgroundPosition: '0 0, 0 4px, 4px -4px, -4px 0px',
                      }
                    : backdrop.style
                }
              >
                {logoSvg ? (
                  <span
                    className="h-full w-full flex items-center justify-center [&_svg]:max-h-full [&_svg]:max-w-full"
                    dangerouslySetInnerHTML={{ __html: sanitizeSvg(logoSvg) }}
                  />
                ) : logoUrl ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img src={logoUrl} alt="" className="max-h-full max-w-full object-contain" loading="lazy" />
                ) : (
                  <Palette className="h-4 w-4 opacity-50" />
                )}
              </span>
              <span className="text-[10px] font-semibold text-slate-600 leading-none">
                {label}
              </span>
            </button>
          );
        })}
      </div>
      <div className="text-[11px] text-slate-500">
        {t('logoBackground.appliesEverywhere')}
      </div>
    </Card>
  );
}

// Where the scanner found each candidate (server `LogoCandidate['kind']`,
// apps/api/src/branding/branding-scraper.service.ts) → a plain catalog label
// for the tile chip, instead of raw ids like "svg-inline" / "apple-touch".
// A kind this map doesn't know is shown as-is.
const LOGO_KIND_LABEL_KEYS = new Map<string, string>([
  ['svg-inline', 'svgInline'],
  ['img-logo', 'imgLogo'],
  ['img-wordmark', 'imgWordmark'],
  ['icon', 'icon'],
  ['apple-touch', 'appleTouch'],
  ['mask', 'mask'],
  ['og', 'og'],
  ['twitter', 'twitter'],
]);

function LogoGalleryTile({
  logo,
  selected,
  onSelect,
  index,
}: {
  logo: GalleryLogo;
  selected: boolean;
  onSelect: () => void;
  index: number;
}) {
  // 2026-05-25 — Operator: "the one highlighted is transparent here
  // but looks good on the preview" — the Dodgers white wordmark
  // disappeared into the WHITE squares of the gallery's white+gray
  // checkerboard. Same root cause as the preview, same fix: detect
  // the logo's tone and swap to a DARK checkerboard for light logos
  // so white pixels always sit against a dark surface.
  const t = useTranslations('brandingWizard');
  const tone = useLogoTone(logo.url || null, logo.svgInline || null);
  const kindKey = LOGO_KIND_LABEL_KEYS.get(logo.kind);
  const kindLabel = kindKey ? t(`logos.kind.${kindKey}`) : logo.kind;
  const isLight = tone === 'light' || tone === 'unknown';
  // For SVG logos that use currentColor, the wrapper's text color
  // controls the line-art color. Dark backdrop → white text; light
  // backdrop → slate-800 text.
  const svgInkClass = isLight ? 'text-white' : 'text-slate-800';
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        'relative aspect-square rounded-md border-2 p-2 hover:border-indigo-400 flex items-center justify-center overflow-hidden transition',
        selected ? 'border-indigo-600 ring-2 ring-indigo-200' : 'border-slate-200',
      )}
      style={{
        // 12px checkerboard, two flavors:
        //  • light logos → slate-700 base + slate-800 gradient squares
        //    (dark checkerboard) so white wordmarks show up everywhere
        //  • dark logos  → white base + slate-200 gradient squares
        //    (classic light checkerboard) so dark logos show up
        backgroundColor: isLight ? '#334155' : '#ffffff',
        backgroundImage: isLight
          ? (
              'linear-gradient(45deg, #1e293b 25%, transparent 25%), ' +
              'linear-gradient(-45deg, #1e293b 25%, transparent 25%), ' +
              'linear-gradient(45deg, transparent 75%, #1e293b 75%), ' +
              'linear-gradient(-45deg, transparent 75%, #1e293b 75%)'
            )
          : (
              'linear-gradient(45deg, #e2e8f0 25%, transparent 25%), ' +
              'linear-gradient(-45deg, #e2e8f0 25%, transparent 25%), ' +
              'linear-gradient(45deg, transparent 75%, #e2e8f0 75%), ' +
              'linear-gradient(-45deg, transparent 75%, #e2e8f0 75%)'
            ),
        backgroundSize: '12px 12px',
        backgroundPosition: '0 0, 0 6px, 6px -6px, -6px 0px',
      }}
      aria-label={t('logos.chooseLabel', { n: index + 1 })}
    >
      {logo.svgInline ? (
        // SVG wordmarks using fill="currentColor" inherit from this
        // wrapper. Use a contrasting color so currentColor SVGs are
        // visible against the picked backdrop.
        // XSS defense: sanitize before render; SVG came from an
        // untrusted URL.
        <div
          className={cn(
            'max-h-full max-w-full [&_svg]:max-h-full [&_svg]:max-w-full [&_svg]:h-full [&_svg]:w-full',
            svgInkClass,
          )}
          dangerouslySetInnerHTML={{ __html: sanitizeSvg(logo.svgInline) }}
        />
      ) : logo.url ? (
        <img
          src={logo.url}
          alt={t('logos.optionAlt')}
          className="max-h-full max-w-full object-contain"
          loading="lazy"
        />
      ) : null}
      {selected && (
        <Check className="absolute top-1 right-1 h-4 w-4 bg-indigo-600 text-white rounded-full p-0.5" />
      )}
      {/* Kind chip — adapts to backdrop so the label stays readable. */}
      <div
        className={cn(
          'absolute bottom-0 left-0 right-0 text-[10px] py-0.5 truncate backdrop-blur-sm',
          isLight ? 'bg-slate-900/70 text-white' : 'bg-white/85 text-slate-600',
        )}
      >
        {kindLabel}
      </div>
    </button>
  );
}
