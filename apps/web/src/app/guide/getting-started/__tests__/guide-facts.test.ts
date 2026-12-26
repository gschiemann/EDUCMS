/**
 * The Getting Started guide (/guide/getting-started, linked from the help
 * drawer for every non-sports industry) must fit the reader's industry and
 * agree with the product on limits, counts and places.
 */
import en from '@/i18n/messages/en.json';
import fs from 'node:fs';
import path from 'node:path';
import { guideTemplateExamples, ANONYMOUS_EXAMPLE_VERTICALS } from '../guide-examples';
import { DEFAULT_DIRECT_VIDEO_BYTES, formatUploadCap } from '@/lib/direct-upload';

jest.mock('@/components/marketing/IndustryShowcase', () => ({
  INDUSTRIES: [
    { vertical: 'K12', name: 'K-12 Schools', tagline: 'Schools', template: { src: '/k12.html', label: 'Rainbow' } },
    { vertical: 'QSR', name: 'Restaurants & QSR', tagline: 'Counter', template: { src: '/qsr.html', label: 'Morning Window' } },
    { vertical: 'CORPORATE', name: 'Corporate', tagline: 'Offices', template: { src: '/corp.html', label: 'Signal' } },
    { vertical: 'WORSHIP', name: 'Churches & Ministries', tagline: 'Churches', template: { src: '/worship.html', label: 'Live Commons' } },
  ],
}));

const page = fs.readFileSync(path.join(__dirname, '..', 'page.tsx'), 'utf8');

describe('guide template examples', () => {
  it('leads with the reader’s own industry when it is known', () => {
    const ex = guideTemplateExamples('WORSHIP');
    expect(ex.ownIndustry).toBe(true);
    expect(ex.items.map((i) => i.vertical)).toEqual(['WORSHIP', 'K12', 'QSR']);
  });

  it('does not repeat the reader’s industry', () => {
    expect(guideTemplateExamples('QSR').items.map((i) => i.vertical)).toEqual(['QSR', 'K12', 'CORPORATE']);
  });

  it('shows three different industries to an anonymous reader, never "school" by default', () => {
    for (const v of [undefined, null, '', 'NOT_A_VERTICAL']) {
      const ex = guideTemplateExamples(v);
      expect(ex.ownIndustry).toBe(false);
      expect(ex.items.map((i) => i.vertical)).toEqual([...ANONYMOUS_EXAMPLE_VERTICALS]);
    }
  });
});

describe('guide copy that must stay true', () => {
  it('has no school-only idioms or school-gallery examples for every reader', () => {
    expect(page).not.toMatch(/school gallery/);
    expect(page).not.toMatch(/morning news/i);
    expect(page).not.toMatch(/pep-rally/i);
    expect(page).not.toMatch(/Cafeteria/);
    expect(page).not.toMatch(/middle-school\.html|varsity\.html/);
  });

  it('takes the video limit from the upload code, not a typed number', () => {
    expect(page).not.toMatch(/2&nbsp;GB|2 GB/);
    expect(page).toMatch(/formatUploadCap\(DEFAULT_DIRECT_VIDEO_BYTES\)/);
    expect(formatUploadCap(DEFAULT_DIRECT_VIDEO_BYTES)).toBe('500 MB');
  });

  it('types no catalogue count (counts are derived, never hand-kept)', () => {
    expect(page).not.toMatch(/\d{2,}\+ (ready-made )?(layouts|templates|boards)/);
  });

  it('points at the right chapter and at Settings places that exist', () => {
    expect(page).not.toMatch(/layout from Chapter 3/);
    expect(page).not.toMatch(/People &amp; access|People & access/);
  });

  it('names the buttons and wizard steps the Playlists and Emergency pages show today', () => {
    expect(page).not.toMatch(/Schedule to Screen|Add to\s+Playlist|Add assets|on\/off toggle|\+ New Playlist/);
    const wizard = fs.readFileSync(path.resolve(__dirname, '../../../../components/playlists/PlaylistCreateWizard.tsx'), 'utf8');
    expect(wizard).toContain('`steps.${');
    for (const label of ['Name & type', 'Pick content', 'Pick screens', 'Publishing', 'Review', 'Activate immediately', 'Schedule a window', 'Create Playlist', 'From Template']) {
      // The wizard reads its words from the catalog: a step name by the step's id, the rest by key.
      const { steps, ...words } = en.playlistsPage.create;
      const keys = Object.entries(words).filter(([, text]) => text === label).map(([key]) => key);
      const used = Object.values(steps).includes(label) || keys.some((key) => wizard.includes(`'${key}'`));
      expect({ label, used }).toEqual({ label, used: true });
      expect(page).toContain(label);
    }
    expect(page).toMatch(/Turn on emergency\s+alerts/);
    expect(page).not.toMatch(/button in the top bar/);
  });

  it('does not tell a reader their login is in a welcome email', () => {
    expect(page).not.toMatch(/admin login from the welcome email/);
  });

  it('promises only support channels that exist (no phone line, reply-time, video, region or onboarding-manager claims)', () => {
    const support = page.slice(page.indexOf('function SupportPage'), page.indexOf('function PageHeader'));
    expect(support.length).toBeGreaterThan(200);
    expect(support).not.toMatch(/phone call/i);
    expect(support).not.toMatch(/under an hour|within the business day/i);
    expect(support).not.toMatch(/video walkthrough/i);
    expect(support).not.toMatch(/every region/i);
    expect(support).not.toMatch(/onboarding manager|direct line|welcome packet|welcome email/i);
    // The channels that do exist stay named.
    expect(support).toMatch(/Report a problem/);
    expect(support).toMatch(/support@venue-os\.app/);
    expect(support).toMatch(/venue-os\.app\/help/);
    expect(support).toMatch(/venue-os\.app\/status/);
  });
});
