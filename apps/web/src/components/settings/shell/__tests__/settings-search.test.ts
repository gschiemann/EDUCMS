/**
 * Settings search — what a person can find by typing (2026-12-04).
 *
 * The scoring is pure (searchMatch.ts) and the candidates come from the
 * registry plus the three message catalogs, so this runs the same lookup the
 * palette runs, in English, Spanish and Chinese, without a DOM.
 */
import en from '@/i18n/messages/en.json';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';
import { normalizeSearchText, scoreSearchMatch, searchTokens } from '../searchMatch';
import {
  SETTINGS_AREAS,
  SETTINGS_JOBS,
  SETTINGS_JOB_PLACES,
  routeAllowed,
  scopedKeywordGroups,
  visibleAreas,
  visibleJobs,
} from '../registry';

type Catalog = typeof en;
const CATALOGS: Record<string, Catalog> = { en, es: es as unknown as Catalog, zh: zh as unknown as Catalog };

const words = (list: string) => list.split(/[,，、]/).map((w) => w.trim()).filter(Boolean);

/** The job ids a query finds, best first — the palette's own job lookup. */
function findJobs(query: string, locale: string, role: string, vertical: string): string[] {
  const jobs = CATALOGS[locale].settings.shell.jobs as Record<string, { label: string; keywords: string }>;
  return visibleJobs(role, vertical)
    .map((job) => ({
      id: job.id,
      score: scoreSearchMatch(query, [jobs[job.id].label, ...job.keywords, ...words(jobs[job.id].keywords)]),
    }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((r) => r.id);
}

/** The area ids a query finds — the palette's own area lookup. */
function findAreas(query: string, locale: string, role: string, vertical: string): string[] {
  const areas = CATALOGS[locale].settings.shell.areas as Record<
    string,
    { label: string; keywords: string; scoped?: Record<string, string> }
  >;
  return visibleAreas(role, vertical)
    .filter((area) => {
      const hay = [areas[area.id].label, ...area.keywords, ...words(areas[area.id].keywords)];
      for (const group of scopedKeywordGroups(area, vertical)) {
        hay.push(...group.keywords, ...words(areas[area.id].scoped?.[group.id] ?? ''));
      }
      return scoreSearchMatch(query, hay) > 0;
    })
    .map((a) => a.id);
}

describe('scoring', () => {
  it('ranks an exact string above a prefix above a substring', () => {
    expect(scoreSearchMatch('billing', ['Billing'])).toBe(100);
    expect(scoreSearchMatch('bill', ['Billing'])).toBe(80);
    expect(scoreSearchMatch('ling', ['Billing'])).toBe(50);
    expect(scoreSearchMatch('zzz', ['Billing'])).toBe(0);
  });

  it('matches the words of a query in any order, inside one string or across several', () => {
    expect(scoreSearchMatch('add location', ['Add a location'])).toBe(40);
    expect(scoreSearchMatch('location add', ['Add a location'])).toBe(40);
    expect(scoreSearchMatch('remove user', ['Remove a person', 'user', 'delete'])).toBe(30);
    // Every word has to be found: one stray word is not a match.
    expect(scoreSearchMatch('add giraffe', ['Add a location'])).toBe(0);
  });

  it('ignores case, accents and an empty query', () => {
    expect(normalizeSearchText('  Configuración ')).toBe('configuracion');
    expect(scoreSearchMatch('configuracion', ['Configuración'])).toBe(100);
    expect(searchTokens('add,  a location?')).toEqual(['add', 'a', 'location']);
    expect(scoreSearchMatch('   ', ['Billing'])).toBe(0);
  });
});

describe('finding the player app', () => {
  const QUERIES: Record<string, string[]> = {
    en: ['apk', 'download', 'android', 'install', 'player', 'pair', 'tv box', 'new screen', 'get the player app'],
    es: ['apk', 'descargar', 'android', 'instalar', 'reproductor', 'emparejar', 'nueva pantalla'],
    zh: ['apk', '下载', '安卓', '安装', '播放器', '配对', '新屏幕'],
  };

  for (const [locale, queries] of Object.entries(QUERIES)) {
    it.each(queries)(`${locale}: "%s" finds it`, (query) => {
      expect(findJobs(query, locale, 'DISTRICT_ADMIN', 'K12')).toContain('getPlayerApp');
      expect(findJobs(query, locale, 'SCHOOL_ADMIN', 'RESTAURANT')).toContain('getPlayerApp');
    });
  }

  it('opens the download section of Organization → Screens', () => {
    const job = SETTINGS_JOBS.find((j) => j.id === 'getPlayerApp')!;
    expect(job.href).toBe('settings/screens#player-app');
    expect(job.area).toBe('screens');
  });
});

describe('multi-word searches', () => {
  it.each([
    ['add location', 'addLocation'],
    ['remove user', 'removeUser'],
    ['screen pin', 'screenPin'],
    ['next bill', 'nextBill'],
  ])('"%s" finds %s', (query, id) => {
    expect(findJobs(query, 'en', 'DISTRICT_ADMIN', 'K12')).toContain(id);
  });

  it('every job has a label and a synonym list in all three languages', () => {
    for (const locale of Object.keys(CATALOGS)) {
      const jobs = CATALOGS[locale].settings.shell.jobs as Record<string, { label?: string; keywords?: string }>;
      for (const job of SETTINGS_JOBS) {
        expect(typeof jobs[job.id]?.label).toBe('string');
        expect(typeof jobs[job.id]?.keywords).toBe('string');
      }
      const places = CATALOGS[locale].settings.shell.jobAreas as Record<string, string>;
      for (const place of SETTINGS_JOB_PLACES) expect(typeof places[place]).toBe('string');
    }
  });
});

describe('search respects who is asking', () => {
  it('an Editor finds only their own account jobs', () => {
    expect(findJobs('apk', 'en', 'CONTRIBUTOR', 'K12')).toEqual([]);
    expect(findJobs('screen pin', 'en', 'CONTRIBUTOR', 'K12')).toEqual([]);
    expect(findJobs('2-step', 'en', 'CONTRIBUTOR', 'K12')).toContain('my2Step');
  });

  // Owner decision 3b (2026-12-04): a location admin sees the PIN section
  // (read-only — the API still lets only organization admins change it).
  it('the screen PIN job is for every admin, and for nobody else', () => {
    expect(findJobs('screen pin', 'en', 'SCHOOL_ADMIN', 'K12')).toContain('screenPin');
    expect(findJobs('screen pin', 'en', 'DISTRICT_ADMIN', 'K12')).toContain('screenPin');
    expect(findJobs('screen pin', 'en', 'CONTRIBUTOR', 'K12')).not.toContain('screenPin');
  });

  it('school-only words answer only for customer types that have the page', () => {
    expect(findAreas('clever', 'en', 'DISTRICT_ADMIN', 'K12')).toContain('connections');
    expect(findAreas('clever', 'en', 'DISTRICT_ADMIN', 'RESTAURANT')).toEqual([]);
    expect(findAreas('ferpa', 'en', 'DISTRICT_ADMIN', 'K12')).toContain('organization');
    expect(findAreas('ferpa', 'en', 'DISTRICT_ADMIN', 'RESTAURANT')).toEqual([]);
    expect(findJobs('sports data', 'en', 'DISTRICT_ADMIN', 'RESTAURANT')).not.toContain('sportsData');
  });

  it('ads, sponsor and monetization find the line that says they are not built yet', () => {
    for (const q of ['ads', 'sponsor', 'monetization', 'revenue']) {
      expect(findJobs(q, 'en', 'SCHOOL_ADMIN', 'K12')).toContain('sponsorAds');
    }
    expect(findJobs('patrocinio', 'es', 'SCHOOL_ADMIN', 'RESTAURANT')).toContain('sponsorAds');
    expect(findJobs('广告', 'zh', 'SCHOOL_ADMIN', 'SPORTS')).toContain('sponsorAds');
    expect(findJobs('ads', 'en', 'CONTRIBUTOR', 'K12')).not.toContain('sponsorAds');
    const job = SETTINGS_JOBS.find((j) => j.id === 'sponsorAds');
    expect(job?.href).toBe('settings/integrations#connections-sponsors');
  });

  it('every scoped synonym group is translated in all three languages', () => {
    for (const locale of Object.keys(CATALOGS)) {
      const areas = CATALOGS[locale].settings.shell.areas as Record<string, { scoped?: Record<string, string> }>;
      for (const area of SETTINGS_AREAS) {
        for (const group of area.scopedKeywords ?? []) {
          expect(typeof areas[area.id].scoped?.[group.id]).toBe('string');
        }
      }
    }
  });
});

describe('redirect-only addresses', () => {
  it('the old design-imports address renders for every signed-in role, so it can forward', () => {
    for (const role of ['RESTRICTED_VIEWER', 'CONTRIBUTOR', 'SCHOOL_ADMIN', 'DISTRICT_ADMIN']) {
      expect(routeAllowed('/acme/settings/imports', role)).toBe(true);
    }
    expect(routeAllowed('/acme/settings/imports', null)).toBe(false);
  });

  it('opens no other Settings page to a non-admin', () => {
    for (const page of ['billing', 'developer', 'team', 'organization', 'emergency']) {
      expect(routeAllowed(`/acme/settings/${page}`, 'CONTRIBUTOR')).toBe(false);
      expect(routeAllowed(`/acme/settings/${page}`, 'RESTRICTED_VIEWER')).toBe(false);
    }
  });
});
