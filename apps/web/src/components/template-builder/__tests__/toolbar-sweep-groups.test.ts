/**
 * The sweep of the editor controls outside Properties runs in several files
 * (toolbar-sweep-<group>.test.tsx). This keeps the split honest: every
 * scenario runs in exactly one group, every group has its file and that file
 * runs that group, and every "prepares a button" exception names a scenario
 * that runs — so splitting can never silently drop a scenario.
 */
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { SCENARIOS, SCENARIO_GROUPS, FEEDS_A_BUTTON } from './toolbar-sweep-scenarios';

describe('toolbar sweep: the split covers every scenario once', () => {
  const grouped = Object.values(SCENARIO_GROUPS).flat();

  it('every scenario is in exactly one group, and every grouped name is a scenario', () => {
    const names = SCENARIOS.map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
    expect([...grouped].sort()).toEqual([...names].sort());
  });

  it('every group has its test file, which runs that group and only that group', () => {
    const files = readdirSync(__dirname).filter((f) => /^toolbar-sweep-.+\.test\.tsx$/.test(f));
    const runs = files.map((f) => ({ f, groups: [...readFileSync(join(__dirname, f), 'utf8').matchAll(/runSweep\('([^']+)'\)/g)].map((m) => m[1]) }));
    for (const g of Object.keys(SCENARIO_GROUPS)) {
      expect(runs.filter((r) => r.groups.includes(g)).map((r) => r.f)).toEqual([`toolbar-sweep-${g}.test.tsx`]);
    }
    for (const r of runs) expect(r.groups.every((g) => g in SCENARIO_GROUPS)).toBe(true);
  });

  it('every "prepares a button" exception names a scenario that runs', () => {
    for (const { scenario } of Object.values(FEEDS_A_BUTTON)) expect(grouped).toContain(scenario);
  });
});
