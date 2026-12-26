"use client";

/**
 * Customer management console — the customer detail view (license & billing, suspension, owner
 * link, ARC invoices, locations, admins, audited history). Rendered by /super/customers/[id].
 */
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  ArrowLeft,
  Check,
  Link2,
  Loader2,
  PauseCircle,
  PlayCircle,
} from "lucide-react";
import { appConfirm, appPrompt } from "@/components/ui/app-dialog";
import type { AppLocale } from "@/i18n/config";
import { localizedRoleLabel } from "@/i18n/vertical-copy";
import { OneTimeLink } from "./OneTimeLink";
export { OneTimeLink } from "./OneTimeLink";
import {
  CustomerPaymentCard,
  CustomerInviteCard,
  CustomerBrandingCard,
  CustomerLocationsCard,
} from "./CustomerWorkspacePanels";
import { ConsoleSelect } from "@/components/super/ConsoleSelect";
import { customerListAddress, returnToCustomerList } from "@/lib/customer-list-memory";
import { CustomerActivity } from "./CustomerActivity";
import { CustomerApprovalNote } from "./CustomerApprovalNote";
import { InvoiceActions } from "./InvoiceActions";
import { InvoiceStatusButtons } from "./InvoiceStatusButtons";
import { SupportAccessCard } from "./SupportAccessCard";
import {
  useChangeCustomerCardScreens,
  useCreateInvoice,
  useIssueStarterLink,
  useMarkPaidYear,
  useSendOwnerInvite,
  useSuspendCustomer,
  useUpdateCustomerLicense,
} from "@/hooks/use-customer-console";
import {
  BILLING_MODES,
  PLANS,
  TONE_CLASSES,
  formatDate,
  fromDateInput,
  isInvoiceBilled,
  parseDollarsToCents,
  statusTone,
  toDateInput,
  type CustomerDetail,
} from "@/lib/customer-console";

const INPUT =
  "w-full min-h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900";
const LABEL =
  "block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1";
const CARD = "bg-white rounded-2xl border border-slate-200 p-4 sm:p-5";
const BTN =
  "inline-flex items-center justify-center gap-2 min-h-10 px-4 rounded-lg text-sm font-semibold disabled:opacity-50";

const errMessage = (e: unknown, fallback: string) =>
  e instanceof Error && e.message ? e.message : fallback;

const addressTab = () => window.location.hash.replace("#customer-", "");
const onAddressTab = (changed: () => void) => {
  window.addEventListener("hashchange", changed);
  return () => window.removeEventListener("hashchange", changed);
};

export function CustomerView({ c }: { c: CustomerDetail }) {
  const t = useTranslations("customerConsole");
  const locale = useLocale();
  const tb = useTranslations("businessConsole");
  const sections = [
    "billing",
    "locations",
    "people",
    "branding",
    "access",
    "activity",
  ] as const;
  // The tab the address names. Read as a store, because a link inside the app draws this page
  // before the address has changed: React reads it once more when the page is there.
  const named = useSyncExternalStore(onAddressTab, addressTab, () => "");
  const [chosen, setSection] = useState("");
  const section = chosen || (sections.some((key) => key === named) ? named : "billing");
  const selectSection = (key: string) => {
    setSection(key);
    window.history.replaceState(null, "", `#customer-${key}`);
  };
  // On a phone the row of tabs is wider than the window: the chosen one is brought into sight.
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = tabs.current;
    const tab = document.getElementById(`customer-tab-${section}`);
    if (!row || !tab) return;
    const at = row.getBoundingClientRect();
    const box = tab.getBoundingClientRect();
    row.scrollLeft += box.left - at.left - (at.width - box.width) / 2;
  }, [section]);
  const openAccess = () => {
    selectSection("access");
    document.getElementById("customer-tab-access")?.focus();
  };
  return (
    <div className="min-h-screen bg-slate-50 px-4 py-6 sm:px-6">
      <div className="max-w-5xl mx-auto space-y-4">
        <Link
          href={customerListAddress()}
          onClick={returnToCustomerList}
          className="inline-flex items-center gap-1.5 min-h-10 text-sm font-semibold text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden /> {t("detail.back")}
        </Link>
        <header className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold text-slate-900 break-words">
              {c.name}
            </h1>
            <p className="text-sm text-slate-500">
              {t("detail.accountUrl")}: /{c.slug} ·{" "}
              {t("detail.added", { date: formatDate(c.createdAt, locale) })}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${TONE_CLASSES[statusTone(c.status)]}`}
            >
              {t(`status.${c.status}`)}
            </span>
            <span className="text-sm text-slate-600 tabular-nums">
              {t("detail.screensInUse")}: <strong>{c.seatsUsed}</strong> /{" "}
              {c.license?.seatLimit ?? "—"}
            </span>
          </div>
        </header>

        <div
          ref={tabs}
          role="tablist"
          aria-label={tb("customerSections")}
          className="flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1 text-sm font-medium text-slate-600"
        >
          {sections.map((key, index) => (
            <button
              type="button"
              role="tab"
              id={`customer-tab-${key}`}
              aria-selected={section === key}
              aria-controls={`customer-panel-${key}`}
              tabIndex={section === key ? 0 : -1}
              key={key}
              onClick={() => selectSection(key)}
              onKeyDown={(e) => {
                let next = index;
                if (e.key === "ArrowRight")
                  next = (index + 1) % sections.length;
                else if (e.key === "ArrowLeft")
                  next = (index + sections.length - 1) % sections.length;
                else if (e.key === "Home") next = 0;
                else if (e.key === "End") next = sections.length - 1;
                else return;
                e.preventDefault();
                selectSection(sections[next]);
                document
                  .getElementById(`customer-tab-${sections[next]}`)
                  ?.focus();
              }}
              className="inline-flex min-h-10 shrink-0 items-center rounded-lg px-3 hover:bg-indigo-50 hover:text-indigo-700 aria-selected:bg-indigo-50 aria-selected:text-indigo-700"
            >
              {tb(key)}
            </button>
          ))}
        </div>
        <div
          role="tabpanel"
          id="customer-panel-billing"
          aria-labelledby="customer-tab-billing"
          hidden={section !== "billing"}
          className="space-y-4"
        >
          <PaidYearCard c={c} />
          <CustomerPaymentCard c={c} />
          <LicenseCard
            key={`${c.id}-${c.license?.packageName}-${c.license?.pooledSeats}`}
            c={c}
          />
          <InvoicesCard c={c} />
        </div>
        <div
          role="tabpanel"
          id="customer-panel-locations"
          aria-labelledby="customer-tab-locations"
          hidden={section !== "locations"}
          className="space-y-4"
        >
          <CustomerApprovalNote c={c} onOpenAccess={openAccess} />
          <CustomerLocationsCard c={c} />
        </div>
        <div
          role="tabpanel"
          id="customer-panel-branding"
          aria-labelledby="customer-tab-branding"
          hidden={section !== "branding"}
          className="space-y-4"
        >
          <CustomerApprovalNote c={c} onOpenAccess={openAccess} />
          <CustomerBrandingCard c={c} />
        </div>
        <div
          role="tabpanel"
          id="customer-panel-access"
          aria-labelledby="customer-tab-access"
          hidden={section !== "access"}
          className="space-y-4"
        >
          <SupportAccessCard orgId={c.id} orgName={c.name} orgSlug={c.slug} />
          <SuspensionCard c={c} />
        </div>
        <div
          role="tabpanel"
          id="customer-panel-people"
          aria-labelledby="customer-tab-people"
          hidden={section !== "people"}
          className="space-y-4"
        >
          <CustomerApprovalNote c={c} onOpenAccess={openAccess} />
          <CustomerInviteCard c={c} />
          <OwnerLinkCard c={c} />
          <div className="grid gap-4 md:grid-cols-2">
            <section className={CARD}>
              <h2 className="font-semibold text-slate-900 mb-2">
                {t("detail.adminsSection")}
              </h2>
              <ul className="divide-y divide-slate-100 text-sm">
                {c.admins.map((a) => {
                  // The role as the app names it. Before the set-up link is used
                  // there is no address to show, so the role leads.
                  const role = a.atLocation
                    ? t("detail.atLocation")
                    : localizedRoleLabel(locale as AppLocale, a.role);
                  const who = a.email ?? a.name;
                  return (
                    <li key={a.id} className="py-2">
                      <div className="break-all">{who ?? role}</div>
                      <div className="text-xs text-slate-500">
                        {[who && role, a.awaitingSetup && t("detail.awaitingSetup")]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>
        </div>
        <section
          role="tabpanel"
          id="customer-panel-activity"
          aria-labelledby="customer-tab-activity"
          hidden={section !== "activity"}
          className={CARD}
        >
          <h2 className="font-semibold text-slate-900 mb-2">
            {t("detail.activitySection")}
          </h2>
          {c.activity.length === 0 ? (
            <p className="text-sm text-slate-500">{t("detail.noActivity")}</p>
          ) : (
            <CustomerActivity rows={c.activity} />
          )}
        </section>
      </div>
    </div>
  );
}

/** Contracts are invoiced a year at a time: one button turns the account on, or renews it, for 12 months. */
function PaidYearCard({ c }: { c: CustomerDetail }) {
  const t = useTranslations("customerConsole");
  const locale = useLocale();
  const pay = useMarkPaidYear(c.id);
  const lic = c.license;
  const openInvoices = c.invoices.filter(
    (i) => i.status === "SENT" || i.status === "PAST_DUE",
  );
  // The newest open invoice, until another is chosen. One added while this page is open is the one
  // being paid now, so it is picked even after a choice (2026-12-26: it needed a reload).
  const [choice, setChoice] = useState(() => ({
    id: openInvoices.at(-1)?.id ?? "",
    seen: openInvoices.map((i) => i.id),
  }));
  const invoiceId =
    openInvoices.filter((i) => !choice.seen.includes(i.id)).at(-1)?.id ?? choice.id;
  const setInvoiceId = (id: string) =>
    setChoice({ id, seen: openInvoices.map((i) => i.id) });
  const [error, setError] = useState("");
  const [openedAt] = useState(() => Date.now());
  if (!lic || lic.stripeManaged || lic.billingMode === "COMP") return null;

  // Only a paid term has an end date. While it runs, paying adds a year to it; otherwise the year starts today.
  const renewal = lic.contractRenewalDate;
  const end = lic.expiresAt === undefined ? renewal : lic.expiresAt;
  const running = !!end && new Date(end).getTime() > openedAt;
  // The invoice just settled drops out of the list; never send one that is no longer open.
  const invoice = openInvoices.find((i) => i.id === invoiceId) ?? null;
  const action = running ? t("detail.renewYear") : t("detail.paidYear");

  const submit = async () => {
    setError("");
    const ok = await appConfirm({
      title: `${action}: ${c.name}`,
      message:
        (running
          ? t("detail.paidYearConfirmExtend", { date: formatDate(end, locale) })
          : t("detail.paidYearConfirmStart")) +
        (invoice
          ? ` ${t("detail.paidYearConfirmInvoice", { number: invoice.number })}`
          : ""),
      confirmLabel: action,
    });
    if (!ok) return;
    try {
      await pay.mutateAsync({
        currentRenewalDate: renewal,
        currentExpiresAt: lic.expiresAt,
        invoiceId: invoice?.id ?? null,
      });
    } catch (err) {
      setError(errMessage(err, t("detail.genericError")));
    }
  };

  return (
    <section className={CARD}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-semibold text-slate-900">
            {t("detail.paidYearSection")}
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            {!end
              ? renewal
                ? t(new Date(renewal).getTime() < openedAt ? "detail.renewalPassed" : "detail.renewalNotPaid", {
                    date: formatDate(renewal, locale),
                  })
                : t("detail.paidYearNone")
              : running
                ? t("detail.paidThrough", { date: formatDate(end, locale) })
                : t("detail.paidEnded", { date: formatDate(end, locale) })}
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          {openInvoices.length > 0 && (
            <label>
              <span className={LABEL}>{t("detail.paidYearInvoice")}</span>
              <ConsoleSelect
                value={invoice?.id ?? ""}
                onChange={(e) => setInvoiceId(e.target.value)}
              >
                <option value="">{t("detail.paidYearNoInvoice")}</option>
                {openInvoices.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.number}
                  </option>
                ))}
              </ConsoleSelect>
            </label>
          )}
          <button
            type="button"
            className={`${BTN} bg-indigo-600 text-white`}
            disabled={pay.isPending}
            onClick={submit}
          >
            {pay.isPending && (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden />
            )}
            {action}
          </button>
        </div>
      </div>
      {(end || !renewal) && (
        <p className="text-xs text-slate-500 mt-3">
          {t("detail.paidYearNote")}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-rose-700 mt-2">
          {error}
        </p>
      )}
    </section>
  );
}

function LicenseCard({ c }: { c: CustomerDetail }) {
  const t = useTranslations("customerConsole");
  const tc = useTranslations("ownerCustomer.cancel");
  const update = useUpdateCustomerLicense(c.id);
  const cardScreens = useChangeCustomerCardScreens(c.id);
  const tb = useTranslations("businessConsole");
  const [packageName, setPackageName] = useState(c.license?.packageName ?? "");
  const [packagePrice, setPackagePrice] = useState(
    c.license?.packagePriceCents == null
      ? ""
      : (c.license.packagePriceCents / 100).toFixed(2),
  );
  const [pooled, setPooled] = useState(!!c.license?.pooledSeats);
  const lic = c.license;
  const [seatLimit, setSeatLimit] = useState(String(lic?.seatLimit ?? 0));
  const [price, setPrice] = useState(
    lic?.monthlyPriceCents != null
      ? (lic.monthlyPriceCents / 100).toFixed(2)
      : "",
  );
  const [plan, setPlan] = useState(
    lic?.plan === "MONTHLY" ? "MONTHLY" : "ANNUAL",
  );
  const [billingMode, setBillingMode] = useState<string>(
    lic?.billingMode ?? "INVOICE",
  );
  const [status, setStatus] = useState(
    lic?.status && lic.status !== "SUSPENDED" ? lic.status : "ACTIVE",
  );
  const [renewal, setRenewal] = useState(
    toDateInput(lic?.contractRenewalDate ?? null),
  );
  // "Paid 12 months" (the card above) changes these on the server. Follow it, or saving this form
  // afterwards would write the old renewal date back.
  const serverTerm = lic?.contractRenewalDate ?? null;
  const [shownTerm, setShownTerm] = useState(serverTerm);
  if (serverTerm !== shownTerm) {
    setShownTerm(serverTerm);
    setRenewal(toDateInput(serverTerm));
    setPlan(lic?.plan === "MONTHLY" ? "MONTHLY" : "ANNUAL");
    setBillingMode(lic?.billingMode ?? "INVOICE");
    setStatus(
      lic?.status && lic.status !== "SUSPENDED" ? lic.status : "ACTIVE",
    );
  }
  const [po, setPo] = useState(lic?.poNumber ?? "");
  const [notes, setNotes] = useState(lic?.notes ?? "");
  // 2026-10-12 — the enterprise AI toggle (VenueOS + AI on an invoice / PO / comp license).
  const [aiIncluded, setAiIncluded] = useState<boolean>(!!lic?.aiIncluded);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const stripe = !!lic?.stripeManaged;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSaved(false);
    const seats = Number(seatLimit);
    if (!/^\d+$/.test(seatLimit.trim()) || !Number.isInteger(seats))
      return setError(t("detail.invalidSeats"));
    const cents = parseDollarsToCents(price);
    if (cents === "invalid") return setError(t("detail.invalidPrice"));
    const body: Record<string, unknown> = {
      ...(!stripe ? { seatLimit: seats } : {}),
      // Untouched, the stored moment goes back as it is: saving a note never moves the paid term.
      renewalDate:
        renewal === toDateInput(serverTerm) ? serverTerm : fromDateInput(renewal),
      poNumber: po,
      notes,
    };
    if (!stripe) {
      const packageCents = parseDollarsToCents(packagePrice);
      if (packageCents === "invalid") return setError(t("detail.invalidPrice"));
      body.packageName = packageName.trim() || null;
      body.packagePriceCents = packageCents;
      body.pooledSeats = billingMode !== "CARD" && pooled;
      body.monthlyPriceCents = cents;
      body.plan = plan;
      body.billingMode = billingMode;
      // A card customer's AI comes from their Stripe price; the API refuses a toggle there.
      if (aiIncluded !== !!lic?.aiIncluded) body.aiIncluded = aiIncluded;
    }
    if (lic?.status !== "SUSPENDED") body.status = status;
    if (body.status === "CANCELLED" && lic?.status !== "CANCELLED") {
      const ok = await appConfirm({
        title: tc("title", { name: c.name }),
        message: tc("body"),
        confirmLabel: tc("yes"),
        tone: "danger",
      });
      if (!ok) return;
    }
    try {
      await update.mutateAsync(body);
      setSaved(true);
    } catch (err) {
      setError(errMessage(err, t("detail.genericError")));
    }
  };

  const note = stripe
    ? t("detail.stripeManaged")
    : billingMode === "COMP"
      ? t("detail.compNote")
      : isInvoiceBilled(billingMode)
        ? t("detail.invoiceNote")
        : t("detail.cardNote");

  return (
    <form className={CARD} onSubmit={save} aria-labelledby="lic-h">
      <h2 id="lic-h" className="font-semibold text-slate-900">
        {t("detail.licenseSection")}
      </h2>
      {!lic && (
        <p className="text-sm text-slate-500 mt-1">
          {t("detail.noLicenseYet")}
        </p>
      )}
      <p className="text-sm text-slate-600 mt-1">{note}</p>
      {stripe ? (
        <div className="mt-3 rounded-xl border border-indigo-100 bg-indigo-50 p-3">
          <p className="text-xs text-indigo-900">{tb("cardQuantityHint")}</p>
          <button
            type="button"
            className={`${BTN} mt-2 bg-indigo-600 text-white`}
            disabled={cardScreens.isPending}
            onClick={async () => {
              setError("");
              const quantity = Number(seatLimit);
              if (!/^\d+$/.test(seatLimit) || quantity < 1) {
                setError(t("detail.invalidSeats"));
                return;
              }
              if (
                !(await appConfirm({
                  title: tb("cardQuantityTitle"),
                  message: tb("cardQuantityHint"),
                  confirmLabel: tb("updateCardQuantity"),
                }))
              )
                return;
              try {
                await cardScreens.mutateAsync({
                  quantity,
                  confirmProration: true,
                });
                setSaved(true);
              } catch (err) {
                setError(errMessage(err, t("detail.genericError")));
              }
            }}
          >
            {tb("updateCardQuantity")}
          </button>
        </div>
      ) : null}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label>
          <span className={LABEL}>{tb("packageName")}</span>
          <input
            className={INPUT}
            disabled={stripe}
            value={packageName}
            onChange={(e) => setPackageName(e.target.value)}
          />
        </label>
        <label>
          <span className={LABEL}>{tb("packagePrice")}</span>
          <input
            className={INPUT}
            disabled={stripe || billingMode === "COMP"}
            value={packagePrice}
            onChange={(e) => setPackagePrice(e.target.value)}
            inputMode="decimal"
            placeholder={tb("perScreenDefault")}
          />
        </label>
      </div>
      <p className="mt-2 text-xs text-slate-500">{tb("packagePriceHint")}</p>
      <label
        aria-label={tb("pooledBilling")}
        className="mt-3 flex min-h-10 items-start gap-2 text-sm"
      >
        <input
          type="checkbox"
          className="mt-1"
          checked={pooled}
          disabled={stripe || billingMode === "CARD"}
          onChange={(e) => setPooled(e.target.checked)}
        />
        <span>
          <span className="font-medium">{tb("pooledBilling")}</span>
          <span className="block text-xs text-slate-500">
            {tb("pooledBillingHint")}
          </span>
        </span>
      </label>
      <div className="grid gap-3 mt-4 sm:grid-cols-2 lg:grid-cols-4">
        <label>
          <span className={LABEL}>{t("detail.seatLimit")}</span>
          <input
            className={INPUT}
            inputMode="numeric"
            value={seatLimit}
            onChange={(e) => setSeatLimit(e.target.value)}
          />
        </label>
        <label>
          <span className={LABEL}>{t("detail.pricePerScreen")}</span>
          <input
            className={INPUT}
            inputMode="decimal"
            value={price}
            disabled={stripe || billingMode === "COMP"}
            onChange={(e) => setPrice(e.target.value)}
            placeholder="20.00"
          />
        </label>
        <label>
          <span className={LABEL}>{t("detail.planLabel")}</span>
          <ConsoleSelect
            value={plan}
            disabled={stripe}
            onChange={(e) => setPlan(e.target.value as "MONTHLY" | "ANNUAL")}
          >
            {PLANS.map((p) => (
              <option key={p} value={p}>
                {t(`plan.${p}`)}
              </option>
            ))}
          </ConsoleSelect>
        </label>
        <label>
          <span className={LABEL}>{t("detail.billingMethod")}</span>
          <ConsoleSelect
            value={billingMode}
            disabled={stripe}
            onChange={(e) => setBillingMode(e.target.value)}
          >
            {BILLING_MODES.map((m) => (
              <option key={m} value={m}>
                {t(`billing.${m}`)}
              </option>
            ))}
          </ConsoleSelect>
        </label>
        <label>
          <span className={LABEL}>{t("detail.renewalDate")}</span>
          <input
            type="date"
            className={INPUT}
            value={renewal}
            onChange={(e) => setRenewal(e.target.value)}
          />
        </label>
        <label>
          <span className={LABEL}>{t("detail.poNumber")}</span>
          <input
            className={INPUT}
            value={po}
            onChange={(e) => setPo(e.target.value)}
          />
        </label>
        <label>
          <span className={LABEL}>{t("detail.licenseStatusLabel")}</span>
          <ConsoleSelect
            value={lic?.status === "SUSPENDED" ? "SUSPENDED" : status}
            disabled={lic?.status === "SUSPENDED"}
            onChange={(e) => setStatus(e.target.value)}
          >
            {lic?.status === "SUSPENDED" && (
              <option value="SUSPENDED">{t("licenseStatus.SUSPENDED")}</option>
            )}
            {(["ACTIVE", "PAST_DUE", "CANCELLED"] as const).map((s) => (
              <option key={s} value={s}>
                {t(`licenseStatus.${s}`)}
              </option>
            ))}
          </ConsoleSelect>
        </label>
      </div>
      <label
        className="mt-3 flex items-start gap-2.5"
        data-testid="customer-ai-toggle"
        aria-label={t("detail.aiIncluded")}
      >
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 accent-violet-600"
          checked={aiIncluded}
          disabled={stripe}
          onChange={(e) => setAiIncluded(e.target.checked)}
        />
        <span className="text-sm">
          <span className="font-medium text-slate-900">
            {t("detail.aiIncluded")}
          </span>
          <span className="block text-slate-500">
            {stripe ? t("detail.aiIncludedStripe") : t("detail.aiIncludedHint")}
          </span>
        </span>
      </label>
      <label className="block mt-3">
        <span className={LABEL}>{t("detail.notes")}</span>
        <textarea
          className={`${INPUT} py-2 min-h-20`}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-rose-700 mt-2">
          {error}
        </p>
      )}
      <div className="flex items-center gap-3 mt-3">
        <button
          type="submit"
          disabled={update.isPending}
          className={`${BTN} bg-slate-900 text-white`}
        >
          {update.isPending ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden />{" "}
              {t("detail.saving")}
            </>
          ) : (
            t("detail.save")
          )}
        </button>
        {saved && (
          <span
            role="status"
            className="text-sm text-emerald-700 inline-flex items-center gap-1"
          >
            <Check className="w-4 h-4" aria-hidden />
            {t("detail.saved")}
          </span>
        )}
      </div>
    </form>
  );
}

function SuspensionCard({ c }: { c: CustomerDetail }) {
  const t = useTranslations("customerConsole");
  const locale = useLocale();
  const mutate = useSuspendCustomer(c.id);
  const [error, setError] = useState("");
  const suspended = c.license?.status === "SUSPENDED";
  const act = async () => {
    setError("");
    try {
      if (suspended) {
        if (
          !(await appConfirm({
            title: t("detail.reactivateConfirmTitle", { name: c.name }),
            message: t("detail.reactivateExplain"),
            confirmLabel: t("detail.reactivate"),
          }))
        )
          return;
        await mutate.mutateAsync({ suspend: false });
      } else {
        const reason = await appPrompt({
          title: t("detail.suspendConfirmTitle", { name: c.name }),
          message: t("detail.suspendExplain"),
          placeholder: t("detail.reasonLabel"),
          confirmLabel: t("detail.suspend"),
        });
        if (reason === null) return;
        await mutate.mutateAsync({ suspend: true, reason });
      }
    } catch (err) {
      setError(errMessage(err, t("detail.genericError")));
    }
  };
  return (
    <section className={CARD}>
      <h2 className="font-semibold text-slate-900">
        {t("detail.suspendSection")}
      </h2>
      <p className="text-sm text-slate-600 mt-1">
        {t("detail.suspendExplain")}
      </p>
      {suspended && (
        <p className="text-sm text-rose-700 mt-2">
          {t("detail.suspendedSince", {
            date: formatDate(c.license?.suspendedAt, locale),
          })}
          {c.license?.suspendReason ? ` — ${c.license.suspendReason}` : ""}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-rose-700 mt-2">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={act}
        disabled={mutate.isPending || !c.license}
        className={`${BTN} mt-3 ${suspended ? "bg-emerald-600 text-white" : "border border-rose-300 text-rose-700 bg-white"}`}
      >
        {suspended ? (
          <PlayCircle className="w-4 h-4" aria-hidden />
        ) : (
          <PauseCircle className="w-4 h-4" aria-hidden />
        )}
        {suspended ? t("detail.reactivate") : t("detail.suspend")}
      </button>
    </section>
  );
}

function OwnerLinkCard({ c }: { c: CustomerDetail }) {
  const t = useTranslations("customerConsole");
  const locale = useLocale();
  const issue = useIssueStarterLink(c.id);
  const emailInvite = useSendOwnerInvite(c.id);
  const tb = useTranslations("businessConsole");
  const to = useTranslations("ownerCustomer.ownerLink");
  // Whom the current link was made for, when it went by e-mail. The list of changes is the only
  // place that says so; without it the page says only what is certain.
  const mailed = c.activity.find(
    (a) =>
      a.action === "CUSTOMER_STARTER_EMAIL_REQUESTED" &&
      typeof a.details?.email === "string" &&
      !!a.at &&
      (!c.starterLogin?.createdAt || a.at >= c.starterLogin.createdAt),
  );
  const mailedTo = (mailed?.details?.email as string | undefined) ?? "";
  const [typed, setTyped] = useState<string | null>(null);
  const ownerEmail = typed ?? mailedTo;
  const [delivered, setDelivered] = useState<{ to: string; ok: boolean } | null>(null);
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(
    null,
  );
  const [error, setError] = useState("");
  const s = c.starterLogin;
  const state = !s
    ? t("detail.starterNone")
    : s.state === "set_up"
      ? s.ownerEmail
        ? t("detail.starterSetUp", { email: s.ownerEmail })
        : t("detail.starterSetUpNoEmail")
      : s.state === "claimed"
        ? t("detail.starterClaimed")
        : s.state === "expired"
          ? t("detail.starterExpired")
          : mailed
            ? to("madeFor", { email: mailedTo, date: formatDate(mailed.at, locale) })
            : to("unused");
  const create = async () => {
    setError("");
    try {
      setLink(await issue.mutateAsync(undefined as never));
    } catch (err) {
      setError(errMessage(err, t("detail.genericError")));
    }
  };
  return (
    <section className={CARD}>
      <h2 className="font-semibold text-slate-900">
        {t("detail.ownerSection")}
      </h2>
      <p className="text-sm text-slate-600 mt-1">
        {state}
        {s?.state === "pending" && s.expiresAt && (
          <>
            {" "}
            {t("detail.expiresOn", { date: formatDate(s.expiresAt, locale) })}
          </>
        )}
      </p>
      {s?.state !== "set_up" ? (
        <form
          className="mt-3 flex flex-col items-end gap-2 sm:flex-row"
          onSubmit={async (e) => {
            e.preventDefault();
            setError("");
            setDelivered(null);
            try {
              const result = await emailInvite.mutateAsync({
                email: ownerEmail.trim(),
              });
              setLink(result);
              setDelivered({ to: ownerEmail.trim(), ok: result.emailDelivered });
            } catch (err) {
              setError(errMessage(err, t("detail.genericError")));
            }
          }}
        >
          <label className="w-full text-xs font-medium text-slate-600">
            {to("email")}
            <input
              type="email"
              required
              value={ownerEmail}
              onChange={(e) => setTyped(e.target.value)}
              className={`${INPUT} mt-1`}
            />
          </label>
          <button
            type="submit"
            disabled={emailInvite.isPending}
            className={`${BTN} shrink-0 bg-indigo-600 text-white`}
          >
            {tb("sendInvite")}
          </button>
        </form>
      ) : null}
      {delivered ? (
        <p
          role={delivered.ok ? "status" : "alert"}
          className={`mt-2 text-sm ${delivered.ok ? "text-emerald-700" : "text-rose-700"}`}
        >
          {to(delivered.ok ? "sentTo" : "notSent", { email: delivered.to })}
        </p>
      ) : null}
      {link ? (
        <OneTimeLink url={link.url} expiresAt={link.expiresAt} />
      ) : (
        s?.state !== "set_up" && (
          <>
            <button
              type="button"
              onClick={create}
              disabled={issue.isPending}
              className={`${BTN} mt-3 border border-slate-300 bg-white text-slate-800`}
            >
              <Link2 className="w-4 h-4" aria-hidden /> {t("detail.newLink")}
            </button>
            <p className="text-xs text-slate-500 mt-1">
              {t("detail.newLinkHint")}
            </p>
          </>
        )
      )}
      {error && (
        <p role="alert" className="text-sm text-rose-700 mt-2">
          {error}
        </p>
      )}
    </section>
  );
}

export function InvoicesCard({ c }: { c: CustomerDetail }) {
  const t = useTranslations("customerConsole");
  const locale = useLocale();
  const create = useCreateInvoice(c.id);
  const [number, setNumber] = useState("");
  const [amount, setAmount] = useState("");
  const [due, setDue] = useState("");
  const [error, setError] = useState("");
  const invoiceBilled = isInvoiceBilled(c.license?.billingMode);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!number.trim()) return setError(t("detail.invoiceNumberRequired"));
    const cents = parseDollarsToCents(amount);
    if (cents === "invalid" || cents === null)
      return setError(t("detail.invoiceAmountInvalid"));
    try {
      await create.mutateAsync({
        number: number.trim(),
        amountCents: cents,
        dueAt: fromDateInput(due),
      });
      setNumber("");
      setAmount("");
      setDue("");
    } catch (err) {
      setError(errMessage(err, t("detail.genericError")));
    }
  };
  const money = (i: CustomerDetail["invoices"][number]) =>
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency: i.currency,
    }).format(i.amountCents / 100);
  return (
    <section className={CARD}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold text-slate-900">
          {t("detail.invoicesSection")}
        </h2>
        <Link
          href="/super/invoices"
          className="text-sm font-semibold text-indigo-700"
        >
          {t("workspace.allInvoices")} →
        </Link>
      </div>
      {!invoiceBilled && (
        <p className="text-sm text-slate-500 mt-1">
          {t("detail.invoicesOnlyInvoice")}
        </p>
      )}
      {c.invoices.length === 0 ? (
        invoiceBilled && (
          <p className="text-sm text-slate-500 mt-2">
            {t("detail.noInvoices")}
          </p>
        )
      ) : (
        <div className="overflow-x-auto mt-3">
          <table className="w-full text-sm min-w-[640px]">
            <thead>
              <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500 border-b border-slate-100">
                <th className="py-2 pr-3">{t("detail.invoiceNumber")}</th>
                <th className="py-2 pr-3">{t("detail.amount")}</th>
                <th className="py-2 pr-3">{t("detail.sent")}</th>
                <th className="py-2 pr-3">{t("detail.due")}</th>
                <th className="py-2 pr-3">{t("detail.invoiceStatusLabel")}</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {c.invoices.map((i) => (
                <tr
                  key={i.id}
                  className="border-b border-slate-50 last:border-0"
                  data-testid="invoice-row"
                >
                  <td className="py-2 pr-3 font-medium">
                    {i.number}
                    <InvoiceActions customerId={c.id} invoice={i} />
                  </td>
                  <td className="py-2 pr-3 tabular-nums">
                    {money(i)}
                  </td>
                  <td className="py-2 pr-3">{formatDate(i.sentAt, locale)}</td>
                  <td className="py-2 pr-3">{formatDate(i.dueAt, locale)}</td>
                  <td className="py-2 pr-3">
                    {t(`detail.invoiceStatus.${i.status}`)}
                    {i.overdue && i.status === "SENT" && (
                      <span className="ml-1 text-amber-700">
                        · {t("detail.overdue")}
                      </span>
                    )}
                    {i.status === "PAID" && i.paidAt && (
                      <span className="text-slate-500">
                        {" "}
                        · {formatDate(i.paidAt, locale)}
                      </span>
                    )}
                  </td>
                  <td className="py-2 text-right whitespace-nowrap">
                    <InvoiceStatusButtons customerId={c.id} customerName={c.name} invoice={i} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {invoiceBilled && (
        <form
          onSubmit={add}
          className="grid gap-2 mt-3 sm:grid-cols-4 items-end"
        >
          <label>
            <span className={LABEL}>{t("detail.invoiceNumber")}</span>
            <input
              className={INPUT}
              value={number}
              onChange={(e) => setNumber(e.target.value)}
            />
          </label>
          <label>
            <span className={LABEL}>{t("detail.amount")}</span>
            <input
              className={INPUT}
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <label>
            <span className={LABEL}>{t("detail.due")}</span>
            <input
              type="date"
              className={INPUT}
              value={due}
              onChange={(e) => setDue(e.target.value)}
            />
          </label>
          <button
            type="submit"
            disabled={create.isPending}
            className={`${BTN} bg-slate-900 text-white`}
          >
            {t("detail.addInvoice")}
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="text-sm text-rose-700 mt-2">
          {error}
        </p>
      )}
    </section>
  );
}
