"use client";

/**
 * /super/customers — CUSTOMER MANAGEMENT CONSOLE (2026-10-10), the roster.
 *
 * Every top-level customer organization, searched / filtered / sorted / paged ON THE SERVER
 * (GET /super/customers), so the page stays fast with hundreds of rows. No polling: the list is
 * read on mount and when a filter changes. SUPER_ADMIN only — denied here by default and enforced
 * by the API (@RequireRoles(SUPER_ADMIN) on the controller).
 */
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useBusinessHydrated } from "@/hooks/use-customer-console";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useTranslations, useLocale } from "next-intl";
import {
  AlertCircle,
  ChevronRight,
  Loader2,
  Plus,
  Search,
  SlidersHorizontal,
  Users,
} from "lucide-react";
import { useAppStore } from "@/lib/store";
import { useCustomerList } from "@/hooks/use-customer-console";
import { ConsoleSelect } from "@/components/super/ConsoleSelect";
import { ConsoleFailed, ConsoleLoading } from "@/components/super/ConsoleState";
import {
  BILLING_MODES,
  CUSTOMER_STATUSES,
  DEFAULT_FILTERS,
  PLANS,
  TONE_CLASSES,
  formatCents,
  formatDate,
  isInvoiceBilled,
  monthlyBillCents,
  seatTone,
  statusTone,
  VERTICAL_IDS,
  type ListFilters,
} from "@/lib/customer-console";
import { keepCustomerList, keptCustomerList } from "@/lib/customer-list-memory";

/** The filters an address asks for: the overview's tiles link here with one. */
function filtersFromAddress(
  search: string,
): Pick<ListFilters, "status" | "seats" | "renewal"> {
  const query = new URLSearchParams(search);
  return {
    status: CUSTOMER_STATUSES.some((s) => s === query.get("status"))
      ? query.get("status")!
      : "",
    seats: ["over", "full"].includes(query.get("seats") ?? "")
      ? query.get("seats")!
      : "",
    renewal: ["due30", "overdue"].includes(query.get("renewal") ?? "")
      ? query.get("renewal")!
      : "",
  };
}

/** The list for one address. `query` never changes while it is mounted. */
function CustomersRoster({ query }: { query: string }) {
  const t = useTranslations("customerConsole");
  const locale = useLocale();
  const tb = useTranslations("businessConsole");
  const user = useAppStore((s) => s.user);
  const mounted = useBusinessHydrated();

  // SUPPORT ACCESS (2026-10-11): api-client sends a super admin here with
  // ?accessEnded=1 when the organisation they were working in is no longer
  // reachable.
  const accessEnded =
    mounted && new URLSearchParams(query).get("accessEnded") === "1";
  const [filters, setFilters] = useState<ListFilters>(
    () =>
      keptCustomerList(query) ?? {
        ...DEFAULT_FILTERS,
        ...filtersFromAddress(query),
      },
  );
  useEffect(() => keepCustomerList(query, filters), [query, filters]);
  const [search, setSearch] = useState(filters.q);
  // Debounce the search box so typing is one request, not one per keystroke.
  useEffect(() => {
    const id = window.setTimeout(
      () =>
        setFilters((f) => (f.q === search ? f : { ...f, q: search, page: 1 })),
      300,
    );
    return () => window.clearTimeout(id);
  }, [search]);

  const isOwner = mounted && user?.role === "SUPER_ADMIN";
  const list = useCustomerList(filters, isOwner);
  const set = (patch: Partial<ListFilters>) =>
    setFilters((f) => ({ ...f, ...patch, page: patch.page ?? 1 }));
  const filtered = useMemo(
    () =>
      Object.entries(filters).some(
        ([k, v]) =>
          k !== "page" &&
          k !== "pageSize" &&
          k !== "sort" &&
          k !== "dir" &&
          v !== DEFAULT_FILTERS[k as keyof ListFilters],
      ),
    [filters],
  );

  if (!mounted) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <Loader2 className="w-6 h-6 animate-spin text-slate-400" aria-hidden />
      </div>
    );
  }
  if (!isOwner) {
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

  const data = list.data;
  return (
    <div className="min-h-screen bg-slate-50 px-4 py-6 sm:px-6">
      <div className="max-w-7xl mx-auto space-y-4">
        <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="mb-2 text-xs font-semibold uppercase tracking-[.18em] text-indigo-600">
              {tb("workspace")}
            </p>
            <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
              <Users className="w-6 h-6 text-indigo-600" aria-hidden />{" "}
              {t("title")}
            </h1>
            <p className="text-sm text-slate-500 mt-1">{t("subtitle")}</p>
          </div>
          <Link
            href="/super/customers/new"
            className="inline-flex items-center justify-center gap-2 min-h-11 px-4 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700"
          >
            <Plus className="w-4 h-4" aria-hidden /> {t("newCustomer")}
          </Link>
        </header>
        {accessEnded && (
          <p
            role="status"
            className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
          >
            {t("support.accessEnded")}
          </p>
        )}

        <section
          className="bg-white rounded-2xl border border-slate-200 p-3 space-y-3"
          aria-label={t("title")}
        >
          <label className="relative block">
            <span className="sr-only">{t("searchPlaceholder")}</span>
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3 top-3"
              aria-hidden
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("searchPlaceholder")}
              className="w-full min-h-10 rounded-lg border border-slate-200 pl-9 pr-3 text-sm"
            />
          </label>
          <details open={filtered || undefined}>
            <summary className="flex min-h-10 cursor-pointer items-center gap-2 text-sm font-medium text-slate-600">
              <SlidersHorizontal className="h-4 w-4" aria-hidden />
              {tb("filters")}
            </summary>
            <div className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-4">
              <ConsoleSelect
                aria-label={t("colIndustry")}
                value={filters.vertical}
                onChange={(e) => set({ vertical: e.target.value })}
              >
                <option value="">{t("allIndustries")}</option>
                {VERTICAL_IDS.map((v) => (
                  <option key={v} value={v}>
                    {t(`vertical.${v}`)}
                  </option>
                ))}
              </ConsoleSelect>
              <ConsoleSelect
                aria-label={t("colBilling")}
                value={filters.billingMode}
                onChange={(e) => set({ billingMode: e.target.value })}
              >
                <option value="">{t("allBillingMethods")}</option>
                {[...BILLING_MODES, "NONE"].map((m) => (
                  <option key={m} value={m}>
                    {t(`billing.${m}`)}
                  </option>
                ))}
              </ConsoleSelect>
              <ConsoleSelect
                aria-label={t("colStatus")}
                value={filters.status}
                onChange={(e) => set({ status: e.target.value })}
              >
                <option value="">{t("allStatuses")}</option>
                {CUSTOMER_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t(`status.${s}`)}
                  </option>
                ))}
              </ConsoleSelect>
              <ConsoleSelect
                aria-label={t("colPlan")}
                value={filters.plan}
                onChange={(e) => set({ plan: e.target.value })}
              >
                <option value="">{t("allPlans")}</option>
                {PLANS.map((p) => (
                  <option key={p} value={p}>
                    {t(`plan.${p}`)}
                  </option>
                ))}
              </ConsoleSelect>
              <ConsoleSelect
                aria-label={t("colScreens")}
                value={filters.seats}
                onChange={(e) => set({ seats: e.target.value })}
              >
                <option value="">{t("anySeats")}</option>
                <option value="over">{t("seatsOver")}</option>
                <option value="full">{t("seatsFull")}</option>
              </ConsoleSelect>
              <ConsoleSelect
                aria-label={t("colRenewal")}
                value={filters.renewal}
                onChange={(e) => set({ renewal: e.target.value })}
              >
                <option value="">{t("anyRenewal")}</option>
                <option value="due30">{t("renewalDue30")}</option>
                <option value="overdue">{t("renewalOverdue")}</option>
              </ConsoleSelect>
              <ConsoleSelect
                aria-label={t("sortBy")}
                value={filters.sort}
                onChange={(e) => set({ sort: e.target.value })}
              >
                {(
                  [
                    "name",
                    "renewal",
                    "seats",
                    "lastActivity",
                    "created",
                  ] as const
                ).map((s) => (
                  <option key={s} value={s}>
                    {t("sortBy")}: {t(`sort.${s}`)}
                  </option>
                ))}
              </ConsoleSelect>
              <ConsoleSelect
                aria-label={t("sortDirection")}
                value={filters.dir}
                onChange={(e) => set({ dir: e.target.value as "asc" | "desc" })}
              >
                <option value="asc">{t("ascending")}</option>
                <option value="desc">{t("descending")}</option>
              </ConsoleSelect>
            </div>
          </details>
          {filtered && (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setFilters(DEFAULT_FILTERS);
              }}
              className="text-sm font-semibold text-indigo-700 min-h-10"
            >
              {t("clearFilters")}
            </button>
          )}
        </section>

        {list.isError && !data ? (
          <ConsoleFailed onRetry={() => void list.refetch()} busy={list.isFetching} />
        ) : !data ? (
          <ConsoleLoading />
        ) : (
          <>
            <p className="text-sm text-slate-500" aria-live="polite">
              {t("results", { count: data.total })}
            </p>
            {data.rows.length === 0 ? (
              <p className="text-sm text-slate-500 bg-white border border-slate-200 rounded-xl p-6 text-center">
                {t("empty")}
              </p>
            ) : (
              <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
                {/* Below a desk's width each customer is a card: the cells that say how they
                    are doing, each with its own label, and the whole card opens the page. */}
                <table className="block w-full text-sm lg:table lg:min-w-[960px]">
                  <thead className="hidden lg:table-header-group">
                    <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500 border-b border-slate-100">
                      <th className="px-4 py-3">{t("colName")}</th>
                      <th className="px-4 py-3">{t("colScreens")}</th>
                      <th className="px-4 py-3">{t("colPlan")}</th>
                      <th className="px-4 py-3">{t("colBilling")}</th>
                      <th className="px-4 py-3">{t("colStatus")}</th>
                      <th className="px-4 py-3">{t("colMonthly")}</th>
                      <th className="px-4 py-3">{t("colRenewal")}</th>
                      <th className="px-4 py-3">{t("colActivity")}</th>
                    </tr>
                  </thead>
                  <tbody className="block lg:table-row-group">
                    {data.rows.map((r) => (
                      <tr
                        key={r.id}
                        className="relative flex flex-wrap items-start gap-x-4 gap-y-2 border-b border-slate-100 p-4 last:border-0 hover:bg-slate-50/60 lg:static lg:table-row lg:border-slate-50 lg:p-0"
                        data-testid="customer-row"
                      >
                        <td className="order-1 w-[calc(100%-8rem)] lg:w-auto lg:px-4 lg:py-3">
                          <Link
                            href={`/super/customers/${r.id}`}
                            className="font-semibold text-slate-900 after:absolute after:inset-0 hover:text-indigo-700 lg:after:hidden"
                          >
                            {r.name}
                          </Link>
                          <div className="text-xs text-slate-500">
                            {t(
                              `vertical.${VERTICAL_IDS.includes(r.vertical) ? r.vertical : "K12"}`,
                            )}{" "}
                            · /{r.slug}
                            {r.locations > 0 && (
                              <Link
                                href={`/super/customers/${r.id}#customer-locations`}
                                className="relative ml-2 inline-flex items-center text-indigo-700"
                              >
                                {t("locations", { count: r.locations })}
                                <ChevronRight className="h-3 w-3" aria-hidden />
                              </Link>
                            )}
                          </div>
                        </td>
                        <td className="order-3 tabular-nums lg:px-4 lg:py-3">
                          <CardLabel>{t("colScreens")}</CardLabel>
                          <span
                            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold ${TONE_CLASSES[seatTone(r.seatsUsed, r.seatLimit)]}`}
                          >
                            {r.seatsUsed} / {r.seatLimit ?? "—"}
                          </span>
                        </td>
                        <td className="hidden px-4 py-3 lg:table-cell">
                          {r.plan === "MONTHLY" || r.plan === "ANNUAL"
                            ? t(`plan.${r.plan}`)
                            : (r.plan ?? "—")}
                        </td>
                        <td className="hidden px-4 py-3 lg:table-cell">
                          {t(`billing.${r.billingMode ?? "NONE"}`)}
                        </td>
                        <td className="order-2 w-28 text-right lg:w-auto lg:px-4 lg:py-3 lg:text-left">
                          <span
                            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold ${TONE_CLASSES[statusTone(r.status)]}`}
                          >
                            {t(`status.${r.status}`)}
                          </span>
                          {/* "Active" alone read the same as a customer who has paid. */}
                          {r.expiresAt === null && isInvoiceBilled(r.billingMode) && r.status === "active" && (
                            <div className="text-xs text-amber-700 mt-1">{t("detail.paidYearNone")}</div>
                          )}
                          {r.overdueInvoices > 0 && (
                            <div className="text-xs text-amber-700 mt-1">
                              {t("overdueInvoices", {
                                count: r.overdueInvoices,
                              })}
                            </div>
                          )}
                        </td>
                        <td className="order-4 tabular-nums lg:px-4 lg:py-3">
                          <CardLabel>{t("colMonthly")}</CardLabel>
                          {formatCents(monthlyBillCents(r), locale)}
                        </td>
                        <td className={`order-5 lg:table-cell lg:px-4 lg:py-3 ${r.renewalDate ? "" : "hidden"}`}>
                          <CardLabel>{t("colRenewal")}</CardLabel>
                          {formatDate(r.renewalDate, locale)}
                        </td>
                        <td className="hidden px-4 py-3 text-slate-500 lg:table-cell">
                          {r.lastActivityAt
                            ? formatDate(r.lastActivityAt, locale)
                            : t("never")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {data.pages > 1 && (
              <nav
                className="flex items-center justify-between gap-2"
                aria-label={t("pageOf", { page: data.page, pages: data.pages })}
              >
                <button
                  type="button"
                  disabled={data.page <= 1}
                  onClick={() => set({ page: data.page - 1 })}
                  className="min-h-10 px-4 rounded-lg border border-slate-200 bg-white text-sm disabled:opacity-40"
                >
                  {t("prev")}
                </button>
                <span className="text-sm text-slate-500">
                  {t("pageOf", { page: data.page, pages: data.pages })}
                </span>
                <button
                  type="button"
                  disabled={data.page >= data.pages}
                  onClick={() => set({ page: data.page + 1 })}
                  className="min-h-10 px-4 rounded-lg border border-slate-200 bg-white text-sm disabled:opacity-40"
                >
                  {t("next")}
                </button>
              </nav>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** On a card the column's name stands beside the value; at the desk the table's head says it. */
function CardLabel({ children }: { children: React.ReactNode }) {
  return <span className="mr-1.5 text-xs text-slate-500 lg:hidden">{children}</span>;
}

function CustomersAtAddress() {
  // The address names the list's filters: a tile on the overview links here
  // with one, and the menu's "Customers" link asks for everyone. The router's
  // own view of the address is read (not `window.location`, which still shows
  // the page the person came from while an in-app link renders this one).
  const query = useSearchParams()?.toString() ?? "";
  // Another address is another list: the key starts filters, search box and
  // its pending delay again together. (Resetting them during render instead
  // lost to the search box's delayed update: React replays a queued update on
  // top of the value from before the reset, so Back and then Forward left the
  // old filter on.)
  return <CustomersRoster key={query} query={query} />;
}

export default function CustomersPage() {
  // `useSearchParams` needs a Suspense boundary above it.
  return (
    <Suspense fallback={null}>
      <CustomersAtAddress />
    </Suspense>
  );
}
