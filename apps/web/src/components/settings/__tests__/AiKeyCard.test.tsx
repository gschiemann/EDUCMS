/**
 * A location with no AI key of its own uses its organisation's (2026-09-22). Settings must say so —
 * before this, Greg's RIOT locations showed "free trial" while every AI call there quietly ran on
 * our key instead of the OpenAI key he had saved on RIOT Las Vegas - Downtown.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

jest.mock('next-intl', () => ({
  // Render the key path itself so assertions do not depend on copy.
  useTranslations: () => (k: string, vals?: any) => (vals ? `${k}:${JSON.stringify(vals)}` : k),
  useLocale: () => 'en',
}));
jest.mock('next/navigation', () => ({ useParams: () => ({ schoolId: 'lincoln' }) }));

const apiFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({
  apiFetch: (...a: any[]) => apiFetch(...a),
}));
jest.mock('@/components/ui/app-dialog', () => ({ appConfirm: jest.fn(async () => true) }));

import { AiKeyCard, aiKeyBanner, preferredProvider } from '../AiKeyCard';

const catalog = {
  providers: [
    { id: 'openai', label: 'OpenAI', description: '', getKeyUrl: '', models: [{ id: 'gpt-6-sol', label: 'GPT-6 Sol', tagline: '', inputPer1M: 2, outputPer1M: 10, estCostPerCallUsd: 0.05 }] },
  ],
};

function mockStatus(status: Record<string, unknown>) {
  apiFetch.mockImplementation(async (path: string) => {
    if (path === '/ai/key/catalog') return catalog;
    if (path === '/ai/key') return status;
    return {};
  });
}

const notConfigured = {
  configured: false, provider: null, model: null, keyMask: null, setAt: null, setByUserId: null,
  platformFallbackAvailable: true,
};

describe('AiKeyCard — a location covered by its organisation\'s key', () => {
  beforeEach(() => apiFetch.mockReset());

  it('says whose key is in use, with vendor and model — and hides the free-trial banner', async () => {
    mockStatus({ ...notConfigured, inheritedFrom: { tenantName: 'RIOT Las Vegas - Downtown', provider: 'openai', model: 'gpt-6-sol' } });
    render(<AiKeyCard />);
    await waitFor(() =>
      expect(
        screen.getByText('settings.ai.inheritedBanner:{"org":"RIOT Las Vegas - Downtown","details":"OpenAI · GPT-6 Sol"}'),
      ).toBeTruthy(),
    );
    expect(screen.queryByText('settings.ai.freeTrialBanner')).toBeNull();
    expect(screen.queryByText('settings.ai.addKeyBanner')).toBeNull();
  });

  it('a location in a free trial with no key anywhere still shows the free-trial banner', async () => {
    mockStatus({ ...notConfigured, inheritedFrom: null, usage: { source: 'platform', plan: 'trial' } });
    render(<AiKeyCard />);
    await waitFor(() => expect(screen.getByText('settings.ai.freeTrialBanner')).toBeTruthy());
    expect(screen.queryByText(/settings\.ai\.inheritedBanner/)).toBeNull();
  });
});

// The line an organisation with no key of its own reads is worded for its plan: "free trial" is
// said only to an organisation that is in one.
describe('AiKeyCard — the no-key banner says what is true for the plan', () => {
  beforeEach(() => apiFetch.mockReset());

  const TRIAL = 'settings.ai.freeTrialBanner';
  const INCLUDED = 'settings.ai.planIncludedBanner';
  const PLATFORM = 'settings.ai.platformKeyBanner';
  const ADD_KEY = 'settings.ai.addKeyBanner';
  const PLAN_REQUIRED = /^settings\.ai\.planRequiredBanner/;
  const ALL = [TRIAL, INCLUDED, PLATFORM, ADD_KEY, PLAN_REQUIRED];

  /** Every text node in the card that is exactly one of the banner lines. */
  function linesShown(): Array<string | RegExp> {
    const card = screen.getByTestId('ai-key-section');
    const texts: string[] = [];
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n.textContent || '');
    return ALL.filter((line) => texts.some((t) => (typeof line === 'string' ? t === line : line.test(t))));
  }

  async function shows(status: Record<string, unknown>, only: string | RegExp) {
    mockStatus({ ...notConfigured, inheritedFrom: null, ...status });
    render(<AiKeyCard />);
    // Wait for the status read to land (some banner line appears), then require exactly the one.
    await waitFor(() => expect(linesShown().length).toBeGreaterThan(0));
    expect(linesShown().map(String)).toEqual([String(only)]);
    return screen.getByTestId('ai-key-section');
  }

  it('free trial → the trial sentence', async () => {
    await shows({ usage: { source: 'platform', plan: 'trial' } }, TRIAL);
  });

  it('VenueOS + AI plan → "included in your plan", never "free trial"', async () => {
    await shows({ usage: { source: 'platform', plan: 'ai' } }, INCLUDED);
  });

  it('a plan without AI → the price and a link to the plans, never "free trial"', async () => {
    const card = await shows(
      { usage: { source: 'none', plan: 'none', planRequired: true, aiAddonMonthlyCents: 500 } },
      PLAN_REQUIRED,
    );
    expect(card.textContent).toContain('settings.ai.planRequiredBanner:{"price":"$5"}');
    const link = screen.getByText('settings.ai.planRequiredLink').closest('a');
    expect(link?.getAttribute('href')).toBe('/lincoln/settings/billing#bill-plans');
  });

  it('our key, plan not reported → says AI works, with no plan or trial wording', async () => {
    await shows({ usage: { source: 'platform' } }, PLATFORM);
  });

  it('no usage in the answer at all → the same plan-free sentence', async () => {
    await shows({}, PLATFORM);
  });

  it('no key of ours on this deploy → add a key', async () => {
    await shows({ platformFallbackAvailable: false, usage: { source: 'none' } }, ADD_KEY);
  });

  it('a key of ours exists but none serves this organisation → add a key, not "AI works"', async () => {
    await shows({ usage: { source: 'none' } }, ADD_KEY);
  });

  it('an organisation with its own key, or covered by the one above it, gets no banner', () => {
    const base = { ...notConfigured, usage: { source: 'platform' as const, plan: 'trial' as const } };
    expect(aiKeyBanner({ ...base, configured: true })).toBeNull();
    expect(aiKeyBanner({ ...base, inheritedFrom: { tenantName: 'District', provider: 'openai', model: 'm' } })).toBeNull();
    expect(aiKeyBanner(null)).toBeNull();
  });
});

// 2026-09-23 — whose key draws the AI boards changes with the key: Settings → AI's boards card
// ("14 of 20 left" ↔ "no board limit") re-reads its line when one is saved or removed.
describe('AiKeyCard — tells the page a key changed', () => {
  beforeEach(() => apiFetch.mockReset());

  async function typeKeyAndSave() {
    await waitFor(() => expect(screen.getByText('settings.ai.testAndSave')).toBeTruthy());
    const input = document.querySelector('input[autocomplete="off"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'sk-test-0123456789' } });
    // The save's awaits (test the key, reload the status) resolve inside act.
    await act(async () => {
      fireEvent.click(screen.getByText('settings.ai.testAndSave'));
    });
  }

  it('a saved key → onKeyChanged, once', async () => {
    mockStatus({ ...notConfigured, inheritedFrom: null });
    const onKeyChanged = jest.fn();
    render(<AiKeyCard onKeyChanged={onKeyChanged} />);
    await typeKeyAndSave();
    await waitFor(() => expect(onKeyChanged).toHaveBeenCalledTimes(1));
    expect(apiFetch).toHaveBeenCalledWith('/ai/key', expect.objectContaining({ method: 'POST' }));
  });

  it('a key the provider rejected changes nothing — no call', async () => {
    apiFetch.mockImplementation(async (path: string, opts?: { method?: string }) => {
      if (path === '/ai/key/catalog') return catalog;
      if (path === '/ai/key' && opts?.method === 'POST') throw new Error('That key was rejected by the provider.');
      if (path === '/ai/key') return { ...notConfigured, inheritedFrom: null };
      return {};
    });
    const onKeyChanged = jest.fn();
    render(<AiKeyCard onKeyChanged={onKeyChanged} />);
    await typeKeyAndSave();
    await waitFor(() => expect(screen.getByText('That key was rejected by the provider.')).toBeTruthy());
    await waitFor(() => expect(screen.getByText('settings.ai.testAndSave')).toBeTruthy()); // settled
    expect(onKeyChanged).not.toHaveBeenCalled();
  });
});

// The form never starts on Anthropic (2026-12-05): an Anthropic key has no image model and would put
// board design on Claude. It starts on a vendor that keeps every feature, and says what each enables.
describe('AiKeyCard — which vendor the form starts on', () => {
  beforeEach(() => apiFetch.mockReset());

  const model = (id: string) => ({ id, label: id, tagline: '', inputPer1M: 1, outputPer1M: 5, estCostPerCallUsd: 0.01 });
  const threeVendors = {
    providers: [
      { id: 'anthropic', label: 'Anthropic', description: '', getKeyUrl: '', models: [model('claude-x')] },
      { id: 'openai', label: 'OpenAI', description: '', getKeyUrl: '', models: [model('gpt-6-sol')] },
      { id: 'google', label: 'Google', description: '', getKeyUrl: '', models: [model('gem-x')] },
    ],
  };
  const radio = (id: string) => screen.getByDisplayValue(id) as HTMLInputElement;

  it('preferredProvider: OpenAI, then Google, never Anthropic first', () => {
    expect(preferredProvider(threeVendors.providers as any)).toBe('openai');
    expect(preferredProvider([{ id: 'anthropic' }, { id: 'google' }])).toBe('google');
    expect(preferredProvider([])).toBe('openai');
  });

  it('with no key saved, OpenAI is selected and each card says what its key turns on', async () => {
    apiFetch.mockImplementation(async (path: string) => {
      if (path === '/ai/key/catalog') return threeVendors;
      if (path === '/ai/key') return { ...notConfigured, inheritedFrom: null };
      return {};
    });
    render(<AiKeyCard />);
    await waitFor(() => expect(radio('openai').checked).toBe(true));
    expect(radio('anthropic').checked).toBe(false);
    expect(screen.getByTestId('ai-provider-enables-anthropic').textContent).toBe('settings.ai.enables.anthropic');
    expect(screen.getByTestId('ai-provider-enables-openai').textContent).toBe('settings.ai.enables.openai');
    expect(screen.getByTestId('ai-provider-enables-google').textContent).toBe('settings.ai.enables.google');
  });

  it('a saved Anthropic key stays selected when it is replaced', async () => {
    apiFetch.mockImplementation(async (path: string) => {
      if (path === '/ai/key/catalog') return threeVendors;
      if (path === '/ai/key') return { ...notConfigured, provider: 'anthropic', model: 'claude-x', inheritedFrom: null };
      return {};
    });
    render(<AiKeyCard />);
    await waitFor(() => expect(radio('anthropic').checked).toBe(true));
  });
});

describe('AiKeyCard — nothing typed or chosen is overwritten by an answer', () => {
  const two = {
    providers: [{ ...catalog.providers[0], models: [
      catalog.providers[0].models[0],
      { ...catalog.providers[0].models[0], id: 'gpt-6-mini', label: 'GPT-6 Mini' },
    ] }],
  };
  const connected = {
    ...notConfigured, configured: true, provider: 'openai', model: 'gpt-6-sol', keyMask: 'sk-...1', inheritedFrom: null,
  };
  beforeEach(() => apiFetch.mockReset());

  it('the form is off while the key is being tested and saved', async () => {
    apiFetch.mockImplementation((path: string, init?: { method?: string }) => {
      if (init?.method === 'POST') return new Promise(() => {});
      return Promise.resolve(path === '/ai/key/catalog' ? two : notConfigured);
    });
    render(<AiKeyCard />);
    const input = await waitFor(() => {
      const el = document.querySelector<HTMLInputElement>('#ai-api-key');
      expect(el).not.toBeNull();
      return el!;
    });
    fireEvent.change(input, { target: { value: 'test-key-for-this-suite' } });
    fireEvent.click(screen.getByText('settings.ai.testAndSave'));
    await waitFor(() => expect(input.disabled).toBe(true));
    expect(document.querySelector<HTMLSelectElement>('#ai-model-new')!.disabled).toBe(true);
    for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="ai-provider"]')) expect(radio.disabled).toBe(true);
  });

  it('after switching the model, Replace key shows the new one', async () => {
    apiFetch.mockImplementation(async (path: string) => {
      if (path === '/ai/key/catalog') return two;
      if (path === '/ai/key/model') return { ok: true, provider: 'openai', model: 'gpt-6-mini' };
      return connected;
    });
    render(<AiKeyCard />);
    const current = await waitFor(() => {
      const el = document.querySelector<HTMLSelectElement>('#ai-model-current');
      expect(el).not.toBeNull();
      return el!;
    });
    await act(async () => { fireEvent.change(current, { target: { value: 'gpt-6-mini' } }); });
    fireEvent.click(screen.getByText('settings.ai.replaceKey'));
    expect(document.querySelector<HTMLSelectElement>('#ai-model-new')!.value).toBe('gpt-6-mini');
  });
});

