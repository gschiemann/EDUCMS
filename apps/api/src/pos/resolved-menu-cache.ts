/**
 * A short memory of RESOLVED menus for `GET /screens/:id/menu`.
 *
 * Every screen with a live menu asks each 30 seconds, and resolving one menu
 * is four to five database reads. The screens of one location share the
 * answer, so it is kept for 20 seconds.
 *
 *  - It holds the resolved menu only. The caller authenticates the device and
 *    reads which location the screen belongs to on EVERY request, before it
 *    comes here.
 *  - The key carries both the location tenant and the catalog tenant (and every
 *    option that changes the result), so no entry is shared between tenants.
 *  - The age counts from when the read BEGAN. A price or sold-out change is
 *    therefore at most 20 seconds late; nothing needs to invalidate it.
 *  - Only a finished read is stored. A failed one is not remembered, and a read
 *    that never returns holds up nobody but its own request.
 *  - Bounded: the oldest entry leaves when it is full.
 */
import type { ResolvedMenu } from './menu.service';

export const RESOLVED_MENU_TTL_MS = 20_000;
export const RESOLVED_MENU_MAX_ENTRIES = 200;

export interface ResolvedMenuKey {
  locationTenantId: string;
  catalogTenantId: string;
  includeUnavailable: boolean;
  connectionId?: string;
  providerId?: string;
}

export class ResolvedMenuCache {
  private readonly entries = new Map<
    string,
    { at: number; menu: ResolvedMenu }
  >();

  get size(): number {
    return this.entries.size;
  }

  async get(
    key: ResolvedMenuKey,
    resolve: () => Promise<ResolvedMenu>,
  ): Promise<ResolvedMenu> {
    // JSON of an array: no value can run into its neighbour.
    const id = JSON.stringify([
      key.locationTenantId,
      key.catalogTenantId,
      key.includeUnavailable,
      key.connectionId ?? null,
      key.providerId ?? null,
    ]);
    const startedAt = Date.now();
    const hit = this.entries.get(id);
    if (hit) {
      const age = startedAt - hit.at;
      // A negative age means the clock was set back: read again.
      if (age >= 0 && age < RESOLVED_MENU_TTL_MS) return hit.menu;
      this.entries.delete(id);
    }
    const menu = await resolve();
    // Delete first, so that a renewed entry counts as the newest.
    this.entries.delete(id);
    this.entries.set(id, { at: startedAt, menu });
    while (this.entries.size > RESOLVED_MENU_MAX_ENTRIES) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
    return menu;
  }
}
