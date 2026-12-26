'use client';

/**
 * Paid, Past due, Void: the same three buttons on the customer's page and in
 * the list of all invoices (2026-12-26). Each asks first and names the
 * customer, the invoice, the amount and what it does.
 */
import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { appConfirm } from '@/components/ui/app-dialog';
import { useUpdateInvoice } from '@/hooks/use-customer-console';
import type { CustomerInvoiceView } from '@/lib/customer-console';

type Status = 'PAID' | 'PAST_DUE' | 'VOID';
const LABEL = { PAID: 'detail.markPaid', PAST_DUE: 'detail.markPastDue', VOID: 'detail.markVoid' } as const;
const TONE = { PAID: 'default', PAST_DUE: 'warn', VOID: 'danger' } as const;
const COLOR = { PAID: 'text-emerald-700', PAST_DUE: 'text-amber-700', VOID: 'text-slate-500' } as const;

export function InvoiceStatusButtons({ customerId, customerName, invoice }: { customerId: string; customerName: string; invoice: CustomerInvoiceView }) {
  const t = useTranslations('customerConsole');
  const locale = useLocale();
  const update = useUpdateInvoice(customerId);
  const [error, setError] = useState('');
  if (invoice.status === 'PAID' || invoice.status === 'VOID') return null;

  const set = async (status: Status) => {
    setError('');
    const amount = new Intl.NumberFormat(locale, { style: 'currency', currency: invoice.currency }).format(invoice.amountCents / 100);
    const ok = await appConfirm({
      title: `${t(LABEL[status])}: ${invoice.number}`,
      message: [
        `${customerName}, ${amount}`,
        t(`detail.invoiceEffect${status}`),
        // A past-due invoice can still be marked paid; the other two are final here.
        ...(status === 'PAST_DUE' ? [] : [t('detail.invoiceNoUndo')]),
      ].join('\n'),
      confirmLabel: t(LABEL[status]),
      tone: TONE[status],
      initialFocus: 'cancel',
    });
    if (!ok) return;
    try {
      await update.mutateAsync({ invoiceId: invoice.id, status });
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t('detail.genericError'));
    }
  };

  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-x-3">
      {(['PAID', ...(invoice.status === 'PAST_DUE' ? [] : ['PAST_DUE' as const]), 'VOID'] as Status[]).map((status) => (
        <button
          key={status}
          type="button"
          disabled={update.isPending}
          className={`${COLOR[status]} font-semibold min-h-10 disabled:opacity-50`}
          onClick={() => void set(status)}
        >
          {t(LABEL[status])}
        </button>
      ))}
      {error && (
        <span role="alert" className="basis-full text-sm text-rose-700 whitespace-normal">
          {error}
        </span>
      )}
    </span>
  );
}
