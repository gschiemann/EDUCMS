/**
 * Where a VenueOS staff member was before going into a customer's dashboard, so
 * "Leave" brings them back there (2026-12-26). Kept for this tab only; without
 * it, "Leave" goes to the organisation the server calls theirs.
 */
import type { ReachBasis } from './support-access';

const KEY = 'venueos-staff-came-from';

export interface Place {
  id: string;
  slug: string;
}

export interface ReachableTenant extends Place {
  name: string;
  parentId: string | null;
  supportAccess?: ReachBasis | null;
}

export function rememberStaffPlace(place: Place): void {
  if (!place.id || !place.slug) return;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(place));
  } catch {
    /* private mode: "Leave" uses the list instead */
  }
}

function rememberedId(): string | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Partial<Place> | null;
    return typeof raw?.id === 'string' ? raw.id : null;
  } catch {
    return null;
  }
}

/** The place "Leave" goes to: never another customer's, whatever was remembered. */
export function placeToLeaveTo(tenants: readonly ReachableTenant[]): ReachableTenant | null {
  const own = tenants.filter((o) => o.supportAccess === 'home' || o.supportAccess === 'internal');
  const top = (o: ReachableTenant) => !o.parentId;
  const remembered = rememberedId();
  return (
    own.find((o) => o.id === remembered) ??
    own.find((o) => o.supportAccess === 'home' && top(o)) ??
    own.find((o) => o.supportAccess === 'home') ??
    own.find(top) ??
    own[0] ??
    null
  );
}

/** The customer a location belongs to: the top of its tree, as far as the list knows it. */
export function customerOf(id: string, tenants: readonly ReachableTenant[]): ReachableTenant | null {
  let at = tenants.find((o) => o.id === id) ?? null;
  for (let hop = 0; at?.parentId && hop < 8; hop++) {
    const above = tenants.find((o) => o.id === at?.parentId);
    if (!above) break;
    at = above;
  }
  return at;
}
