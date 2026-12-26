'use client';

/**
 * "Recent changes" of a customer, in sentences with a date and a time
 * (2026-12-26; it listed codes such as CUSTOMER_STARTER_LINK_ISSUED). A code
 * this page has no sentence for is still listed, by its code: a change is
 * never left out because nobody has worded it yet.
 */
import { useLocale, useTranslations } from 'next-intl';
import { formatDate, type CustomerDetail } from '@/lib/customer-console';
import { formatWhen } from '@/lib/support-access';

type Row = CustomerDetail['activity'][number];
type Fields = Record<string, unknown>;

const obj = (v: unknown): Fields => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Fields) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
/** Fields whose old and new value say more than their name. */
const WITH_VALUES = new Set(['seatLimit', 'status', 'billingMode', 'tier']);
/** Written along with a suspension; the sentence already says it. */
const NOT_SAID = new Set(['suspendedAt', 'suspendReason']);

export function CustomerActivity({ rows }: { rows: CustomerDetail['activity'] }) {
  const t = useTranslations('customerConsole');
  const ta = useTranslations('ownerCustomer.activity');
  const locale = useLocale();

  const word = (key: string, value: unknown): string => {
    const code = str(value);
    if (!code) return '—';
    const named =
      key === 'billingMode' ? `billing.${code}` : key === 'tier' ? `plan.${code}` : key === 'status' ? `licenseStatus.${code}` : '';
    if (named && t.has(named)) return t(named);
    return key === 'seatLimit' ? code : code.charAt(0) + code.slice(1).toLowerCase().replace(/_/g, ' ');
  };

  const sentence = (r: Row): string => {
    const d = obj(r.details);
    const before = obj(d.before);
    const after = obj(d.after);
    const invoiceStatus = (s: unknown) => (t.has(`detail.invoiceStatus.${str(s)}`) ? t(`detail.invoiceStatus.${str(s)}`) : str(s) || '—');
    switch (r.action) {
      case 'CUSTOMER_LICENSE_UPDATED': {
        const changed = (Array.isArray(d.changed) ? d.changed : []).map(String).filter((k) => !NOT_SAID.has(k));
        const parts = changed.map((k) =>
          !ta.has(`field.${k}`) ? k : WITH_VALUES.has(k) ? ta(`field.${k}`, { from: word(k, before[k]), to: word(k, after[k]) }) : ta(`field.${k}`),
        );
        return ta('CUSTOMER_LICENSE_UPDATED', { changes: parts.join(', ') || '—' });
      }
      case 'CUSTOMER_SUSPENDED':
        return str(d.reason) ? ta('CUSTOMER_SUSPENDED', { reason: str(d.reason) }) : ta('CUSTOMER_SUSPENDED_PLAIN');
      case 'CUSTOMER_INVOICE_CREATED':
        return ta('CUSTOMER_INVOICE_CREATED', { number: str(after.number) || '—', amount: money(after, locale) });
      case 'CUSTOMER_INVOICE_UPDATED':
        return str(after.status) !== str(before.status)
          ? ta('CUSTOMER_INVOICE_STATUS', { number: str(after.number) || '—', from: invoiceStatus(before.status), to: invoiceStatus(after.status) })
          : ta('CUSTOMER_INVOICE_UPDATED', { number: str(after.number) || str(before.number) || '—' });
      case 'CUSTOMER_PAID_YEAR': {
        const date = formatDate(str(d.termEnd) || null, locale);
        return str(d.invoice) ? ta('CUSTOMER_PAID_YEAR_INVOICE', { date, number: str(d.invoice) }) : ta('CUSTOMER_PAID_YEAR', { date });
      }
      case 'CUSTOMER_STARTER_EMAIL_REQUESTED':
        return ta('CUSTOMER_STARTER_EMAIL_REQUESTED', { email: str(d.email) || '—' });
      case 'CUSTOMER_LOCATION_CREATED':
        return ta('CUSTOMER_LOCATION_CREATED', { name: str(d.name) || '—' });
      case 'CUSTOMER_ALLOCATION_UPDATED':
        return ta('CUSTOMER_ALLOCATION_UPDATED', { from: str(d.before) || ta('pool'), to: str(d.after) || ta('pool') });
      case 'LICENSE_STATUS_CHANGED':
        return ta('LICENSE_STATUS_CHANGED', { to: word('status', d.status) });
      case 'CUSTOMER_CREATED':
      case 'CUSTOMER_REACTIVATED':
      case 'CUSTOMER_STARTER_LINK_ISSUED':
      case 'CUSTOMER_STARTER_LINK_CLAIMED':
      case 'CUSTOMER_STARTER_LINK_DENIED':
      case 'CUSTOMER_BRANDING_UPDATED':
      case 'CUSTOMER_INVOICE_PDF_ATTACHED':
      case 'CUSTOMER_INVOICE_PDF_DOWNLOADED':
      case 'LICENSE_UPSERT':
      case 'LICENSE_RECONCILED':
        return ta(r.action);
      default:
        return ta('other', { code: r.action });
    }
  };

  return (
    <ul className="divide-y divide-slate-100 text-sm">
      {rows.map((r) => (
        <li key={r.id} className="py-2 flex flex-wrap justify-between gap-x-4 gap-y-0.5">
          <span className="min-w-0 break-words text-slate-800">{sentence(r)}</span>
          <span className="text-xs text-slate-500">
            {r.at ? formatWhen(r.at, locale) : '—'} · {r.by || ta('system')}
          </span>
        </li>
      ))}
    </ul>
  );
}

function money(invoice: Fields, locale: string): string {
  const cents = Number(invoice.amountCents);
  if (!Number.isFinite(cents)) return '—';
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: str(invoice.currency) || 'usd' }).format(cents / 100);
  } catch {
    return (cents / 100).toFixed(2);
  }
}
