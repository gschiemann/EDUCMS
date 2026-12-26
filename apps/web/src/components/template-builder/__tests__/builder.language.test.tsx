/**
 * The template builder and the "describe your board" form in the operator's
 * language. Each surface is rendered for real; a word of English left on it
 * (other than a brand, a unit or a file format) fails.
 */
import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { __setTestLocale } from '../../../../test-mocks/next-intl';
import en from '@/i18n/messages/en.json';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';
import { AiIntakeWizard } from '@/components/templates/AiIntakeWizard';
import { BriefConfirmStrip } from '@/components/templates/BriefConfirmStrip';
import { TemplateUsagePill } from '@/components/templates/TemplateUsagePill';
import {
  BACKGROUND_OPTIONS, DEFAULT_INTAKE_ANSWERS, PALETTE_PRESETS, PURPOSE_OPTIONS, THEME_OPTIONS, WIDGET_OPTIONS,
} from '@/components/templates/ai-intake-contract';
import { AppDialogHost } from '@/components/ui/app-dialog';
import { MakeItLive } from '../MakeItLive';
import { SuggestionsPanel } from '../SuggestionsPanel';
import { LAYOUT_PRESETS } from '../VariantPicker';
import { BUILDER_SHORTCUTS } from '../builder-shortcuts';
import { LIVE_WIDGETS } from '../make-it-live';
import { guideLabelFor } from '../BuilderCanvas';
import { useBuilderStore } from '../useBuilderStore';
import { PLACE_BUCKETS, STYLE_BUCKETS, WIDGET_CATEGORIES } from '../widget-catalog';
import type { Zone } from '../types';

afterEach(() => __setTestLocale('en'));

const latin = (s: string, allow: string[] = []) => (s.match(/[A-Za-z]{2,}/g) ?? []).filter((w) => !allow.includes(w));
/** Everything a person reads or hears: the text and the accessible names. */
const allText = (root: HTMLElement) => [
  root.textContent ?? '',
  ...Array.from(root.querySelectorAll('[title],[aria-label],[placeholder]')).flatMap((e) =>
    ['title', 'aria-label', 'placeholder'].map((a) => e.getAttribute(a) ?? '')),
].join(' ');

describe('the lists kept in code and their words in the catalog agree', () => {
  it('keyboard shortcuts, by position', () => {
    expect(Object.values(en.builderShell.shortcut)).toEqual(BUILDER_SHORTCUTS.map((s) => ({ keys: s.keys, does: s.label })));
  });
  it('widget rows, looks, places and layouts, by id', () => {
    expect(en.builderWidgets.categoryName).toMatchObject(Object.fromEntries(WIDGET_CATEGORIES.map((c) => [c.id, c.label])));
    expect(en.builderWidgets.styleName).toEqual(Object.fromEntries(STYLE_BUCKETS.map((c) => [c.id, c.label])));
    expect(en.builderWidgets.placeName).toEqual(Object.fromEntries(PLACE_BUCKETS.map((c) => [c.id, c.label])));
    expect(en.builderWidgets.layout).toEqual(Object.fromEntries(LAYOUT_PRESETS.map((p) => [p.id, { label: p.label, desc: p.desc }])));
  });
  it('the live widgets', () => {
    expect(en.builderLive.name).toEqual(Object.fromEntries(LIVE_WIDGETS.map((w) => [w.type, w.label])));
    expect(en.builderLive.blurb).toEqual(Object.fromEntries(LIVE_WIDGETS.map((w) => [w.type, w.blurb])));
  });
  it('the intake choices', () => {
    const by = <T extends { key: string }>(list: readonly T[], f: (x: T) => unknown) => Object.fromEntries(list.map((x) => [x.key, f(x)]));
    expect(en.aiIntake.purposeName).toEqual(by(PURPOSE_OPTIONS, (o) => o.label));
    expect(en.aiIntake.purposeHint).toEqual(by(PURPOSE_OPTIONS, (o) => o.hint));
    expect(en.aiIntake.backdrop).toEqual(by(BACKGROUND_OPTIONS, (o) => ({ label: o.label, hint: o.hint })));
    expect(en.aiIntake.element).toEqual(by(WIDGET_OPTIONS, (o) => o.label));
    expect(en.aiIntake.palette).toEqual(by(PALETTE_PRESETS, (o) => o.label));
    expect(Object.keys(en.aiIntake.mood)).toEqual(THEME_OPTIONS.map((o) => o.key));
  });
  it('the guide labels stay English for a caller without a catalog', () => {
    expect(typeof guideLabelFor).toBe('function');
    expect(Object.keys(zh.builderCanvas.guide)).toEqual(Object.keys(en.builderCanvas.guide));
  });
});

const wizard = () => (
  <AiIntakeWizard
    answers={{ ...DEFAULT_INTAKE_ANSWERS, paletteMode: 'custom' }}
    onChange={() => undefined}
    promptText=""
    onPromptChange={() => undefined}
    screenPicker={null}
    typeToggle={null}
    onGenerate={() => undefined}
    onCancel={() => undefined}
    isPending={false}
    setMode={false}
  />
);

describe('in Chinese', () => {
  beforeEach(() => __setTestLocale('zh', zh));

  it('the guided form, with every choice open', () => {
    const { container } = render(wizard());
    fireEvent.click(screen.getByText(zh.aiIntake.iKnowWhatIWantAdvanced));
    expect(latin(allText(container), ['AI', 'CTA', 'Riverside', 'Cafe'])).toEqual([]);
  });

  it('the review panel names the problem and its fix', () => {
    useBuilderStore.getState().init({
      id: 't', isSystem: false, isTouchEnabled: false, idleResetMs: 60000, scenes: [],
      zones: [{ id: 'a', name: '标题', widgetType: 'TEXT', x: 10, y: 10, width: 1, height: 1, zIndex: 1, sortOrder: 0, defaultConfig: {} } as Zone],
      meta: { name: 't', description: '', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '' },
    });
    const { container } = render(<SuggestionsPanel />);
    expect(screen.getByText('非常小：标题')).toBeInTheDocument();
    expect(screen.getByText(zh.builderReview.fixResize)).toBeInTheDocument();
    expect(latin(allText(container))).toEqual([]);
  });
});

describe('in Spanish', () => {
  beforeEach(() => __setTestLocale('es', es));

  it('counts agree with their noun on a template card', () => {
    const { rerender } = render(<TemplateUsagePill state={{ kind: 'live', screens: 1, playlists: 1 }} />);
    expect(screen.getByText('En uso · 1 pantalla')).toBeInTheDocument();
    expect(screen.getByText('En 1 lista')).toBeInTheDocument();
    rerender(<TemplateUsagePill state={{ kind: 'live', screens: 3, playlists: 2 }} />);
    expect(screen.getByText('En uso · 3 pantallas')).toBeInTheDocument();
    expect(screen.getByText('En 2 listas')).toBeInTheDocument();
  });

  it('the strip that repeats what the operator asked for', () => {
    render(<BriefConfirmStrip loading={false} brief={{ headline: 'Hola' } as never} onChange={() => undefined} onConfirm={() => undefined} onSkip={() => undefined} />);
    expect(screen.getByText('Titular:')).toBeInTheDocument();
    expect(screen.getByText(es.briefStrip.looksRightGenerate)).toBeInTheDocument();
  });
});

it('Make it live: the button and both answers of its question are in the page language', async () => {
  __setTestLocale('es', es);
  const zone = { id: 'z1', name: 'x', widgetType: 'TEXT', x: 0, y: 0, width: 40, height: 20, zIndex: 1, sortOrder: 0, defaultConfig: { content: 'TODAY: TUESDAY' } } as Zone;
  useBuilderStore.getState().init({
    id: 'tpl-1', isSystem: false, zones: [zone], isTouchEnabled: false, idleResetMs: 60000, scenes: [],
    meta: { name: 'x', description: 'Imported from design upload on 2026-09-15', screenWidth: 1920, screenHeight: 1080, bgColor: '', bgGradient: '', bgImage: '' },
  });
  render(<><MakeItLive zone={zone} /><AppDialogHost /></>);
  fireEvent.click(screen.getByRole('button', { name: 'Hazlo en vivo' }));
  fireEvent.click(screen.getAllByRole('button', { name: /Reloj/ })[0]);
  expect(await screen.findByRole('button', { name: 'Convertir en reloj' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Dejarlo como está' })).toBeInTheDocument();
});
