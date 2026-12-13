"use client";

// Moved verbatim out of PropertiesPanel.tsx so it loads on demand (next/dynamic) instead of in the builder's main chunk.

import { useTranslations } from 'next-intl';
import { SPORTS_VENUE_EDITOR, TEAM_FACT_FIELDS, TEAM_IDENTITY_FIELDS, getPath, patchPath, venueHasModes } from './sports-venue-editor';
import { isSetValue } from '@/components/widgets/sports/scoreboard-sources';
import { AssetPickerField, TextAreaField, ToggleField } from './properties-panel-fields';
import { SelectField, TextField } from './field-controls';
import { studentNameNoticePlacer } from './StudentNameNotice';
import { FAN_CAM_TEXT_KEYS, FAN_CAM_VARIANT_ID } from '@cms/api-types';
import { FanCamTextField } from './FanCamTextField';
import { ColorField, GameBindField, ListItemsEditor, SourcedField, StringListEditor, parseTypedNumber } from './properties-panel-list-fields';

/**
 * The sports-venue pack's editor (K-12 launch audit F30) — renders the
 * per-variant schema in `sports-venue-editor.ts` with this file's own field
 * components. Every key it writes is one the renderer reads (see the schema
 * file's header for the bug this replaces).
 */
export function SportsVenueEditor({
  variant,
  cfg,
  setField,
}: {
  variant: string;
  cfg: Record<string, any>;
  setField: (patch: Record<string, any>) => void;
}) {
  const t = useTranslations('sportsTemplates');
  const tv = (k: string) => t(`venue.${k}`);
  const specs = SPORTS_VENUE_EDITOR[variant] || [];
  const hasModes = venueHasModes(variant);
  const mode: 'live' | 'manual' = hasModes && cfg.dataMode !== 'manual' ? 'live' : 'manual';
  const live = hasModes && mode === 'live';
  const set = (path: string, value: unknown) => setField(patchPath(cfg, path, value));
  const str = (path: string) => {
    const v = getPath(cfg, path);
    return v === undefined || v === null ? '' : String(v);
  };

  const teamEditor = (key: string, label: string, facts: boolean) => {
    const team = (getPath(cfg, key) as Record<string, any>) || {};
    const setTeam = (k: string, v: unknown) => set(key, { ...team, [k]: v });
    return (
      <div key={`team-${key}`} className="rounded-lg border border-slate-200 p-2 space-y-2">
        <div className="text-[11px] font-bold text-slate-600">{tv(label)}</div>
        {TEAM_IDENTITY_FIELDS.map((f) => {
          const isSet = isSetValue(team[f.key]);
          const clear = () => setTeam(f.key, undefined);
          const input =
            f.type === 'color' ? (
              <ColorField label={tv(f.label)} value={String(team[f.key] || '#1e3a8a')} onChange={(v) => setTeam(f.key, v)} />
            ) : f.type === 'image' ? (
              <AssetPickerField label={tv(f.label)} kind="image" value={String(team[f.key] || '')} onChange={(v) => setTeam(f.key, v || undefined)} />
            ) : (
              <TextField label={tv(f.label)} value={String(team[f.key] ?? '')} placeholder={f.placeholder} onChange={(v) => setTeam(f.key, v === '' ? undefined : v)} />
            );
          return (
            <SourcedField key={f.key} label={tv(f.label)} sourced={live} isSet={isSet} onClear={clear}>
              {input}
            </SourcedField>
          );
        })}
        {facts && !live && TEAM_FACT_FIELDS.map((f) => (
          <TextField
            key={f.key}
            label={tv(f.label)}
            value={team[f.key] === undefined || team[f.key] === null ? '' : String(team[f.key])}
            placeholder={f.placeholder}
            onChange={(v) => setTeam(f.key, v === '' ? undefined : (f.key === 'score' || f.key === 'shots') ? v : parseTypedNumber(v))}
          />
        ))}
      </div>
    );
  };

  const out: React.ReactNode[] = [];
  // Lane B4 — "don't type student names here" right before the first field
  // whose typed names the API blanks on screens (player / lineup / scorer /
  // shoutout / ticker lines).
  const studentNotice = studentNameNoticePlacer(null, { ...cfg, variant });
  specs.forEach((f, i) => {
    if (f.only && (!hasModes || f.only !== mode)) return;
    const k = `${f.kind}-${'key' in f ? f.key : i}`;
    if ('key' in f) {
      const notice = studentNotice(f.key);
      if (notice) out.push(notice);
    }
    switch (f.kind) {
      case 'mode':
        out.push(
          <div key={k} className="space-y-1">
            <SelectField
              label={t('source.label')}
              value={mode}
              options={[['live', t('source.live')], ['manual', t('source.manual')]]}
              onChange={(v) => setField({ dataMode: v === 'manual' ? 'manual' : 'live' })}
            />
            <p className="text-[10px] text-slate-400 px-0.5">{mode === 'manual' ? t('source.manualHint') : tv('liveHint')}</p>
          </div>,
        );
        return;
      case 'game':
        out.push(<GameBindField key={k} value={cfg.gameId || ''} onChange={(v) => setField({ gameId: v })} />);
        return;
      case 'section':
        out.push(<div key={k} className="pt-2 text-[10px] font-bold text-indigo-500 uppercase tracking-widest border-b border-slate-200">{tv(f.label)}</div>);
        return;
      case 'text':
        // K-12 launch, lane B3 — the Fan Cam's words refuse a "KISS CAM" where
        // students are on screen and offer school-safe titles.
        if (variant === FAN_CAM_VARIANT_ID && (FAN_CAM_TEXT_KEYS as readonly string[]).includes(f.key)) {
          out.push(
            <div key={k} data-field-section={f.key}>
              <FanCamTextField label={tv(f.label)} value={str(f.key)} placeholder={f.placeholder} presets={f.key === 'kind'} onChange={(v) => set(f.key, v === '' ? undefined : v)} />
            </div>,
          );
          return;
        }
        out.push(
          <div key={k} data-field-section={f.key.split('.')[0]}>
            {f.multiline ? (
              <TextAreaField label={tv(f.label)} value={str(f.key)} placeholder={f.placeholder} onChange={(v) => set(f.key, v === '' ? undefined : v)} rows={3} />
            ) : (
              <TextField label={tv(f.label)} value={str(f.key)} placeholder={f.placeholder} onChange={(v) => set(f.key, v === '' ? undefined : v)} />
            )}
          </div>,
        );
        return;
      case 'number':
        out.push(<TextField key={k} label={tv(f.label)} value={str(f.key)} placeholder={f.placeholder} onChange={(v) => set(f.key, parseTypedNumber(v))} />);
        return;
      case 'color':
        out.push(<ColorField key={k} label={tv(f.label)} value={str(f.key) || f.fallback} onChange={(v) => set(f.key, v)} />);
        return;
      case 'image':
        out.push(<AssetPickerField key={k} label={tv(f.label)} kind="image" value={str(f.key)} onChange={(v) => set(f.key, v || undefined)} />);
        return;
      case 'toggle': {
        const v = getPath(cfg, f.key);
        out.push(<ToggleField key={k} label={tv(f.label)} value={v === undefined ? !!f.defaultOn : !!v} onChange={(nv) => set(f.key, nv)} />);
        return;
      }
      case 'select':
        out.push(
          <SelectField
            key={k}
            label={tv(f.label)}
            value={str(f.key) || f.fallback}
            options={f.options.map(([val, lab]) => [val, tv(lab)] as [string, string])}
            onChange={(v) => set(f.key, v === '' ? undefined : v)}
          />,
        );
        return;
      case 'team':
        out.push(teamEditor(f.key, f.label, !!f.facts));
        return;
      case 'strings': {
        const cur = getPath(cfg, f.key);
        const has = Array.isArray(cur) && cur.length > 0;
        out.push(
          <div key={k} data-field-section={f.key} className="space-y-1.5">
            <StringListEditor label={tv(f.label)} itemNoun={tv(f.item)} value={has ? cur : []} onChange={(v) => set(f.key, v)} />
            {!has && (
              <button type="button" onClick={() => set(f.key, f.sample())} className="w-full py-1.5 text-[11px] font-semibold text-slate-600 bg-slate-50 hover:bg-slate-100 rounded-lg border border-slate-200">
                {tv('useSample')}
              </button>
            )}
          </div>,
        );
        return;
      }
      case 'rows': {
        const cur = getPath(cfg, f.key);
        const stored: Record<string, unknown>[] = Array.isArray(cur) ? (cur as Record<string, unknown>[]) : [];
        const rows = f.toRow ? stored.map(f.toRow) : stored;
        const write = (next: Record<string, unknown>[]) => {
          const value = f.fromRow ? next.map(f.fromRow) : next;
          const patch = patchPath(cfg, f.key, value);
          setField(f.stampAsOf ? { ...patch, asOf: new Date().toISOString() } : patch);
        };
        out.push(
          <div key={k} data-field-section={f.key.split('.')[0]} className="space-y-1.5">
            <ListItemsEditor
              label={tv(f.label)}
              help={f.stampAsOf ? tv('asOfHelp') : undefined}
              itemNoun={tv(f.item)}
              value={rows}
              onChange={write}
              fields={f.fields.map((rf) => ({
                key: rf.key,
                label: tv(rf.label),
                type: rf.type,
                placeholder: rf.placeholder,
                options: rf.options?.map(([val, lab]) => [val, tv(lab)] as [string, string]),
              }))}
            />
            {rows.length === 0 && (
              <button type="button" onClick={() => write(f.sample())} className="w-full py-1.5 text-[11px] font-semibold text-slate-600 bg-slate-50 hover:bg-slate-100 rounded-lg border border-slate-200">
                {tv('useSample')}
              </button>
            )}
          </div>,
        );
        return;
      }
    }
  });
  return <div className="space-y-3">{out}</div>;
}
