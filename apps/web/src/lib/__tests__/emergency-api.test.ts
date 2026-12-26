/** GET /emergency/active: a list the server could not finish is not a list. */
import { fetchActiveAlerts } from '../emergency-api';

const answer = (body: unknown) => {
  (global as any).fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => body }));
};
const OWN = { alertId: 'ovr_own' };

describe('fetchActiveAlerts', () => {
  it('a finished list is handed on, an empty one too', async () => {
    answer({ alerts: [OWN] });
    await expect(fetchActiveAlerts('tok')).resolves.toEqual([OWN]);
    answer({ alerts: [] });
    await expect(fetchActiveAlerts('tok')).resolves.toEqual([]);
  });

  it.each([[[]], [[OWN]]])('"what is on above is unknown" (%j listed) is a failed read, never a shorter list', async (alerts) => {
    answer({ alerts, aboveUnknown: true });
    await expect(fetchActiveAlerts('tok')).rejects.toThrow(/unknown/);
  });
});
