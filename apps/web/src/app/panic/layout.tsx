import type { Metadata, Viewport } from 'next';

export const metadata: Metadata = {
  title: 'EMERGENCY TRG',
  description: 'Emergency facility broadcast override',
  manifest: '/manifest-panic.json',
  appleWebApp: {
    capable: true,
    title: 'EMERGENCY',
    statusBarStyle: 'black-translucent',
  },
};

// PINCH-ZOOM IS ALLOWED (2026-12-02). This page used to lock zoom
// (maximumScale 1, userScalable false) so a pinch could not cancel a hold
// mid-press. That lock also kept an operator with low vision from enlarging
// the page that sends an alert (WCAG 1.4.4 / 1.4.10). The hold is protected
// where the gesture happens instead: every hold button keeps
// `touch-action: none` (page.tsx and PanicActiveAlertsSheet.tsx), so the
// browser never takes a touch that starts on a button for a pan or a zoom,
// and the button holds the pointer (setPointerCapture) until release. A
// pinch made with a second finger while one finger holds is decided by the
// browser; if it cancels the hold, nothing is sent and the button resets
// (pointercancel), so the operator sees it and holds again.
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
};

export default function PanicLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
