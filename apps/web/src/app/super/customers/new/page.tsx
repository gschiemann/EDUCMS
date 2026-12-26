"use client";

/**
 * /super/customers/new — create a customer organization: name + industry + licenses + billing
 * method (+ optional owner name and brand colors) → POST /super/customers, which creates the
 * organization, its license, its branding, and a starter owner reachable ONLY through the
 * single-use link shown here. The 30-second path: name, industry, screens, Create, Copy link.
 */
import Link from "next/link";
import { useBusinessHydrated } from "@/hooks/use-customer-console";
import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { AlertCircle, ArrowLeft, Loader2 } from "lucide-react";
import { ConsoleSelect } from "@/components/super/ConsoleSelect";
import { useAppStore } from "@/lib/store";
import { apiFetch } from "@/lib/api-client";
import { useCreateCustomer } from "@/hooks/use-customer-console";
import { OneTimeLink } from "@/components/super/customers/OneTimeLink";
import {
  BILLING_MODES,
  PLANS,
  VERTICAL_IDS,
  fromDateInput,
  parseDollarsToCents,
} from "@/lib/customer-console";

const INPUT =
  "w-full min-h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900";
const LABEL =
  "block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1";

/** "Create another" mounts a NEW form, so no field can keep the last customer's value. */
export default function NewCustomerPage() {
  const [round, setRound] = useState(0);
  return (
    <NewCustomerForm key={round} onAnother={() => setRound((n) => n + 1)} />
  );
}

function NewCustomerForm({ onAnother }: { onAnother: () => void }) {
  const t = useTranslations("customerConsole");
  const tb = useTranslations("businessConsole");
  const user = useAppStore((s) => s.user);
  const mounted = useBusinessHydrated();
  const create = useCreateCustomer();

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [vertical, setVertical] = useState("K12");
  const [seatLimit, setSeatLimit] = useState("10");
  const [price, setPrice] = useState("20.00");
  const [plan, setPlan] = useState<"MONTHLY" | "ANNUAL">("ANNUAL");
  const [billingMode, setBillingMode] = useState("INVOICE");
  const [po, setPo] = useState("");
  const [renewal, setRenewal] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [delivery, setDelivery] = useState<"sent" | "failed" | null>(null);
  const [packageName, setPackageName] = useState("");
  const [packagePrice, setPackagePrice] = useState("");
  const [pooled, setPooled] = useState(false);
  const [ownerFirst, setOwnerFirst] = useState("");
  const [ownerLast, setOwnerLast] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [useColors, setUseColors] = useState(false);
  const [primary, setPrimary] = useState("#1d4ed8");
  const [accent, setAccent] = useState("#f59e0b");
  const [error, setError] = useState("");
  // One customer per form: held from the first press until the invitation has
  // been sent too. The ref stops a second press in the same moment, before the
  // button has been drawn as switched off.
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [done, setDone] = useState<{
    id: string;
    name: string;
    url: string;
    expiresAt: string;
  } | null>(null);

  if (!mounted) return null;
  if (user?.role !== "SUPER_ADMIN") {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center max-w-sm">
          <AlertCircle
            className="w-10 h-10 text-rose-500 mx-auto mb-3"
            aria-hidden
          />
          <h1 className="text-lg font-bold text-slate-900">
            {t("ownerOnlyTitle")}
          </h1>
          <p className="text-sm text-slate-500 mt-1">{t("ownerOnlyBody")}</p>
        </div>
      </div>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlight.current) return;
    setError("");
    if (!name.trim()) return setError(t("create.nameRequired"));
    if (!/^\d+$/.test(seatLimit.trim()))
      return setError(t("detail.invalidSeats"));
    const cents = parseDollarsToCents(price);
    if (cents === "invalid") return setError(t("detail.invalidPrice"));
    const packageCents = parseDollarsToCents(packagePrice);
    if (packageCents === "invalid") return setError(t("detail.invalidPrice"));
    if (logoUrl.trim()) {
      try {
        const logo = new URL(logoUrl.trim());
        if (logo.protocol !== "https:" || logo.username || logo.password)
          return setError(tb("invalidLogo"));
      } catch {
        return setError(tb("invalidLogo"));
      }
    }
    setDelivery(null);
    inFlight.current = true;
    setBusy(true);
    try {
      const out = await create.mutateAsync({
        name: name.trim(),
        slug: slug.trim() || undefined,
        vertical,
        seatLimit: Number(seatLimit),
        monthlyPriceCents: cents,
        packageName: packageName.trim() || null,
        packagePriceCents: packageCents,
        pooledSeats: billingMode !== "CARD" && pooled,
        plan,
        billingMode,
        poNumber: po || null,
        renewalDate: fromDateInput(renewal),
        ownerFirstName: ownerFirst || null,
        ownerLastName: ownerLast || null,
        displayName: displayName || null,
        logoUrl: logoUrl.trim() || null,
        primaryColor: useColors ? primary : null,
        accentColor: useColors ? accent : null,
      });
      let ownerLink = out.starterLink;
      if (ownerEmail.trim()) {
        try {
          const sent = await apiFetch<{
            url: string;
            expiresAt: string;
            emailDelivered: boolean;
          }>(`/super/customers/${out.id}/starter-link/email`, {
            method: "POST",
            body: JSON.stringify({ email: ownerEmail.trim() }),
          });
          ownerLink = sent;
          setDelivery(sent.emailDelivered ? "sent" : "failed");
        } catch {
          setDelivery("failed");
        }
      }
      setDone({
        id: out.id,
        name: name.trim(),
        url: ownerLink.url,
        expiresAt: ownerLink.expiresAt,
      });
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : t("detail.genericError"),
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-6 sm:px-6">
      <div className="max-w-3xl mx-auto space-y-4">
        <Link
          href="/super/customers"
          className="inline-flex items-center gap-1.5 min-h-10 text-sm font-semibold text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden /> {t("detail.back")}
        </Link>
        <header>
          <h1 className="text-2xl font-bold text-slate-900">
            {t("create.title")}
          </h1>
          <p className="text-sm text-slate-500 mt-1">{t("create.subtitle")}</p>
        </header>

        {done ? (
          <section
            className="bg-white rounded-2xl border border-slate-200 p-5"
            data-testid="customer-created"
          >
            <h2 className="text-lg font-semibold text-slate-900">
              {t("create.createdTitle", { name: done.name })}
            </h2>
            <p className="text-sm text-slate-600 mt-1">
              {t("create.createdBody")}
            </p>
            {delivery ? (
              <p
                role="status"
                className={`mt-3 text-sm ${delivery === "sent" ? "text-emerald-700" : "text-amber-800"}`}
              >
                {tb(
                  delivery === "sent" ? "ownerInviteSent" : "ownerInviteFailed",
                )}
              </p>
            ) : null}
            <OneTimeLink url={done.url} expiresAt={done.expiresAt} />
            <div className="flex flex-wrap gap-2 mt-4">
              <Link
                href={`/super/customers/${done.id}`}
                className="inline-flex items-center min-h-10 px-4 rounded-lg bg-indigo-600 text-white text-sm font-semibold"
              >
                {t("create.openCustomer")}
              </Link>
              <button
                type="button"
                onClick={onAnother}
                className="inline-flex items-center min-h-10 px-4 rounded-lg border border-slate-300 bg-white text-sm font-semibold"
              >
                {t("create.createAnother")}
              </button>
            </div>
          </section>
        ) : (
          <form
            onSubmit={submit}
            className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="sm:col-span-2">
                <span className={LABEL}>{t("create.orgName")}</span>
                <input
                  className={INPUT}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  autoComplete="organization"
                />
              </label>
              <label>
                <span className={LABEL}>{t("create.industry")}</span>
                <ConsoleSelect
                  value={vertical}
                  onChange={(e) => setVertical(e.target.value)}
                >
                  {VERTICAL_IDS.map((v) => (
                    <option key={v} value={v}>
                      {t(`vertical.${v}`)}
                    </option>
                  ))}
                </ConsoleSelect>
              </label>
              <label>
                <span className={LABEL}>{t("create.accountUrl")}</span>
                <input
                  spellCheck={false}
                  className={INPUT}
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder={t("create.accountUrlHint")}
                />
              </label>
              <label>
                <span className={LABEL}>{tb("packageName")}</span>
                <input
                  className={INPUT}
                  value={packageName}
                  onChange={(e) => setPackageName(e.target.value)}
                />
              </label>
              <label>
                <span className={LABEL}>{tb("packagePrice")}</span>
                <input
                  className={INPUT}
                  value={packagePrice}
                  disabled={billingMode === "COMP"}
                  onChange={(e) => setPackagePrice(e.target.value)}
                  inputMode="decimal"
                  placeholder={tb("perScreenDefault")}
                />
              </label>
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
                <span className={LABEL}>{t("detail.billingMethod")}</span>
                <ConsoleSelect
                  value={billingMode}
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
                <span className={LABEL}>{t("detail.pricePerScreen")}</span>
                <input
                  className={INPUT}
                  inputMode="decimal"
                  value={price}
                  disabled={billingMode === "COMP"}
                  onChange={(e) => setPrice(e.target.value)}
                />
              </label>
              <label>
                <span className={LABEL}>{t("detail.planLabel")}</span>
                <ConsoleSelect
                  value={plan}
                  onChange={(e) =>
                    setPlan(e.target.value as "MONTHLY" | "ANNUAL")
                  }
                >
                  {PLANS.map((p) => (
                    <option key={p} value={p}>
                      {t(`plan.${p}`)}
                    </option>
                  ))}
                </ConsoleSelect>
              </label>
              {(billingMode === "INVOICE" ||
                billingMode === "PURCHASE_ORDER") && (
                <label>
                  <span className={LABEL}>{t("detail.poNumber")}</span>
                  <input
                    className={INPUT}
                    value={po}
                    onChange={(e) => setPo(e.target.value)}
                  />
                </label>
              )}
              <label>
                <span className={LABEL}>{t("detail.renewalDate")}</span>
                <input
                  type="date"
                  className={INPUT}
                  value={renewal}
                  onChange={(e) => setRenewal(e.target.value)}
                />
              </label>
              <label className="sm:col-span-2">
                <span className={LABEL}>{tb("ownerEmail")}</span>
                <input
                  type="email"
                  className={INPUT}
                  value={ownerEmail}
                  onChange={(e) => setOwnerEmail(e.target.value)}
                  autoComplete="email"
                />
                <span className="mt-1 block text-xs text-slate-500">
                  {tb("ownerEmailHint")}
                </span>
              </label>
              <label>
                <span className={LABEL}>{t("create.ownerFirst")}</span>
                <input
                  className={INPUT}
                  value={ownerFirst}
                  onChange={(e) => setOwnerFirst(e.target.value)}
                />
              </label>
              <label>
                <span className={LABEL}>{t("create.ownerLast")}</span>
                <input
                  className={INPUT}
                  value={ownerLast}
                  onChange={(e) => setOwnerLast(e.target.value)}
                />
              </label>
            </div>
            <label
              aria-label={tb("pooledBilling")}
              className="flex items-start gap-2 text-sm"
            >
              <input
                type="checkbox"
                className="mt-1"
                checked={pooled}
                disabled={billingMode === "CARD"}
                onChange={(e) => setPooled(e.target.checked)}
              />
              <span>
                <span className="font-medium text-slate-700">
                  {tb("pooledBilling")}
                </span>
                <span className="block text-xs text-slate-500">
                  {tb("pooledBillingHint")}
                </span>
              </span>
            </label>
            <fieldset className="border-t border-slate-100 pt-4">
              <legend className="font-semibold text-slate-900">
                {t("create.brandingSection")}
              </legend>
              <div className="grid gap-3 sm:grid-cols-3 mt-2">
                <label className="sm:col-span-3">
                  <span className={LABEL}>{t("create.displayName")}</span>
                  <input
                    className={INPUT}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                  />
                </label>
                <label className="sm:col-span-3">
                  <span className={LABEL}>{tb("logoUrl")}</span>
                  <input
                    type="url"
                    pattern="https://.+"
                    className={INPUT}
                    value={logoUrl}
                    onChange={(e) => setLogoUrl(e.target.value)}
                    placeholder="https://"
                  />
                </label>
                <label className="flex items-center gap-2 text-sm min-h-10 sm:col-span-3">
                  <input
                    type="checkbox"
                    checked={useColors}
                    onChange={(e) => setUseColors(e.target.checked)}
                  />{" "}
                  {t("create.useColors")}
                </label>
                {useColors && (
                  <>
                    <label>
                      <span className={LABEL}>{t("create.primaryColor")}</span>
                      <input
                        type="color"
                        className="h-10 w-full rounded-lg border border-slate-200"
                        value={primary}
                        onChange={(e) => setPrimary(e.target.value)}
                      />
                    </label>
                    <label>
                      <span className={LABEL}>{t("create.accentColor")}</span>
                      <input
                        type="color"
                        className="h-10 w-full rounded-lg border border-slate-200"
                        value={accent}
                        onChange={(e) => setAccent(e.target.value)}
                      />
                    </label>
                  </>
                )}
              </div>
            </fieldset>
            {error && (
              <p role="alert" className="text-sm text-rose-700">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center justify-center gap-2 min-h-11 px-5 rounded-xl bg-indigo-600 text-white text-sm font-semibold disabled:opacity-50"
            >
              {busy ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden />{" "}
                  {t("create.creating")}
                </>
              ) : (
                t("create.submit")
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
