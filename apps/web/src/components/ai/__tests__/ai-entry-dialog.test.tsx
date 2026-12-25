/**
 * The Templates page's "Generate with AI" entry (2026-12-05): an organisation whose AI on our key
 * is held back only by the plan is offered the existing add-on (AiPlanUpsell) — never a dialog
 * that tells an administrator to ask an administrator.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

const apiFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({ apiFetch: (...a: unknown[]) => apiFetch(...a) }));
jest.mock('next/navigation', () => ({ useParams: () => ({ schoolId: 'taco' }), usePathname: () => '/taco/templates' }));

import {
  getAiStatusSource,
  aiStatusPlanRequired,
  aiStatusAddonCents,
  __resetAiStatusCacheForTests,
} from '../AiGenerateButton';
import { AiPlanUpsellDialog, aiEntryAction } from '../AiPlanUpsellDialog';

beforeEach(() => {
  apiFetch.mockReset();
  __resetAiStatusCacheForTests();
});

describe('aiEntryAction', () => {
  it('opens the generator whenever a key is usable', () => {
    expect(aiEntryAction('platform', false)).toBe('open');
    expect(aiEntryAction('tenant', false)).toBe('open');
  });
  it('offers the add-on when only the plan holds our key back', () => {
    expect(aiEntryAction('none', true)).toBe('upsell');
  });
  it('points at Settings → AI when there is no key at all', () => {
    expect(aiEntryAction('none', false)).toBe('notEnabled');
  });
});

describe('the cached /ai/key status feeds the entry decision', () => {
  it('a plan-required account resolves to the upsell with the API price', async () => {
    apiFetch.mockResolvedValue({ usage: { source: 'none', planRequired: true, aiAddonMonthlyCents: 700 } });
    const src = await getAiStatusSource();
    expect(aiEntryAction(src, aiStatusPlanRequired())).toBe('upsell');
    expect(aiStatusAddonCents()).toBe(700);
  });
  it('a deploy with no key resolves to notEnabled', async () => {
    apiFetch.mockResolvedValue({ usage: { source: 'none' } });
    const src = await getAiStatusSource();
    expect(aiEntryAction(src, aiStatusPlanRequired())).toBe('notEnabled');
    expect(aiStatusAddonCents()).toBeUndefined();
  });
});

describe('AiPlanUpsellDialog', () => {
  it('upsell: the existing Add AI (billing) and own-key links, the API price, no "ask your administrator"', () => {
    const onClose = jest.fn();
    render(<AiPlanUpsellDialog mode="upsell" addonCents={500} onClose={onClose} />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText("AI isn't on your plan")).toBeInTheDocument();
    const add = screen.getByTestId('ai-plan-upsell-add');
    expect(add.getAttribute('href')).toContain('/taco/settings/billing');
    expect(add.textContent).toContain('$5');
    expect(screen.getByTestId('ai-plan-upsell-own-key').getAttribute('href')).toBe('/taco/settings/ai');
    expect(document.body.textContent).not.toMatch(/administrator/i);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });
  it('notEnabled: one link to Settings → AI, Escape closes', () => {
    const onClose = jest.fn();
    render(<AiPlanUpsellDialog mode="notEnabled" onClose={onClose} />);
    expect(screen.getByText("AI isn't set up yet")).toBeInTheDocument();
    expect(screen.getByTestId('ai-entry-own-key').getAttribute('href')).toBe('/taco/settings/ai');
    expect(screen.queryByTestId('ai-plan-upsell-add')).toBeNull();
    expect(document.body.textContent).not.toMatch(/administrator/i);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
});
