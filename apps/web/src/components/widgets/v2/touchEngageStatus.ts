/**
 * Which Touch & Engage tiles are real and which are still pictures.
 *
 * Photo Booth and Visitor Sign-In would take photos or collect personal
 * details (and Sign-In would notify a host). Camera use, where that data is
 * stored and for how long, consent wording and who gets notified are the
 * owner's decisions and have not been made, so these two are NOT built: they
 * stay display-only pictures, badged "Coming soon — display only" in the
 * builder palette and in Properties, and shown in a "Coming soon" row rather
 * than under Touch & interactive. Boards that already use them render
 * exactly as before.
 *
 * Variant ids are the kebab form of the v2 type (variants-register.ts).
 */
export const COMING_SOON_VARIANT_IDS: ReadonlySet<string> = new Set(['photo-booth', 'sign-in-pad']);

export function isComingSoonVariant(variantId: unknown): boolean {
  return typeof variantId === 'string' && COMING_SOON_VARIANT_IDS.has(variantId);
}

/** Touch & Engage tiles that now work on the glass and have their own editor. */
export const ENGAGE_EDITOR_VARIANT_IDS = ['nps-smiley', 'trivia-game', 'spin-to-win', 'donation-thermometer'] as const;
export type EngageEditorVariantId = (typeof ENGAGE_EDITOR_VARIANT_IDS)[number];

export function engageEditorFor(variantId: unknown): EngageEditorVariantId | null {
  return typeof variantId === 'string' && (ENGAGE_EDITOR_VARIANT_IDS as readonly string[]).includes(variantId)
    ? (variantId as EngageEditorVariantId)
    : null;
}
