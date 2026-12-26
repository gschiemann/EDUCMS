'use client';

/**
 * What one bug report's address shows when the report could not be read: no
 * such report, or no answer (with Try again). It watches the page's own read
 * and asks for nothing itself, so there is no second request.
 */
import { useParams } from 'next/navigation';
import { useBugDetailState } from '@/hooks/use-bugs';
import { ConsoleFailed, ConsoleMissing, isMissing } from '@/components/super/ConsoleState';

export default function BugReportLayout({ children }: { children: React.ReactNode }) {
  const id = String(useParams()?.id ?? '');
  const report = useBugDetailState(id);
  if (!report.isError || report.data) return <>{children}</>;
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
      {isMissing(report.error)
        ? <ConsoleMissing what="bug" />
        : <ConsoleFailed onRetry={() => void report.refetch()} busy={report.isFetching} />}
    </div>
  );
}
