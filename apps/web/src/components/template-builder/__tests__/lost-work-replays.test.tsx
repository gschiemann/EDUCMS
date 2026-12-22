/**
 * Fixed replays beside the random lost-work hunt (lost-work-hunt.test.tsx):
 * the six owner-reported ways to lose work and the classes the hunt found
 * after them (N1–N7, C-rev), each in an operator's steps, played through the
 * same driver and checks; the new recovery controls exercised through the
 * screen; and controls — sequences that keep work safe, one per check, each of
 * which fails when the product line named beside it is removed (the proof
 * that the check can fail; runs are in the handoff).
 *
 * A replay listed in lost-work/known-defects.ts is EXPECTED to fail with its
 * class until the fix lands and the line is deleted; every other replay must
 * pass.
 */
import { existsSync, readFileSync } from 'fs';
import { dirname, join, resolve } from 'path';
import { run, report, classify, DEFECT_NAMES, DAY, type Action } from './lost-work/driver';
import { SERVER_RULES, knownForReplay } from './lost-work/known-defects';

beforeAll(() => {
  jest.useFakeTimers();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterAll(() => {
  jest.useRealTimers();
});
jest.setTimeout(60_000);

const edit = (r = 0.1): Action => ({ t: 'edit', kind: 'text', r });
const wait = (ms = 3_100): Action => ({ t: 'wait', ms });

const close = (r = 0.1): Action => ({ t: 'closeReopen', r });

/**
 * The six, each in the operator's words. The hunt finds each by itself (seeds
 * in known-defects.ts); these are the same failures written short.
 */
const REPLAYS: Record<string, Action[]> = {
  // Five versions in History (the world starts with them) and unsaved edits:
  // restore the OLDEST and choose "Save, then restore".
  'defect 1': [edit(), { t: 'historyRestore', r: 0.99, answers: ['confirm'] }],
  // Nothing unsaved; Ctrl+S.
  'defect 2': [{ t: 'ctrlS' }],
  // The browser refuses writes; unsaved edits; "Restore and keep a copy".
  'defect 3': [edit(), { t: 'storage', mode: { kind: 'quota' } }, { t: 'historyRestore', r: 0.5, answers: ['alternate'] }],
  // "Save as copy"; its design write is answered 503; someone else opens the
  // copy, changes it and saves; "Try again".
  'defect 4': [edit(), { t: 'netFault', kind: '503', target: 'document' }, { t: 'saveAsCopy', answers: ['confirm'] }, { t: 'otherSaves', r: 0.6 }, { t: 'retry', answers: [] }],
  // Four sessions each leave unsaved work (closed tabs); the fifth open shows
  // three offers and counts one more; edit and Save.
  'defect 5': [edit(), close(), edit(), close(), edit(), close(), edit(), close(), edit(), { t: 'saveButton' }],
  // Design A: unsaved edits kept by "Restore and keep a copy". Design B opened;
  // storage full; an edit, and the autosave fires.
  'defect 6': [edit(), { t: 'historyRestore', r: 0.5, answers: ['alternate'] }, close(0.99), { t: 'storage', mode: { kind: 'quota' } }, edit(), wait()],

  // Found by the hunt (handoffs 2026-12-14 and 2026-12-15, N1–N8), each in an operator's steps.
  // Earlier sessions left two drafts; the operator edits, then restores an
  // offer over that newer work ("Replace what you are working on?" → Restore).
  'N1 restore an offer over newer work': [{ t: 'earlierDrafts', n: 2 }, edit(), { t: 'offerRestore', r: 0.1, answers: ['confirm'] }],
  // A draft is offered after a reopen; the operator restores a version.
  'N2 a version restore over a shown offer': [edit(), close(), { t: 'historyRestore', r: 0.3, answers: ['confirm'] }],
  // Someone else saves; the operator's Save is refused (conflict bar); the
  // browser stops storing anything; "Reload theirs" → "Keep editing".
  'N3 Reload theirs with storage refusing': [edit(), { t: 'otherSaves', r: 0.1 }, { t: 'saveButton' }, { t: 'storage', mode: { kind: 'quota' } }, { t: 'conflictReload', answers: ['cancel'] }],
  // Restore a middle version, then the oldest.
  'N4 restore after a restore': [{ t: 'historyRestore', r: 0.5, answers: [] }, { t: 'historyRestore', r: 0.99, answers: [] }],
  // Unsaved work, the tab left open 15 days, then closed and reopened.
  'N5 a tab left open past 14 days': [edit(), wait(15 * DAY), close()],
  // Five earlier drafts, the operator edits and opens again; one more earlier
  // draft, opened again: seven unanswered drafts of one design.
  // Edit, undo back to the saved state (still marked unsaved), Save.
  'C-rev undo back, then Save': [edit(), { t: 'undo' }, { t: 'saveButton' }],
  // Restore a version; edit; undo back to it; Save.
  'N7 restore, edit, undo, Save': [{ t: 'historyRestore', r: 0.5, answers: [] }, edit(), { t: 'undo' }, { t: 'saveButton' }],
  'N6 seven unanswered drafts': [edit(), { t: 'earlierDrafts', n: 5 }, { t: 'earlierDrafts', n: 1 }],
  // Unsaved edits; the browser has room for one more copy of the design, not
  // two; the restore is answered 503 after "Restore and keep a copy" kept the
  // work; the operator edits on. The kept copy must be offered.
  // Found by a 400-seed probe on the fixed editor (2026-12-15), not fixed here.
  // The browser refuses the autosave; it accepts writes again; the tab closes.
  'N5b a failed autosave, then the tab closes': [edit(), { t: 'storage', mode: { kind: 'quota' } }, wait(), { t: 'storage', mode: { kind: 'ok' } }, close()],
  // A Save whose answer is lost; "Try again" is refused as a conflict with that
  // very save; "Overwrite" sends the same design again.
  'C-rev Overwrite after a lost answer': [edit(), { t: 'netFault', kind: 'lost', target: 'document' }, { t: 'saveButton' }, { t: 'retry', answers: [] }, { t: 'conflictOverwrite' }],
  'N8 a kept copy whose restore did not complete': [edit(), { t: 'storage', mode: { kind: 'total', bytes: 2_000 } }, { t: 'netFault', kind: '503', target: 'restore' }, { t: 'historyRestore', r: 0.5, answers: ['alternate'] }, edit(0.5)],
};

/** Sequences that keep work safe today; the named line's removal breaks each. */
const CONTROLS: Array<{ name: string; check: string; mutation: string; actions: Action[] }> = [
  {
    name: 'A — "Restore and keep a copy" keeps the unsaved work on this device',
    check: 'A',
    mutation: 'BuilderShell.tsx handleRestoreVersion: remove the question asked when the kept copy cannot be written (`const answer = await askWhenCopyFails(tRecovery, \'restore\', copy.reason);` and the `if (answer !== \'alternate\') { … }` after it)',
    actions: [edit(), { t: 'historyRestore', r: 0.5, answers: ['alternate'] }, edit(0.5), { t: 'storage', mode: { kind: 'quota' } }, { t: 'historyRestore', r: 0.5, answers: ['alternate', 'cancel'] }],
  },
  {
    name: 'B — the draft a closed tab left survives the next open',
    check: 'B',
    mutation: 'draft-sessions.ts pruneDrafts(): remove the line `if (at === null || now - at > DRAFT_MAX_AGE_MS) {` and its closing brace',
    actions: [edit(), wait(), close(), wait()],
  },
  {
    name: 'C — clicking Save on a clean design writes nothing',
    check: 'C',
    mutation: 'BuilderToolbar.tsx: remove `disabled={saveStatus === \'saving\' || !isDirty}` from the Save button — since the fixes this no longer fails on its own (handleSave sends nothing when nothing is unsaved: the next control); both lines together do',
    actions: [edit(), { t: 'saveButton' }, { t: 'saveButton' }],
  },
  {
    name: 'D — a Save after someone else saved is refused and asks',
    check: 'D',
    mutation: 'BuilderShell.tsx handleSave: remove `expectedUpdatedAt` from the `saveDocumentApi.mutateAsync({ ...settings, zones, expectedUpdatedAt })` request',
    actions: [edit(), { t: 'otherSaves', r: 0.1 }, { t: 'saveButton' }],
  },
  {
    name: 'E — two Saves each end clean and equal to the server',
    check: 'E',
    mutation: 'BuilderShell.tsx handleSave: remove `setServerUpdatedAt((result as any).updatedAt);`',
    actions: [edit(), { t: 'saveButton' }, edit(0.5), { t: 'saveButton' }],
  },
  {
    name: 'F — the copy a restore kept is offered at once',
    check: 'F',
    mutation: 'BuilderShell.tsx handleRestoreVersion: remove the two lines `if (offer) setDraftOffers(…)` / `else setDraftOffers(…)`',
    actions: [edit(), { t: 'historyRestore', r: 0.5, answers: ['alternate'] }],
  },
  {
    name: 'C — a clean Ctrl+S sends nothing',
    check: 'C',
    mutation: 'BuilderShell.tsx handleSave: remove the early return `if (!saveHasWork(useBuilderStore.getState(), opts)) { … return; }`',
    actions: [{ t: 'ctrlS' }, edit(), { t: 'saveButton' }, { t: 'ctrlS' }],
  },
  {
    name: 'D — "Replace that copy with my work" is the operator\'s answer; "Keep editing" writes nothing',
    check: 'D',
    mutation: 'BuilderShell.tsx handleSaveAs: remove `if (verdict.kind === \'changed\') throw new CopyChangedElsewhere(…)` (the retry\'s check of the copy before it writes)',
    actions: [edit(), { t: 'netFault', kind: '503', target: 'document' }, { t: 'saveAsCopy', answers: ['confirm'] }, { t: 'otherSaves', r: 0.6 }, { t: 'retry', answers: ['cancel'] }, { t: 'retry', answers: ['alternate'] }],
  },
  {
    name: 'F — the changes a recovery restore replaced are offered at once',
    check: 'F',
    mutation: 'BuilderShell.tsx handleRestoreDraft: remove `...(keptOffer ? [keptOffer] : []),` from the `setDraftOffers` after the restore',
    actions: [{ t: 'earlierDrafts', n: 1 }, edit(), { t: 'offerRestore', r: 0.1, answers: ['confirm'] }],
  },
];

/**
 * The new controls, exercised through the screen (each must keep every
 * promise). "Could not keep a copy" in three of its four cases with each
 * answer — the fourth ("late": edits made while the restore request is out)
 * needs an edit between a request and its answer, which the driver's atomic
 * steps cannot place (handoff, "Not modelled").
 */
const quota: Action = { t: 'storage', mode: { kind: 'quota' } };
const EXERCISES: Record<string, Action[]> = {
  ...Object.fromEntries((['confirm', 'alternate', 'cancel'] as const).flatMap((ans) => [
    [`could not keep a copy (restore) → ${ans}`, [edit(), quota, { t: 'historyRestore', r: 0.5, answers: ['alternate', ans, 'confirm'] }]],
    [`could not keep a copy (reload) → ${ans}`, [edit(), { t: 'otherSaves', r: 0.1 }, { t: 'saveButton' }, quota, { t: 'conflictReload', answers: [ans, 'confirm'] }]],
    [`could not keep a copy (draft) → ${ans}`, [{ t: 'earlierDrafts', n: 1 }, edit(), quota, { t: 'offerRestore', r: 0.1, answers: ['confirm', ans, 'confirm'] }]],
  ])),
  'backup notice → Save': [quota, edit(), wait(), { t: 'backupSave' }],
  'backup notice → Save as copy': [quota, edit(), wait(), { t: 'backupSaveAs', answers: ['confirm'] }],
  'Kept on this device (from the bar) → Discard a never-shown row → Delete them': [{ t: 'earlierDrafts', n: 5 }, { t: 'keptList', from: 'bar', op: 'discard', r: 0.99, answers: ['confirm'] }],
  'Kept on this device (from the bar) → Discard a never-shown row → Keep editing': [{ t: 'earlierDrafts', n: 5 }, { t: 'keptList', from: 'bar', op: 'discard', r: 0.99, answers: ['cancel'] }],
  'Kept on this device (from History) → Restore a row over unsaved work': [{ t: 'earlierDrafts', n: 2 }, edit(), { t: 'keptList', from: 'history', op: 'restore', r: 0.5, answers: ['confirm'] }],
  'copy changed elsewhere → Save my work as a separate copy': [edit(), { t: 'netFault', kind: '503', target: 'document' }, { t: 'saveAsCopy', answers: ['confirm'] }, { t: 'otherSaves', r: 0.6 }, { t: 'retry', answers: ['confirm', 'confirm'] }],
  'copy changed elsewhere → Replace that copy with my work': [edit(), { t: 'netFault', kind: '503', target: 'document' }, { t: 'saveAsCopy', answers: ['confirm'] }, { t: 'otherSaves', r: 0.6 }, { t: 'retry', answers: ['alternate'] }],
  'copy changed elsewhere → Keep editing': [edit(), { t: 'netFault', kind: '503', target: 'document' }, { t: 'saveAsCopy', answers: ['confirm'] }, { t: 'otherSaves', r: 0.6 }, { t: 'retry', answers: ['cancel'] }],
  'Save, then restore the oldest': [edit(), { t: 'historyRestore', r: 0.99, answers: ['confirm'] }],
  'a clean Ctrl+S': [{ t: 'ctrlS' }],
};

describe('the new controls, exercised', () => {
  it.each(Object.keys(EXERCISES))('%s', async (name) => {
    const v = await run({ rules: SERVER_RULES, actions: EXERCISES[name] });
    // LOST_WORK_PRINT=1 shows each run's steps and what the screen did.
    if (process.env.LOST_WORK_PRINT) process.stdout.write(`${report(v, name)}\n\n`);
    if (v.failures.length) throw new Error(report(v, name));
  });
});

describe(`owner-reported defects and what the hunt found, replayed (rules ${SERVER_RULES})`, () => {
  it.each(Object.keys(REPLAYS))('%s', async (name) => {
    const v = await run({ rules: SERVER_RULES, actions: REPLAYS[name] });
    const known = knownForReplay(name);
    const c = classify(v);
    if (known) {
      if (!(c.length === 1 && c[0] === known.id)) {
        throw new Error(`replay "${name}" is listed as ${known.id} (${DEFECT_NAMES[known.id]}) but ${v.failures.length ? `failed as ${c.join(' + ')}` : 'passed — if it is fixed, delete its line in known-defects.ts'}\n\n${report(v, name)}`);
      }
      return;
    }
    if (v.failures.length) throw new Error(report(v, name));
  });
});

describe('controls: work kept safe on this base (each check can fail — see the named line)', () => {
  it.each(CONTROLS.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    const v = await run({ rules: SERVER_RULES, actions: c.actions });
    if (v.failures.length) throw new Error(report(v, c.name));
  });
});

/**
 * apps/web/CLAUDE.md rule 9: the component under test must be proven
 * reachable from a route through the module graph, not by grep. The driver
 * mounts the route page itself; this walks the static import graph from that
 * page and names the chain, with a negative control.
 */
describe('the editor under test is the one the builder route mounts', () => {
  const SRC = resolve(__dirname, '../../..');
  const ROUTE = join(SRC, 'app/[schoolId]/templates/builder/[id]/page.tsx');
  function resolveSpec(from: string, spec: string): string | null {
    let base: string;
    if (spec.startsWith('@/')) base = join(SRC, spec.slice(2));
    else if (spec.startsWith('.')) base = resolve(dirname(from), spec);
    else return null;
    for (const cand of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
      if (existsSync(cand) && /\.tsx?$/.test(cand)) return cand;
    }
    return null;
  }
  function chainTo(target: string): string[] | null {
    const prev = new Map<string, string | null>([[ROUTE, null]]);
    const queue = [ROUTE];
    while (queue.length) {
      const file = queue.shift() as string;
      if (file === target) {
        const chain: string[] = [];
        for (let f: string | null = file; f; f = prev.get(f) ?? null) chain.unshift(f.slice(SRC.length + 1));
        return chain;
      }
      const text = readFileSync(file, 'utf8');
      const specs = [...text.matchAll(/(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g)].map((m) => m[1]);
      for (const spec of specs) {
        const next = resolveSpec(file, spec);
        if (next && !prev.has(next)) { prev.set(next, file); queue.push(next); }
      }
    }
    return null;
  }

  it('BuilderShell (and the draft modules it saves through) are reachable from the route', () => {
    expect(chainTo(join(SRC, 'components/template-builder/BuilderShell.tsx'))).toEqual(['app/[schoolId]/templates/builder/[id]/page.tsx', 'components/template-builder/BuilderShell.tsx']);
    expect(chainTo(join(SRC, 'components/template-builder/draft-sessions.ts'))).not.toBeNull();
    expect(chainTo(join(SRC, 'components/template-builder/BuilderToolbar.tsx'))).not.toBeNull();
  });

  it('negative control: the hunt\'s own driver is NOT reachable from the route', () => {
    expect(chainTo(join(SRC, 'components/template-builder/__tests__/lost-work/driver.tsx'))).toBeNull();
  });
});

