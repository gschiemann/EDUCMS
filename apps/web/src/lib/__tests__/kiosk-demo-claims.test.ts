/**
 * These touch kiosks run on sample data in the page: nothing is sent, booked
 * or saved. Their screens must not say otherwise.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const CLAIMS: Record<string, string[]> = {
  office: ['Live availability', 'has been notified', 'check your calendar', 'unlock with your badge', 're checked in'],
  gym: ['Live club occupancy', 'Simulate check-in', 'Spot reserved', 'Recovery reserved', 'Session requested', 'by text shortly'],
  'qsr-pickup': ['updates automatically', 'Curbside confirmed', 'On our way!', 'll bring'],
  vet: ['updates automatically', 'has been notified', 'll text you', 'is all set', 'Refills on the way', 'Sent to the pharmacy'],
  clinic: ['updates automatically', 'has been notified', 're all set', 'will call you shortly'],
};

describe('sample kiosk boards claim nothing is live or saved', () => {
  it.each(Object.entries(CLAIMS))('%s', (board, claims) => {
    const html = readFileSync(join(__dirname, '../../../public/templates/kiosk', `${board}.html`), 'utf8');
    expect(claims.filter((c) => html.includes(c))).toEqual([]);
  });
});
