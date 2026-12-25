/**
 * zone-naming — what a new widget is called, and when its name follows its
 * own words (2026-12-11).
 *
 * A Button was named "Button 1", "Button 2"… in the Layers panel and in every
 * "which button?" list (page delete, Review), so a builder with six buttons
 * could not tell "Lunch menu" from "Staff directory" without clicking each
 * one. A Button is now named after its label, and the name follows the label
 * while the operator has not renamed it themselves. Once they type their own
 * name it is theirs: the label no longer touches it.
 */
import type { Zone } from './types';
import { widgetLabel } from './constants';

/** Widgets whose name is their label. */
const LABEL_NAMED = new Set(['TOUCH_BUTTON']);

const MAX_NAME = 40;

/** A label as a layer name: one line, trimmed, capped; null when empty. */
export function nameFromLabel(label: unknown): string | null {
  if (typeof label !== 'string') return null;
  const clean = label.replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  return clean.length > MAX_NAME ? `${clean.slice(0, MAX_NAME - 1).trimEnd()}…` : clean;
}

/** The name a freshly added (or freshly filled) widget gets. */
export function nameForNewZone(widgetType: string, config: Record<string, unknown> | undefined, ordinal: number): string {
  if (LABEL_NAMED.has(widgetType)) {
    return nameFromLabel(config?.label) ?? widgetLabel(widgetType);
  }
  return `${widgetLabel(widgetType)} ${ordinal}`;
}

/**
 * Is this zone's name still the one we gave it — i.e. the operator has not
 * renamed it? For a label-named widget that is: its current label, the bare
 * type word (empty label), or the older numbered form ("Button 3").
 */
export function nameFollowsLabel(zone: Pick<Zone, 'name' | 'widgetType' | 'defaultConfig'>): boolean {
  if (!LABEL_NAMED.has(zone.widgetType)) return false;
  const name = (zone.name || '').trim();
  if (!name) return true;
  const word = widgetLabel(zone.widgetType);
  if (name === nameFromLabel((zone.defaultConfig as Record<string, unknown> | undefined)?.label)) return true;
  if (name === word) return true;
  return new RegExp(`^${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\d+$`).test(name);
}

/**
 * The name a zone should carry after an edit turns `before` into `after`.
 * Returns `after.name` unchanged unless the widget is label-named, the edit
 * changed its label, the edit did not set a name itself, and the operator had
 * not renamed it.
 */
export function nameAfterEdit(
  before: Pick<Zone, 'name' | 'widgetType' | 'defaultConfig'>,
  after: Pick<Zone, 'name' | 'widgetType' | 'defaultConfig'>,
): string {
  if (!LABEL_NAMED.has(after.widgetType) || before.widgetType !== after.widgetType) return after.name;
  if (after.name !== before.name) return after.name; // the edit named it: theirs
  const was = nameFromLabel((before.defaultConfig as Record<string, unknown> | undefined)?.label);
  const now = nameFromLabel((after.defaultConfig as Record<string, unknown> | undefined)?.label);
  if (was === now) return after.name;
  if (!nameFollowsLabel(before)) return after.name;
  return now ?? widgetLabel(after.widgetType);
}
