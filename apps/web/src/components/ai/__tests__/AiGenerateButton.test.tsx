/**
 * AiGenerateButton — discoverability proof (2026-05-29 audit §3).
 *
 * Pins the "Set up AI" affordance behavior:
 *   (a) When the tenant has NO AI provider (/ai/key → source:'none'),
 *       the button does NOT vanish — it renders an unobtrusive
 *       "Set up AI" LINK pointing at /[schoolId]/settings/ai, and it
 *       NEVER calls POST /ai/generate (so it can't 503).
 *   (b) When a provider IS configured (source:'platform'|'tenant') the
 *       real sparkle generate button renders.
 *   (c) Fail-open reconciliation — a status-fetch ERROR is treated as
 *       'none' (the safe affordance), not as a fully-active generate
 *       button (which previously 503'd for a no-key tenant).
 *
 * The status is cached at module scope, so each test clears it via the
 * component's __resetAiStatusCacheForTests() escape hatch (NOT
 * jest.resetModules — that pulls a duplicate React copy with a null
 * hook dispatcher and crashes render()).
 */
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';

// Network layer mocked; real component logic runs (that's what proves
// it hits /ai/key and — critically — does NOT hit /ai/generate).
const apiFetch = jest.fn();
jest.mock('@/lib/api-client', () => ({
  apiFetch: (path: string, opts?: any) => apiFetch(path, opts),
}));

// useParams supplies the tenant-scoped schoolId for the settings link.
jest.mock('next/navigation', () => ({
  useParams: () => ({ schoolId: 'school-1' }),
}));

// useTenantCopy is only read inside the modal; stub it so nothing in the
// component tree explodes when it mounts.
jest.mock('@/hooks/use-tenant-copy', () => ({
  useTenantCopy: () => ({ vertical: 'K12' }),
}));

import { AiGenerateButton, __resetAiStatusCacheForTests, intentPlaceholderKey } from '../AiGenerateButton';

async function renderButton(onPick = jest.fn()) {
  await act(async () => {
    render(<AiGenerateButton intent="announcement" onPick={onPick} />);
  });
  return onPick;
}

describe('AiGenerateButton — discoverability (§3)', () => {
  beforeEach(() => {
    apiFetch.mockReset();
    __resetAiStatusCacheForTests();
  });

  it('(a) source:none → renders "Set up AI" link to /[schoolId]/settings/ai and does NOT call /ai/generate', async () => {
    apiFetch.mockImplementation((path: string) => {
      if (path === '/ai/key') {
        return Promise.resolve({ usage: { source: 'none', used: 0, cap: null, resetAt: null } });
      }
      // Any /ai/generate call would be a regression.
      return Promise.resolve(null);
    });

    await renderButton();

    const link = await screen.findByTestId('ai-setup-affordance');
    expect(link).toBeInTheDocument();
    expect(link).toHaveTextContent(/Set up AI/i);
    // Tenant-scoped settings route.
    expect(link).toHaveAttribute('href', '/school-1/settings/ai');
    // It's a navigation link, not a generate trigger.
    expect(link.tagName).toBe('A');

    // The status endpoint was queried; generate was NEVER called.
    // (The apiFetch mock wrapper forwards a 2nd `opts` arg even when the
    // caller passes one — so match on the path arg only.)
    await waitFor(() =>
      expect(apiFetch.mock.calls.some(([p]) => p === '/ai/key')).toBe(true),
    );
    const calledGenerate = apiFetch.mock.calls.some(([p]) => p === '/ai/generate');
    expect(calledGenerate).toBe(false);
  });

  it('(b) source:platform → renders the real sparkle generate button (not the affordance)', async () => {
    apiFetch.mockImplementation((path: string) => {
      if (path === '/ai/key') {
        return Promise.resolve({ usage: { source: 'platform', used: 3, cap: 200, resetAt: null } });
      }
      return Promise.resolve(null);
    });

    await renderButton();

    // The generate button renders…
    expect(await screen.findByRole('button', { name: /AI/i })).toBeInTheDocument();
    // …and the setup affordance does NOT.
    expect(screen.queryByTestId('ai-setup-affordance')).toBeNull();
  });

  it('(c) status-fetch error → treated as none → shows "Set up AI", never the active generate button', async () => {
    apiFetch.mockImplementation((path: string) => {
      if (path === '/ai/key') return Promise.reject(new Error('network down'));
      return Promise.resolve(null);
    });

    await renderButton();

    // Fail-open reconciled: affordance, not a click→503 generate button.
    expect(await screen.findByTestId('ai-setup-affordance')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^AI$/i })).toBeNull();
    const calledGenerate = apiFetch.mock.calls.some(([p]) => p === '/ai/generate');
    expect(calledGenerate).toBe(false);
  });

  it('(d) cap-reached overlay "Open Settings" link is tenant-scoped (/[schoolId]/settings/ai, not a bare /settings that 404s)', async () => {
    apiFetch.mockImplementation((path: string) => {
      if (path === '/ai/key') {
        // Provider configured (platform) → the real generate modal path,
        // tenant at its monthly cap.
        return Promise.resolve({ usage: { source: 'platform', used: 200, cap: 200, resetAt: null } });
      }
      if (path === '/ai/generate') {
        // Server stamps the structured AI_CAP_REACHED code → modal flips
        // to the cap-reached upgrade overlay.
        return Promise.reject(Object.assign(new Error('monthly free AI cap'), { code: 'AI_CAP_REACHED' }));
      }
      return Promise.resolve(null);
    });

    await renderButton();

    // Open the generate modal.
    const openBtn = await screen.findByRole('button', { name: /AI/i });
    await act(async () => {
      fireEvent.click(openBtn);
    });

    // Enter context so the Generate button enables, then generate →
    // server reports the cap is reached.
    const textarea = await screen.findByRole('textbox');
    await act(async () => {
      fireEvent.change(textarea, { target: { value: 'Fall festival this Friday at 6pm' } });
    });
    const generateBtn = await screen.findByRole('button', { name: /Generate 3 options/i });
    await act(async () => {
      fireEvent.click(generateBtn);
    });

    // The cap overlay appears; its CTA must deep-link to the tenant-scoped
    // BYOK provider card (the whole point of the prompt is "connect your
    // own key"), NOT a bare /settings that 404s.
    const settingsLink = await screen.findByRole('link', { name: /Open Settings/i });
    expect(settingsLink).toHaveAttribute('href', '/school-1/settings/ai');
    // target/rel preserved.
    expect(settingsLink).toHaveAttribute('target', '_blank');
    expect(settingsLink).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('(e) 2026-10-12 — our key exists but no VenueOS + AI plan → an "Add AI" link to the billing plans, never /ai/generate', async () => {
    apiFetch.mockImplementation((path: string) => {
      if (path === '/ai/key') {
        return Promise.resolve({ usage: { source: 'none', used: 0, cap: null, resetAt: null, planRequired: true, aiAddonMonthlyCents: 500 } });
      }
      return Promise.resolve(null);
    });
    await renderButton();
    const link = await screen.findByTestId('ai-plan-affordance');
    expect(link).toHaveTextContent(/Add AI/);
    expect(link).toHaveAttribute('href', '/school-1/settings/billing#bill-plans');
    expect(screen.queryByTestId('ai-setup-affordance')).toBeNull();
    expect(apiFetch.mock.calls.some(([p]) => p === '/ai/generate')).toBe(false);
  });

  it('(f) a generate refused with AI_PLAN_REQUIRED → the AI plan upsell, not "used up"', async () => {
    apiFetch.mockImplementation((path: string) => {
      if (path === '/ai/key') return Promise.resolve({ usage: { source: 'platform', used: 0, cap: 500, resetAt: null } });
      if (path === '/ai/generate') {
        return Promise.reject(Object.assign(new Error('AI on VenueOS is part of the VenueOS + AI plan.'), { code: 'AI_PLAN_REQUIRED', status: 402 }));
      }
      return Promise.resolve(null);
    });
    await renderButton();
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: /AI/i }));
    });
    await act(async () => {
      fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Fall festival this Friday' } });
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: /Generate 3 options/i }));
    });
    const overlay = await screen.findByTestId('ai-plan-overlay');
    expect(overlay).toHaveTextContent("AI isn't on your plan");
    expect(screen.queryByText(/included AI is used up/i)).toBeNull();
  });
});

// 2026-12-05 — the example in the box fits the customer: a school asking for a quote is not shown a
// gym prompt, and a bar asking for an announcement is not shown a school one.
describe('AiGenerateButton — the example fits the customer type', () => {
  beforeEach(() => {
    apiFetch.mockReset();
    __resetAiStatusCacheForTests();
  });

  it('intentPlaceholderKey picks the vertical group; unknown industry is general', () => {
    expect(intentPlaceholderKey('quote', 'K12')).toBe('quote.school');
    expect(intentPlaceholderKey('quote', 'WORSHIP')).toBe('quote.worship');
    expect(intentPlaceholderKey('announcement', 'BAR')).toBe('announcement.food');
    expect(intentPlaceholderKey('ticker', 'FASHION')).toBe('ticker.retail');
    expect(intentPlaceholderKey('quote', 'GYM')).toBe('quote.fitness');
    expect(intentPlaceholderKey('quote', 'K12', false)).toBe('quote.general');
    expect(intentPlaceholderKey('quote', 'SOMETHING_NEW')).toBe('quote.general');
    expect(intentPlaceholderKey('menu_item', 'K12')).toBe('menu_item');
  });

  it('a school opening the quote sparkle sees a school example, not a gym one', async () => {
    apiFetch.mockImplementation((path: string) =>
      Promise.resolve(path === '/ai/key' ? { usage: { source: 'platform', used: 0, cap: 200, resetAt: null } } : null),
    );
    await act(async () => {
      render(<AiGenerateButton intent="quote" onPick={jest.fn()} />);
    });
    fireEvent.click(await screen.findByRole('button', { name: /AI/i }));
    const box = await screen.findByRole('textbox');
    expect(box.getAttribute('placeholder')).toMatch(/middle school students/);
    expect(box.getAttribute('placeholder')).not.toMatch(/cardio/i);
  });
});
