/**
 * One word for one thing. The words the Spanish and Chinese catalogs settled on,
 * and labels that once held another string's text.
 */
import en from '../messages/en.json';
import es from '../messages/es.json';
import zh from '../messages/zh.json';

const flat = (o: object, p = ''): Array<[string, string]> => Object.entries(o).flatMap(([k, v]) =>
  (v && typeof v === 'object' ? flat(v, `${p}${k}.`) : [[p + k, String(v)] as [string, string]]));
const EN = new Map(flat(en));
/** Keys whose English matches `about` and whose translation still uses `word`. */
const using = (catalog: object, word: RegExp, about: RegExp) =>
  flat(catalog).filter(([k, v]) => word.test(v) && about.test(EN.get(k) ?? '')).map(([k]) => k);

it('labels say what the control does', () => {
  expect([en, es, zh].map((c) => c.builderLive.makeItLive)).toEqual(['Make it live', 'Hazlo en vivo', '改为实时']);
  // The tip above the button names it.
  for (const c of [en, es, zh]) expect(c.builderLive.importHint).toContain(`<b>${c.builderLive.makeItLive}</b>`);
  expect(zh.builderSelection.rotation).toBe('旋转');
  expect(zh.playlistsPage.words.status.active).toBe('生效中');
  expect(zh.playlistsPage.create.next).toBe('下一步');
  expect(es.fleetCommand.district.gaps).not.toContain('faltas');
});

it('Chinese: an AI provider is 服务商', () => {
  expect(using(zh, /提供商|供应商/, /\bAI\b.*provider|provider.*\bAI\b|provider key|\(your provider\)|pay your provider/i)).toEqual([]);
});

it('Spanish: an AI account runs out of "saldo", a call to action is "llamada a la acción"', () => {
  expect(using(es, /crédito/i, /out of credit/i)).toEqual([]);
  expect(using(es, /llamado a la acción/i, /./)).toEqual([]);
});

it('the screens and builder text added for the operator uses the settled words', () => {
  const pick = (c: object, keys: string[]) => keys.map((k) => new Map(flat(c)).get(k) ?? '').join('\n');
  expect(pick(es, ['screens.floorPlansView.uploadAPngJpgOrWebp', 'playlistsPage.create.pairAScreenFirstFromThe', 'fleetCommand.rollup.noScreensPairedYet'])).not.toMatch(/empare/i);
  expect(pick(es, ['screens.facts.livePush', 'screens.facts.pollingOnly', 'screens.deviceDetails.pushChannel', 'screens.setupSection.queuedThisScreenHasNoLive'])).not.toMatch(/en directo/i);
  expect(pick(zh, ['concierge.iAddedOurWebsiteScanIt', 'aiIntake.element.logo', 'builderProps.logoImageOptional', 'builderProps.schoolLogo'])).not.toMatch(/徽标/);
  expect(pick(zh, ['screens.floorPlansView.uploadAPngJpgOrWebp'])).not.toMatch(/您/);
  for (const ns of ['builderLive', 'builderWidgets', 'aiIntake', 'briefStrip', 'createTemplate', 'menuReach'] as const) {
    expect(flat(es[ns]).filter(([, v]) => /[“”]/.test(v)).map(([k]) => k)).toEqual([]);
  }
  for (const ns of ['builderProps', 'builderSources', 'builderShell', 'builderWidgets', 'aiIntake'] as const) {
    expect(flat(es[ns]).filter(([, v]) => /vídeo/i.test(v)).map(([k]) => k)).toEqual([]);
  }
});
