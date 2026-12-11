"use client";

/**
 * /[schoolId]/settings — the Settings Overview: what needs attention, the
 * status of alerts and the plan, Activity and My account. It is the first
 * page of the Settings menu and is drawn inside the same shell as every other
 * Settings page (`layout.tsx`), on every screen size.
 */
import { SettingsHome } from '@/components/settings/home/SettingsHome';

export default function SettingsIndexPage() {
  return <SettingsHome />;
}
