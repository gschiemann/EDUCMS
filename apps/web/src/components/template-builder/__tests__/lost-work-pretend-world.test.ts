/**
 * The pretend server and the pretend browser storage the lost-work hunt runs
 * against (lost-work/pretend-server.ts, lost-work/pretend-storage.ts). Each
 * rule the hunt relies on is pinned here, under both rule sets where they
 * differ, so the hunt cannot pass by a pretend rule drifting from the API.
 */
import { PretendServer, designKey, MAX_VERSIONS, type Design, type ZoneRow } from './lost-work/pretend-server';
import { PretendStorage } from './lost-work/pretend-storage';

let clock = Date.parse('2026-12-14T08:00:00.000Z');
const now = () => clock;
const tick = (ms = 1000) => { clock += ms; };

const design = (text: string, name = 'Lobby'): Design => ({
  name, description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '#fff', bgGradient: '', bgImage: '',
  zones: [{ name: 'Title', widgetType: 'TEXT', x: 0, y: 0, width: 50, height: 20, defaultConfig: { text } }],
});
const body = (text: string, expectedUpdatedAt?: string | null, extra: Record<string, unknown> = {}) => ({ ...design(text), expectedUpdatedAt, ...extra });

const firstText = (t: Record<string, unknown>) => ((t.zones as ZoneRow[])[0].defaultConfig as { text?: string }).text;

function fresh(rules: 'today' | 'agreed') {
  const s = new PretendServer(rules, now);
  s.seed('t1', design('seed'));
  return s;
}

describe.each(['today', 'agreed'] as const)('pretend server — rules shared by both sets (%s)', (rules) => {
  it('every write advances the revision; a write with an older expectedUpdatedAt is refused with the current one', () => {
    const s = fresh(rules);
    const r0 = s.currentRev('t1')!;
    tick();
    const a = s.saveDocument('me', 't1', body('one', r0));
    expect(a.updatedAt).not.toBe(r0);
    expect(Date.parse(a.updatedAt as string)).toBeGreaterThan(Date.parse(r0));
    tick();
    expect(() => s.saveDocument('me', 't1', body('two', r0))).toThrow(expect.objectContaining({ status: 409, code: 'TEMPLATE_STALE', body: expect.objectContaining({ serverUpdatedAt: a.updatedAt }) }));
    expect(designKey(s.currentDesign('t1')!)).toBe(designKey(design('one')));
  });

  it('a write that omits expectedUpdatedAt (Overwrite) is accepted', () => {
    const s = fresh(rules);
    tick();
    s.saveDocument('other', 't1', body('theirs', s.currentRev('t1')));
    tick();
    s.saveDocument('me', 't1', body('mine', undefined));
    expect(designKey(s.currentDesign('t1')!)).toBe(designKey(design('mine')));
  });

  it('at most five versions are kept, newest first', () => {
    const s = fresh(rules);
    for (let i = 0; i < 8; i++) { tick(); s.saveDocument('me', 't1', body(`s${i}`, s.currentRev('t1'))); }
    const vs = s.versions('t1');
    expect(vs).toHaveLength(MAX_VERSIONS);
    expect(vs.map((v) => (v.design.zones[0].defaultConfig as { text: string }).text)).toEqual(['s7', 's6', 's5', 's4', 's3']);
  });

  it('restoring a version returns its design and advances the revision; an unknown version is 404 TEMPLATE_VERSION_NOT_FOUND', () => {
    const s = fresh(rules);
    tick(); s.saveDocument('me', 't1', body('a', s.currentRev('t1')));
    tick(); s.saveDocument('me', 't1', body('b', s.currentRev('t1')));
    const [, va] = s.versions('t1');
    const before = s.currentRev('t1')!;
    tick();
    const restored = s.restore('me', 't1', va.id, before);
    expect(firstText(restored)).toBe('a');
    expect(Date.parse(restored.updatedAt as string)).toBeGreaterThan(Date.parse(before));
    expect(() => s.restore('me', 't1', 'v-gone', null)).toThrow(expect.objectContaining({ status: 404, code: 'TEMPLATE_VERSION_NOT_FOUND' }));
  });

  it('a restore is guarded like a save', () => {
    const s = fresh(rules);
    tick(); s.saveDocument('me', 't1', body('a', s.currentRev('t1')));
    const stale = s.currentRev('t1');
    tick(); s.saveDocument('other', 't1', body('b', s.currentRev('t1')));
    expect(() => s.restore('me', 't1', s.versions('t1')[1].id, stale)).toThrow(expect.objectContaining({ status: 409, code: 'TEMPLATE_STALE' }));
  });

  it('a copy made under one idempotency key is ONE record however often the create is repeated; deleted, it is made again under the same id', () => {
    const s = fresh(rules);
    const a = s.create('me', { name: 'Copy', idempotencyKey: 'k'.repeat(20), zones: design('x').zones });
    const b = s.create('me', { name: 'Copy', idempotencyKey: 'k'.repeat(20), zones: design('y').zones });
    expect(b.id).toBe(a.id);
    expect(s.ids().filter((id) => id !== 't1')).toEqual([a.id]);
    expect(firstText(b)).toBe('x');
    s.delete('me', a.id as string);
    const c = s.create('me', { name: 'Copy', idempotencyKey: 'k'.repeat(20), zones: design('z').zones });
    expect(c.id).toBe(a.id);
    const d = s.create('me', { name: 'Copy', zones: [] });
    expect(d.id).not.toBe(a.id);
  });

  it('a create writes no version; the design history keeps every revision', () => {
    const s = fresh(rules);
    const c = s.create('me', { name: 'Copy', idempotencyKey: 'q'.repeat(20), screenWidth: 1920, screenHeight: 1080, zones: design('x').zones });
    expect(s.versions(c.id as string)).toEqual([]);
    expect(designKey(s.designAt(c.id as string, c.updatedAt as string)!)).toBe(designKey({ ...design('x'), name: 'Copy', bgColor: '' }));
  });
});

describe('pretend server — rules "today" (as the API is on this base)', () => {
  it('the oldest version is always the one displaced, even one named by keepVersionId', () => {
    const s = fresh('today');
    for (let i = 0; i < 5; i++) { tick(); s.saveDocument('me', 't1', body(`s${i}`, s.currentRev('t1'))); }
    const oldest = s.versions('t1')[4].id;
    tick(); s.saveDocument('me', 't1', body('s5', s.currentRev('t1'), { keepVersionId: oldest }));
    expect(s.versions('t1').map((v) => v.id)).not.toContain(oldest);
  });

  it('identical saves each append a version and a revision', () => {
    const s = fresh('today');
    tick(); s.saveDocument('me', 't1', body('same', s.currentRev('t1')));
    const r = s.currentRev('t1');
    tick(); s.saveDocument('me', 't1', body('same', s.currentRev('t1')));
    expect(s.versions('t1')).toHaveLength(2);
    expect(s.currentRev('t1')).not.toBe(r);
  });

  it('a restore over a design that differs from the newest version takes a safety snapshot first, which displaces the oldest — even the version being restored', () => {
    const s = fresh('today');
    for (let i = 0; i < 5; i++) { tick(); s.saveDocument('me', 't1', body(`s${i}`, s.currentRev('t1'))); }
    tick(); s.restore('me', 't1', s.versions('t1')[2].id, s.currentRev('t1')); // live now differs from the newest version
    const oldest = s.versions('t1')[4].id;
    tick(); const out = s.restore('me', 't1', oldest, s.currentRev('t1'));
    expect(firstText(out)).toBe('s0');
    expect(s.versions('t1').map((v) => v.id)).not.toContain(oldest);
  });

  it('a restore over a design equal to the newest version takes no safety snapshot (slot-neutral)', () => {
    const s = fresh('today');
    for (let i = 0; i < 3; i++) { tick(); s.saveDocument('me', 't1', body(`s${i}`, s.currentRev('t1'))); }
    const before = s.versions('t1').map((v) => v.id);
    tick(); s.restore('me', 't1', before[2], s.currentRev('t1'));
    expect(s.versions('t1').map((v) => v.id)).toEqual(before);
  });
});

describe('pretend server — rules "agreed" (what the fixes are building)', () => {
  it('keepVersionId is never the one displaced: the oldest OTHER version goes', () => {
    const s = fresh('agreed');
    for (let i = 0; i < 5; i++) { tick(); s.saveDocument('me', 't1', body(`s${i}`, s.currentRev('t1'))); }
    const vs = s.versions('t1');
    const oldest = vs[4].id;
    tick(); s.saveDocument('me', 't1', body('s5', s.currentRev('t1'), { keepVersionId: oldest }));
    const after = s.versions('t1').map((v) => v.id);
    expect(after).toContain(oldest);
    expect(after).not.toContain(vs[3].id);
    expect(after).toHaveLength(MAX_VERSIONS);
  });

  it('a save whose design equals the newest version writes no version — but, as the API does, still advances the revision', () => {
    const s = fresh('agreed');
    tick(); s.saveDocument('me', 't1', body('same', s.currentRev('t1')));
    const r = s.currentRev('t1');
    const vs = s.versions('t1').map((v) => v.id);
    tick(); const out = s.saveDocument('me', 't1', body('same', r));
    expect(out.updatedAt).not.toBe(r);
    expect(s.versions('t1').map((v) => v.id)).toEqual(vs);
  });

  it('versions compare zones as a set (order-free) and count the lock', () => {
    const s = fresh('agreed');
    const two = (locked: boolean, swap: boolean) => {
      const zs = [
        { name: 'A', widgetType: 'TEXT', x: 0, y: 0, width: 10, height: 10, defaultConfig: { text: 'a' }, locked },
        { name: 'B', widgetType: 'TEXT', x: 20, y: 0, width: 10, height: 10, defaultConfig: { text: 'b' } },
      ];
      return { ...design('x'), zones: swap ? [zs[1], zs[0]] : zs };
    };
    tick(); s.saveDocument('me', 't1', { ...two(false, false), expectedUpdatedAt: s.currentRev('t1') });
    const n = s.versions('t1').length;
    tick(); s.saveDocument('me', 't1', { ...two(false, true), expectedUpdatedAt: s.currentRev('t1') });
    expect(s.versions('t1')).toHaveLength(n);
    tick(); s.saveDocument('me', 't1', { ...two(true, true), expectedUpdatedAt: s.currentRev('t1') });
    expect(s.versions('t1')).toHaveLength(n + 1);
  });

  it('a save back to the newest version (after a restore) appends no version', () => {
    const s = fresh('agreed');
    tick(); s.saveDocument('me', 't1', body('a', s.currentRev('t1')));
    tick(); s.saveDocument('me', 't1', body('b', s.currentRev('t1')));
    tick(); s.restore('me', 't1', s.versions('t1')[1].id, s.currentRev('t1')); // live = a
    const vs = s.versions('t1').map((v) => v.id);
    tick(); s.saveDocument('me', 't1', body('b', s.currentRev('t1')));
    expect(s.versions('t1').map((v) => v.id)).toEqual(vs);
  });

  // 2026-12-15 — `stateHeldByHistory`: the version the live design was
  // restored from holds it, so neither a restore's safety copy nor a save of
  // that same design spends a place. (The safety copy sparing the version
  // being restored needs a live design no version holds — a write that writes
  // no version, which the pretend world does not have; it is proven on a real
  // database: version-history-keeps-asked-for.postgres.spec.ts.)
  it('a restore over a design restored from a version writes no safety copy and removes nothing', () => {
    const s = fresh('agreed');
    for (let i = 0; i < 5; i++) { tick(); s.saveDocument('me', 't1', body(`s${i}`, s.currentRev('t1'))); }
    tick(); s.restore('me', 't1', s.versions('t1')[2].id, s.currentRev('t1')); // live = version 3, not the newest
    const before = s.versions('t1').map((v) => v.id);
    tick(); s.restore('me', 't1', before[4], s.currentRev('t1'));
    expect(s.versions('t1').map((v) => v.id)).toEqual(before);
  });

  it('restore version 3, then save that same design back: no second copy, nothing pushed out', () => {
    const s = fresh('agreed');
    for (let i = 0; i < 5; i++) { tick(); s.saveDocument('me', 't1', body(`s${i}`, s.currentRev('t1'))); }
    const before = s.versions('t1').map((v) => v.id);
    tick(); s.restore('me', 't1', before[2], s.currentRev('t1')); // live = s2
    tick(); s.saveDocument('me', 't1', body('s2', s.currentRev('t1')));
    expect(s.versions('t1').map((v) => v.id)).toEqual(before);
    // A real change after the restore is a real version.
    tick(); s.saveDocument('me', 't1', body('s2b', s.currentRev('t1')));
    expect(s.versions('t1').map((v) => v.id)).not.toEqual(before);
  });

  it('a save equal to an older version the live design was not restored from is a real save (A, B, A)', () => {
    const s = fresh('agreed');
    tick(); s.saveDocument('me', 't1', body('a', s.currentRev('t1')));
    tick(); s.saveDocument('me', 't1', body('b', s.currentRev('t1')));
    const n = s.versions('t1').map((v) => v.id);
    tick(); s.saveDocument('me', 't1', body('a', s.currentRev('t1')));
    expect(s.versions('t1').map((v) => v.id)).not.toEqual(n);
  });
});

describe('pretend storage', () => {
  it('stores, lists in insertion order and removes', () => {
    const st = new PretendStorage();
    st.setItem('b', '1'); st.setItem('a', '2');
    expect([st.key(0), st.key(1), st.length]).toEqual(['b', 'a', 2]);
    st.removeItem('b');
    expect(st.getItem('b')).toBeNull();
    expect(st.length).toBe(1);
  });

  it('"quota" refuses every write, even after an entry is removed', () => {
    const st = new PretendStorage();
    st.setItem('a', 'x');
    st.mode = { kind: 'quota' };
    expect(() => st.setItem('b', 'y')).toThrow(expect.objectContaining({ name: 'QuotaExceededError' }));
    st.removeItem('a');
    expect(() => st.setItem('b', 'y')).toThrow(expect.objectContaining({ name: 'QuotaExceededError' }));
    expect(st.refused).toBe(2);
  });

  it('"above" refuses only values over the size', () => {
    const st = new PretendStorage();
    st.mode = { kind: 'above', bytes: 3 };
    st.setItem('a', 'abc');
    expect(() => st.setItem('b', 'abcd')).toThrow();
  });

  it('"total" refuses a write that would overflow, and removing an entry makes room', () => {
    const st = new PretendStorage();
    st.mode = { kind: 'total', bytes: 10 };
    st.setItem('a', '1234'); // 5
    expect(() => st.setItem('b', '12345')).toThrow(); // 5 + 6 = 11
    st.removeItem('a');
    st.setItem('b', '12345');
    expect(st.getItem('b')).toBe('12345');
  });
});
