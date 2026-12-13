import { redirect } from 'next/navigation';

/**
 * /[schoolId]/settings/overview — PRESERVED OLD URL (2026-10-26). The
 * old Overview page only repeated the menu, the emergency readiness card and the
 * activity log. The Settings home is the Overview now (the first row of the
 * Settings menu), so there is one address for it and this one goes
 * there (settings audit, Appendix A: "redirect to /settings").
 */
export default async function SettingsOverviewRedirect({ params }: { params: Promise<{ schoolId: string }> }) {
  const { schoolId } = await params;
  redirect(`/${schoolId}/settings`);
}
