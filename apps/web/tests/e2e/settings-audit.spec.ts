/**
 * Settings on a phone, page by page (redesign R8, 2026-12-04).
 *
 * Every Settings page is opened on an iPhone 15 in English, Spanish and
 * Chinese and measured, not looked at:
 *
 *   - no control a finger has to hit is under 44 × 44 px
 *   - the page does not scroll sideways
 *   - no heading, label, button or tab is cut off (Spanish runs ~25 % longer
 *     than English; that is where a fixed-width button clips)
 *   - no text is under 12 px
 *   - the first control is on the first screen
 *
 * What is NOT measured, on purpose:
 *   - a link inside a sentence ("Learn more"): WCAG 2.5.8 exempts inline
 *     targets, and padding one to 44 px would tear the line apart;
 *   - a value the customer typed (a name, an address, an e-mail) that is
 *     shortened with an ellipsis — that is the design, and the full value is
 *     one tap away;
 *   - the Emergency page's first control and its controls' sizes: that page's
 *     content changes only through the life-safety route (owner decision 8),
 *     so its numbers are RECORDED here (`test.info().annotations`) and not
 *     failed. Its sideways scroll is still checked.
 *
 * Every API call is mocked (helpers/settings-mock.ts); the mock refuses every
 * alert action.
 */
import { test, expect, devices, type Page } from '@playwright/test';
import { installMocks } from './helpers/settings-mock';
import { E2E_ORIGIN } from './helpers/e2e-origin';
import { personaFromId } from './helpers/settings-personas';

const { defaultBrowserType: _engine, ...IPHONE_15 } = devices['iPhone 15'];
void _engine;

const TAP = 44;
const TEXT_FLOOR = 12;
const LOCALES = ['en', 'es', 'zh'] as const;

interface AuditPage {
  /** Path under `/[schoolId]/`. */
  path: string;
  persona: string;
  /** Life-safety page: measured and recorded, not failed (see the header). */
  recordOnly?: boolean;
}

const PAGES: AuditPage[] = [
  { path: 'settings', persona: 'k12-org' },
  { path: 'settings/branding', persona: 'k12-org' },
  { path: 'settings/organization', persona: 'k12-org' },
  { path: 'settings/locations', persona: 'k12-org' },
  { path: 'settings/screens', persona: 'k12-org' },
  { path: 'settings/sports', persona: 'k12-org' },
  { path: 'settings/emergency', persona: 'k12-org', recordOnly: true },
  { path: 'settings/people', persona: 'k12-org' },
  { path: 'settings/people/sso', persona: 'k12-org' },
  { path: 'settings/integrations', persona: 'k12-org' },
  { path: 'settings/ai', persona: 'k12-org' },
  { path: 'settings/pos', persona: 'restaurant-org' },
  { path: 'settings/streaming', persona: 'k12-org' },
  { path: 'settings/integrations/clever', persona: 'k12-org' },
  { path: 'settings/billing', persona: 'k12-single' },
  { path: 'settings/support-access', persona: 'k12-org' },
  { path: 'settings/developer', persona: 'k12-org' },
  { path: 'account', persona: 'k12-org' },
];

const testInfoProject = () => test.info().project.name;

interface Finding { what: string; detail: string }
interface Measured {
  small: Finding[];
  clipped: Finding[];
  tiny: Finding[];
  firstControlTop: number | null;
  firstControl: string;
  scrollWidth: number;
  clientWidth: number;
}

async function measure(page: Page): Promise<Measured> {
  return page.evaluate(({ TAP, TEXT_FLOOR }) => {
    const root =
      document.querySelector<HTMLElement>('[data-testid="settings-shell"]') ??
      document.querySelector<HTMLElement>('#main-content') ??
      document.body;
    const content = document.querySelector<HTMLElement>('[data-testid="settings-content"]') ?? root;
    const name = (el: Element) =>
      (el.getAttribute('aria-label') || (el as HTMLElement).innerText || el.getAttribute('placeholder') || el.getAttribute('name') || (el.id ? '#' + el.id : '') || `${el.tagName.toLowerCase()}[${el.getAttribute('type') ?? ''}]`)
        .replace(/\s+/g, ' ').trim().slice(0, 48);
    const shown = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      // Under 4 px is a screen-reader-only element (the skip link), not a target.
      if (r.width < 4 || r.height < 4) return false;
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false;
      // Inside a closed <details>, or scrolled out of a clipped parent.
      for (let p: HTMLElement | null = el; p; p = p.parentElement) {
        if (p.getAttribute('aria-hidden') === 'true') return false;
        if (p.tagName === 'DETAILS' && !(p as HTMLDetailsElement).open && !(el.tagName === 'SUMMARY' && el.parentElement === p)) return false;
      }
      return true;
    };
    /** A link that sits in a sentence: its parent has text of its own. */
    const inline = (el: HTMLElement) => {
      if (el.tagName !== 'A' && el.tagName !== 'BUTTON') return false;
      if (!['inline', 'inline-flex', 'inline-block'].includes(getComputedStyle(el).display)) return false;
      const parent = el.parentElement;
      if (!parent) return false;
      return [...parent.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 1);
    };

    const out = { small: [] as { what: string; detail: string }[], clipped: [] as { what: string; detail: string }[], tiny: [] as { what: string; detail: string }[],
      firstControlTop: null as number | null, firstControl: '', scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth };

    // ── Tap targets ────────────────────────────────────────────────────────
    const controls = [...root.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, summary, [role="switch"], [role="radio"], [role="tab"], [role="checkbox"], [role="menuitem"]')];
    for (const el of controls) {
      if ((el as HTMLButtonElement).disabled) continue;
      if (el instanceof HTMLInputElement && el.type === 'hidden') continue;
      if (!shown(el)) continue;
      if (content.contains(el) && out.firstControlTop === null) {
        out.firstControlTop = Math.round(el.getBoundingClientRect().top + window.scrollY);
        out.firstControl = name(el);
      }
      if (inline(el)) continue;
      // A native checkbox or radio is hit through its label.
      let target: HTMLElement = el;
      if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio' || el.type === 'file' || el.type === 'color')) {
        target = el.closest('label') ?? (el.id ? document.querySelector<HTMLElement>(`label[for="${el.id}"]`) : null) ?? el;
      }
      const r = target.getBoundingClientRect();
      if (Math.round(r.height) < TAP || Math.round(r.width) < TAP) {
        out.small.push({ what: name(el), detail: `${el.tagName.toLowerCase()} ${Math.round(r.width)}×${Math.round(r.height)}` });
      }
    }

    // ── Clipped interface text ─────────────────────────────────────────────
    const labelled = [...root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, label, button, summary, legend, [role="tab"], a[href]')];
    for (const el of labelled) {
      if (!shown(el) || el.hasAttribute('data-user-value') || el.closest('[data-user-value]')) continue;
      const boxes = [el, ...el.querySelectorAll<HTMLElement>('*')];
      for (const b of boxes) {
        if (b.hasAttribute('data-user-value')) continue;
        const s = getComputedStyle(b);
        if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
        if (!(b.innerText ?? '').trim()) continue;
        if (b.scrollWidth > b.clientWidth + 1 || (s.overflowY !== 'visible' && s.overflowY !== 'auto' && s.overflowY !== 'scroll' && b.scrollHeight > b.clientHeight + 2)) {
          out.clipped.push({ what: name(el), detail: `${b.tagName.toLowerCase()} needs ${b.scrollWidth}×${b.scrollHeight}, has ${b.clientWidth}×${b.clientHeight}` });
          break;
        }
      }
    }

    // ── Text floor ─────────────────────────────────────────────────────────
    const seen = new Set<string>();
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = (n.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (text.length < 2) continue;
      const el = n.parentElement;
      if (!el || !shown(el)) continue;
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size < TEXT_FLOOR - 0.01) {
        const key = `${text.slice(0, 40)}|${size}`;
        if (!seen.has(key)) { seen.add(key); out.tiny.push({ what: text.slice(0, 48), detail: `${size}px` }); }
      }
    }
    return out;
  }, { TAP, TEXT_FLOOR });
}

const list = (items: Finding[]) => items.map((f) => `\n    · ${f.what} — ${f.detail}`).join('');

test.describe('Settings on a phone, page by page', () => {
  test.use({ ...IPHONE_15 });

  for (const target of PAGES) {
    for (const locale of LOCALES) {
      test(`${target.path} (${locale}): tap targets, no sideways scroll, nothing cut off, first control on the first screen`, async ({ page, context }) => {
        const persona = personaFromId(target.persona);
        await installMocks(page, persona);
        await context.addCookies([{ name: 'venueos_locale', value: locale, url: E2E_ORIGIN }]);
        await page.goto(`/${persona.tenant.slug}/${target.path}`);
        await expect(page.locator('main').first()).toBeVisible();
        await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
        // The shell picks its phone layout after it has measured the screen.
        if (target.path.startsWith('settings/')) await expect(page.getByTestId('settings-shell')).toHaveAttribute('data-layout', 'phone');
        await expect(page.locator('html')).toHaveAttribute('lang', new RegExp(`^${locale}`));

        const screenHeight = page.viewportSize()!.height;
        // A page draws its first control once its own data is in; wait for the settled page.
        if (!target.recordOnly) {
          await expect
            .poll(async () => (await measure(page)).firstControlTop ?? Number.POSITIVE_INFINITY, { message: `first control top vs the ${screenHeight}px screen` })
            .toBeLessThan(screenHeight);
        } else {
          await page.waitForTimeout(500);
        }
        const m = await measure(page);

        expect(m.scrollWidth, `page scroll width vs the ${m.clientWidth}px viewport`).toBeLessThanOrEqual(m.clientWidth + 1);

        if (target.recordOnly) {
          test.info().annotations.push({
            type: 'recorded, not failed (life-safety page)',
            description: `first control at ${m.firstControlTop}px of ${screenHeight}px ("${m.firstControl}"); ${m.small.length} control(s) under ${TAP}px; ${m.clipped.length} clipped; ${m.tiny.length} under ${TEXT_FLOOR}px`,
          });
          return;
        }
        test.info().annotations.push({ type: 'first control', description: `${m.firstControlTop}px of ${screenHeight}px ("${m.firstControl}")` });
        // The handoff's phone measurements are read from this line.
        console.log(`[settings-audit] ${target.path} ${locale} ${testInfoProject()} first control ${m.firstControlTop}px of ${screenHeight}px`);
        expect.soft(m.small, `controls under ${TAP}px:${list(m.small)}`).toEqual([]);
        expect.soft(m.clipped, `cut-off text:${list(m.clipped)}`).toEqual([]);
        expect.soft(m.tiny, `text under ${TEXT_FLOOR}px:${list(m.tiny)}`).toEqual([]);
        expect(m.firstControlTop, `first control ("${m.firstControl}")`).not.toBeNull();
        expect(m.firstControlTop!, `first control ("${m.firstControl}") top vs the ${screenHeight}px screen`).toBeLessThan(screenHeight);
      });
    }
  }
});
