// Plain data split out of ShapeWidget.tsx so the template builder can list the
// shapes without bundling the widget. ShapeWidget.tsx re-exports it.

import type { ShapeKind } from './ShapeWidget';

export const SHAPE_KINDS: Array<{ key: ShapeKind; label: string; hint: string }> = [
  { key: 'rectangle', label: 'Rectangle',     hint: 'Filled rectangle with optional corner radius + border.' },
  { key: 'pill',      label: 'Rounded Pill',  hint: 'Fully rounded rectangle — badge / chip / banner shape.' },
  { key: 'circle',    label: 'Circle',        hint: 'Filled circle / ellipse — scales to the zone.' },
  { key: 'triangle',  label: 'Triangle',      hint: 'Filled triangle — accent shape or callout pointer.' },
  { key: 'star',      label: 'Star',          hint: 'Five-point star — badge / rating / spirit accent.' },
  { key: 'line',      label: 'Divider Line',  hint: 'A single horizontal line — section divider.' },
  { key: 'arrow',     label: 'Arrow',         hint: 'A horizontal arrow — directional accent.' },
];
