/**
 * Bug-reporter React Query hooks.
 *
 * Backend lives at:
 *   POST   /api/v1/bugs              — submit a new bug
 *   GET    /api/v1/bugs              — SUPER_ADMIN list
 *   GET    /api/v1/bugs/:id          — SUPER_ADMIN detail (poll while ANALYZING)
 *   POST   /api/v1/bugs/:id/approve  — approve + open PR
 *   POST   /api/v1/bugs/:id/reject   — reject with reason
 *   POST   /api/v1/bugs/:id/close    — close as fixed with a note
 *   POST   /api/v1/bugs/:id/reopen   — a closed report goes back in the queue
 *   POST   /api/v1/bugs/:id/iterate  — ask the AI to rethink with notes
 *
 * Every payload / response type lives in `@cms/api-types` (bugs.ts).
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ApproveBugRequest,
  ApproveBugResponse,
  BugDetail,
  BugListItem,
  BugStatus,
  CloseBugRequest,
  CreateBugRequest,
  CreateBugResponse,
  IterateBugRequest,
  RejectBugRequest,
} from '@cms/api-types';
import { apiFetch } from '@/lib/api-client';

export interface BugListFilters {
  /** Optional status filter (single value). Omitted = all statuses. */
  status?: BugStatus;
}

/**
 * Whether outbound email (Resend) is configured on this deploy. Read off
 * the existing integrations-health grid (`comms-email` row) so we don't
 * need a new endpoint. Surfaced on /super/bugs so the owner knows WHY
 * the "you got a bug / fix shipped" emails aren't arriving — mirrors the
 * password-reset flow's "email not configured" banner.
 *
 * `status === 'READY'` ⇒ RESEND_API_KEY is set. Note: even when READY,
 * the EMAIL_FROM default (onboarding@resend.dev) only delivers to the
 * Resend account owner — see the row `message` / docs/ENVIRONMENT.md env table.
 */
export function useEmailConfigured() {
  return useQuery<{ configured: boolean; message: string | null }>({
    queryKey: ['email-configured'],
    queryFn: async () => {
      // The grid is typed loosely here to avoid importing the API-side
      // IntegrationsGrid type (it lives in the controller, not api-types).
      const grid = await apiFetch<{
        rows?: Array<{ id: string; status: string; message?: string }>;
      }>('/health/integrations');
      const email = grid?.rows?.find((r) => r.id === 'comms-email');
      return {
        configured: email?.status === 'READY',
        message: email?.message ?? null,
      };
    },
    staleTime: 60_000,
    // A health-probe failure shouldn't spam the bug page with errors —
    // treat it as "unknown" (assume configured so we don't false-alarm).
    retry: false,
  });
}

const LIST_KEY = (filters: BugListFilters) => ['super-bugs', filters.status || 'ALL'] as const;
const DETAIL_KEY = (id: string) => ['super-bugs', 'detail', id] as const;

/** POST /api/v1/bugs — submit a new bug from the floating button. */
export function useCreateBug() {
  const qc = useQueryClient();
  return useMutation<CreateBugResponse, Error, CreateBugRequest>({
    mutationFn: (body) =>
      apiFetch<CreateBugResponse>('/bugs', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      // Any open /super/bugs list should pick up the new row.
      qc.invalidateQueries({ queryKey: ['super-bugs'] });
    },
  });
}

/**
 * May an AI analysis still arrive? It starts with the report and takes a minute or two; one that
 * is not there after a quarter of an hour is not coming, and asking again would never end.
 */
const ANALYSIS_TAKES_MS = 15 * 60_000;
function analysisExpected(bug: { status: string; createdAt: string; aiAnalysis?: unknown }): boolean {
  if (bug.status === 'ANALYZING') return true;
  return bug.status === 'NEW' && !bug.aiAnalysis && Date.now() - Date.parse(bug.createdAt) < ANALYSIS_TAKES_MS;
}

/** GET /api/v1/bugs — SUPER_ADMIN list with optional status filter.
 *  Auto-refreshes every 15s while an AI analysis may still arrive, so
 *  the operator sees it land without manual refresh. */
export function useBugList(filters: BugListFilters = {}) {
  return useQuery<BugListItem[]>({
    queryKey: LIST_KEY(filters),
    queryFn: () => {
      const qs = new URLSearchParams();
      if (filters.status) qs.set('status', filters.status);
      const suffix = qs.toString();
      return apiFetch<BugListItem[]>(`/bugs${suffix ? `?${suffix}` : ''}`);
    },
    staleTime: 5_000,
    // apiFetch has already tried a server error again; the page offers Try again.
    retry: false,
    refetchInterval: (query) => {
      const list = query.state.data;
      if (!Array.isArray(list)) return false;
      const pending = list.some(analysisExpected);
      return pending ? 15_000 : false;
    },
    refetchOnWindowFocus: true,
  });
}

/** The reports nobody has looked at, for the overview's one line: read once, unlike the list, which refreshes itself. */
export function useNewBugReports() {
  return useQuery<BugListItem[]>({
    queryKey: ['super-bugs', 'overview'],
    queryFn: () => apiFetch<BugListItem[]>('/bugs?status=NEW'),
    staleTime: 60_000,
    retry: false,
  });
}

/** How the page's own read of one report is going, without reading it: asks only when `refetch` is called. */
export function useBugDetailState(id: string) {
  return useQuery<BugDetail>({
    queryKey: DETAIL_KEY(id),
    queryFn: () => apiFetch<BugDetail>(`/bugs/${id}`),
    enabled: false,
    retry: false,
  });
}

/** GET /api/v1/bugs/:id — SUPER_ADMIN detail view.
 *  Polls every 5s while an AI analysis may still arrive. */
export function useBugDetail(id: string | undefined) {
  return useQuery<BugDetail>({
    queryKey: id ? DETAIL_KEY(id) : ['super-bugs', 'detail', '_disabled'],
    queryFn: () => apiFetch<BugDetail>(`/bugs/${id}`),
    enabled: !!id,
    staleTime: 5_000,
    // apiFetch has already tried a server error again; the page offers Try again.
    retry: false,
    refetchInterval: (query) => {
      const bug = query.state.data;
      if (!bug) return false;
      // While an analysis may still arrive. APPROVED can become SHIPPED
      // once the fix is merged.
      if (analysisExpected(bug)) return 5_000;
      if (bug.status === 'APPROVED') return 10_000;
      return false;
    },
  });
}

/** POST /api/v1/bugs/:id/approve — operator approves the AI's diff. */
export function useApproveBug(id: string | undefined) {
  const qc = useQueryClient();
  return useMutation<ApproveBugResponse, Error, ApproveBugRequest>({
    mutationFn: (body) => {
      if (!id) throw new Error('missing bug id');
      return apiFetch<ApproveBugResponse>(`/bugs/${id}/approve`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    onSuccess: () => {
      if (id) qc.invalidateQueries({ queryKey: DETAIL_KEY(id) });
      qc.invalidateQueries({ queryKey: ['super-bugs'] });
    },
  });
}

/** POST /api/v1/bugs/:id/reject — admin rejects with reason. */
export function useRejectBug(id: string | undefined) {
  const qc = useQueryClient();
  return useMutation<{ bugId: string; status: BugStatus }, Error, RejectBugRequest>({
    mutationFn: (body) => {
      if (!id) throw new Error('missing bug id');
      return apiFetch<{ bugId: string; status: BugStatus }>(`/bugs/${id}/reject`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    onSuccess: () => {
      if (id) qc.invalidateQueries({ queryKey: DETAIL_KEY(id) });
      qc.invalidateQueries({ queryKey: ['super-bugs'] });
    },
  });
}

/** Staff close a report as fixed with a note (`{ note }`), or reopen a closed one (`null`). */
export function useCloseBug(id: string | undefined) {
  const qc = useQueryClient();
  return useMutation<BugDetail, Error, CloseBugRequest | null>({
    mutationFn: (body) => {
      if (!id) throw new Error('missing bug id');
      return apiFetch<BugDetail>(`/bugs/${id}/${body ? 'close' : 'reopen'}`, {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
      });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['super-bugs'] }),
  });
}

/** POST /api/v1/bugs/:id/iterate — ask the AI for a fresh analysis with
 *  operator notes ("the fix should also handle X"). */
export function useIterateBug(id: string | undefined) {
  const qc = useQueryClient();
  return useMutation<{ bugId: string; status: BugStatus }, Error, IterateBugRequest>({
    mutationFn: (body) => {
      if (!id) throw new Error('missing bug id');
      return apiFetch<{ bugId: string; status: BugStatus }>(`/bugs/${id}/iterate`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    onSuccess: () => {
      if (id) qc.invalidateQueries({ queryKey: DETAIL_KEY(id) });
      qc.invalidateQueries({ queryKey: ['super-bugs'] });
    },
  });
}
