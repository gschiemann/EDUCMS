/** How far each customer got: signed up, board, screen, published, seen on the glass. One read, shared by the overview and its tools; never on a timer. */
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';

export type FunnelStage = 'SIGNED_UP' | 'BOARD_CREATED' | 'SCREEN_PAIRED' | 'PUBLISHED' | 'RENDER_PROVEN';

export interface FunnelTenantRow {
  id: string;
  name: string;
  slug: string;
  vertical: string;
  signedUpAt: string;
  stage: FunnelStage;
  stageReachedAt: string;
  daysInStage: number;
}

export interface RateStat {
  reached: number;
  total: number;
  pct: number | null;
}

export interface FunnelResponse {
  /** Customers (not locations) with nothing on a screen yet. Absent on an older server. */
  customersNotStarted?: Array<{ id: string; name: string }>;
  recentTenants: FunnelTenantRow[];
  aggregate: {
    totalTenants: number;
    excludedTenants: number;
    stageCounts: Record<FunnelStage, number>;
    medianHoursToMilestone: {
      boardCreated: number | null;
      screenPaired: number | null;
      published: number | null;
      renderProven: number | null;
    };
    activationRate: { overall: RateStat; last30Days: RateStat };
  };
  excluded: { count: number; note: string };
  meta: { generatedAt: string; definition: string };
}

export function useActivationFunnel() {
  return useQuery<FunnelResponse>({
    queryKey: ['super', 'activation-funnel'],
    queryFn: () => apiFetch<FunnelResponse>('/super/activation-funnel'),
    staleTime: 60_000,
    // apiFetch has already tried a server error again.
    retry: false,
    refetchOnWindowFocus: false,
  });
}
