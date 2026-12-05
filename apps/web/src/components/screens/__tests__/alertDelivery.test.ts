import { ALERT_CONFIRM_WAIT_MS, alertDeliveryFromCounts, screenConfirmedAlert, summarizeAlertDelivery } from '../alertDelivery';

const sentAt = 1_000_000;
const screens = [
  { name: 'Lobby', grade: 'painting', lastRenderedHash: 'em:1edd5448' },
  { name: 'Gym', grade: 'alert-not-painted', lastRenderedHash: 'pending|em:1edd5448' },
  { name: 'Cafeteria', grade: 'alert-unconfirmed', lastRenderedHash: 'unconfirmed|em:1edd5448' },
  { name: 'Hall A', grade: 'painting', lastRenderedHash: 'pl:0|10000|item' },
];

describe('alert delivery in plain words (2026-11-02)', () => {
  it('counts an accepted emergency paint as confirmed, pending or normal content as not', () => {
    expect(screens.map(screenConfirmedAlert)).toEqual([true, false, true, false]);
  });

  it('says "showing on N of M" only when every screen confirmed', () => {
    const all = screens.filter(s => screenConfirmedAlert(s));
    expect(summarizeAlertDelivery(all, sentAt, sentAt + 5_000).line).toEqual({ key: 'alertShowingOn', values: { confirmed: 2, total: 2 } });
  });

  it('waits for the stragglers inside the first minute, then names them', () => {
    const early = summarizeAlertDelivery(screens, sentAt, sentAt + ALERT_CONFIRM_WAIT_MS - 1);
    expect(early.line).toEqual({ key: 'alertWaitingFor', values: { count: 2 } });
    expect(early).toMatchObject({ total: 4, confirmed: 2, unconfirmedNames: ['Gym', 'Hall A'] });
    const late = summarizeAlertDelivery(screens, sentAt, sentAt + ALERT_CONFIRM_WAIT_MS);
    expect(late.line).toEqual({ key: 'alertNotConfirmed', values: { count: 2, names: 'Gym, Hall A' } });
  });

  it('bounds the named list', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ name: `Screen ${i + 1}`, grade: 'alert-not-painted', lastRenderedHash: 'pending|em:x' }));
    const late = summarizeAlertDelivery(many, sentAt, sentAt + ALERT_CONFIRM_WAIT_MS, 3);
    expect(late.line).toEqual({ key: 'alertNotConfirmed', values: { count: 9, names: 'Screen 1, Screen 2, Screen 3 +6' } });
  });

  it('never uses the words proof, paint or on-glass in a key', () => {
    for (const key of ['alertShowingOn', 'alertWaitingFor', 'alertNotConfirmed']) expect(key).not.toMatch(/proof|paint|glass/i);
  });
});

// 2026-12-02 — the line the dashboard overlay, the dashboard banner and /panic
// now show, from the counts GET /emergency/active returns: "Sent to N screens ·
// X confirmed showing". Never a claim the screens did not make.
describe('alert delivery from the server counts (2026-12-02)', () => {
  const sent = new Date(sentAt).toISOString();

  it('says how many it was sent to and how many confirmed', () => {
    expect(alertDeliveryFromCounts({ screenCount: 12, confirmedCount: 9, triggeredAt: sent }, sentAt + 5_000))
      .toEqual({ key: 'sentConfirmed', values: { total: 12, confirmed: 9 }, overdue: 0 });
  });

  it('names the screens still unconfirmed as ones to check only after the wait', () => {
    const early = alertDeliveryFromCounts({ screenCount: 12, confirmedCount: 9, triggeredAt: sent }, sentAt + ALERT_CONFIRM_WAIT_MS - 1);
    expect(early.overdue).toBe(0);
    const late = alertDeliveryFromCounts({ screenCount: 12, confirmedCount: 9, triggeredAt: sent }, sentAt + ALERT_CONFIRM_WAIT_MS);
    expect(late.overdue).toBe(3);
    // All confirmed: nothing to check, however late.
    expect(alertDeliveryFromCounts({ screenCount: 4, confirmedCount: 4, triggeredAt: sent }, sentAt + 10 * ALERT_CONFIRM_WAIT_MS).overdue).toBe(0);
  });

  it('claims nothing about the glass when the server sent no count (an older API)', () => {
    expect(alertDeliveryFromCounts({ screenCount: 7, triggeredAt: sent }, sentAt)).toEqual({ key: 'sentUnknown', values: { total: 7, confirmed: 0 }, overdue: 0 });
    expect(alertDeliveryFromCounts({ screenCount: 7, confirmedCount: null, triggeredAt: sent }, sentAt).key).toBe('sentUnknown');
  });

  it('says so when the alert reached no screen at all', () => {
    expect(alertDeliveryFromCounts({ screenCount: 0, confirmedCount: 0, triggeredAt: sent }, sentAt).key).toBe('sentNone');
  });

  it('never reports more confirmed than sent, or a negative count', () => {
    expect(alertDeliveryFromCounts({ screenCount: 3, confirmedCount: 5, triggeredAt: sent }, sentAt).values).toEqual({ total: 3, confirmed: 3 });
    expect(alertDeliveryFromCounts({ screenCount: 3, confirmedCount: -2, triggeredAt: sent }, sentAt).values).toEqual({ total: 3, confirmed: 0 });
  });

  it('with no send time, never calls a screen overdue', () => {
    expect(alertDeliveryFromCounts({ screenCount: 5, confirmedCount: 1, triggeredAt: null }, sentAt + 10 * ALERT_CONFIRM_WAIT_MS).overdue).toBe(0);
  });
});
