/**
 * Muse beta DEV-002 (2026-10-07): the readiness header said "wired" while the
 * per-type rail said "No content" for the same type — two sources. Both now
 * read the one readiness report, and drill content is its own line, never
 * mixed into live.
 */
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({ apiFetch: (p: string) => apiFetch(p) }));

import { AlertTypeRail } from '../AlertTypeRail';
import { EmergencyReadinessCard, type ReadinessReport } from '../EmergencyReadinessCard';

const KINDS = ['lockdown', 'evacuate', 'medical', 'secure', 'weather', 'hold'] as const;

const report: ReadinessReport = {
  verdict: 'NEEDS_ATTENTION',
  score: 70,
  computedAt: '2026-10-11T00:00:00Z',
  items: [
    { key: 'content', status: 'warn', label: 'Alert content wired', detail: '1 of 6 alert types have content.', fixHint: '' },
    { key: 'screens', status: 'ok', label: 'Screens online', detail: '4 of 4 screens online; 4 of them reported playback in the last 5 minutes.', fixHint: '' },
  ],
  contentByType: KINDS.map((kind) => ({
    kind, label: kind, required: true,
    liveItems: kind === 'lockdown' ? 2 : 0,
    drillItems: kind === 'hold' ? 1 : 0,
  })),
  drillContent: { typesWithDrillContent: 1, typesTotal: 6, detail: '1 of 6 alert types have their own drill content.' },
};

it('the rail shows exactly the types the report counts as having live content', () => {
  render(<AlertTypeRail report={report} loading={false} kinds={KINDS} />);
  // Header says 1 of 6 → the rail shows exactly one with the school's own
  // content; the other five show their standard message (2026-10-26).
  expect(screen.getAllByText('Your content')).toHaveLength(1);
  expect(screen.getAllByText('Standard message')).toHaveLength(5);
  // Drill content (hold) is its own module, and does not flip hold to Configured.
  expect(screen.getByText('Drill content')).toBeInTheDocument();
  expect(screen.getByText('1 of 6 types')).toBeInTheDocument();
});

it('without a report the rail says Checking / Unknown, never a state it cannot prove', () => {
  const { rerender } = render(<AlertTypeRail report={undefined} loading kinds={KINDS} />);
  expect(screen.getAllByText('Checking')).toHaveLength(6);
  expect(screen.queryByText('Standard message')).not.toBeInTheDocument();
  rerender(<AlertTypeRail report={undefined} loading={false} kinds={KINDS} />);
  expect(screen.getAllByText('Unknown')).toHaveLength(6);
});

it('the summary card lists drill content on a separate, ungraded line', async () => {
  apiFetch.mockResolvedValue(report);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <EmergencyReadinessCard />
    </QueryClientProvider>,
  );
  const line = await screen.findByTestId('readiness-drill-line');
  expect(line).toHaveTextContent('Drill content (not graded):');
  expect(screen.getByText('Screens online:')).toBeInTheDocument();
});

// 2026-12-02 — "Ready, with gaps — an alert would be delivered today" was
// printed with no screen online, or nobody able to send. The card reads those
// as Not ready whatever verdict word arrives, and never prints "would be
// delivered" without at least one online screen and one sender.
describe('the verdict never claims delivery without a screen and a sender', () => {
  const renderCard = (r: ReadinessReport) => {
    apiFetch.mockResolvedValue(r);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <EmergencyReadinessCard />
      </QueryClientProvider>,
    );
  };
  const withItems = (items: ReadinessReport['items']): ReadinessReport => ({ ...report, verdict: 'NEEDS_ATTENTION', items });
  const screensItem = (status: 'ok' | 'warn' | 'missing', code: string) =>
    ({ key: 'screens', status, code, label: 'Screens online', detail: '', fixHint: '', params: { total: 4, online: status === 'missing' ? 0 : 2, fresh: 0 } });
  const staffItem = (status: 'ok' | 'warn' | 'missing', code: string, count: number) =>
    ({ key: 'staff', status, code, label: 'People', detail: '', fixHint: '', params: { count } });

  it('no screen online → Not ready, no "would be delivered"', async () => {
    renderCard(withItems([screensItem('missing', 'screens.allOffline'), staffItem('ok', 'staff.ok', 3)]));
    expect(await screen.findByText('Not ready')).toBeInTheDocument();
    expect(screen.queryByText(/would be delivered/)).toBeNull();
  });

  it('nobody can send → Not ready, no "would be delivered"', async () => {
    renderCard(withItems([screensItem('ok', 'screens.ok'), staffItem('missing', 'staff.none', 0)]));
    expect(await screen.findByText('Not ready')).toBeInTheDocument();
    expect(screen.queryByText(/would be delivered/)).toBeNull();
  });

  it('control: an online screen and a sender, with gaps → Ready, with gaps', async () => {
    renderCard(withItems([screensItem('warn', 'screens.someOffline'), staffItem('warn', 'staff.one', 1)]));
    expect(await screen.findByText('Ready, with gaps')).toBeInTheDocument();
    expect(screen.getByText(/would be delivered/)).toBeInTheDocument();
  });
});
