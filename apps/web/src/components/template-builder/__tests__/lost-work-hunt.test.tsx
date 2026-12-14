/**
 * A standing hunt for lost work (owner's instruction: the CLASS of "work lost
 * without being told" does not come back).
 *
 * Six owner-reported defects were each found by a person trying a sequence
 * nobody had tried. A list of cases cannot promise the class is gone; this
 * machine tries sequences. It mounts the real editor from its route entry,
 * plays seeded random sequences of operator actions through the editor's own
 * controls — edit, Save, Ctrl+S, Undo, Redo, History restore with each answer,
 * Reload theirs, Overwrite, restore or discard a recovery offer, Save as copy,
 * Try again, close and reopen — with other people, a second tab, network and
 * storage faults and time in between, and after EVERY step checks:
 *
 *   A  unsaved work is never destroyed by the editor
 *   B  a stored recovery copy leaves only by the operator's hand or by age
 *   C  History is spent only on real saves
 *   D  nobody's saved work is overwritten unseen
 *   E  clean means equal
 *   F  nothing is hidden
 *
 * The driver, the checks and their exceptions: lost-work/driver.tsx. The
 * pretend server and its mapping to the API: lost-work/pretend-server.ts.
 * Defects the hunt is expected to find on this base: lost-work/known-defects.ts
 * (the one list to delete when the fixes land).
 *
 * Default run (CI): the fixed seeds below, 40 steps each, deterministic.
 * Soak:   LOST_WORK_SEEDS=2000 LOST_WORK_STEPS=60 [LOST_WORK_FROM=1]
 *         [LOST_WORK_REPORT=<file>] — one test that plays every seed and fails
 *         on any failure that is not a known defect, printing a summary.
 * Reduce: LOST_WORK_REDUCE=1 shrinks a failing seed to its shortest sequence.
 */
import { writeFileSync } from 'fs';
import { run, report, classify, reduce, actionsOf, DEFECT_NAMES, type Verdict } from './lost-work/driver';
import { SERVER_RULES, knownForSeed, KNOWN_DEFECTS } from './lost-work/known-defects';

/** The seeds CI plays. Fixed: changing it is a reviewed change. */
const DEFAULT_SEEDS: number[] = [
  // Seeds that find one of the six on this base (known-defects.ts names which).
  121, 123, 6, 18, 67, 96, 195, 421, 50, 63, 10, 11,
  // Seeds that keep every promise on this base (and with the six fixed).
  1, 33, 41, 45, 51, 52, 56, 60, 66, 70, 75, 79, 81, 83, 84, 95, 105, 108, 119, 140, 144, 146, 151, 155, 173, 179, 193, 197,
  202, 204, 207, 210, 221, 227, 233, 239, 254, 264, 273, 277, 289, 295, 296, 298, 300, 318, 329, 335,
];
const DEFAULT_STEPS = 40;

const soakCount = Number(process.env.LOST_WORK_SEEDS || 0);
const steps = Number(process.env.LOST_WORK_STEPS || DEFAULT_STEPS);
const reduceOn = process.env.LOST_WORK_REDUCE === '1';

beforeAll(() => {
  jest.useFakeTimers();
  // The editor logs expected network failures; the verdict is what counts.
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterAll(() => {
  jest.useRealTimers();
});

async function explain(seed: number, v: Verdict): Promise<string> {
  let text = report(v);
  if (reduceOn) {
    const want = classify(v).join('|');
    const r = await reduce(SERVER_RULES, actionsOf(v), (x) => classify(x).join('|') === want);
    text += `\n\nshortest sequence found (${r.actions.length} steps):\n${report(r.verdict, `seed ${seed} reduced`)}`;
  }
  return text;
}

function verdictMatches(v: Verdict, defect: number): boolean {
  const c = classify(v);
  return c.length === 1 && c[0] === defect;
}

if (soakCount > 0) {
  const from = Number(process.env.LOST_WORK_FROM || 1);
  jest.setTimeout(4 * 60 * 60 * 1000);
  it(`soak: ${soakCount} seeds from ${from}, ${steps} steps each (rules ${SERVER_RULES})`, async () => {
    const t0 = performance.now();
    const byClass = new Map<string, number[]>();
    const reports: string[] = [];
    let played = 0;
    const unknown: number[] = [];
    for (let seed = from; seed < from + soakCount; seed++) {
      const v = await run({ rules: SERVER_RULES, seed, steps });
      played += v.steps.length;
      const c = classify(v);
      const key = c.length ? c.map((x) => (typeof x === 'number' ? `defect ${x}` : `NEW: ${x}`)).join(' + ') : 'pass';
      byClass.set(key, [...(byClass.get(key) ?? []), seed]);
      if (c.some((x) => typeof x !== 'number' || !KNOWN_DEFECTS.some((k) => k.defect === x))) unknown.push(seed);
      if (process.env.LOST_WORK_REPORT) reports.push(report(v));
    }
    const secs = (performance.now() - t0) / 1000;
    const summary = [
      `soak: ${soakCount} seeds, ${played} steps in ${secs.toFixed(1)} s (${(played / secs).toFixed(1)} steps/s), rules ${SERVER_RULES}`,
      ...[...byClass.entries()].sort((a, b) => b[1].length - a[1].length).map(([k, s]) => `${String(s.length).padStart(5)}  ${k}  (seeds ${s.slice(0, 15).join(', ')}${s.length > 15 ? ', …' : ''})`),
    ].join('\n');
    process.stdout.write(`${summary}\n`);
    if (process.env.LOST_WORK_REPORT) writeFileSync(process.env.LOST_WORK_REPORT, `${summary}\n\n${reports.join('\n\n')}\n`);
    expect({ unknownFailures: unknown.length, firstSeeds: unknown.slice(0, 20) }).toEqual({ unknownFailures: 0, firstSeeds: [] });
  });
} else {
  jest.setTimeout(60_000);
  // LOST_WORK_REPORT=<file>: every seed's full verdict, in order (the
  // determinism proof compares three runs of this file).
  const reports: string[] = [];
  afterAll(() => {
    if (process.env.LOST_WORK_REPORT) writeFileSync(process.env.LOST_WORK_REPORT, `${reports.join('\n\n')}\n`);
  });
  describe(`the lost-work hunt (rules ${SERVER_RULES}, ${steps} steps per seed)`, () => {
    it.each(DEFAULT_SEEDS)('seed %i', async (seed) => {
      const v = await run({ rules: SERVER_RULES, seed, steps });
      reports.push(report(v));
      const known = knownForSeed(seed);
      if (known) {
        if (!verdictMatches(v, known.defect)) {
          throw new Error(
            `seed ${seed} is listed in known-defects.ts as defect ${known.defect} (${DEFECT_NAMES[known.defect]}), but the hunt ${v.failures.length === 0 ? 'no longer finds it — if it is fixed, delete the line' : `found ${classify(v).join(' + ')} instead`}.\n\n${await explain(seed, v)}`,
          );
        }
        return;
      }
      if (v.failures.length > 0) throw new Error(`the hunt found lost work:\n\n${await explain(seed, v)}`);
    });
  });
}
