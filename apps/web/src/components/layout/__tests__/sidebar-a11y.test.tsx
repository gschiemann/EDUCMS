/**
 * The desktop sidebar's accessibility contract, against the real Sidebar.
 *
 * - The current page is exposed as aria-current="page". It is announced, and
 *   it is what the forced-colors (Windows high-contrast) rule in globals.css
 *   keys on: the tint pill and brand bar that mark it visually both vanish in
 *   that mode.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { act, render, screen } from '@testing-library/react';

jest.mock('next/navigation', () => ({
  usePathname: () => '/school-1/screens',
  useParams: () => ({ schoolId: 'school-1' }),
}));
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, ...props }: { children?: React.ReactNode } & Record<string, unknown>) => <a {...props}>{children}</a>,
}));
jest.mock('@/hooks/use-api', () => ({
  useTenantBranding: () => ({ data: undefined }),
  useTenantStatus: () => ({ data: {} }),
  usePendingAssets: () => ({ data: [] }),
  useSubmissions: () => ({ data: [] }),
}));
jest.mock('@/hooks/use-tenant-copy', () => ({
  useTenantCopy: () => ({ vertical: 'K12', roleLabel: (r: string) => r }),
}));
jest.mock('@/components/emergency/EmergencyTriggerModal', () => ({ EmergencyTriggerModal: () => null }));

import { Sidebar } from '../Sidebar';
import { useAppStore } from '@/lib/store';

function seed() {
  act(() => {
    useAppStore.setState({
      user: { id: 'u1', email: 'a', role: 'SCHOOL_ADMIN', tenantId: 't1' } as never,
      activeTenant: 'school-1',
      overlayOpenCount: 0,
      mobileSidebarOpen: false,
      isEmergencyActive: false,
      emergencyDrillOnly: null,
    });
  });
}

describe('current page', () => {
  it('the link for the page you are on, and only that one, carries aria-current="page"', () => {
    seed();
    render(<Sidebar />);
    const nav = screen.getByRole('complementary');
    const current = Array.from(nav.querySelectorAll('[aria-current="page"]'));
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveTextContent('Screens');
    expect(screen.getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current');
  });
});

describe('the closed phone drawer is out of reach', () => {
  const setWidth = (w: number) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
    window.dispatchEvent(new Event('resize'));
  };
  afterEach(() => act(() => setWidth(1024)));

  it('below md, closed: hidden from assistive tech AND inert, so Tab cannot walk into it', () => {
    setWidth(390);
    seed();
    render(<Sidebar />);
    const aside = document.querySelector('aside')!;
    expect(aside).toHaveAttribute('aria-hidden', 'true');
    expect(aside).toHaveAttribute('inert');
  });

  it('follows the viewport: widening to desktop makes it a live navigation rail again', () => {
    setWidth(390);
    seed();
    render(<Sidebar />);
    act(() => setWidth(1280));
    const aside = document.querySelector('aside')!;
    expect(aside).not.toHaveAttribute('inert');
    expect(aside).not.toHaveAttribute('aria-hidden');
  });

  it('its landmark name is localized, not hard-coded English', () => {
    seed();
    render(<Sidebar />);
    expect(screen.getByRole('complementary', { name: 'Primary navigation' })).toBeInTheDocument();
  });
});

describe('forced-colors (high contrast) styling', () => {
  const css = fs.readFileSync(path.join(__dirname, '../../../app/globals.css'), 'utf8');
  const block = css.slice(css.indexOf('@media (forced-colors: active)'));

  it('marks every selected state the dashboard exposes, scoped to the dashboard chrome', () => {
    expect(css).toContain('@media (forced-colors: active)');
    expect(block).toContain('body:has([data-dashboard-chrome])');
    for (const sel of ['[aria-current="page"]', '[role="tab"][aria-selected="true"]', '[role="radio"][aria-checked="true"]', '[role="switch"][aria-checked="true"]', '[aria-pressed="true"]']) {
      expect(block).toContain(sel);
    }
    expect(block).toMatch(/outline:\s*2px solid Highlight/);
  });

  it('leaves the alert path alone: the trigger dialog, its LIVE/DRILL switch and the emergency overlay', () => {
    for (const id of ['emergency-trigger-dialog', 'emergency-mode-switch', 'emergency-overlay']) {
      expect(block).toContain(`[data-testid="${id}"]`);
    }
  });

  it('the dashboard chrome carries the scope attribute; the /panic page does not', () => {
    const layout = fs.readFileSync(path.join(__dirname, '../DashboardLayout.tsx'), 'utf8');
    expect(layout).toMatch(/data-dashboard-chrome=""/);
    const panic = fs.readFileSync(path.join(__dirname, '../../../app/panic/page.tsx'), 'utf8');
    expect(panic).not.toContain('data-dashboard-chrome');
  });
});
