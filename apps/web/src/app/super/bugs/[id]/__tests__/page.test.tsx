/**
 * The owner's review page for one report: what it says when no analysis was
 * made, and what the text copied for an AI chat holds.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { BugAuditSnapshot, BugCapturedContext, BugDetail } from '@cms/api-types';

/** Typed as the browser's own capture, so a changed shape fails here too. */
const captured: BugCapturedContext = {
  v: 1, clientTs: 0, url: 'https://app.example/north/screens', pathname: '/north/screens', pageTitle: 'Screens',
  reporter: { userId: 'u-1', email: 'admin@school.example', role: 'SCHOOL_ADMIN', tenantId: 't-1', tenantSlug: 'north' },
  browser: { userAgent: 'test', language: 'en', viewport: { w: 1280, h: 800 }, dpr: 1, chromiumMajor: null },
  breadcrumbs: [], networkFailures: [], consoleEntries: [], reactQuery: [],
};

const audit = (over: Partial<BugAuditSnapshot>): BugAuditSnapshot => ({
  ts: '2026-12-24T10:00:00.000Z', action: 'USER_INVITED', targetType: 'User', targetId: 'u-new', userId: 'u-1',
  // As onboarding.service.ts writes an invitation.
  details: JSON.stringify({ email: 'new.teacher@school.example', role: 'CONTRIBUTOR' }),
  ...over,
});

let bug: BugDetail;
const report = (aiAnalysis: { kind: string; error: string } | null = null): BugDetail => ({
  id: 'bug-1', status: 'NEW', createdAt: '2026-12-24T10:00:00.000Z', description: 'The page is blank',
  reporter: { userId: 'u-1', email: 'admin@school.example', tenantSlug: 'north' }, pathname: '/north/screens',
  screenshotUrl: null, aiConfidence: null, aiCostUsd: null, approvedById: null, approvedAt: null, fixBranchName: null,
  fixPrNumber: null, fixCommitSha: null, shippedAt: null, rejectedReason: null,
  capturedContext: captured,
  serverContext: {
    v: 1, serverTs: 0, apiCommitSha: null, apiUptimeSec: null, infraHealth: { db: 'ok', redis: 'ok' },
    reporterAuditLog: [audit({})], tenantAuditLog: [audit({ targetId: 'u-other', userId: 'u-2' })],
  },
  // An analysis that was not made is stored as its reason (bug-analyzer.service.ts persistAnalysisError).
  aiAnalysis: aiAnalysis as unknown as BugDetail['aiAnalysis'],
});

const mutation = { mutateAsync: jest.fn(), isPending: false };
const closing = { mutateAsync: jest.fn(async (_: unknown) => undefined), isPending: false };
jest.mock('next/navigation', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }), useParams: () => ({ id: 'bug-1' }) }));
jest.mock('@/lib/store', () => ({ useAppStore: (pick: (state: unknown) => unknown) => pick({ user: { role: 'SUPER_ADMIN' } }) }));
jest.mock('@/hooks/use-bugs', () => ({
  useBugDetail: () => ({ data: bug, isLoading: false, error: null }),
  useApproveBug: () => mutation,
  useRejectBug: () => mutation,
  useIterateBug: () => mutation,
  useCloseBug: () => closing,
}));

import SuperBugDetailPage from '../page';

const iterate = () => screen.getByRole('button', { name: /iterate/i });
const approve = () => screen.getByRole('button', { name: /approve/i });

describe('/super/bugs/[id]', () => {
  it.each(['org_share_reached', 'cap_reached'])('%s: says why there is no analysis, and lets the owner run one', (kind) => {
    bug = report({ kind, error: 'not analysed: the reason' });
    render(<SuperBugDetailPage />);
    expect(screen.getByText('Daily AI budget reached')).toBeInTheDocument();
    expect(screen.getByText('not analysed: the reason')).toBeInTheDocument();
    expect(iterate()).toBeEnabled();
    expect(approve()).toBeDisabled();
  });

  it('waits while the first analysis is still running', () => {
    bug = report();
    render(<SuperBugDetailPage />);
    expect(iterate()).toBeDisabled();
  });

  it.each([['the analysis failed', { kind: 'unconfigured', error: 'AI not configured' }], ['none came back yet', null]])(
    'staff can close it as fixed with a note, or reject it, when %s',
    async (_why, analysis) => {
      closing.mutateAsync.mockClear();
      bug = report(analysis);
      render(<SuperBugDetailPage />);
      expect(screen.getByRole('button', { name: /reject/i })).toBeEnabled();
      expect(screen.getByText(/Approve needs an AI analysis/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Close as fixed' }));
      fireEvent.click(screen.getByRole('button', { name: 'Close as fixed' }));
      expect(screen.getByText('Write a short note first.')).toBeInTheDocument();
      expect(closing.mutateAsync).not.toHaveBeenCalled();
      fireEvent.change(screen.getByRole('textbox'), { target: { value: ' The menu was renamed. ' } });
      fireEvent.click(screen.getByRole('button', { name: 'Close as fixed' }));
      await waitFor(() => expect(closing.mutateAsync).toHaveBeenCalledWith({ note: 'The menu was renamed.' }));
    },
  );

  it.each(['SHIPPED', 'REJECTED', 'DUPLICATE'] as const)('a report closed as %s shows its note and can be reopened', async (status) => {
    closing.mutateAsync.mockClear();
    bug = { ...report(), status, rejectedReason: 'The menu was renamed.' };
    render(<SuperBugDetailPage />);
    expect(screen.getByText('The menu was renamed.')).toBeInTheDocument();
    if (status === 'SHIPPED') expect(screen.getByText('Closed as fixed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reopen' }));
    await waitFor(() => expect(closing.mutateAsync).toHaveBeenCalledWith(null));
  });

  it('copies the report for an AI chat without the details of any audit row', async () => {
    const writeText = jest.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    bug = report({ kind: 'unconfigured', error: 'AI not configured' });
    render(<SuperBugDetailPage />);
    fireEvent.click(screen.getByRole('button', { name: /copy bundle/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const [text] = writeText.mock.calls[0] as unknown as [string];
    expect(text).toContain('`USER_INVITED` on User:u-new');
    expect(text).not.toContain('new.teacher@school.example');
  });
});
