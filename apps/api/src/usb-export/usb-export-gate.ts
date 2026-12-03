/**
 * One USB export at a time in this process, and never two for one tenant.
 *
 * An export is assembled in this process's memory (up to the 2 GB package
 * cap) — the same process that serves every other request. The asset ZIP
 * download (`assets/asset-archives.service.ts`) already limits itself with a
 * lease made of a tenant key plus a numbered slot, an owner token so a late
 * release can never free somebody else's lease, and an expiry as the fallback
 * for a holder that never comes back. This is that lease, held in memory:
 * what it protects is this process's heap, so the count that matters is per
 * process, and a lease kept here cannot outlive a restart.
 *
 * Failure direction: the gate has no dependency that can be unavailable. A
 * holder that never releases is treated as gone once its lease expires, so a
 * stuck export can delay the next one but never refuse exports for good.
 */

import { randomBytes } from 'crypto';

export interface UsbExportLease {
  tenantId: string;
  slot: number;
  owner: string;
  expiresAt: number;
}

export class UsbExportGate {
  private readonly tenants = new Map<string, UsbExportLease>();
  private readonly slots = new Map<number, UsbExportLease>();

  constructor(
    private readonly slotCount: number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** A lease, or null when this tenant or every slot is already exporting. */
  acquire(tenantId: string, ttlMs: number): UsbExportLease | null {
    const now = this.now();
    for (const lease of [...this.slots.values()]) {
      if (lease.expiresAt <= now) this.drop(lease);
    }
    if (this.tenants.has(tenantId)) return null;
    for (let slot = 0; slot < this.slotCount; slot++) {
      if (this.slots.has(slot)) continue;
      const lease: UsbExportLease = {
        tenantId,
        slot,
        owner: randomBytes(12).toString('base64url'),
        expiresAt: now + ttlMs,
      };
      this.tenants.set(tenantId, lease);
      this.slots.set(slot, lease);
      return lease;
    }
    return null;
  }

  /** Idempotent, and only ever frees the lease this caller was given. */
  release(lease: UsbExportLease): void {
    this.drop(lease);
  }

  /** How many exports hold a lease right now. */
  active(): number {
    return this.slots.size;
  }

  /** Specs only: forget every lease. */
  reset(): void {
    this.tenants.clear();
    this.slots.clear();
  }

  private drop(lease: UsbExportLease): void {
    if (this.tenants.get(lease.tenantId)?.owner === lease.owner)
      this.tenants.delete(lease.tenantId);
    if (this.slots.get(lease.slot)?.owner === lease.owner)
      this.slots.delete(lease.slot);
  }
}

/** The process-wide gate: one export at a time. */
export const usbExportGate = new UsbExportGate(1);
