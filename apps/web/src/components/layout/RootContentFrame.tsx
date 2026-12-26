'use client';

import { useParams, usePathname } from 'next/navigation';

/**
 * The root layout's content wrapper. It is the page's `main` landmark on every
 * route EXCEPT the tenant dashboard (`/[schoolId]/*`) and the owner console
 * (`/super`, BusinessWorkspaceShell), whose frames do it. DashboardLayout
 * renders its own `<main id="main-content">` around the page body and keeps the
 * sidebar and top bar outside it. Rendering `<main>` here too nested one main
 * inside another on every dashboard page (two main landmarks; the outer one
 * swallowed the navigation).
 *
 * `useParams()` and `usePathname()` answer the same on the server and on the first client render,
 * so the element type never changes during hydration. Moving between a
 * dashboard route and any other route replaces the page tree anyway.
 */
export function RootContentFrame({ className, children }: { className: string; children: React.ReactNode }) {
  const params = useParams();
  const dashboard = typeof params?.schoolId === 'string' && params.schoolId !== '';
  const console = /^\/super(\/|$)/.test(usePathname() || '');
  return dashboard || console
    ? <div className={className}>{children}</div>
    : <main className={className}>{children}</main>;
}
