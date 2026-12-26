'use client';

/**
 * What an owner-console page shows instead of its content: loading, nothing
 * there, could not load (with Try again), or no such customer / bug report
 * (with the way back). One block for every page under /super; the look is the
 * app's own white card and the wording of its error page.
 */
import Link from 'next/link';
import type { ComponentType, ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowLeft, CheckCircle2, CloudOff, Loader2, RefreshCw, SearchX } from 'lucide-react';

type Icon = ComponentType<{ className?: string }>;

const BUTTON = 'mt-5 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60';

function Block({ icon: IconMark, tone, title, body, alert, children }: {
  icon: Icon; tone: string; title: string; body?: ReactNode; alert?: boolean; children?: ReactNode;
}) {
  return (
    <div role={alert ? 'alert' : undefined} className="rounded-2xl border border-slate-200 bg-white px-6 py-10 text-center">
      <IconMark className={`mx-auto mb-3 h-9 w-9 ${tone}`} aria-hidden />
      <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
      {body ? <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">{body}</p> : null}
      {children}
    </div>
  );
}

export function ConsoleLoading() {
  const t = useTranslations('ownerShell.state');
  return (
    <div role="status" className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
      <Loader2 className="h-5 w-5 animate-spin text-indigo-600" aria-hidden />
      {t('loading')}
    </div>
  );
}

export function ConsoleEmpty({ title, body, icon = CheckCircle2 }: { title: string; body?: ReactNode; icon?: Icon }) {
  return <Block icon={icon} tone="text-emerald-500" title={title} body={body} />;
}

export function ConsoleFailed({ onRetry, busy = false }: { onRetry: () => void; busy?: boolean }) {
  const t = useTranslations('ownerShell.state');
  return (
    <Block alert icon={CloudOff} tone="text-rose-500" title={t('failedTitle')} body={t('failedBody')}>
      <button type="button" onClick={onRetry} disabled={busy} className={BUTTON}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <RefreshCw className="h-4 w-4" aria-hidden />}
        {t('retry')}
      </button>
    </Block>
  );
}

export function ConsoleMissing({ what }: { what: 'customer' | 'bug' }) {
  const t = useTranslations('ownerShell.state');
  const customer = what === 'customer';
  return (
    <Block
      alert
      icon={SearchX}
      tone="text-slate-400"
      title={customer ? t('customerMissingTitle') : t('bugMissingTitle')}
      body={customer ? t('customerMissingBody') : t('bugMissingBody')}
    >
      <Link href={customer ? '/super/customers' : '/super/bugs'} className={BUTTON}>
        <ArrowLeft className="h-4 w-4" aria-hidden />
        {customer ? t('backToCustomers') : t('backToBugs')}
      </Link>
    </Block>
  );
}

/** The server answered that there is no such thing, as opposed to not answering. */
export function isMissing(error: unknown): boolean {
  return (error as { status?: number } | null | undefined)?.status === 404;
}
