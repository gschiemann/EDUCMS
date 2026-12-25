/**
 * When is a template live? Every way a template reaches a screen, asked of the
 * one lookup the save routes share (`findLiveTemplateBinding`), and the same
 * rules for a playlist (`findLivePlaylistBinding`).
 *
 * The database double EVALUATES each `where` against small tables, so these
 * tests check the queries the gate really builds. The save routes themselves
 * are driven in `templates/inj003-live-content-gate.spec.ts`; the same lookups
 * run on a real PostgreSQL in `live-content-gate.postgres.spec.ts`.
 */
import {
  SCREEN_EMERGENCY_PLAYLIST_FIELDS,
  TENANT_EMERGENCY_PLAYLIST_FIELDS,
} from '../emergency/emergency-content-use';
import { makeTwoTenantPrisma, matchWhere, type Row } from '../tenant-isolation/two-tenant-prisma';
import { findLivePlaylistBinding, findLiveTemplateBinding } from './live-content-gate';

const NOW = new Date('2026-12-25T12:00:00.000Z');
const EARLIER = new Date('2026-12-24T12:00:00.000Z');
const LATER = new Date('2026-12-26T12:00:00.000Z');

const T1 = 'tenant-1';
const T2 = 'tenant-2';
const BOARD = 'c0a80101-0000-4000-8000-000000000001';

interface World {
  /** playlist id → what it shows. */
  playlists?: Row[];
  schedules?: Row[];
  /** Widgets that may carry a button, each with the template it sits on. */
  zones?: Row[];
  tenant?: Row;
  screen?: Row;
}

const playlist = (id: string, over: Row = {}): Row => ({
  id, tenantId: T1, templateId: null, items: [], isProtected: false, ...over,
});
/** A slide as the playlist editor saves it: a file or a template, never both. */
const slide = (templateId: string | null): Row => ({ templateId, assetId: templateId ? null : 'photo-1' });
const schedule = (id: string, playlistId: string, over: Row = {}): Row => ({
  id, tenantId: T1, playlistId, isActive: true, pendingMedia: false, pendingMediaError: null,
  startTime: EARLIER, endTime: null, screen: { name: 'Main Lobby' }, screenGroup: null, ...over,
});
/** A widget with nothing to tap, on template `on`. */
const zone = (on: string, over: Row = {}): Row => ({
  id: `zone-on-${on}`, templateId: on, template: { tenantId: T1 }, touchAction: null, defaultConfig: null, ...over,
});

function world({ playlists = [], schedules = [], zones = [], tenant = {}, screen = {} }: World) {
  const none = (fields: readonly string[]) => Object.fromEntries(fields.map((f) => [f, null]));
  const { client } = makeTwoTenantPrisma({
    playlist: playlists,
    schedule: schedules,
    tenant: [{ id: T1, ...none(TENANT_EMERGENCY_PLAYLIST_FIELDS), ...tenant }],
    screen: [{ id: 'screen-1', tenantId: T1, ...none(SCREEN_EMERGENCY_PLAYLIST_FIELDS), ...screen }],
  });
  return {
    client: {
      playlist: client.playlist,
      schedule: client.schedule,
      tenant: client.tenant,
      screen: client.screen,
      screenEmergencyOverride: client.screenEmergencyOverride,
      templateZone: {
        // The double does not follow a to-one relation, so the filter on the
        // widget's template is evaluated on that template here.
        findMany: async ({ where: { template, ...own } }: any) =>
          zones.filter((z) => matchWhere(z.template, template) && matchWhere(z, own)),
      },
    },
  };
}

const binding = (w: World) => findLiveTemplateBinding(world(w), T1, BOARD, NOW);
const ON_MAIN_LOBBY = { reason: 'schedule', scheduleId: 'sched-1', target: 'Main Lobby' };

describe('a template is live through a scheduled playlist', () => {
  it('as the playlist\'s own template', async () => {
    expect(await binding({
      playlists: [playlist('pl-1', { templateId: BOARD })],
      schedules: [schedule('sched-1', 'pl-1')],
    })).toEqual(ON_MAIN_LOBBY);
  });

  it('as one slide among files and other templates', async () => {
    expect(await binding({
      playlists: [playlist('pl-1', { items: [slide(null), slide('another-board'), slide(BOARD)] })],
      schedules: [schedule('sched-1', 'pl-1')],
    })).toEqual(ON_MAIN_LOBBY);
  });

  it('on a screen group, which it names', async () => {
    expect(await binding({
      playlists: [playlist('pl-1', { items: [slide(BOARD)] })],
      schedules: [schedule('sched-1', 'pl-1', { screen: null, screenGroup: { name: 'All cafeterias' } })],
    })).toEqual({ ...ON_MAIN_LOBBY, target: 'All cafeterias' });
  });

  it('when only one of the playlists that show it is scheduled', async () => {
    expect(await binding({
      playlists: [
        playlist('pl-draft', { templateId: BOARD }),
        playlist('pl-old', { items: [slide(BOARD)] }),
        playlist('pl-live', { items: [slide(BOARD)] }),
      ],
      schedules: [
        schedule('sched-old', 'pl-old', { endTime: EARLIER }),
        schedule('sched-1', 'pl-live'),
      ],
    })).toEqual(ON_MAIN_LOBBY);
  });
});

describe('which schedules count', () => {
  const slideInPlaylist = [playlist('pl-1', { items: [slide(BOARD)] })];
  const COUNTS: Array<[string, Row]> = [
    ['one that is playing', {}],
    ['one that ends later', { endTime: LATER }],
    ['one that has not started yet', { startTime: LATER }],
    ['one waiting for the screen\'s copy of a video (it switches itself on)', { isActive: false, pendingMedia: true }],
  ];
  const DOES_NOT: Array<[string, Row]> = [
    ['a draft', { isActive: false }],
    ['one that has ended', { endTime: EARLIER }],
    ['one whose video copy failed (it stays off until it is published again)', {
      isActive: false, pendingMedia: true, pendingMediaError: 'The copy could not be made',
    }],
    ['one that waited for a video copy and has ended', { isActive: false, pendingMedia: true, endTime: EARLIER }],
    ['one of another organisation', { tenantId: T2 }],
  ];

  it.each(COUNTS)('%s holds the template and its playlist live', async (_name, over) => {
    const w = { playlists: slideInPlaylist, schedules: [schedule('sched-1', 'pl-1', over)] };
    expect(await binding(w)).toEqual(ON_MAIN_LOBBY);
    expect(await findLivePlaylistBinding(world(w), T1, 'pl-1', { now: NOW })).toEqual(ON_MAIN_LOBBY);
  });

  it.each(DOES_NOT)('%s does not', async (_name, over) => {
    const w = { playlists: slideInPlaylist, schedules: [schedule('sched-1', 'pl-1', over)] };
    expect(await binding(w)).toBeNull();
    expect(await findLivePlaylistBinding(world(w), T1, 'pl-1', { now: NOW })).toBeNull();
  });
});

describe('a template nothing shows is free to edit', () => {
  it.each<[string, World]>([
    ['no playlist uses it', {}],
    ['a slide in a playlist that is not scheduled', { playlists: [playlist('pl-1', { items: [slide(BOARD)] })] }],
    ['the live playlist shows files and another template', {
      playlists: [playlist('pl-1', { templateId: 'another-board', items: [slide(null), slide('another-board')] })],
      schedules: [schedule('sched-1', 'pl-1')],
    }],
    ['only a playlist of another organisation lists it', {
      playlists: [playlist('pl-1', { tenantId: T2, items: [slide(BOARD)] })],
      schedules: [schedule('sched-1', 'pl-1', { tenantId: T2 })],
    }],
  ])('%s', async (_name, w) => {
    expect(await binding(w)).toBeNull();
  });
});

describe('a template a visitor opens from a live one', () => {
  /** The lobby kiosk is on a screen; BOARD is on no playlist at all. */
  const lobbyIsLive = {
    playlists: [playlist('pl-1', { items: [slide('lobby-kiosk')] })],
    schedules: [schedule('sched-1', 'pl-1')],
  };
  /** "When tapped…" on a widget, as the editor saves it. */
  const tap = (type: string, target: string) => ({ touchAction: { type, target } });
  /** "When tapped…" on the buttons of an HTML board, as the editor saves it. */
  const wired = (type: string, target: string) => ({
    defaultConfig: JSON.stringify({
      textOverrides: { title: 'Welcome' },
      actionOverrides: { 'btn.hours': { type: 'reset-idle' }, 'btn.map': { type, target } },
    }),
  });

  it.each<[string, Row]>([
    ['a widget\'s tap action', tap('goto-template', BOARD)],
    ['the older name of that action', tap('navigate', BOARD)],
    ['the other older name', tap('show', BOARD)],
    ['a wired button on an HTML board', wired('goto-template', BOARD)],
  ])('is live: %s', async (_name, button) => {
    expect(await binding({ ...lobbyIsLive, zones: [zone('lobby-kiosk'), zone('lobby-kiosk', button)] }))
      .toEqual(ON_MAIN_LOBBY);
  });

  it('is live however many steps away it is, also when the buttons lead in a circle', async () => {
    expect(await binding({
      ...lobbyIsLive,
      zones: [
        zone('lobby-kiosk', wired('goto-template', 'floor-list')),
        zone('floor-list', wired('goto-template', 'floor-2')),
        zone('floor-2', wired('goto-template', BOARD)),
        zone(BOARD, wired('goto-template', 'floor-2')),
        zone('floor-2', tap('goto-template', 'floor-list')),
      ],
    })).toEqual(ON_MAIN_LOBBY);
  });

  it.each<[string, Row]>([
    ['a button that opens another template', wired('goto-template', 'another-board')],
    ['a button that opens a page of the same template', tap('goto-scene', BOARD)],
    ['a web address that contains its id', wired('open-url', `https://example.test/${BOARD}`)],
    ['a logo stored under its id', {
      defaultConfig: JSON.stringify({ logoUrl: `https://files.example.test/branding/templates/${BOARD}/logo.png` }),
    }],
    ['settings that cannot be read', { defaultConfig: `{ "actionOverrides": ${BOARD}` }],
  ])('is not live through %s', async (_name, other) => {
    expect(await binding({ ...lobbyIsLive, zones: [zone('lobby-kiosk', other)] })).toBeNull();
  });

  it('is not live when the template with the button is on no screen, or belongs to another organisation', async () => {
    const button = wired('goto-template', BOARD);
    expect(await binding({ zones: [zone('lobby-kiosk', button)] })).toBeNull();
    expect(await binding({
      ...lobbyIsLive,
      zones: [zone('lobby-kiosk', { ...button, template: { tenantId: T2 } })],
    })).toBeNull();
  });
});

describe('a template in emergency content is always live, scheduled or not', () => {
  const EMERGENCY = { reason: 'emergency', scheduleId: null, target: null };
  const inPlaylist = { playlists: [playlist('pl-alert', { items: [slide(BOARD)] })] };

  it.each<[string, World]>([
    ['the protected playlist of an alert', { playlists: [playlist('pl-alert', { templateId: BOARD, isProtected: true })] }],
    ['an ordinary playlist chosen as the organisation\'s lockdown content', {
      ...inPlaylist, tenant: { panicLockdownPlaylistId: 'pl-alert' },
    }],
    ['an ordinary playlist chosen as drill content', { ...inPlaylist, tenant: { drillWeatherPlaylistId: 'pl-alert' } }],
    ['an ordinary playlist chosen for one screen', { ...inPlaylist, screen: { emergencyHoldPlaylistId: 'pl-alert' } }],
  ])('%s', async (_name, w) => {
    expect(await binding(w)).toEqual(EMERGENCY);
    expect(await findLivePlaylistBinding(world(w), T1, 'pl-alert', { now: NOW })).toEqual(EMERGENCY);
  });

  it('counts as live when the emergency check cannot run', async () => {
    const db = world(inPlaylist);
    db.client.tenant = { findFirst: async () => { throw new Error('db down'); } };
    expect(await findLiveTemplateBinding(db, T1, BOARD, NOW)).toEqual(EMERGENCY);
  });
});
