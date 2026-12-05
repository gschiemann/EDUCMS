"use client";

/**
 * /[schoolId]/settings/player — PRESERVED URL.
 *
 * 2026-10-26: the update controls left customers (owner decision 3) and this
 * address became a one-paragraph note. 2026-12-04 (redesign R6): the note, the
 * player app installer and the screen defaults are one page, Organization →
 * Screens, and this address renders that same page — no redirect, so every old
 * link, e-mail and bookmark keeps its URL (owner decision 11a).
 * (`/settings/usb` does NOT land here: it re-exports `player/offline`, which
 * sends the visitor to Playlists.)
 */
import { ScreensSettingsPage } from '@/components/settings/cc/ScreensSettingsPage';

export default function ScreenUpdatesNotePage() {
  return <ScreensSettingsPage />;
}
