import { decideRestoreCodeAck, restoreCodeFleetFields } from './restore-code-ack';
import { foldFaceHeight, parseCanvasFold, CANVAS_FOLD_MIRRORED } from './led-canvas-fold';

const SHOWN = new Date('2026-12-11T10:00:00.000Z');
const temp = { sub: 'screen-1', kind: 'device', unproven: true, rc: 'ABC123' };
const base = { ack: SHOWN.getTime(), shownAt: SHOWN, alreadyAcked: null, priorClaims: temp, renewed: false };

describe('decideRestoreCodeAck — by value, from a credential of this screen only', () => {
  it('writes the value when it names the live request and the caller holds this screen’s temporary credential', () => {
    expect(decideRestoreCodeAck(base)).toEqual({ write: true, value: SHOWN });
  });
  it('an old request value never vouches for a new one', () => {
    expect(decideRestoreCodeAck({ ...base, ack: SHOWN.getTime() - 1 })).toEqual({ write: false, reason: 'not-this-request' });
  });
  it('no request on the row → nothing', () => {
    expect(decideRestoreCodeAck({ ...base, shownAt: null })).toEqual({ write: false, reason: 'no-request' });
  });
  it('a caller with no verified credential of this screen (fingerprint only, or a token for another screen) writes nothing', () => {
    expect(decideRestoreCodeAck({ ...base, priorClaims: null })).toEqual({ write: false, reason: 'no-credential' });
  });
  it('a credential that carries no restore code (a proven one) cannot claim a code was painted', () => {
    expect(decideRestoreCodeAck({ ...base, priorClaims: { sub: 'screen-1', kind: 'device' } })).toEqual({ write: false, reason: 'no-code' });
  });
  it('a proven renewal writes nothing (the renewal clears the request)', () => {
    expect(decideRestoreCodeAck({ ...base, renewed: true })).toEqual({ write: false, reason: 'renewed' });
  });
  it('the same value twice is one write', () => {
    expect(decideRestoreCodeAck({ ...base, alreadyAcked: SHOWN })).toEqual({ write: false, reason: 'already' });
  });
  it('absent or malformed values are ignored', () => {
    expect(decideRestoreCodeAck({ ...base, ack: undefined })).toEqual({ write: false, reason: 'absent' });
    for (const bad of ['123', NaN, -5, 0, {}, Infinity]) {
      expect(decideRestoreCodeAck({ ...base, ack: bad as unknown })).toMatchObject({ write: false, reason: 'malformed' });
    }
  });
});

describe('restoreCodeFleetFields', () => {
  it('on glass only while the ack equals the live request', () => {
    expect(restoreCodeFleetFields({ trustRestoreCodeShownAt: SHOWN, trustRestoreCodeShownAck: SHOWN })).toEqual({
      restoreCodeShownAt: SHOWN.getTime(), restoreCodeShownAck: SHOWN.getTime(), restoreCodeOnGlass: true,
    });
    const later = new Date(SHOWN.getTime() + 60_000);
    expect(restoreCodeFleetFields({ trustRestoreCodeShownAt: later, trustRestoreCodeShownAck: SHOWN }).restoreCodeOnGlass).toBe(false);
    expect(restoreCodeFleetFields({}).restoreCodeOnGlass).toBe(false);
  });
});

describe('led canvas fold', () => {
  it('parses only known values', () => {
    expect(parseCanvasFold('MIRRORED')).toBe(CANVAS_FOLD_MIRRORED);
    expect(parseCanvasFold('mirrored')).toBeNull();
    expect(parseCanvasFold(null)).toBeNull();
    expect(parseCanvasFold(1)).toBeNull();
  });
  it('halves the canvas into one face; flat or too short stays whole', () => {
    expect(foldFaceHeight(1080, 'MIRRORED')).toBe(540);
    expect(foldFaceHeight(1081, 'MIRRORED')).toBe(540);
    expect(foldFaceHeight(1080, null)).toBe(1080);
    expect(foldFaceHeight(60, 'MIRRORED')).toBe(60);
  });
});
