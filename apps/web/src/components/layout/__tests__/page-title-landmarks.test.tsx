/**
 * Every dashboard page has its own browser-tab title and exactly one `main`
 * landmark (WCAG 2.4.2 Page Titled; one main per page).
 *
 * Before: every tab read "VenueOS", and the root layout wrapped the whole app
 * in <main> while DashboardLayout rendered a second <main> inside it.
 */
import * as React from 'react';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { render } from '@testing-library/react';

let mockParams: Record<string, string> = {};
let mockPath = '/';
jest.mock('next/navigation', () => ({ useParams: () => mockParams, usePathname: () => mockPath }));
let mockBranding: { displayName?: string } | null | undefined;
jest.mock('@/hooks/use-api', () => ({ useTenantBranding: () => ({ data: mockBranding }) }));

import { RootContentFrame } from '@/components/layout/RootContentFrame';
import { useDashboardTitle } from '@/hooks/use-dashboard-title';
import { composePageTitle, pageTitleKeyFor } from '@/lib/page-title';

describe('one main landmark per page', () => {
  // The root layout is a server component that wraps EVERY route; it must not
  // hard-code a <main> of its own, or each dashboard page (DashboardLayout's
  // <main id="main-content">) has two, one nested in the other.
  it('the root layout delegates its wrapper to RootContentFrame, never a literal <main>', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../../app/layout.tsx'), 'utf8')
      .replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
    expect(src).not.toMatch(/<main[\s>]/);
    expect(src).toMatch(/<RootContentFrame[\s>]/);
  });

  it('on a dashboard route the frame is a plain wrapper, so the page holds exactly one main', () => {
    mockParams = { schoolId: 'lincoln' };
    const { container } = render(<RootContentFrame className="x"><main id="main-content">page</main></RootContentFrame>);
    expect(container.querySelectorAll('main')).toHaveLength(1);
    expect(container.firstElementChild?.tagName).toBe('DIV');
  });

  it('in the owner console the frame is a plain wrapper too: the console draws its own main', () => {
    mockParams = {};
    mockPath = '/super/customers';
    const { container } = render(<RootContentFrame className="x"><main id="main-content">page</main></RootContentFrame>);
    expect(container.querySelectorAll('main')).toHaveLength(1);
    mockPath = '/';
  });

  it('on any other route the frame itself is the main landmark', () => {
    mockParams = {};
    const { container } = render(<RootContentFrame className="x"><div>login form</div></RootContentFrame>);
    expect(container.querySelectorAll('main')).toHaveLength(1);
    expect(container.firstElementChild?.tagName).toBe('MAIN');
  });
});

describe('page titles', () => {
  it.each([
    ['/lincoln/dashboard', 'dashboard'],
    ['/lincoln/screens', 'screens'],
    ['/lincoln/screens/sync-calibrate', 'syncCalibrate'],
    ['/lincoln/assets/review', 'assetReview'],
    ['/lincoln/templates/builder/abc', 'templateEditor'],
    ['/lincoln/playlists/pl-1', 'playlist'],
    ['/lincoln/settings/emergency', 'settings'],
    ['/lincoln/audit', 'activity'],
    ['/lincoln/analytics', 'proofOfPlay'],
    ['/lincoln/emergency/broadcast', 'broadcast'],
    ['/lincoln/sports/g1', 'game'],
    ['/lincoln/floor-plans/f1', 'floorPlans'],
  ])('%s → %s', (path, key) => {
    expect(pageTitleKeyFor(path)).toBe(key);
  });

  it('an unknown path names no page rather than a wrong one', () => {
    expect(pageTitleKeyFor('/lincoln/something-new')).toBeNull();
    expect(pageTitleKeyFor('/lincoln')).toBeNull();
  });

  it('composes page · organisation · product, dropping absent parts', () => {
    expect(composePageTitle('Screens', 'Lincoln Elementary', 'VenueOS')).toBe('Screens · Lincoln Elementary · VenueOS');
    expect(composePageTitle('Screens', '', 'VenueOS')).toBe('Screens · VenueOS');
    expect(composePageTitle(null, 'Lincoln Elementary', 'VenueOS')).toBe('Lincoln Elementary · VenueOS');
    expect(composePageTitle('Screens', 'VenueOS', 'VenueOS')).toBe('Screens · VenueOS');
  });

  function Probe({ path }: { path: string }) {
    useDashboardTitle(path);
    return null;
  }

  it('the dashboard chrome writes the localized page name and the organisation into the tab title', () => {
    mockBranding = { displayName: 'Lincoln Elementary' };
    document.title = 'VenueOS';
    const { rerender } = render(<Probe path="/lincoln/screens" />);
    expect(document.title).toBe('Screens · Lincoln Elementary · VenueOS');
    rerender(<Probe path="/lincoln/playlists" />);
    expect(document.title).toBe('Playlists · Lincoln Elementary · VenueOS');
  });

  it('puts the page title back when the framework later rewrites <title> (streamed metadata)', async () => {
    mockBranding = { displayName: 'Lincoln Elementary' };
    render(<Probe path="/lincoln/screens" />);
    document.title = 'VenueOS';
    await new Promise((r) => setTimeout(r, 0));
    expect(document.title).toBe('Screens · Lincoln Elementary · VenueOS');
  });

  it('before branding loads, the title still names the page', () => {
    mockBranding = undefined;
    render(<Probe path="/lincoln/account" />);
    expect(document.title).toBe('My account · VenueOS');
  });
});
