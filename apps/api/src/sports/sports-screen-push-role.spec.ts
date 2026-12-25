/**
 * Who may put a scoreboard onto screens.
 *
 * A defect found in review: `POST /sports/games/:id/show` and arming
 * `POST /sports/games/:id/auto-push` were open to the lowest editing role,
 * with no screen scope and no review — while the same role's playlists and
 * schedules are always staged for an admin. A game carries free-form text
 * (team names, ribbon lines, overlays), so that was a direct route onto any
 * screen in the organization.
 *
 * What these pin: the lowest editing role is refused with a named code before
 * the service is reached; the three admin roles still go through; running,
 * hiding and disarming stay with the game-day operator.
 */
import 'reflect-metadata';
import { HttpStatus } from '@nestjs/common';
import { AppRole } from '@cms/database';
import { SportsController } from './sports.controller';

function make() {
  const sports = {
    showOnScreens: jest.fn(async () => [{ id: 's1', showing: true }]),
    hideFromScreens: jest.fn(async () => []),
    setAutoPush: jest.fn(async () => ({ armed: true })),
    returnPostgameScreens: jest.fn(async () => ({ ok: true })),
  };
  const controller = new SportsController(sports as any, {} as any);
  return { controller, sports };
}
const as = (role: string) => ({ user: { id: 'u1', tenantId: 't1', role } });
const ADMINS = [AppRole.SCHOOL_ADMIN, AppRole.DISTRICT_ADMIN, AppRole.SUPER_ADMIN];
const REFUSED = {
  status: HttpStatus.FORBIDDEN,
  response: { code: 'SPORTS_SCREEN_PUSH_REQUIRES_ADMIN' },
};

async function attempt(fn: () => unknown) {
  // The refusal may be thrown synchronously or as a rejection.
  return (async () => fn())();
}

describe('putting a scoreboard on screens', () => {
  it('refuses the lowest editing role on show, before the service runs', async () => {
    const { controller, sports } = make();
    await expect(
      attempt(() => controller.showOnScreens(as(AppRole.CONTRIBUTOR), 'g1', { screenIds: ['s1'], surface: 'BOARD' })),
    ).rejects.toMatchObject(REFUSED);
    expect(sports.showOnScreens).not.toHaveBeenCalled();
  });

  it('refuses a take-over of another game\'s screen by the lowest editing role', async () => {
    const { controller, sports } = make();
    await expect(
      attempt(() =>
        controller.showOnScreens(as(AppRole.CONTRIBUTOR), 'g1', { screenIds: ['s1'], force: true, takeover: { s1: 'g2' } }),
      ),
    ).rejects.toMatchObject(REFUSED);
    expect(sports.showOnScreens).not.toHaveBeenCalled();
  });

  it('refuses the lowest editing role arming the scheduled push', async () => {
    const { controller, sports } = make();
    await expect(
      attempt(() => controller.setAutoPush(as(AppRole.CONTRIBUTOR), 'g1', { armed: true, screenIds: ['s1'] })),
    ).rejects.toMatchObject(REFUSED);
    expect(sports.setAutoPush).not.toHaveBeenCalled();
  });

  it('fails closed for a role it does not know', async () => {
    const { controller, sports } = make();
    await expect(
      attempt(() => controller.showOnScreens(as('SOMETHING_NEW'), 'g1', { screenIds: ['s1'] })),
    ).rejects.toMatchObject(REFUSED);
    expect(sports.showOnScreens).not.toHaveBeenCalled();
  });

  it.each(ADMINS)('%s still shows a game on screens', async (role) => {
    const { controller, sports } = make();
    await controller.showOnScreens(as(role), 'g1', { screenIds: ['s1'], surface: 'RIBBON' });
    expect(sports.showOnScreens).toHaveBeenCalledWith('t1', 'g1', ['s1'], 'RIBBON', undefined, expect.anything(), undefined);
  });

  it.each(ADMINS)('%s still arms the scheduled push', async (role) => {
    const { controller, sports } = make();
    await controller.setAutoPush(as(role), 'g1', { armed: true, screenIds: ['s1'] });
    expect(sports.setAutoPush).toHaveBeenCalledTimes(1);
  });

  it('the lowest editing role can still take a board down, disarm, change the hold and end it', async () => {
    const { controller, sports } = make();
    const op = as(AppRole.CONTRIBUTOR);
    await controller.hideFromScreens(op, 'g1', { screenIds: ['s1'] });
    await controller.setAutoPush(op, 'g1', { armed: false });
    await controller.setAutoPush(op, 'g1', { holdMin: 15 });
    await controller.returnPostgameScreens(op, 'g1');
    expect(sports.hideFromScreens).toHaveBeenCalledTimes(1);
    expect(sports.setAutoPush).toHaveBeenCalledTimes(2);
    expect(sports.returnPostgameScreens).toHaveBeenCalledTimes(1);
  });
});
