/**
 * The readiness verdict a page shows (2026-12-02). With no screen online, or
 * nobody able to send, no alert is delivered — so a report whose own items say
 * so is shown as Not ready whatever verdict word it carries (an older API sent
 * "Ready, with gaps — an alert would be delivered today" here). The same four
 * items the server grades as critical. Pure; shared by the readiness card and
 * the settings page's "Ready in two steps".
 */

export type ReadinessVerdict = 'READY' | 'NEEDS_ATTENTION' | 'NOT_CONFIGURED' | 'DISABLED';

const CRITICAL_ITEMS = new Set(['content', 'delivery', 'screens', 'staff']);

export function displayedReadinessVerdict(report: {
  verdict: ReadinessVerdict;
  items?: ReadonlyArray<{ key: string; status: string }> | null;
}): ReadinessVerdict {
  if (report.verdict !== 'READY' && report.verdict !== 'NEEDS_ATTENTION') return report.verdict;
  const criticalMissing = (report.items ?? []).some((i) => CRITICAL_ITEMS.has(i.key) && i.status === 'missing');
  return criticalMissing ? 'NOT_CONFIGURED' : report.verdict;
}
