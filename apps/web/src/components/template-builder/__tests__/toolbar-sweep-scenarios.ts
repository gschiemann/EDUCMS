/**
 * The scenarios of the "looking is not editing" sweep of the editor controls
 * outside Properties (toolbar-sweep-harness.tsx runs them), and the files
 * that run them. Plain data — no React — so the partition check can read it
 * without mounting the editor.
 */
import type { Template, TemplateScene, Zone } from '../types';

// ── Fixtures ──────────────────────────────────────────────────────────────
function zone(id: string, widgetType: string, defaultConfig: Record<string, unknown> = {}, over: Partial<Zone> = {}): Zone {
  return { id, name: id, widgetType, x: 10, y: 10, width: 30, height: 20, zIndex: 1, sortOrder: 0, defaultConfig, sceneId: null, ...over } as Zone;
}
function template(zones: Zone[], over: Partial<Template> & { isTouchEnabled?: boolean } = {}): Template {
  return {
    id: 'sweep-t', name: 'Sweep', description: 'desc', screenWidth: 1920, screenHeight: 1080,
    bgColor: '#123456', bgGradient: '', bgImage: '', isSystem: false,
    // A second zone, so a single selected zone is never the only one (the
    // editor selects a sole zone by itself when the design opens).
    zones: [...zones, zone('other', 'CLOCK', {}, { x: 60, y: 60, width: 20, height: 20, zIndex: 0 })],
    scenes: [], updatedAt: '2026-12-13T00:00:00.000Z', ...over,
  } as Template;
}
const PAGES: TemplateScene[] = [
  { id: 'p-home', templateId: 'sweep-t', name: 'Home', sortOrder: 0, isDefault: true },
  { id: 'p-two', templateId: 'sweep-t', name: 'Events', sortOrder: 1, isDefault: false },
] as TemplateScene[];

export type Scenario = {
  name: string;
  template: Template;
  select?: string[];
  /** The left panel to show (never Properties: its own sweep covers it). */
  panel: 'Widgets' | 'Apps' | 'Background' | 'Layers' | 'Brand' | 'Review' | 'Pages';
  /** A text field of a board selected for styling (as a canvas click does). */
  activeField?: string;
  activeMedia?: { kind: 'image' | 'video'; key: string };
  /** Also open the canvas right-click menu and close it without choosing. */
  contextMenu?: boolean;
  /**
   * The panel is a catalog of things to add (Widgets, Apps): every tile's
   * click is a choice. Its controls get the looking probes and the Tab walk,
   * its fields the typing probes; its buttons are not clicked.
   */
  catalog?: boolean;
};

export const SCENARIOS: Scenario[] = [
  { name: 'nothing selected · Layers', template: template([zone('t', 'TEXT', { content: 'Hi' })]), panel: 'Layers', contextMenu: true },
  { name: 'nothing selected · Background', template: template([zone('t', 'TEXT', { content: 'Hi' })]), panel: 'Background' },
  { name: 'nothing selected · Review', template: template([zone('t', 'TEXT', { content: 'Hi', fontSize: 6 }, { x: 95, width: 30 })]), panel: 'Review' },
  { name: 'nothing selected · Brand', template: template([zone('t', 'TEXT', { content: 'Hi' })]), panel: 'Brand' },
  { name: 'nothing selected · Widgets', template: template([zone('t', 'TEXT', { content: 'Hi' })]), panel: 'Widgets', catalog: true },
  { name: 'nothing selected · Apps', template: template([zone('t', 'TEXT', { content: 'Hi' })]), panel: 'Apps', catalog: true },
  { name: 'a starter template', template: template([zone('t', 'TEXT', { content: 'Hi' })], { isSystem: true }), panel: 'Layers' },
  { name: 'pages (interactive) · Pages', template: template([zone('t', 'TEXT', { content: 'Hi' }, { sceneId: 'p-home' })], { isTouchEnabled: true, scenes: PAGES } as Partial<Template>), panel: 'Pages' },
  { name: 'TEXT selected', template: template([zone('t', 'TEXT', { content: 'Hi', fontSize: 40 })]), select: ['t'], panel: 'Layers', contextMenu: true },
  { name: 'RICH_TEXT selected', template: template([zone('t', 'RICH_TEXT', { content: '<p>Hi</p>' })]), select: ['t'], panel: 'Layers' },
  { name: 'TICKER selected', template: template([zone('t', 'TICKER', { messages: ['One'] })]), select: ['t'], panel: 'Layers' },
  { name: 'scoreboard element selected', template: template([zone('t', 'GAME_CLOCK', {})]), select: ['t'], panel: 'Layers' },
  { name: 'IMAGE selected', template: template([zone('t', 'IMAGE', { assetUrl: 'https://example.com/a.png' })]), select: ['t'], panel: 'Layers' },
  { name: 'VIDEO selected', template: template([zone('t', 'VIDEO', { assetUrl: 'https://example.com/a.mp4' })]), select: ['t'], panel: 'Layers' },
  { name: 'LOGO selected', template: template([zone('t', 'LOGO', {})]), select: ['t'], panel: 'Layers' },
  { name: 'IMAGE_CAROUSEL selected', template: template([zone('t', 'IMAGE_CAROUSEL', { images: ['https://example.com/a.png'] })]), select: ['t'], panel: 'Layers' },
  { name: 'CLOCK selected', template: template([zone('t', 'CLOCK', {})]), select: ['t'], panel: 'Layers' },
  { name: 'WEATHER selected', template: template([zone('t', 'WEATHER', {})]), select: ['t'], panel: 'Layers' },
  { name: 'COUNTDOWN selected', template: template([zone('t', 'COUNTDOWN', { targetDate: '2027-01-01' })]), select: ['t'], panel: 'Layers' },
  { name: 'COUNTDOWN selected, no date yet', template: template([zone('t', 'COUNTDOWN', {})]), select: ['t'], panel: 'Layers' },
  { name: 'WEBPAGE selected', template: template([zone('t', 'WEBPAGE', { url: 'https://example.com' })]), select: ['t'], panel: 'Layers' },
  { name: 'WEBPAGE selected, no address yet', template: template([zone('t', 'WEBPAGE', {})]), select: ['t'], panel: 'Layers' },
  { name: 'a board text field selected', template: template([zone('t', 'ANNOUNCEMENT', { title: 'Hello' })]), select: ['t'], panel: 'Layers', activeField: 'title' },
  { name: 'a styled board text field selected', template: template([zone('t', 'ANNOUNCEMENT', { title: 'Hello', _styles: { title: { fontSize: 30, color: '#ff0000', lineHeight: 1.2 } } })]), select: ['t'], panel: 'Layers', activeField: 'title' },
  { name: 'a board picture selected', template: template([zone('t', 'EXTERNAL_HTML', { html: '<div></div>' })]), select: ['t'], panel: 'Layers', activeMedia: { kind: 'image', key: 'hero' } },
  { name: 'a locked zone selected', template: template([zone('t', 'TEXT', { content: 'Hi' }, { locked: true })]), select: ['t'], panel: 'Layers' },
  { name: 'two zones selected', template: template([zone('t', 'TEXT', { content: 'Hi' })]), select: ['t', 'other'], panel: 'Layers' },
];

/**
 * Which test file runs which scenarios: `toolbar-sweep-<group>.test.tsx`
 * calls `runSweep('<group>')`. Grouped so no file runs much longer than
 * about two minutes in one Jest worker. Every scenario is in exactly one
 * group (toolbar-sweep-groups.test.ts checks it, and that each group has its
 * file).
 */
export const SCENARIO_GROUPS: Record<string, string[]> = {
  panels: ['nothing selected · Layers', 'nothing selected · Background', 'nothing selected · Review', 'nothing selected · Brand'],
  catalogs: ['nothing selected · Widgets', 'nothing selected · Apps'],
  templates: ['a starter template', 'pages (interactive) · Pages', 'a locked zone selected', 'two zones selected'],
  text: ['TEXT selected', 'RICH_TEXT selected', 'TICKER selected', 'scoreboard element selected'],
  media: ['IMAGE selected', 'VIDEO selected', 'LOGO selected', 'IMAGE_CAROUSEL selected', 'CLOCK selected', 'WEATHER selected'],
  inputs: ['COUNTDOWN selected', 'COUNTDOWN selected, no date yet', 'WEBPAGE selected', 'WEBPAGE selected, no address yet'],
  boards: ['a board text field selected', 'a styled board text field selected', 'a board picture selected'],
};

/**
 * Text fields whose typing only prepares a button and never writes the
 * design by itself, each with the scenario that must meet it and why. The
 * file that runs that scenario fails if the field is no longer met, so the
 * list cannot go stale.
 */
export const FEEDS_A_BUTTON: Record<string, { scenario: string; why: string }> = {
  'input[text] "Paste any link"': { scenario: 'nothing selected · Apps', why: 'Apps: recognises a pasted link and offers "Set up", which opens that app\'s own form' },
};
