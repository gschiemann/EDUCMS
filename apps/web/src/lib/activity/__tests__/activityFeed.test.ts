/**
 * Customer-facing activity sentences (2026-10-24). The owner's phone showed
 * "Field Build Window Expire · field_build_window"; these pin what a person
 * reads instead, in all three languages.
 */
import { CUSTOMER_ACTIVITY, type ActivityItem } from '@cms/api-types';
import en from '@/i18n/messages/en.json';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';
import {
  activityLines,
  describeActivity,
  groupActivity,
  hasSentence,
  type ActivityTranslate,
} from '../activityFeed';

/** A small ICU subset — `{x}` and `{n, plural, one {…} other {…}}` — over a real catalog. */
type Tree = { [k: string]: string | Tree };
function translator(messages: { activityFeed: unknown }): ActivityTranslate {
  const root = messages.activityFeed as Tree;
  return (key, values = {}) => {
    const msg = key
      .split('.')
      .reduce<string | Tree | undefined>((n, k) => (n && typeof n === 'object' ? n[k] : undefined), root);
    if (typeof msg !== 'string') throw new Error(`missing activityFeed.${key}`);
    let out = msg.replace(/\{(\w+), plural,((?:[^{}]|\{[^{}]*\})*)\}/g, (_m: string, name: string, body: string) => {
      const n = Number(values[name]);
      const opts: Record<string, string> = {};
      for (const [, k, v] of body.matchAll(/(one|other|=\d+)\s*\{([^{}]*)\}/g)) opts[k] = v;
      return (opts[`=${n}`] ?? (n === 1 ? opts.one : undefined) ?? opts.other ?? '').replace(/#/g, String(n));
    });
    out = out.replace(/\{(\w+)\}/g, (m: string, name: string) => (name in values ? String(values[name]) : m));
    return out;
  };
}
const tEn = translator(en);

let seq = 0;
function item(over: Partial<ActivityItem> & { action: string }): ActivityItem {
  seq += 1;
  return {
    id: `a${seq}`,
    category: (CUSTOMER_ACTIVITY[over.action]?.category ?? 'content') as ActivityItem['category'],
    createdAt: '2026-10-24T10:00:00.000Z',
    targetType: 'Playlist',
    targetId: null,
    actor: { kind: 'person', userId: 'greg', name: 'Greg' },
    subject: null,
    target: null,
    targetKey: null,
    facts: {},
    ...over,
  };
}
const at = (min: number) => new Date(Date.parse('2026-10-24T10:00:00.000Z') - min * 60_000).toISOString();
const say = (items: ActivityItem[], viewerId: string | null = 'someone-else', t: ActivityTranslate = tEn) =>
  activityLines(items, { t, viewerId }).map((l) => l.text);

describe('every customer action has a sentence', () => {
  it('the allowlist and the sentences never drift apart', () => {
    for (const action of Object.keys(CUSTOMER_ACTIVITY)) expect({ action, ok: hasSentence(action) }).toEqual({ action, ok: true });
  });

  it('every variant an action can produce resolves in en, es and zh', () => {
    const variants: Array<Partial<ActivityItem> & { action: string }> = [];
    for (const action of Object.keys(CUSTOMER_ACTIVITY)) {
      for (const facts of [{}, { on: true }, { on: false }, { drill: true }, { orientation: 'PORTRAIT' }, { orientation: 'LANDSCAPE' }, { requested: 'POWER_OFF' }, { requested: 'POWER_ON' }, { requested: 'BLANK' }, { requested: 'WAKE' }, { requested: 'REBOOT' }, { requested: 'SET_BRIGHTNESS' }, { requested: 'SET_VOLUME' }, { role: 'CONTRIBUTOR' }, { device: 'a Windows PC' }, { label: 'iPhone' }, { from: 'Old' }, { alertType: 'LOCKDOWN' }, { scope: 'network' }]) {
        for (const named of [false, true]) {
          variants.push({ action, facts, subject: named ? 'Lobby loop' : null, target: named ? 'Lobby TV' : null, targetKey: named ? 'scr-1' : null });
        }
      }
    }
    for (const t of [translator(en), translator(es), translator(zh)]) {
      for (const v of variants) {
        const g = groupActivity([item(v)]);
        const line = describeActivity(g[0], { t, viewerId: null });
        expect(line).not.toBeNull();
        // No unfilled ICU placeholder ever reaches a reader.
        expect({ action: v.action, text: line!.text }).toEqual({ action: v.action, text: expect.not.stringMatching(/[{}]/) });
      }
      // Grouped (count > 1) variants too.
      for (const action of ['SCHEDULE_CREATED', 'ASSET_UPLOADED', 'ASSET_DELETED', 'ASSET_APPROVED', 'ASSET_REJECTED', 'REFRESH_WEB', 'SCREEN_DISPLAY_CONTROL']) {
        const many = groupActivity([
          item({ action, subject: 'x', targetKey: 's1', facts: { requested: 'REBOOT' } }),
          item({ action, subject: 'x', targetKey: 's2', facts: { requested: 'REBOOT' } }),
        ]);
        expect(many).toHaveLength(1);
        expect(describeActivity(many[0], { t, viewerId: null })!.text).not.toMatch(/[{}]/);
      }
    }
  });
});

describe('the sentences the owner should have seen', () => {
  it('a publish wizard is ONE line: created and published to a screen', () => {
    // Newest first, as the API returns them (the owner's real 2026-10-16 sitting).
    const lines = say([
      item({ action: 'SCHEDULE_CREATED', createdAt: at(0), subject: 'test6', target: 'Venue Media Player', targetKey: 'mp', targetType: 'Schedule' }),
      item({ action: 'PLAYLIST_ITEMS_REPLACED', createdAt: at(0.1), subject: 'test6' }),
      item({ action: 'PLAYLIST_CREATED', createdAt: at(0.15), subject: 'test6' }),
    ]);
    expect(lines).toEqual(['Greg created “test6” and published it to “Venue Media Player”']);
  });

  it('publishing to three screens: "published “Lobby loop” to 3 screens"', () => {
    const rows = ['a', 'b', 'c'].map((s, i) =>
      item({ action: 'SCHEDULE_CREATED', createdAt: at(i * 0.2), subject: 'Lobby loop', target: s, targetKey: s }),
    );
    expect(say(rows)).toEqual(['Greg published “Lobby loop” to 3 screens']);
  });

  it('the viewer reads "You"; VenueOS staff read as VenueOS support', () => {
    expect(say([item({ action: 'PLAYLIST_CREATED', subject: 'Fall promo' })], 'greg')).toEqual(['You created the playlist “Fall promo”']);
    expect(say([item({ action: 'PLAYLIST_CREATED', subject: 'Fall promo', actor: { kind: 'support', userId: 'staff', name: null } })])).toEqual([
      'VenueOS support created the playlist “Fall promo”',
    ]);
  });

  it('what VenueOS support changes in the organisation is said in words', () => {
    const support = { kind: 'support' as const, userId: 'staff', name: null };
    const one = (action: string, over: Partial<ActivityItem> = {}) => say([item({ action, actor: support, ...over })])[0];
    expect(one('CUSTOMER_LOCATION_CREATED', { subject: 'Youth Center' })).toBe('VenueOS support added the location “Youth Center”');
    expect(one('CUSTOMER_BRANDING_UPDATED')).toBe('VenueOS support updated the brand');
    expect(one('TENANT_ARCHIVED', { subject: 'Annex' })).toBe('VenueOS support removed the location “Annex”');
    expect(one('TENANT_UNARCHIVED', { subject: 'Annex' })).toBe('VenueOS support restored the location “Annex”');
    expect(one('CUSTOMER_STARTER_LINK_ISSUED')).toBe('VenueOS support created a set-up link for an organization owner');
    expect(one('CUSTOMER_STARTER_EMAIL_REQUESTED', { subject: 'ruth@example.org' })).toBe('VenueOS support asked for a set-up link to be emailed to ruth@example.org');
    expect(one('CUSTOMER_ALLOCATION_UPDATED')).toBe('VenueOS support changed how many screens a location can have');
    expect(one('tenant.content_approval.toggled', { facts: { on: false } })).toBe('VenueOS support turned off approval before content goes live');
  });

  it('alerts and drills say which, and where', () => {
    expect(say([item({ action: 'TRIGGER_EMERGENCY', facts: { alertType: 'EVACUATE' } })])).toEqual(['Greg sent a Fire / Evacuate alert to every screen']);
    expect(say([item({ action: 'TRIGGER_EMERGENCY_DRILL', facts: { alertType: 'HOLD', drill: true }, target: 'Front desk' })])).toEqual([
      'Greg started a Hold drill on “Front desk”',
    ]);
    expect(say([item({ action: 'CLEAR_EMERGENCY_DRILL' })])).toEqual(['Greg ended the drill']);
    expect(say([item({ action: 'CLEAR_EMERGENCY' })])).toEqual(['Greg sent the all-clear']);
    // A drill is amber, a live alert red.
    const [drill] = activityLines([item({ action: 'TRIGGER_EMERGENCY_DRILL', facts: { alertType: 'HOLD', drill: true } })], { t: tEn });
    const [live] = activityLines([item({ action: 'TRIGGER_EMERGENCY', facts: { alertType: 'HOLD' } })], { t: tEn });
    expect(drill.tone).toBe('amber');
    expect(live.tone).toBe('rose');
  });

  it('an orientation flipped three times reads as its final state', () => {
    expect(
      say([
        item({ action: 'SCREEN_ORIENTATION_CHANGED', createdAt: at(0), subject: 'Lobby TV', facts: { orientation: 'PORTRAIT' } }),
        item({ action: 'SCREEN_ORIENTATION_CHANGED', createdAt: at(1.5), subject: 'Lobby TV', facts: { orientation: 'AUTO' } }),
        item({ action: 'SCREEN_ORIENTATION_CHANGED', createdAt: at(2.3), subject: 'Lobby TV', facts: { orientation: 'LANDSCAPE' } }),
      ]),
    ).toEqual(['Greg turned “Lobby TV” to portrait']);
  });

  it('eight uploads are one line; a different person starts a new one', () => {
    const uploads = Array.from({ length: 8 }, (_, i) => item({ action: 'ASSET_UPLOADED', createdAt: at(i * 0.5), subject: `photo-${i}.jpg`, targetId: `f${i}` }));
    uploads.push(item({ action: 'ASSET_UPLOADED', createdAt: at(5), subject: 'menu.pdf', targetId: 'f9', actor: { kind: 'person', userId: 'maria', name: 'Maria' } }));
    expect(say(uploads)).toEqual(['Greg uploaded 8 files', 'Maria uploaded “menu.pdf”']);
  });

  it('rows more than ten minutes apart stay separate', () => {
    expect(
      say([
        item({ action: 'ASSET_UPLOADED', createdAt: at(0), subject: 'a.jpg', targetId: 'f1' }),
        item({ action: 'ASSET_UPLOADED', createdAt: at(30), subject: 'b.jpg', targetId: 'f2' }),
      ]),
    ).toEqual(['Greg uploaded “a.jpg”', 'Greg uploaded “b.jpg”']);
  });

  it('a row with no name still reads naturally', () => {
    expect(say([item({ action: 'PLAYLIST_DELETED' })])).toEqual(['Greg deleted a playlist']);
    expect(say([item({ action: 'SCREEN_DISPLAY_CONTROL', facts: { requested: 'POWER_OFF' } })])).toEqual(['Greg turned off a screen']);
    expect(say([item({ action: 'PLAYLIST_SCHEDULES_TOGGLED' })])).toEqual(['Greg changed whether a playlist plays']);
  });

  it('a new sign-in names the device in the reader\'s language', () => {
    const row = item({ action: 'MFA_EMAIL_CODE_SUCCESS', facts: { device: 'a Windows PC' } });
    expect(say([row])).toEqual(['New sign-in: Greg on a Windows PC']);
    expect(say([row], null, translator(es))).toEqual(['Nuevo inicio de sesión: Greg en una PC con Windows']);
    expect(say([row], null, translator(zh))).toEqual(['新登录：Greg（Windows 电脑）']);
    // An unknown device name is dropped, never shown in English.
    expect(say([item({ action: 'MFA_EMAIL_CODE_SUCCESS', facts: { device: 'a toaster' } })], null, translator(es))).toEqual(['Nuevo inicio de sesión: Greg']);
  });

  it('sign-ins, wrong passwords and lockouts name the account, not "VenueOS"', () => {
    const system = { kind: 'system' as const, userId: null, name: null };
    const ok = item({ action: 'AUTH_LOGIN_SUCCESS', actor: system, subject: 'maria@school.test' });
    const bad = item({ action: 'AUTH_LOGIN_FAILED', actor: system, subject: null, createdAt: at(30) });
    const lock = item({ action: 'AUTH_LOGIN_LOCKED', actor: system, subject: 'sam@school.test', createdAt: at(60) });
    expect(say([ok, bad, lock])).toEqual([
      'Sign-in with password: maria@school.test',
      'Wrong password entered for a team member',
      'Sign-in for sam@school.test paused for 15 minutes after too many wrong passwords',
    ]);
    expect(say([lock], null, translator(es))).toEqual([
      'Inicio de sesión de sam@school.test en pausa durante 15 minutos tras demasiadas contraseñas incorrectas',
    ]);
    expect(say([bad], null, translator(zh))).toEqual(['一位团队成员的密码输入错误']);
    // A pause on one network says so; the person can still sign in from another.
    const here = { ...lock, facts: { scope: 'network' } };
    expect([tEn, translator(es), translator(zh)].flatMap((t) => say([here], null, t))).toEqual([
      'Sign-in for sam@school.test from one network paused for 15 minutes after too many wrong passwords',
      'Inicio de sesión de sam@school.test desde una red en pausa durante 15 minutos tras demasiadas contraseñas incorrectas',
      'sam@school.test在一个网络上密码错误次数过多，从该网络登录已暂停15分钟',
    ]);
    expect(say([{ ...lock, facts: { scope: 'address' } }])).toEqual(say([lock]));
    for (const line of activityLines([ok, bad, lock], { t: tEn })) expect(line.category).toBe('security');
  });

  it('a student-privacy attestation reads as what was agreed to', () => {
    expect(say([item({ action: 'STUDENT_PRIVACY_PHOTOS_CONFIRM' })])).toEqual(['Greg confirmed permission to show student photos']);
    expect(say([item({ action: 'STUDENT_PRIVACY_NAMES_REVOKE' })], null, translator(es))).toEqual([
      'Greg retiró el permiso para mostrar los nombres de los estudiantes',
    ]);
  });

  it('a copy of the log, and a person’s own name and alert emails, read right for "You" and for a colleague', () => {
    const own = (action: string, facts = {}) => [item({ action, facts, targetType: 'User', targetId: 'greg' })];
    const all = [
      ...own('AUDIT_LOG_EXPORTED'),
      ...own('USER_NAME_CHANGED'),
      ...own('USER_ALERT_EMAILS_CHANGED', { on: false }),
      ...own('USER_ALERT_EMAILS_CHANGED', { on: true }),
      ...own('USER_ALERT_EMAILS_CHANGED', { on: null }),
    ].map((row, i) => ({ ...row, createdAt: at(i * 30) }));
    expect(say(all)).toEqual([
      'Greg exported the activity log',
      'Greg changed a profile name',
      'Greg turned off personal alert emails',
      'Greg turned on personal alert emails',
      'Greg changed the language of personal alert emails',
    ]);
    expect(say(all, 'greg')[2]).toBe('You turned off personal alert emails');
    expect(say(all, 'greg', translator(es))).toEqual([
      'Usted exportó el registro de actividad',
      'Usted cambió el nombre de su perfil',
      'Usted desactivó sus correos de alerta',
      'Usted activó sus correos de alerta',
      'Usted cambió el idioma de sus correos de alerta',
    ]);
    expect(say(all, 'greg', translator(zh))[2]).toBe('你关闭了自己的提醒邮件');
  });

  it('Spanish and Chinese read naturally', () => {
    const rows = [item({ action: 'SCHEDULE_CREATED', subject: 'Lobby loop', target: 'Recepción', targetKey: 'r' })];
    expect(say(rows, null, translator(es))).toEqual(['Greg publicó «Lobby loop» en «Recepción»']);
    expect(say(rows, null, translator(zh))).toEqual(['Greg将“Lobby loop”发布到“Recepción”']);
    expect(say([item({ action: 'PLAYLIST_CREATED', subject: 'x' })], 'greg', translator(es))).toEqual(['Usted creó la lista «x»']);
  });

  it('an action this client cannot word is skipped, never title-cased', () => {
    expect(say([item({ action: 'FIELD_BUILD_WINDOW_EXPIRE' }), item({ action: 'PLAYLIST_CREATED', subject: 'p' })])).toEqual([
      'Greg created the playlist “p”',
    ]);
  });
});

describe('a person’s own account', () => {
  const row = (action: string) => [item({ action })];
  it.each([
    ['USER_CREDENTIAL_SETUP_COMPLETED', 'You finished setting up your account', 'Greg finished setting up their account'],
    ['PASSWORD_CHANGED', 'You changed your password', 'Greg changed their password'],
    ['PASSWORD_RESET_COMPLETED', 'You reset your password', 'Greg reset their password'],
  ])('%s is “your” to the reader and “their” about anyone else', (action, own, other) => {
    expect(say(row(action), 'greg')).toEqual([own]);
    expect(say(row(action))).toEqual([other]);
    expect(say(row(action), null)).toEqual([other]);
  });
});

describe('an alert a school raised, in its district\'s log', () => {
  const priya = { kind: 'person' as const, userId: 'priya', name: 'Priya' };
  const lockdown = (over: Partial<ActivityItem> = {}) =>
    item({ action: 'TRIGGER_EMERGENCY', actor: priya, facts: { alertType: 'LOCKDOWN' }, location: 'Maple Valley High', ...over });

  it('names the school, in every language', () => {
    expect(say([lockdown()])).toEqual(['Maple Valley High: Priya sent a Lockdown alert to every screen']);
    for (const messages of [es, zh]) {
      const [text] = say([lockdown()], 'dana', translator(messages));
      expect(text).toMatch(/^Maple Valley High[:：]/);
      expect(text).toContain('Priya');
    }
  });

  it('a row of the reader\'s own organisation carries no name, and two schools never share a line', () => {
    expect(say([lockdown({ location: undefined })])).toEqual(['Priya sent a Lockdown alert to every screen']);
    expect(say([lockdown(), lockdown({ location: 'Cedar Elementary' })])).toHaveLength(2);
  });
});
