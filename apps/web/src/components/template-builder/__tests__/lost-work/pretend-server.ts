/**
 * A pretend templates API, in memory, that keeps the real rules (the
 * lost-work hunt, `../lost-work-hunt.test.tsx`).
 *
 * Every rule below names the API function it stands for in
 * `apps/api/src/templates/templates.controller.ts` (and `copy-idempotency.ts`).
 * The hunt is only as honest as that mapping; the handoff
 * `docs/handoffs/2026-12-14-work-is-never-lost-model.md` repeats it as a table.
 *
 * Two rule sets:
 *   `today`  — what the API does on this base:
 *              `snapshotVersion` appends a version on EVERY design save and
 *              keeps the five newest (the oldest is always the one displaced);
 *              `restoreVersion` appends a safety snapshot first when the live
 *              design differs from the newest version, with the same cap.
 *   `agreed` — the API as built by the fixes (`templates.controller.ts`
 *              `writeVersionRow`, `snapshotVersion`, `restoreVersion`;
 *              `version-snapshot.ts` `snapshotMatchesLiveState`,
 *              `versionIdsToEvict`): a design save may carry `keepVersionId`,
 *              and that version is never the one displaced (the oldest OTHER
 *              goes); no version is written when the design equals the newest
 *              version (zones compared as a set, the lock counts) — but the
 *              save itself still writes the design and advances the revision;
 *              a restore writes its safety copy in the same step, sparing the
 *              version being restored. Nor is a version written (by a save or
 *              a restore's safety copy) when the design equals the version the
 *              live design was restored from — the listed version equal to the
 *              live design before the write (`stateHeldByHistory`).
 */

export type Rules = 'today' | 'agreed';

export interface ZoneRow {
  id?: string;
  name?: string;
  widgetType: string;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex?: number;
  sortOrder?: number;
  defaultConfig?: Record<string, unknown> | null;
  touchAction?: unknown;
  sceneId?: string | null;
  locked?: boolean;
}

/** The part of a template a design save writes (`settingsData` + zones). */
export interface Design {
  name: string;
  description: string;
  screenWidth: number;
  screenHeight: number;
  bgColor: string;
  bgGradient: string;
  bgImage: string;
  zones: ZoneRow[];
}

export interface Version {
  id: string;
  createdAt: string;
  design: Design;
}

interface Row {
  id: string;
  design: Design;
  updatedAt: string;
  /** Every revision this template has had, and its design (for check E). */
  history: Map<string, Design>;
  versions: Version[]; // newest first
}

export interface WriteRecord {
  seq: number;
  actor: string;
  op: 'save' | 'restore' | 'create' | 'delete';
  templateId: string;
  /** The revision the write replaced (null for a create). */
  prevRev: string | null;
  /** The revision it produced (null for a delete, or a save that changed nothing). */
  newRev: string | null;
  expectedUpdatedAt?: string | null;
  /** The design the write left on the server (save / restore / create). */
  design?: Design;
  /** A save whose design equalled the live design before it. */
  sameAsLive?: boolean;
  versionsBefore: string[];
  versionsAfter: string[];
  restoredVersionId?: string;
}

/** An error shaped like `apiFetch`'s (status, code, body). */
export class ApiError extends Error {
  status: number;
  code?: string;
  body?: Record<string, unknown>;
  constructor(status: number, code: string | undefined, message: string, body?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.body = body ?? (code ? { code, message } : undefined);
  }
}

export const MAX_VERSIONS = 5;

/** Order-insensitive JSON, so two equal configs compare equal. */
export function stableJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(',')}}`;
}

/**
 * `snapshotMatchesLiveState` as the fixes built it: zones compared as a SET
 * (order-free), the lock flag counted, the recorded settings compared.
 */
export function versionKey(d: Pick<Design, 'name' | 'description' | 'screenWidth' | 'screenHeight' | 'bgColor' | 'bgGradient' | 'bgImage'> & { zones: ZoneRow[] }): string {
  return stableJson({
    name: d.name ?? '',
    description: d.description ?? '',
    screenWidth: d.screenWidth,
    screenHeight: d.screenHeight,
    bg: [d.bgColor || '', d.bgGradient || '', d.bgImage || ''],
    zones: d.zones.map((z) => stableJson([
      z.name ?? '', z.widgetType, Math.round(z.x * 100) / 100, Math.round(z.y * 100) / 100,
      Math.round(z.width * 100) / 100, Math.round(z.height * 100) / 100, z.zIndex ?? 0,
      z.defaultConfig ?? null, !!z.locked,
    ])).sort(),
  });
}

/** What "the same design" means everywhere in the hunt. Ids are not part of it
 *  (the API re-creates zone rows on every write). */
export function designKey(d: Pick<Design, 'name' | 'description' | 'screenWidth' | 'screenHeight' | 'bgColor' | 'bgGradient' | 'bgImage'> & { zones: ZoneRow[] }): string {
  return stableJson({
    name: d.name ?? '',
    description: d.description ?? '',
    screenWidth: d.screenWidth,
    screenHeight: d.screenHeight,
    bg: [d.bgColor || '', d.bgGradient || '', d.bgImage || ''],
    zones: d.zones.map((z) => [
      z.name ?? '', z.widgetType, Math.round(z.x * 100) / 100, Math.round(z.y * 100) / 100,
      Math.round(z.width * 100) / 100, Math.round(z.height * 100) / 100, z.zIndex ?? 0,
      z.defaultConfig ?? null, !!z.locked,
    ]),
  });
}

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export class PretendServer {
  rules: Rules;
  private rows = new Map<string, Row>();
  private seq = 0;
  private versionSeq = 0;
  private zoneSeq = 0;
  private copySeq = 0;
  /** copy-idempotency.ts: one key → one template id, for ever. */
  private copyIds = new Map<string, string>();
  readonly writes: WriteRecord[] = [];
  /** Wall clock (ms) — the hunt passes the fake timers' `Date.now`. */
  private now: () => number;

  constructor(rules: Rules, now: () => number = () => Date.now()) {
    this.rules = rules;
    this.now = now;
  }

  /** `nextRevision`: never the same instant twice, never backwards. */
  private nextRev(prev: string | null): string {
    const prevMs = prev ? Date.parse(prev) : 0;
    return new Date(Math.max(this.now(), prevMs + 1)).toISOString();
  }

  private stampZones(zones: ZoneRow[]): ZoneRow[] {
    return zones.map((z, i) => ({ ...clone(z), id: `z${++this.zoneSeq}`, sortOrder: i, zIndex: z.zIndex ?? 0, locked: !!z.locked, defaultConfig: z.defaultConfig ?? {} }));
  }

  seed(id: string, design: Design): void {
    const updatedAt = this.nextRev(null);
    const d = { ...clone(design), zones: this.stampZones(design.zones) };
    this.rows.set(id, { id, design: d, updatedAt, history: new Map([[updatedAt, clone(d)]]), versions: [] });
  }

  ids(): string[] {
    return [...this.rows.keys()];
  }

  has(id: string): boolean {
    return this.rows.has(id);
  }

  private row(id: string): Row {
    const r = this.rows.get(id);
    if (!r) throw new ApiError(404, 'TEMPLATE_NOT_FOUND', 'Not found');
    return r;
  }

  /** `findOne` (GET /templates/:id), mapped like `mapTemplate`. */
  get(id: string): Record<string, unknown> {
    const r = this.row(id);
    return {
      id, ...clone(r.design), isSystem: false, isTouchEnabled: false, idleResetMs: 60000,
      orientation: r.design.screenHeight > r.design.screenWidth ? 'PORTRAIT' : 'LANDSCAPE',
      scenes: [], updatedAt: r.updatedAt,
    };
  }

  currentRev(id: string): string | null {
    return this.rows.get(id)?.updatedAt ?? null;
  }

  currentDesign(id: string): Design | null {
    const r = this.rows.get(id);
    return r ? clone(r.design) : null;
  }

  designAt(id: string, rev: string): Design | null {
    const d = this.rows.get(id)?.history.get(rev);
    return d ? clone(d) : null;
  }

  /** `listVersions`: newest first, id + createdAt only. */
  listVersions(id: string): Array<{ id: string; createdAt: string; byUser: null }> {
    const r = this.rows.get(id);
    return r ? r.versions.map((v) => ({ id: v.id, createdAt: v.createdAt, byUser: null })) : [];
  }

  versions(id: string): Version[] {
    return clone(this.rows.get(id)?.versions ?? []);
  }

  /** `assertNotStale`: a missing or unparseable value opts out; an older one is refused. */
  private assertNotStale(r: Row, expected: string | null | undefined): void {
    if (!expected) return;
    const ms = Date.parse(expected);
    if (Number.isNaN(ms)) return;
    if (Date.parse(r.updatedAt) > ms) {
      throw new ApiError(409, 'TEMPLATE_STALE', 'This template was changed since it was loaded.', { code: 'TEMPLATE_STALE', serverUpdatedAt: r.updatedAt });
    }
  }

  /**
   * `snapshotVersion`: append, then keep the five newest. `keep` (agreed
   * rules only) names a version that is never the one displaced.
   */
  private snapshot(r: Row, design: Design, keep?: string): void {
    r.versions.unshift({ id: `v${++this.versionSeq}`, createdAt: this.nextVersionAt(r), design: clone(design) });
    while (r.versions.length > MAX_VERSIONS) {
      let drop = r.versions.length - 1;
      if (this.rules === 'agreed' && keep && r.versions[drop]?.id === keep) drop -= 1;
      r.versions.splice(drop, 1);
    }
  }

  private nextVersionAt(r: Row): string {
    const newest = r.versions[0]?.createdAt;
    return new Date(Math.max(this.now(), newest ? Date.parse(newest) + 1 : 0)).toISOString();
  }

  /**
   * `version-snapshot.ts` `stateHeldByHistory`: the state equals the newest
   * version, or the version the live design was restored from (the first
   * listed version equal to `liveBefore`).
   */
  private heldByHistory(r: Row, state: Design, liveBefore: Design): boolean {
    const key = versionKey(state);
    if (r.versions[0] && versionKey(r.versions[0].design) === key) return true;
    const from = r.versions.find((v) => versionKey(v.design) === versionKey(liveBefore));
    return !!from && versionKey(from.design) === key;
  }

  /** `saveDocument` (PUT /templates/:id/document): guard, write, one version. */
  saveDocument(actor: string, id: string, input: Record<string, unknown>): Record<string, unknown> {
    const body = input as Partial<Design> & { expectedUpdatedAt?: string | null; keepVersionId?: unknown; zones?: ZoneRow[] };
    const r = this.row(id);
    this.assertNotStale(r, body.expectedUpdatedAt);
    const versionsBefore = r.versions.map((v) => v.id);
    const design: Design = {
      name: String(body.name ?? r.design.name),
      description: body.description === undefined ? r.design.description : String(body.description ?? ''),
      screenWidth: Number(body.screenWidth ?? r.design.screenWidth),
      screenHeight: Number(body.screenHeight ?? r.design.screenHeight),
      bgColor: body.bgColor === undefined ? r.design.bgColor : String(body.bgColor ?? ''),
      bgGradient: body.bgGradient === undefined ? r.design.bgGradient : String(body.bgGradient ?? ''),
      bgImage: body.bgImage === undefined ? r.design.bgImage : String(body.bgImage ?? ''),
      zones: Array.isArray(body.zones) ? body.zones : r.design.zones,
    };
    const sameAsLive = designKey(design) === designKey(r.design);
    const liveBefore = clone(r.design);
    const prevRev = r.updatedAt;
    // `commitDesign`: the design is written and the revision advances on every
    // accepted save, identical or not (under both rule sets).
    r.design = { ...design, zones: this.stampZones(design.zones) };
    r.updatedAt = this.nextRev(prevRev);
    r.history.set(r.updatedAt, clone(r.design));
    // `writeVersionRow` (agreed): nothing when the design equals the newest
    // version, or the version the live design was restored from.
    const held = this.heldByHistory(r, r.design, liveBefore);
    if (!(this.rules === 'agreed' && held)) this.snapshot(r, r.design, typeof body.keepVersionId === 'string' ? body.keepVersionId : undefined);
    this.log({ actor, op: 'save', templateId: id, prevRev, newRev: r.updatedAt, expectedUpdatedAt: body.expectedUpdatedAt ?? null, design: clone(r.design), sameAsLive, versionsBefore, versionsAfter: r.versions.map((v) => v.id) });
    return this.get(id);
  }

  /**
   * `restoreVersion` (POST /templates/:id/versions/:versionId/restore): guard,
   * find the version (404 `TEMPLATE_VERSION_NOT_FOUND`), a safety snapshot only
   * when the live design differs from the newest version (M0-6), then the
   * version's design as a new revision. The restored state itself appends no
   * version.
   */
  restore(actor: string, id: string, versionId: string, expectedUpdatedAt?: string | null): Record<string, unknown> {
    const r = this.row(id);
    this.assertNotStale(r, expectedUpdatedAt);
    const version = r.versions.find((v) => v.id === versionId);
    if (!version) throw new ApiError(404, 'TEMPLATE_VERSION_NOT_FOUND', 'Version not found');
    const versionsBefore = r.versions.map((v) => v.id);
    // M0-6: a safety copy only when the live design differs from the newest
    // version. Agreed: compared as a set, written in the restore's own step,
    // sparing the version being restored (`writeVersionRow(…, versionId)`).
    const drifted = this.rules === 'agreed'
      ? !this.heldByHistory(r, r.design, r.design)
      : !r.versions[0] || designKey(r.versions[0].design) !== designKey(r.design);
    if (drifted) this.snapshot(r, r.design, this.rules === 'agreed' ? versionId : undefined);
    const prevRev = r.updatedAt;
    r.design = { ...clone(version.design), zones: this.stampZones(version.design.zones) };
    r.updatedAt = this.nextRev(prevRev);
    r.history.set(r.updatedAt, clone(r.design));
    this.log({ actor, op: 'restore', templateId: id, prevRev, newRev: r.updatedAt, expectedUpdatedAt: expectedUpdatedAt ?? null, design: clone(r.design), versionsBefore, versionsAfter: r.versions.map((v) => v.id), restoredVersionId: versionId });
    return this.get(id);
  }

  /**
   * `create` (POST /templates) with `copy-idempotency.ts`: a repeated key gets
   * the template the first request made (if it is still there); a copy deleted
   * since is made again under the same id. No version is written.
   */
  create(actor: string, input: Record<string, unknown>): Record<string, unknown> {
    const body = input as Partial<Design> & { idempotencyKey?: unknown; zones?: ZoneRow[] };
    const key = typeof body.idempotencyKey === 'string' && body.idempotencyKey ? body.idempotencyKey : null;
    if (key && this.copyIds.has(key) && this.rows.has(this.copyIds.get(key)!)) return this.get(this.copyIds.get(key)!);
    const id = key ? (this.copyIds.get(key) ?? `copy${++this.copySeq}`) : `copy${++this.copySeq}`;
    if (key) this.copyIds.set(key, id);
    const design: Design = {
      name: String(body.name ?? '').trim(),
      description: String(body.description ?? ''),
      screenWidth: Number(body.screenWidth ?? 3840),
      screenHeight: Number(body.screenHeight ?? 2160),
      bgColor: '', bgGradient: '', bgImage: '',
      zones: this.stampZones(Array.isArray(body.zones) ? body.zones : []),
    };
    const updatedAt = this.nextRev(null);
    this.rows.set(id, { id, design, updatedAt, history: new Map([[updatedAt, clone(design)]]), versions: [] });
    this.log({ actor, op: 'create', templateId: id, prevRev: null, newRev: updatedAt, design: clone(design), versionsBefore: [], versionsAfter: [] });
    return this.get(id);
  }

  /** `remove` (DELETE /templates/:id). */
  delete(actor: string, id: string): void {
    const r = this.row(id);
    this.rows.delete(id);
    this.log({ actor, op: 'delete', templateId: id, prevRev: r.updatedAt, newRev: null, versionsBefore: r.versions.map((v) => v.id), versionsAfter: [] });
  }

  private log(w: Omit<WriteRecord, 'seq'>): void {
    this.writes.push({ seq: ++this.seq, ...w });
  }
}
