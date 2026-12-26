'use client';

/**
 * /[schoolId]/settings/billing — Billing (handoff §7.9), rendered inside the
 * Settings Command Center shell.
 *
 * Every capability the old page had is preserved: plan + seat usage from the
 * License, the tier catalogue, Stripe-hosted Checkout, the Customer Portal
 * and invoice history. What changed is the honesty of the not-configured
 * state and where the page's chrome comes from (the shell owns breadcrumb,
 * H1, purpose line; this file owns the editor body + the context rail).
 *
 * THE ONE RULE THIS PAGE EXISTS TO KEEP: Stripe is dormant unless the deploy
 * configures it (`StripeService.enabled()`), so `GET /billing/status` is the
 * authoritative signal and NOTHING here offers a checkout action until it
 * comes back true. Previously "Choose plan" was always live and only
 * explained itself in an alert AFTER the operator clicked — a dead button
 * wearing a real-button costume (§11, §7.9).
 *
 * A card number never touches this UI. Card entry happens only on
 * Stripe-hosted pages (PCI-SAQ-A).
 */
import { settingsButtonClass } from '@/components/settings/shell/kit';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { licenseTierCopy } from '@cms/api-types';
import { useParams } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import {
  CreditCard,
  CheckCircle2,
  Loader2,
  Star,
  ExternalLink,
  FileText,
  Monitor,
  AlertCircle,
} from 'lucide-react';
import { appAlert } from '@/components/ui/app-dialog';
import { useRefreshAiBoards, useTenant } from '@/hooks/use-api';
import { AiBoardsLeft } from '@/components/ai/AiBoardsLeft';
import { BillingStatusCard } from '@/components/billing/BillingStatusCard';
import { AiPlanCard } from '@/components/billing/AiPlanCard';
import { useBillingSummary } from '@/components/billing/billing-summary';
import { SettingsPageFrame } from '@/components/settings/shell/SettingsPageFrame';
import {
  ContextModule,
  EditorHead,
  EditorSection,
  StatusPill,
} from '@/components/settings/shell/primitives';

const SALES_EMAIL = 'support@venue-os.app';
/** How long after the return from a board-pack checkout the allowance is read once more. */
const BOARDS_RECHECK_MS = 5_000;

interface CurrentLicense {
  tier: string;
  tierName?: string;
  seatLimit: number | null;
  seatsUsed?: number;
  currentSeats?: number;
  status: string;
  monthlyPriceCents?: number | null;
  currentPeriodEnd?: string | null;
  expiresAt?: string | null;
  isPilot?: boolean;
}
interface BillingAccount {
  billingMode: string | null;
  cardCheckout: boolean;
  invoiceBilled: boolean;
  comp: boolean;
  poNumber: string | null;
  renewalDate: string | null;
  /** The end of the plan; null when only a renewal date is known. Absent on an older API. */
  expiresAt?: string | null;
  invoices: Array<{ number: string; amountCents: number; currency: string; sentAt: string | null; dueAt: string | null; paidAt: string | null; status: string; overdue: boolean }>;
}
interface TierCard {
  id: string;
  name: string;
  blurb: string;
  monthlyPriceCents: number | null;
  annualPriceCents: number | null;
  /** 2026-10-12 — the same tier WITH AI (VenueOS + AI). */
  aiMonthlyPriceCents?: number | null;
  aiAnnualPriceCents?: number | null;
  features: string[];
  recommended: boolean;
}
interface Invoice {
  id: string;
  number: string | null;
  status: string | null;
  amountDueCents: number;
  amountPaidCents: number;
  currency: string;
  created: number;
  hostedInvoiceUrl: string | null;
  invoicePdf: string | null;
}

/** The operator's language for numbers and dates (US dollars always). */
const intlLocale = (l: string) => (l === 'zh' ? 'zh-CN' : l === 'es' ? 'es-US' : 'en-US');
/** Dates: some browsers write es-US in English order ("dic 10, 2026"); plain Spanish is "10 dic 2026". */
const dateLocale = (l: string) => (l === 'es' ? 'es' : intlLocale(l));
/** The plans with a name in the catalog (`billingCommerce.tierName`); any other keeps the API's name. */
const NAMED_TIERS = ['FREE_TRIAL', 'MONTHLY', 'ANNUAL', 'COMP', 'CUSTOM'];

/**
 * Prices and dates in the operator's language (2026-10-26 — they were forced
 * to en-US, and "Custom" / "Free" were English literals).
 */
function useBillingFormat() {
  const t = useTranslations('billingCommerce');
  const locale = useLocale();
  const tag = intlLocale(locale);
  const dateTag = dateLocale(locale);
  return {
    locale,
    cents: (c: number | null | undefined) =>
      c == null ? '—' : new Intl.NumberFormat(tag, { style: 'currency', currency: 'USD' }).format(c / 100),
    whole: (c: number | null) =>
      c == null
        ? t('priceCustom')
        : c === 0
          ? t('free')
          : new Intl.NumberFormat(tag, { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(Math.round(c / 100)),
    date: (d: string | number | null | undefined) => {
      if (d == null) return '—';
      const date = typeof d === 'number' ? new Date(d * 1000) : new Date(d);
      return Number.isNaN(date.getTime())
        ? '—'
        : date.toLocaleDateString(dateTag, { year: 'numeric', month: 'short', day: 'numeric' });
    },
    /** A calendar date of the invoice account (renewal, issued, due): the UTC day, as the owner console shows it. */
    day: (d: string | null | undefined) => {
      const date = d ? new Date(d) : null;
      return !date || Number.isNaN(date.getTime())
        ? '—'
        : date.toLocaleDateString(dateTag, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
    },
  };
}

/**
 * The one date of an organization that pays without a card, and what it is called. Only the end
 * date ends a plan; without one the renewal date is just a date.
 */
function useOfflineTerm(account: BillingAccount | null): { label: string; date: string; ended: boolean } | null {
  const t = useTranslations('customerConsole.customerBilling');
  const [openedAt] = useState(() => Date.now());
  if (!account) return null;
  const end = account.expiresAt;
  if (!end) return account.renewalDate ? { label: t('renewalDate'), date: account.renewalDate, ended: false } : null;
  if (new Date(end).getTime() < openedAt) return { label: t('ended'), date: end, ended: true };
  return { label: account.comp ? t('ends') : t('paidThrough'), date: end, ended: false };
}

export default function BillingPage() {
  const t = useTranslations();
  const fmt = useBillingFormat();
  const params = useParams();
  const schoolId = params?.schoolId as string;
  const { data: tenant } = useTenant();
  const tenantName = (tenant as { name?: string } | undefined)?.name ?? '';

  // Post-Checkout return flag — read client-side so the page needs no
  // useSearchParams Suspense boundary.
  const [checkoutResult, setCheckoutResult] = useState<string | null>(null);
  // 2026-09-23 — the AI board packs' checkout returns here too (`?boards=success|cancelled`;
  // BillingController.aiPackCheckout's success/cancel URLs).
  const [boardsResult, setBoardsResult] = useState<string | null>(null);
  // 2026-10-11 — back from Stripe's "update payment method" (`?card=updated`).
  const [cardResult, setCardResult] = useState<string | null>(null);
  useEffect(() => {
    const qs = new URLSearchParams(window.location.search);
    setCheckoutResult(qs.get('checkout'));
    setBoardsResult(qs.get('boards'));
    setCardResult(qs.get('card'));
  }, []);
  // Back from paying for a pack: the boards line below reads the allowance fresh, but Stripe's
  // webhook credits the pack a few seconds after the redirect — so ONE more read shortly after.
  // A single point-in-time check, not a poll; coming back to the tab re-reads it too.
  const refreshAiBoards = useRefreshAiBoards();
  useEffect(() => {
    if (boardsResult !== 'success') return;
    const once = window.setTimeout(refreshAiBoards, BOARDS_RECHECK_MS);
    return () => window.clearTimeout(once);
  }, [boardsResult, refreshAiBoards]);

  const license = useQuery<CurrentLicense | null>({
    queryKey: ['license', 'current'],
    queryFn: () => apiFetch<CurrentLicense | null>('/license/current').catch(() => null),
  });
  const tiers = useQuery<TierCard[]>({
    queryKey: ['license', 'tiers'],
    queryFn: () => apiFetch<TierCard[]>('/license/tiers').catch(() => []),
  });
  const invoices = useQuery<{ stripeEnabled: boolean; invoices: Invoice[] }>({
    queryKey: ['billing', 'invoices'],
    queryFn: () =>
      apiFetch<{ stripeEnabled: boolean; invoices: Invoice[] }>('/billing/invoices').catch(() => ({
        stripeEnabled: false,
        invoices: [],
      })),
  });
  // The authoritative "is Stripe configured on this deploy" probe —
  // `StripeService.enabled()` straight from the API. `null` while unknown:
  // a checkout action is never rendered on a guess.
  const billingStatus = useQuery<{ stripeEnabled: boolean; message?: string } | null>({
    queryKey: ['billing', 'status'],
    queryFn: () =>
      apiFetch<{ stripeEnabled: boolean; message?: string }>('/billing/status').catch(() => null),
    staleTime: 5 * 60_000,
  });

  // CUSTOMER CONSOLE (2026-10-10): how THIS organisation is billed. An INVOICE / PURCHASE_ORDER
  // customer is billed by ARC (no card) and a COMP one is free — neither is ever offered Stripe
  // checkout (the API refuses it too: 409 BILLING_NOT_CARD). `null` while unknown / on an API that
  // predates the endpoint → the page behaves exactly as before.
  const account = useQuery<BillingAccount | null>({
    queryKey: ['billing', 'account'],
    queryFn: () => apiFetch<BillingAccount>('/billing/account').catch(() => null),
    staleTime: 5 * 60_000,
  });
  const offline = account.data && account.data.cardCheckout === false ? account.data : null;
  const term = useOfflineTerm(offline);
  // Until that answer is here (a failed request is an answer: null), nothing about cards is shown.
  const accountPending = account.isLoading;

  const stripeEnabled: boolean | null = billingStatus.data
    ? !!billingStatus.data.stripeEnabled
    : billingStatus.isLoading
      ? null
      : invoices.data
        ? !!invoices.data.stripeEnabled
        : null;

  const [busy, setBusy] = useState<string | null>(null);
  // 2026-10-12 — VenueOS or VenueOS + AI. The AI option exists only when the deploy sells it
  // (`aiPrices` on the billing summary); it starts ON (the plan most customers are trying).
  const billingSummary = useBillingSummary();
  const aiOffered = !!billingSummary.data?.aiPrices;
  const [includeAi, setIncludeAi] = useState(true);
  const checkoutWithAi = aiOffered && includeAi;

  const startCheckout = async (period: 'monthly' | 'annual') => {
    setBusy(period);
    try {
      const res: any = await apiFetch('/billing/checkout', {
        method: 'POST',
        body: JSON.stringify(checkoutWithAi ? { billingPeriod: period, ai: true } : { billingPeriod: period }),
      });
      if (res?.url) {
        window.location.href = res.url;
        return;
      }
      if (res?.enabled === false) {
        await appAlert({
          title: t('billingCommerce.onlinePaymentsNotSetUpTitle'),
          message:
            res.message ||
            t('billingCommerce.cardBillingNotConfigured'),
          tone: 'info',
          confirmLabel: t('billingCommerce.ok'),
        });
      }
    } catch (e) {
      await appAlert({
        title: t('billingCommerce.couldntStartCheckout'),
        message: e instanceof Error ? e.message : String(e),
        tone: 'danger',
        confirmLabel: t('billingCommerce.ok'),
      });
    } finally {
      setBusy(null);
    }
  };

  const manageBilling = async () => {
    setBusy('portal');
    try {
      const res: any = await apiFetch('/billing/portal', { method: 'POST' });
      if (res?.url) {
        window.location.href = res.url;
        return;
      }
      if (res?.noSubscription) {
        await appAlert({
          title: t('billingCommerce.noSubscriptionYet'),
          message: t('billingCommerce.choosePlanToStart'),
          tone: 'info',
          confirmLabel: t('billingCommerce.ok'),
        });
      } else if (res?.enabled === false) {
        await appAlert({
          title: t('billingCommerce.onlinePaymentsNotSetUpTitle'),
          message: res.message || t('billingCommerce.contactSalesManageBilling'),
          tone: 'info',
          confirmLabel: t('billingCommerce.ok'),
        });
      }
    } catch (e) {
      await appAlert({
        title: t('billingCommerce.couldntOpenBilling'),
        message: e instanceof Error ? e.message : String(e),
        tone: 'danger',
        confirmLabel: t('billingCommerce.ok'),
      });
    } finally {
      setBusy(null);
    }
  };

  const lic = license.data;
  const screens = lic?.seatsUsed ?? lic?.currentSeats ?? 0;
  const seatLimit = lic?.seatLimit ?? null;
  // 2026-10-11 — a FREE_TRIAL License is not a paid plan (no card, nothing billed).
  const hasPaidPlan = !!lic && !lic.isPilot && lic.tier !== 'PILOT' && lic.tier !== 'FREE_TRIAL';
  // "Next invoice" is only a real date when a paid subscription is actually
  // being billed by a configured Stripe. Otherwise the rail says so.
  const nextInvoice =
    hasPaidPlan && stripeEnabled === true ? lic?.currentPeriodEnd || lic?.expiresAt || null : null;

  const searchItems = useMemo(
    () => [
      { label: t('settings.cc.billing.searchPlan'), anchor: 'bill-plan', keywords: ['plan', 'tier', 'license', 'subscription'] },
      { label: t('settings.cc.billing.searchSeats'), anchor: 'bill-plan', keywords: ['seats', 'screens', 'usage', 'limit'] },
      // A complimentary organization has no invoices section to land on.
      ...(offline && !offline.invoiceBilled
        ? []
        : [{ label: t('settings.cc.billing.searchInvoices'), anchor: 'bill-invoices', keywords: ['invoice', 'receipt', 'payment', 'pdf'] }]),
      { label: t('billingAi.sectionTitle'), anchor: 'bill-ai', keywords: ['ai', 'artificial intelligence', 'images', 'boards', 'designer'] },
    ],
    [t, offline],
  );

  const context = (
    <>
      <ContextModule
        label={t('settings.cc.billing.railSeatsLabel')}
        title={seatLimit ? `${screens} / ${seatLimit}` : String(screens)}
      >
        {seatLimit
          ? t('settings.cc.billing.railSeatsUsed', { used: screens, limit: seatLimit })
          : t('settings.cc.billing.railSeatsNoLimit', { used: screens })}
      </ContextModule>
      {/* No card: the one date that matters is the account's renewal date, and there is no payment service. */}
      {offline ? (
        term && <ContextModule label={term.label} title={fmt.day(term.date)} />
      ) : accountPending ? null : (
        <>
          <ContextModule
            label={t('settings.cc.billing.railNextInvoiceLabel')}
            title={nextInvoice ? fmt.date(nextInvoice) : undefined}
          >
            {nextInvoice ? null : t('settings.cc.billing.railNextInvoiceNone')}
          </ContextModule>
          <ContextModule
            label={t('settings.cc.billing.railServiceLabel')}
            title={
              stripeEnabled === null ? (
                <StatusPill kind="unknown" label={t('settings.cc.billing.railServiceUnknown')} />
              ) : stripeEnabled ? (
                <StatusPill kind="connected" />
              ) : (
                <StatusPill kind="notConfigured" />
              )
            }
          >
            {stripeEnabled === null
              ? null
              : stripeEnabled
                ? t('settings.cc.billing.railServiceOnBody')
                : t('settings.cc.billing.railServiceOffBody')}
          </ContextModule>
        </>
      )}
    </>
  );

  return (
    <SettingsPageFrame
      section="billing"
      title={t('settings.shell.sections.billing.label')}
      description={t('settings.shell.sections.billing.description')}
      scope={{ kind: 'organization', label: tenantName }}
      searchItems={searchItems}
      context={context}
    >
      <EditorHead
        icon={CreditCard}
        title={t('settings.cc.billing.editorTitle')}
        description={t('settings.cc.billing.editorDesc')}
      />

      {/* 2026-10-11 — where a self-serve customer stands + the one button that moves
          them forward (trial days left · Add payment · "You're all set" on return
          from Stripe · Update card). Nothing for invoice / PO / comp customers. */}
      {!offline && !accountPending && <BillingStatusCard returnedFromCheckout={checkoutResult === 'success'} returnedFromCardUpdate={cardResult === 'updated'} />}
      {checkoutResult === 'cancelled' && (
        <div className="mb-5 rounded-[11px] border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-800 flex items-start gap-2" role="status">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" aria-hidden />
          <span>{t('billingCommerce.checkoutCancelled')}</span>
        </div>
      )}
      {/* 2026-09-23 — back from buying AI boards: say so, with the boards-left line itself. */}
      {boardsResult === 'success' && (
        <div data-testid="boards-returned" className="mb-5 rounded-[11px] border border-emerald-200 bg-emerald-50 px-4 py-3 text-[13px] text-emerald-800 flex items-start gap-2" role="status">
          <CheckCircle2 className="w-4 h-4 mt-0.5 flex-shrink-0" aria-hidden />
          <div className="min-w-0">
            <span>
              <strong>{t('aiBoards.credits.returned.success')}</strong>{' '}
              {t('aiBoards.credits.returned.successDetail')}
            </span>
            <AiBoardsLeft className="mt-1.5" />
          </div>
        </div>
      )}
      {boardsResult === 'cancelled' && (
        <div data-testid="boards-returned" className="mb-5 rounded-[11px] border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-800 flex items-start gap-2" role="status">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" aria-hidden />
          <span>{t('aiBoards.credits.returned.cancelled')}</span>
        </div>
      )}

      {/* Stripe dormant → say so once, at the top, instead of letting the
          operator discover it by clicking a dead action. */}
      {term?.ended && (
        <div data-testid="plan-ended" role="status" className="mb-5 rounded-[11px] border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] leading-[19px] text-amber-900 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" aria-hidden />
          <div className="min-w-0">
            <strong className="block font-medium">{t('customerConsole.customerBilling.endedTitle', { date: fmt.day(term.date) })}</strong>
            <p className="mt-0.5">{t('customerConsole.customerBilling.endedBody')}</p>
            <p className="mt-0.5">
              {t('customerConsole.customerBilling.endedContact')}{' '}
              <a href={`mailto:${SALES_EMAIL}`} className="underline underline-offset-2">{SALES_EMAIL}</a>
            </p>
          </div>
        </div>
      )}
      {offline && <OfflineBillingCard account={offline} />}

      {stripeEnabled === false && !offline && !accountPending && (
        <div className="mb-5 rounded-[11px] border border-slate-200 bg-slate-50 px-4 py-3.5">
          <strong className="block text-[13px] font-medium text-slate-900">
            {t('settings.cc.billing.notConfiguredTitle')}
          </strong>
          <p className="mt-1 text-[12px] leading-[17px] text-slate-500">
            {t('settings.cc.billing.notConfiguredBody')}
          </p>
          <p className="mt-1.5 text-[12px] leading-[17px] text-slate-500">
            {t('settings.cc.billing.notConfiguredContact', { email: SALES_EMAIL })}
          </p>
        </div>
      )}

      {/* ── Current plan + seat usage ─────────────────────────── */}
      <EditorSection
        id="bill-plan"
        title={t('settings.cc.billing.planTitle')}
        description={t('settings.cc.billing.planDesc')}
      >
        {license.isLoading || accountPending ? (
          <CardSpinner />
        ) : (
          <CurrentPlanCard
            license={lic}
            offline={offline}
            screens={screens}
            onManage={manageBilling}
            managing={busy === 'portal'}
            // The Customer Portal is a Stripe-hosted page — offering it with
            // Stripe dormant would be the same dead button in another coat.
            showManage={hasPaidPlan && stripeEnabled === true && !offline}
          />
        )}
        <p className="mt-3 text-[12px] leading-[17px] text-slate-500">
          {t('settings.cc.billing.notScreenStatus')}
        </p>
      </EditorSection>

      {/* ── AI on this plan (2026-10-12 — VenueOS + AI) ─────────── */}
      <EditorSection
        id="bill-ai"
        title={t('billingAi.sectionTitle')}
        description={t('billingAi.sectionDesc')}
      >
        <AiPlanCard />
      </EditorSection>

      {/* ── Invoices + Plans: card billing only ───────────────── */}
      {!offline && (<>
      <EditorSection
        id="bill-invoices"
        title={t('settings.cc.billing.invoicesTitle')}
        description={t('settings.cc.billing.invoicesDesc')}
      >
        {invoices.isLoading || accountPending ? (
          <CardSpinner />
        ) : (
          <InvoicesCard
            data={invoices.data}
            unavailableNote={
              stripeEnabled === false ? t('settings.cc.billing.invoicesUnavailable') : undefined
            }
          />
        )}
      </EditorSection>

      {/* ── Plans ─────────────────────────────────────────────── */}
      <EditorSection
        id="bill-plans"
        title={hasPaidPlan ? t('settings.cc.billing.plansChangeTitle') : t('settings.cc.billing.plansTitle')}
        description={
          stripeEnabled === true && !accountPending ? t('settings.cc.billing.plansDesc') : undefined
        }
      >
        {tiers.isLoading || stripeEnabled === null || accountPending ? (
          <CardSpinner />
        ) : (
          <>
            {aiOffered && (
              <label
                className={`mb-4 flex items-start gap-3 rounded-[13px] border p-4 cursor-pointer ${includeAi ? 'border-violet-300 bg-violet-50/50' : 'border-slate-200 bg-white'}`}
                data-testid="plans-include-ai"
                aria-label={t('billingAi.includeAi', {
                      price: fmt.whole(
                        (billingSummary.data?.aiPrices?.monthlyCents ?? 2500) - (billingSummary.data?.prices.monthlyCents ?? 2000),
                      ),
                    })}
              >
                <input
                  type="checkbox"
                  checked={includeAi}
                  onChange={(e) => setIncludeAi(e.target.checked)}
                  className="mt-0.5 h-5 w-5 accent-violet-600"
                />
                <span className="text-[13px] leading-[19px] text-slate-700">
                  <span className="block font-medium text-slate-900">
                    {t('billingAi.includeAi', {
                      price: fmt.whole(
                        (billingSummary.data?.aiPrices?.monthlyCents ?? 2500) - (billingSummary.data?.prices.monthlyCents ?? 2000),
                      ),
                    })}
                  </span>
                  <span className="block text-slate-500">{t('billingAi.includeAiBody')}</span>
                </span>
              </label>
            )}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {(tiers.data || []).map((tier) => (
                <TierTile
                  key={tier.id}
                  tier={tier}
                  currentTier={lic?.tier}
                  busy={busy}
                  onChoose={startCheckout}
                  checkoutAvailable={stripeEnabled === true}
                  withAi={checkoutWithAi}
                />
              ))}
            </div>
            {stripeEnabled === true && (
              <p className="mt-3 text-[12px] leading-[17px] text-slate-500">
                {t('settings.cc.billing.planChangeNote')}
              </p>
            )}
          </>
        )}
      </EditorSection>
      </>)}

      <p className="pt-4 border-t border-slate-200 text-[12px] leading-[17px] text-slate-400">
        {offline || accountPending ? t('billingCommerce.offlineFooter') : t('billingCommerce.pricingFooter')}{' '}
        <a href={`mailto:${SALES_EMAIL}`} className="underline underline-offset-2" style={{ color: 'var(--brand-primary)' }}>
          {SALES_EMAIL}
        </a>
        .
      </p>
    </SettingsPageFrame>
  );
}

function CardSpinner() {
  return (
    <div className="flex justify-center py-6">
      <Loader2 className="w-5 h-5 animate-spin text-slate-400" aria-hidden />
    </div>
  );
}

function CurrentPlanCard({
  license,
  offline,
  screens,
  onManage,
  managing,
  showManage,
}: {
  license: CurrentLicense | null | undefined;
  /** Set when the organization pays by invoice or is complimentary: no monthly charge, no card. */
  offline: BillingAccount | null;
  screens: number;
  onManage: () => void;
  managing: boolean;
  showManage: boolean;
}) {
  const t = useTranslations();
  const fmt = useBillingFormat();
  const term = useOfflineTerm(offline);
  const licenseStatus = license?.status || 'ACTIVE';
  // The license row stays ACTIVE after its end date; the customer reads that the plan ended.
  const status = term?.ended && licenseStatus === 'ACTIVE' ? 'ENDED' : licenseStatus;
  const statusKind = status === 'ACTIVE' ? 'ready' : status === 'PAST_DUE' || status === 'ENDED' ? 'attention' : 'blocked';
  // A trial's catalogue price is 0 — show "no charge" rather than "$0.00 per month".
  const perScreen = license?.monthlyPriceCents || null;
  const monthlyCost = perScreen != null ? screens * perScreen : null;
  const seatLimit = license?.seatLimit ?? null;
  const seatPct = seatLimit && seatLimit > 0 ? Math.min(100, (screens / seatLimit) * 100) : null;
  const renews = license?.currentPeriodEnd || license?.expiresAt || null;

  return (
    <div className="rounded-[13px] bg-white border border-slate-200 overflow-hidden">
      <div className="p-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="text-[17px] font-medium text-slate-900">
              {license && NAMED_TIERS.includes(license.tier) ? t(`billingCommerce.tierName.${license.tier}`) : license?.tierName || license?.tier || t('billingCommerce.freePilot')}
            </span>
            <StatusPill kind={statusKind} label={status === 'ENDED' ? t('customerConsole.customerBilling.ended') : t('billingCommerce.licenseStatusLabel', { status })} />
          </div>
          <div className="text-[13px] text-slate-500">
            {offline ? (
              perScreen != null && !offline.comp && (
                <>
                  <strong className="font-medium text-slate-700">{fmt.cents(perScreen)}</strong>{' '}
                  {t('billingCommerce.perScreenPerMonth')}
                </>
              )
            ) : monthlyCost != null ? (
              <>
                <strong className="font-medium text-slate-700">{fmt.cents(monthlyCost)}</strong>{' '}
                {t('billingCommerce.perMonth')}
                <span className="text-slate-400">
                  {' '}
                  {t('billingCommerce.screensTimesPrice', { count: screens, price: fmt.cents(perScreen) })}
                </span>
              </>
            ) : (
              <>{license?.tier === 'FREE_TRIAL' ? t('billingTrial.status.noChargeTrial') : t('billingCommerce.noChargeFreePilot')}</>
            )}
          </div>
        </div>
        {showManage && (
          <button
            type="button"
            onClick={onManage}
            disabled={managing}
            data-testid="billing-manage"
            className={settingsButtonClass('primary')}
          >
            {managing ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <ExternalLink className="w-4 h-4" aria-hidden />}
            {t('billingCommerce.manageBilling')}
          </button>
        )}
      </div>

      {/* metrics strip */}
      <div className={`grid grid-cols-1 ${!offline ? 'sm:grid-cols-3' : term ? 'sm:grid-cols-2' : ''} border-t border-slate-100 divide-y sm:divide-y-0 sm:divide-x divide-slate-100`}>
        <Metric
          icon={<Monitor className="w-4 h-4" style={{ color: 'var(--brand-primary)' }} aria-hidden />}
          label={t('billingCommerce.screensInUse')}
          value={
            seatLimit ? (
              <>
                {screens} <span className="text-slate-400 font-normal">/ {seatLimit}</span>
              </>
            ) : (
              <>{screens}</>
            )
          }
          sub={
            seatPct != null ? (
              <div className="w-full h-1.5 bg-slate-100 rounded-full mt-1.5 overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{ width: `${seatPct}%`, background: 'var(--brand-primary)' }}
                />
              </div>
            ) : (
              <span className="text-[12px] text-slate-400">{t('billingCommerce.pairedDisplays')}</span>
            )
          }
        />
        {offline ? (
          term && (
            <Metric
              icon={<Star className="w-4 h-4 text-amber-500" aria-hidden />}
              label={term.label}
              value={<span className="text-[15px]">{fmt.day(term.date)}</span>}
              sub={null}
            />
          )
        ) : (
          <>
            <Metric
              icon={<CreditCard className="w-4 h-4" style={{ color: 'var(--brand-primary)' }} aria-hidden />}
              label={t('billingCommerce.thisMonth')}
              value={monthlyCost != null ? fmt.cents(monthlyCost) : t('billingCommerce.free')}
              sub={<span className="text-[12px] text-slate-400">{t('billingCommerce.billedPerScreen')}</span>}
            />
            <Metric
              icon={<Star className="w-4 h-4 text-amber-500" aria-hidden />}
              label={status === 'ACTIVE' ? t('billingCommerce.renews') : t('billingCommerce.periodEnds')}
              value={<span className="text-[15px]">{fmt.date(renews)}</span>}
              sub={
                <span className="text-[12px] text-slate-400">
                  {showManage ? t('billingCommerce.autoRenews') : t('billingCommerce.noBillingDate')}
                </span>
              }
            />
          </>
        )}
      </div>
    </div>
  );
}

function Metric({
  icon,
  label,
  value,
  sub,
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  sub: ReactNode;
}) {
  return (
    <div className="p-4">
      <div className="flex items-center gap-1.5 text-[12px] font-medium tracking-[.08em] uppercase text-slate-500">
        {icon}
        {label}
      </div>
      <div className="text-[19px] font-medium text-slate-900 mt-1 tabular-nums">{value}</div>
      {sub}
    </div>
  );
}

function InvoicesCard({
  data,
  unavailableNote,
}: {
  data?: { stripeEnabled: boolean; invoices: Invoice[] };
  unavailableNote?: string;
}) {
  const t = useTranslations();
  const fmt = useBillingFormat();
  const list = data?.invoices || [];
  if (list.length === 0) {
    return (
      <div className="rounded-[13px] bg-white border border-slate-200 p-6 text-center">
        <FileText className="w-6 h-6 text-slate-300 mx-auto mb-2" aria-hidden />
        <p className="text-[13px] text-slate-500">
          {t('billingCommerce.noInvoicesYet')}
          <span className="text-slate-400">
            {' '}
            {unavailableNote ?? t('billingCommerce.invoicesAppearAutomatically')}
          </span>
        </p>
      </div>
    );
  }
  return (
    <>
    <ul className="md:hidden list-none m-0 p-0 space-y-2" data-testid="invoice-cards">
      {list.map((inv) => {
        const amount = inv.amountPaidCents || inv.amountDueCents;
        const paid = (inv.status || '').toLowerCase() === 'paid';
        return (
          <li key={inv.id} className="rounded-[13px] bg-white border border-slate-200 p-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-slate-800 [overflow-wrap:anywhere]">{inv.number || inv.id}</p>
                <p className="mt-0.5 text-[12px] text-slate-500">{fmt.date(inv.created)}</p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-[14px] font-medium text-slate-900 tabular-nums">{fmt.cents(amount)}</p>
                <StatusPill kind={paid ? 'ready' : 'attention'} label={t('billingCommerce.invoiceStatusLabel', { status: (inv.status || 'open').toLowerCase() })} />
              </div>
            </div>
            {(inv.hostedInvoiceUrl || inv.invoicePdf) && (
              <div className="mt-3 flex gap-2">
                {inv.hostedInvoiceUrl && (
                  <a href={inv.hostedInvoiceUrl} target="_blank" rel="noopener noreferrer" data-testid="invoice-view"
                    className="flex-1 min-h-[44px] inline-flex items-center justify-center rounded-[10px] border border-slate-200 text-[13px] font-medium text-slate-700 hover:bg-slate-50">
                    {t('billingCommerce.view')}
                  </a>
                )}
                {inv.invoicePdf && (
                  <a href={inv.invoicePdf} target="_blank" rel="noopener noreferrer" data-testid="invoice-pdf"
                    className="flex-1 min-h-[44px] inline-flex items-center justify-center rounded-[10px] border border-slate-200 text-[13px] font-medium text-slate-700 hover:bg-slate-50">
                    {t('billingCommerce.downloadPdf')}
                  </a>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
    <div className="hidden md:block rounded-[13px] bg-white border border-slate-200 overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="text-[12px] font-medium tracking-[.08em] uppercase text-slate-500 border-b border-slate-100">
            <th className="text-left px-4 py-2.5">{t('billingCommerce.date')}</th>
            <th className="text-left px-4 py-2.5">{t('billingCommerce.invoice')}</th>
            <th className="text-right px-4 py-2.5">{t('billingCommerce.amount')}</th>
            <th className="text-left px-4 py-2.5">{t('billingCommerce.status')}</th>
            <th className="text-right px-4 py-2.5">{t('billingCommerce.download')}</th>
          </tr>
        </thead>
        <tbody>
          {list.map((inv) => {
            const amount = inv.amountPaidCents || inv.amountDueCents;
            const paid = (inv.status || '').toLowerCase() === 'paid';
            return (
              <tr key={inv.id} className="border-b border-slate-50 last:border-0">
                <td className="px-4 py-2.5 text-slate-600">{fmt.date(inv.created)}</td>
                <td className="px-4 py-2.5 font-medium text-slate-700">{inv.number || inv.id}</td>
                <td className="px-4 py-2.5 text-right font-medium text-slate-900 tabular-nums">
                  {fmt.cents(amount)}
                </td>
                <td className="px-4 py-2.5">
                  <StatusPill kind={paid ? 'ready' : 'attention'} label={t('billingCommerce.invoiceStatusLabel', { status: (inv.status || 'open').toLowerCase() })} />
                </td>
                <td className="px-4 py-2.5 text-right whitespace-nowrap">
                  {inv.hostedInvoiceUrl && (
                    <a
                      href={inv.hostedInvoiceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium mr-3 underline underline-offset-2"
                      style={{ color: 'var(--brand-primary)' }}
                    >
                      {t('billingCommerce.view')}
                    </a>
                  )}
                  {inv.invoicePdf && (
                    <a
                      href={inv.invoicePdf}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium underline underline-offset-2"
                      style={{ color: 'var(--brand-primary)' }}
                    >
                      PDF
                    </a>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
    </>
  );
}

function TierTile({
  tier,
  currentTier,
  busy,
  onChoose,
  checkoutAvailable,
  withAi = false,
}: {
  tier: TierCard;
  currentTier?: string;
  busy: string | null;
  onChoose: (period: 'monthly' | 'annual') => void;
  checkoutAvailable: boolean;
  /** 2026-10-12 — show (and buy) the VenueOS + AI price of this tier. */
  withAi?: boolean;
}) {
  const t = useTranslations();
  const fmt = useBillingFormat();
  // The plan's words in the operator's language; prices come from the tier.
  const copy = licenseTierCopy(tier, fmt.locale);
  const isCurrent = currentTier === tier.id;
  const isPaid = tier.id === 'MONTHLY' || tier.id === 'ANNUAL';
  const period: 'monthly' | 'annual' = tier.id === 'ANNUAL' ? 'annual' : 'monthly';
  const ai = withAi && isPaid;
  const price =
    tier.id === 'ANNUAL'
      ? fmt.whole(ai && tier.aiAnnualPriceCents != null ? tier.aiAnnualPriceCents : tier.annualPriceCents)
      : fmt.whole(ai && tier.aiMonthlyPriceCents != null ? tier.aiMonthlyPriceCents : tier.monthlyPriceCents);
  const cadence =
    tier.id === 'FREE_TRIAL'
      ? t('billingCommerce.fourteenDays')
      : tier.id === 'ANNUAL'
        ? t('billingCommerce.perScreenPerYear')
        : t('billingCommerce.perScreenPerMonth');

  return (
    <div
      className={`relative rounded-[13px] border p-5 flex flex-col ${
        isCurrent
          ? 'border-emerald-300 bg-emerald-50/40'
          : tier.recommended
            ? 'border-slate-300 bg-white'
            : 'border-slate-200 bg-white'
      }`}
    >
      {tier.recommended && !isCurrent && (
        <div
          className="absolute -top-2.5 left-4 px-2 py-0.5 text-[12px] font-medium rounded-full inline-flex items-center gap-1 bg-[var(--settings-primary,var(--brand-primary))] text-[var(--settings-primary-ink,var(--brand-primary-ink))]"
        >
          <Star className="w-2.5 h-2.5" aria-hidden /> {t('billingCommerce.bestValue')}
        </div>
      )}
      {isCurrent && (
        <div className="absolute -top-2.5 left-4 px-2 py-0.5 bg-emerald-600 text-white text-[12px] font-medium rounded-full inline-flex items-center gap-1">
          <CheckCircle2 className="w-2.5 h-2.5" aria-hidden /> {t('billingCommerce.yourPlan')}
        </div>
      )}
      <div className="font-medium text-slate-900 text-[15px]">
        {copy.name}
        {ai && <span className="ml-1.5 text-[12px] font-semibold text-violet-700">{t('billingAi.withAiBadge')}</span>}
      </div>
      <p className="text-[12px] text-slate-500 leading-snug mt-0.5 mb-4">{copy.blurb}</p>
      <div className="mb-4">
        <span className="text-[26px] font-medium text-slate-900">{price}</span>
        <span className="text-[12px] text-slate-400 ml-1">{cadence}</span>
      </div>
      <ul className="space-y-1.5 mb-5 flex-1">
        {copy.features.map((f) => (
          <li key={f} className="text-[12px] text-slate-600 flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 mt-0.5 flex-shrink-0" aria-hidden /> {f}
          </li>
        ))}
      </ul>
      {isCurrent ? (
        <div className="w-full py-2 text-[13px] font-medium rounded-[10px] bg-emerald-100 text-emerald-800 text-center">
          {t('billingCommerce.currentPlan')}
        </div>
      ) : isPaid && checkoutAvailable ? (
        <button
          type="button"
          onClick={() => onChoose(period)}
          disabled={busy !== null}
          className={settingsButtonClass('primary', 'w-full')}
        >
          {busy === period && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden />}
          {t('billingCommerce.chooseTier', { name: copy.name })}
        </button>
      ) : isPaid ? (
        // Stripe dormant: state the real path instead of a dead button.
        <a
          href={`mailto:${SALES_EMAIL}`}
          className="w-full min-h-[44px] text-[13px] font-medium rounded-[10px] inline-flex items-center justify-center border border-slate-200 text-slate-600 hover:bg-slate-50"
        >
          {t('settings.cc.billing.contactSales')}
        </a>
      ) : (
        <div className="w-full py-2 text-[12px] font-medium rounded-[10px] bg-slate-50 text-slate-400 text-center">
          {t('billingCommerce.defaultNoCard')}
        </div>
      )}
    </div>
  );
}

/** An organisation billed by invoice / PO through ARC, or comp'd: no card, ever. */
function OfflineBillingCard({ account }: { account: BillingAccount }) {
  const t = useTranslations();
  const fmt = useBillingFormat();
  const term = useOfflineTerm(account);
  const invoiceBilled = account.invoiceBilled;
  return (
    <div className="mb-5 rounded-[13px] bg-white border border-slate-200 p-5" data-testid="offline-billing">
      <strong className="block text-[15px] font-medium text-slate-900">
        {invoiceBilled ? t('customerConsole.customerBilling.invoiceTitle') : t('customerConsole.customerBilling.compTitle')}
      </strong>
      <p className="mt-1 text-[13px] leading-[19px] text-slate-600">
        {invoiceBilled ? t('customerConsole.customerBilling.invoiceBody') : t('customerConsole.customerBilling.compBody')}
      </p>
      {(account.poNumber || term) && (
        <dl className="mt-3 grid grid-cols-2 gap-3 text-[13px]">
          {account.poNumber && (
            <div><dt className="text-slate-500">{t('customerConsole.customerBilling.poNumber')}</dt><dd className="font-medium text-slate-900">{account.poNumber}</dd></div>
          )}
          {term && (
            <div><dt className="text-slate-500">{term.label}</dt><dd className="font-medium text-slate-900">{fmt.day(term.date)}</dd></div>
          )}
        </dl>
      )}
      {invoiceBilled && (
        <div id="bill-invoices" className="mt-4 scroll-mt-24">
          <strong className="block text-[13px] font-medium text-slate-900">{t('customerConsole.customerBilling.invoicesTitle')}</strong>
          {account.invoices.length === 0 ? (
            <p className="mt-1 text-[12px] text-slate-500">{t('customerConsole.customerBilling.noInvoices')}</p>
          ) : (
            <>
            <ul className="md:hidden mt-2 list-none m-0 p-0 divide-y divide-slate-100" data-testid="account-invoice-cards">
              {account.invoices.map((inv) => (
                <li key={inv.number} className="py-2.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-slate-800 [overflow-wrap:anywhere]">{inv.number}</p>
                    <p className="mt-0.5 text-[12px] text-slate-500">
                      {fmt.day(inv.sentAt)} · {t('customerConsole.customerBilling.due')} {fmt.day(inv.dueAt)}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-[13px] font-medium text-slate-900 tabular-nums">{fmt.cents(inv.amountCents)}</p>
                    <StatusPill
                      kind={inv.status === 'PAID' ? 'ready' : 'attention'}
                      label={inv.overdue && inv.status === 'SENT' ? t('customerConsole.customerBilling.overdue') : t(`customerConsole.customerBilling.status.${inv.status}`)}
                    />
                  </div>
                </li>
              ))}
            </ul>
            <div className="hidden md:block mt-2 overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="text-[12px] font-medium tracking-[.08em] uppercase text-slate-500 border-b border-slate-100">
                    <th className="text-left py-2 pr-3">{t('billingCommerce.invoice')}</th>
                    <th className="text-left py-2 pr-3">{t('billingCommerce.date')}</th>
                    <th className="text-left py-2 pr-3">{t('customerConsole.customerBilling.due')}</th>
                    <th className="text-right py-2 pr-3">{t('billingCommerce.amount')}</th>
                    <th className="text-left py-2">{t('billingCommerce.status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {account.invoices.map((inv) => (
                    <tr key={inv.number} className="border-b border-slate-50 last:border-0">
                      <td className="py-2 pr-3 font-medium text-slate-700">{inv.number}</td>
                      <td className="py-2 pr-3 text-slate-600">{fmt.day(inv.sentAt)}</td>
                      <td className="py-2 pr-3 text-slate-600">{fmt.day(inv.dueAt)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{fmt.cents(inv.amountCents)}</td>
                      <td className="py-2">
                        <StatusPill
                          kind={inv.status === 'PAID' ? 'ready' : 'attention'}
                          label={inv.overdue && inv.status === 'SENT' ? t('customerConsole.customerBilling.overdue') : t(`customerConsole.customerBilling.status.${inv.status}`)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
