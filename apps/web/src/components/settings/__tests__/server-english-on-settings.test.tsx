/**
 * Settings > Emergency and Settings > AI showed the API's fixed English in
 * Spanish and Chinese. The sentences below are read from the API's own source,
 * so rewording one there fails here instead of quietly showing English again.
 */
import * as React from 'react';
import { readFileSync } from 'fs';
import { join } from 'path';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { __setTestLocale } from '../../../../test-mocks/next-intl';
import en from '@/i18n/messages/en.json';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';

const apiFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({ apiFetch: (p: string) => apiFetch(p) }));
jest.mock('next/navigation', () => ({ useParams: () => ({ schoolId: 'lincoln' }) }));

import { AiKeyCard } from '../AiKeyCard';
import { EmergencyReadinessCard } from '@/components/emergency/EmergencyReadinessCard';

const api = (path: string) => readFileSync(join(__dirname, '../../../../../api/src', path), 'utf8');
const providers = api('ai/ai-providers.ts');
const readiness = api('emergency/emergency-readiness.service.ts');

const quoted = (source: string, re: RegExp) => [...source.matchAll(re)].map((m) => m[1]);
const DESCRIPTIONS = quoted(providers, /^ {4}description: '([^']+)',$/gm);
const TAGLINES = quoted(providers, /word: '\w+', tagline: '([^']+)'/g);
const DRILL_NONE = quoted(readiness, /\? '(No alert type has drill content[^']+)'/g)[0];
const DRILL_SOME = quoted(readiness, /: `(\$\{typesWithDrillContent\} of [^`]+)`/g)[0];

const WORDS = { standard: 'Standard', balanced: 'Balanced', premium: 'Premium' };
const catalog = {
  providers: (['anthropic', 'openai', 'google'] as const).map((id, i) => ({
    id, label: id, getKeyUrl: '', description: DESCRIPTIONS[i],
    models: (Object.keys(WORDS) as Array<keyof typeof WORDS>).map((tier, k) => ({
      id: `${id}-${tier}`, tier, label: `${WORDS[tier]} — ${id}-model`, tagline: TAGLINES[k],
      inputPer1M: 1, outputPer1M: 1, estCostPerCallUsd: 0.01, default: tier === 'standard',
    })),
  })),
};

afterEach(() => { cleanup(); __setTestLocale('en'); apiFetch.mockReset(); });

const locales = [['es', es], ['zh', zh], ['en', en]] as const;

it('reads the sentences the API writes', () => {
  expect(DESCRIPTIONS).toHaveLength(3);
  expect(TAGLINES).toHaveLength(3);
  expect(DRILL_NONE).toBeTruthy();
  expect(DRILL_SOME).toBeTruthy();
});

describe.each(locales)('Settings in %s', (locale, messages) => {
  it('says the AI providers and models in that language', async () => {
    __setTestLocale(locale, messages as Record<string, unknown>);
    apiFetch.mockImplementation(async (path: string) => (path === '/ai/key/catalog' ? catalog : { configured: false, platformFallbackAvailable: false }));
    const { container } = render(<AiKeyCard />);
    await waitFor(() => expect(screen.getByTestId('ai-provider-openai')).toBeInTheDocument());
    const shown = container.textContent ?? '';
    const copy = (messages as any).settings.ai.catalog;
    for (const id of ['anthropic', 'openai', 'google'] as const) expect(shown).toContain(copy.description[id]);
    expect(shown).toContain(copy.tagline.standard);
    expect(shown).toContain(`${copy.tier.premium} — openai-model`);
    if (locale !== 'en') for (const sentence of [...DESCRIPTIONS, ...TAGLINES]) expect(shown).not.toContain(sentence);
    else for (const sentence of DESCRIPTIONS) expect(shown).toContain(sentence);
  });

  it.each([0, 2])('says the drill content line in that language (%i types)', async (count) => {
    __setTestLocale(locale, messages as Record<string, unknown>);
    const detail = count === 0 ? DRILL_NONE : DRILL_SOME.replace('${typesWithDrillContent}', String(count)).replace('${contentByType.length}', '6');
    apiFetch.mockResolvedValue({
      verdict: 'READY', score: 100, computedAt: '2026-12-26T00:00:00Z', items: [], contentByType: [],
      drillContent: { typesWithDrillContent: count, typesTotal: 6, detail },
    });
    render(<QueryClientProvider client={new QueryClient()}><EmergencyReadinessCard /></QueryClientProvider>);
    const line = await screen.findByTestId('readiness-drill-line');
    if (locale === 'en') expect(line).toHaveTextContent(detail);
    else {
      expect(line.textContent).not.toMatch(/alert types|drill content|standard message/i);
      if (count) expect(line.textContent).toContain(String(count));
    }
  });
});
