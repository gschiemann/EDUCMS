/**
 * The "Re-pair required" chip (and the restore code inside it) never paints
 * while an alert is up — the page's wiring.
 *
 * The chip sits above the alert overlay in the stacking order, and "Show
 * code on screen" paints it over live content. `repairChipPaints` refuses
 * while `alertUp` (repairChipPolicy.test.ts); this file pins that the chip
 * has no other way onto the glass, that the page hands that gate its one
 * alert verdict, that the verdict covers every alert source, and that the
 * takeover surface has no chip at all. The page cannot mount in
 * jsdom, so the source the browser runs is read, the way
 * pushedMessagesWiring.test.ts does. The same guarantee is exercised on the
 * glass in tests/e2e/player-credential-holder.spec.ts (tests 4–6).
 */
import * as fs from 'fs';
import * as path from 'path';

const PAGE = fs.readFileSync(path.resolve(__dirname, '../page.tsx'), 'utf8');

function between(src: string, start: string, end: string): string {
  const i = src.indexOf(start);
  if (i === -1) throw new Error(`marker not found: ${start}`);
  const j = src.indexOf(end, i + start.length);
  if (j === -1) throw new Error(`marker not found: ${end}`);
  return src.slice(i, j);
}
const count = (src: string, needle: string) => src.split(needle).length - 1;

describe('the requested restore-code chip and alerts', () => {
  it('the gate is called once, with the page’s alert verdict', () => {
    expect(count(PAGE, 'repairChipPaints({')).toBe(1);
    const gate = between(PAGE, 'const renderRepairRequiredChip = (onOperatorSurface: boolean) =>', '      : null;');
    expect(gate).toMatch(/=>\s*repairChipPaints\(\{\n\s*alertUp: emergencyUp,\n\s*requested: restoreCodeRequested,\n\s*placementAllows:/);
    // The same verdict keeps the network card off an alert.
    expect(PAGE).toContain('const networkWatched = !glassQuiet && !emergencyUp && !isPreviewMode();');
  });

  it('the alert verdict covers every alert source the page knows', () => {
    expect(count(PAGE, 'const emergencyUp =')).toBe(1);
    const verdict = between(PAGE, 'const emergencyUp =', ';').replace(/\s+/g, ' ');
    for (const term of [
      '!!activeEmergency',
      '!!pushedEmergencyMessage',
      'polledEmergencyHeld',
      'emergencyRenderHold',
      "phase === 'emergency'",
      'playlist?.isEmergency === true',
    ]) {
      expect(verdict).toContain(term);
    }
    // Every source is OR-ed in: none can switch another off.
    expect(verdict).not.toContain('&&');
  });

  it('the chip paints only through the one gate', () => {
    // Defined once, and referenced only by the gate's own answer.
    expect(count(PAGE, 'repairRequiredChipNode')).toBe(2);
    const gate = between(PAGE, 'const renderRepairRequiredChip = (onOperatorSurface: boolean) =>', '\n\n');
    expect(gate).toMatch(/\}\)\n\s*\? repairRequiredChipNode\n\s*: null;$/);
    // The restore code is rendered in the chip and nowhere else on the page.
    expect(count(PAGE, 'data-testid="player-restore-code"')).toBe(1);
    expect(between(PAGE, 'const repairRequiredChipNode = (', '\n  );\n')).toContain('data-testid="player-restore-code"');
  });

  it('the takeover and hold surface carries no chip', () => {
    const takeover = between(
      PAGE,
      "if ((emergencySurface === 'takeover' || holdOnly) && !playlist?.isEmergency) {",
      '// ─── Render: Registering ───',
    );
    expect(takeover).toContain('{emergencyMessageOverlay}');
    expect(takeover).not.toContain('renderRepairRequiredChip');
    expect(takeover).not.toContain('repairRequiredChipNode');
  });
});
