"use client";

// Moved verbatim out of PropertiesPanel.tsx so it loads on demand (next/dynamic) instead of in the builder's main chunk.

import { getHolidayLiveFields, holidayFieldSchemaFor, type HolidayGradeLevel, type HolidayVariant } from '@/components/widgets/HolidayWidget';
import { useEffect, useState } from 'react';
import { StyleableAreaField, StyleableField, type FieldStyleMap } from './properties-panel-fields';

/**
 * HolidayPanelExtras — renders the editable text fields for a HOLIDAY
 * widget. Schema is the static map exported by HolidayWidget
 * (HOLIDAY_FIELD_SCHEMA), keyed by `${gradeLevel}-${variant}`.
 *
 * Why static and not iframe-bridge-driven: the iframe-bridge approach
 * had a race — when the iframe loaded BEFORE the panel mounted (the
 * common case the moment an operator clicks a HOLIDAY zone for the
 * first time), the holiday:ready postMessage already fired and the
 * panel's listener missed it, leaving "Loading editable fields…"
 * stuck forever. The user reported this as "this has no hot spot at
 * all" on the HS Thanksgiving template (2026-05-07).
 *
 * Sections are grouped by the dotted-key prefix (e.g. all keys
 * starting with `headline.` form the "Headline" section). Each
 * section carries `data-field-section="<sectionKey>"` AND each
 * TextField wrapper carries `data-field-section="<fullKey>"` so the
 * generic template-edit-field listener up top of this file can scroll
 * to whichever the bridge reports the operator clicked in the iframe.
 *
 * The iframe bridge still fires holiday:fieldClicked → translated to
 * template-edit-field by HolidayWidget — but it's no longer
 * load-bearing for rendering. Click-to-scroll-to-panel-section
 * continues to work via that path.
 */
export function HolidayPanelExtras({
  variant,
  gradeLevel,
  design,
  portrait = false,
  values,
  onFieldChange,
  styles,
  onStylesChange,
}: {
  variant: HolidayVariant;
  gradeLevel: HolidayGradeLevel;
  design?: string;
  portrait?: boolean;
  values: Record<string, string>;
  onFieldChange: (key: string, value: string) => void;
  /** Per-data-field style overrides (font size + color + weight),
   *  mirrored into the iframe by HolidayWidget on every commit. Same
   *  shape FieldStyleMap that the HS landscape cases use. */
  styles?: FieldStyleMap;
  onStylesChange: (next: FieldStyleMap) => void;
}) {
  // Prefer the board's LIVE fields (single source of truth) over the
  // drift-prone static HOLIDAY_FIELD_SCHEMA. Read the cache
  // synchronously on mount to beat the iframe race, then re-read on
  // every holiday:fields-loaded so a board that finishes loading after
  // the panel mounted swaps its real fields in. Static schema is the
  // fallback for the first paint before any board has reported. This is
  // the fix for "none of the new templates have hot zones" — the
  // rebuilt clean boards use new [data-field] keys (masthead.* /
  // headline.* / countdown.* / c0-2.*) that the hand-maintained static
  // map no longer matched, so panel sections + click-to-edit targets
  // were stale.
  const [liveSchema, setLiveSchema] = useState<ReturnType<typeof getHolidayLiveFields>>(
    () => getHolidayLiveFields(variant, gradeLevel, design, portrait),
  );
  useEffect(() => {
    const refresh = () => setLiveSchema(getHolidayLiveFields(variant, gradeLevel, design, portrait));
    refresh(); // sync re-read on variant / grade change
    window.addEventListener('holiday:fields-loaded', refresh);
    return () => window.removeEventListener('holiday:fields-loaded', refresh);
  }, [variant, gradeLevel, design, portrait]);

  // theme.* is the hidden brand-token block at the END of every board —
  // edited via the brand palette, never as raw hex/font text fields, so
  // strip it (the static schema never listed those keys either). The
  // inline annotation collapses the live/static union to one shape so
  // the grouping code below stays cleanly typed.
  const sourceSchema: { key: string; defaultText: string; multiline: boolean }[] =
    (liveSchema && liveSchema.length > 0)
      ? liveSchema
      : holidayFieldSchemaFor(variant, gradeLevel);
  const schema = sourceSchema.filter((f) => !f.key.startsWith('theme.'));

  if (schema.length === 0) {
    return (
      <div className="text-[10px] text-slate-400 italic px-1">
        This holiday template has no editable text fields. Pick a different holiday or grade level above.
      </div>
    );
  }

  // Pretty-format keys: 'headline.kicker' → 'Headline › Kicker'.
  // 'sked.0.d' → 'Sked › 0 › D'.
  const labelFor = (key: string) => {
    if (!key.includes('.')) return key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
    const parts = key.split('.');
    return parts
      .map((p) => p.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()))
      .join(' › ');
  };

  // Pretty-format section header: 'headline' → 'Headline'.
  const sectionLabelFor = (sectionKey: string) =>
    sectionKey.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());

  // Group fields by their first-segment prefix so the panel reads as
  // "Masthead", "Headline", "Drive", etc. — same SH(...) pattern the
  // ANIMATED_WELCOME case uses up above.
  type Group = { sectionKey: string; fields: typeof schema };
  const groups: Group[] = [];
  const groupIndex: Record<string, number> = {};
  for (const f of schema) {
    const sectionKey = f.key.includes('.') ? f.key.split('.')[0] : '_root';
    if (groupIndex[sectionKey] === undefined) {
      groupIndex[sectionKey] = groups.length;
      groups.push({ sectionKey, fields: [] });
    }
    groups[groupIndex[sectionKey]].fields.push(f);
  }

  return (
    <>
      <div className="text-[10px] font-bold text-slate-500 uppercase tracking-widest pl-1 pt-2">
        Editable text <span className="font-normal lowercase">({schema.length})</span>
      </div>
      {groups.map((group) => (
        <div
          key={group.sectionKey}
          // data-field-section here so a click on any hotspot whose
          // dotted key starts with this section scrolls the whole
          // group into view (template-edit-field handler tries
          // sectionKey first, then fieldKey).
          data-field-section={group.sectionKey}
          className="space-y-2 pt-2 border-t border-slate-100 first:border-t-0"
        >
          {group.sectionKey !== '_root' && (
            <div className="text-[10px] font-bold text-indigo-500 uppercase tracking-widest px-1">
              {sectionLabelFor(group.sectionKey)}
            </div>
          )}
          {group.fields.map((f) => {
            const current = values[f.key] ?? '';
            // 2026-05-08 — swap plain TextField/TextAreaField for the
            // Styleable* wrappers so each field is stylable via the
            // BuilderBottomBar per-field controls (font / size / B-I-U-S /
            // color / brand / align / line-height), same as the HS widgets.
            // Operator's style values are forwarded by HolidayWidget into
            // the iframe via postMessage and applied by _style-bridge.js as
            // inline styles on the matching [data-field] element. fieldName
            // is the data-field key (the dotted-string the bridge looks up).
            return (
              // Wrapping div carries data-field-section="<fullKey>"
              // so the generic template-edit-field listener can scroll
              // straight to this exact field (more precise than
              // section-only). The handler tries fieldKey first, then
              // sectionKey, so both work.
              <div key={f.key} data-field-section={f.key}>
                {f.multiline ? (
                  <StyleableAreaField
                    label={labelFor(f.key)}
                    value={current}
                    placeholder={f.defaultText}
                    onChange={(v) => onFieldChange(f.key, v)}
                    fieldName={f.key}
                    styles={styles}
                    onStylesChange={onStylesChange}
                  />
                ) : (
                  <StyleableField
                    label={labelFor(f.key)}
                    value={current}
                    placeholder={f.defaultText}
                    onChange={(v) => onFieldChange(f.key, v)}
                    fieldName={f.key}
                    styles={styles}
                    onStylesChange={onStylesChange}
                  />
                )}
              </div>
            );
          })}
        </div>
      ))}
    </>
  );
}
