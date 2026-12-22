/**
 * The text a Specials callout shows, shared by the widget and its
 * Properties panel so the two can never disagree.
 *
 * A freshly added callout has no config. It used to render a sample item
 * and price ("Smash Burger Combo", "$5.99") while the panel's fields were
 * empty, so a price the customer never typed could reach a screen without
 * ever appearing in the editor. Now the sample is the field's real value:
 * the panel shows it and the customer edits or clears it. A field the
 * customer cleared (an empty string) stays empty; the sample applies only
 * while the field has never been set.
 */
export const SPECIALS_CALLOUT_SAMPLE = {
  headline: 'TODAY ONLY',
  subhead: 'while supplies last',
  itemName: 'Smash Burger Combo',
  itemDesc: '1/3 lb smash, fries & 22oz drink',
  price: '$5.99',
  emoji: '🍔',
} as const;

export type SpecialsCalloutTextKey = keyof typeof SPECIALS_CALLOUT_SAMPLE;

export function specialsCalloutText(
  config: Partial<Record<SpecialsCalloutTextKey, unknown>> | null | undefined,
  key: SpecialsCalloutTextKey,
): string {
  const v = config ? config[key] : undefined;
  if (typeof v === 'string') return v;
  return SPECIALS_CALLOUT_SAMPLE[key];
}
