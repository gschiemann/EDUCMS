"use client";
/**
 * Properties for the four touch widgets that work on the glass (2026-12-11):
 * Directory search, Language picker, Accessibility tray, Floor map. Plain
 * labels, en / es / zh. The panel's own field controls are passed in (the
 * DirectoryBoardEditor pattern) so this file has no import cycle with
 * PropertiesPanel.tsx.
 */
import React from 'react';
import { useTranslations } from 'next-intl';
import { TextField } from './field-controls';
import type { ListItemFieldSpec } from './PropertiesPanel';
import { LOCALES, LOCALE_LABELS } from '@/i18n/config';
import { offeredLocales, toggleOffered } from '@/components/widgets/v2/LanguagePickerTouchWidget';
import { A11Y_CONTROLS, offeredControls } from '@/components/widgets/v2/AccessibilityTrayTouchWidget';

/** The TOUCH_POINT variant ids these editors serve. */
export const TOUCH_DIRECTORY_EDITOR_VARIANTS = new Set(['directory-search', 'language-picker', 'accessibility-tray', 'wayfinding-floor-map']);

type ListEditor = React.ComponentType<{
  label: string; help?: string; value: unknown; onChange: (v: Record<string, unknown>[]) => void;
  fields: ListItemFieldSpec[]; newItem?: Record<string, unknown>; itemNoun?: string;
}>;
type AssetPicker = React.ComponentType<{ label: string; value: string; onChange: (v: string) => void; kind: 'image' | 'video' }>;

export function TouchDirectoryEditor({ variant, cfg, setField, pageOptions, controls }: {
  variant: string;
  cfg: Record<string, unknown>;
  setField: (patch: Record<string, unknown>) => void;
  /** [page id, page name] for "Opens page". */
  pageOptions: [string, string][];
  controls: { List: ListEditor; Asset: AssetPicker };
}) {
  const t = useTranslations('touchWidgets.editor');
  const tA11y = useTranslations('touchWidgets.a11y');
  const { List, Asset } = controls;
  const text = (v: unknown): string => (typeof v === 'string' ? v : '');

  // "Opens page" options, naming a page that has since been deleted rather
  // than showing it as "Nothing" while the screen would still follow it.
  const pageSelect = (rows: unknown, noneLabel: string): [string, string][] => {
    const known = new Set(pageOptions.map(([id]) => id));
    const dead = Array.from(new Set((Array.isArray(rows) ? rows : [])
      .map((r) => (r && typeof r === 'object' ? (r as { goToPage?: unknown }).goToPage : ''))
      .filter((id): id is string => typeof id === 'string' && !!id && !known.has(id))));
    return [['', noneLabel], ...pageOptions, ...dead.map((id) => [id, t('deletedPage')] as [string, string])];
  };

  if (variant === 'directory-search') {
    return (
      <div className="space-y-3" data-testid="touch-editor-directory">
        <TextField label={t('heading')} value={text(cfg.heading)} placeholder={t('directoryHeadingPlaceholder')} onChange={(v) => setField({ heading: v })} />
        <List
          label={t('entries')}
          itemNoun={t('entryNoun')}
          help={t('entriesHelp')}
          value={cfg.entries}
          onChange={(v) => setField({ entries: v })}
          newItem={{ name: '', department: '', room: '', goToPage: '', directions: '' }}
          fields={[
            { key: 'name', label: t('name'), type: 'text' },
            { key: 'department', label: t('department'), type: 'text' },
            { key: 'room', label: t('room'), type: 'text' },
            { key: 'goToPage', label: t('opensPage'), type: 'select', options: pageSelect(cfg.entries, t('opensNothing')) },
            { key: 'directions', label: t('directions'), type: 'textarea' },
          ]}
        />
      </div>
    );
  }

  if (variant === 'language-picker') {
    const offered = offeredLocales(cfg);
    return (
      <div className="space-y-2" data-testid="touch-editor-language">
        <label className="block text-[10px] font-semibold text-slate-500">{t('languagesOffered')}</label>
        {LOCALES.map((l) => (
          <label key={l} className="flex items-center text-[12px] text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              className="mr-2"
              checked={offered.includes(l)}
              onChange={() => setField({ offer: toggleOffered(offered, l), languages: undefined })}
            />
            <span lang={l}>{LOCALE_LABELS[l]}</span>
          </label>
        ))}
        {offered.length === 0 && <p className="text-[11px] text-amber-700">{t('languagesNoneWarning')}</p>}
        <p className="text-[10px] text-slate-400 leading-snug">{t('languagesHelp')}</p>
      </div>
    );
  }

  if (variant === 'accessibility-tray') {
    const offered = offeredControls(cfg);
    return (
      <div className="space-y-2" data-testid="touch-editor-a11y">
        <label className="block text-[10px] font-semibold text-slate-500">{t('a11yOffered')}</label>
        {A11Y_CONTROLS.map((k) => (
          <label key={k} className="flex items-center text-[12px] text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              className="mr-2"
              checked={offered.includes(k)}
              onChange={() => {
                const next = offered.includes(k) ? offered.filter((x) => x !== k) : [...offered, k];
                setField({ controls: A11Y_CONTROLS.filter((x) => next.includes(x)) });
              }}
            />
            {tA11y(k)}
          </label>
        ))}
        <p className="text-[10px] text-slate-400 leading-snug">{t('a11yHelp')}</p>
      </div>
    );
  }

  if (variant === 'wayfinding-floor-map') {
    return (
      <div className="space-y-3" data-testid="touch-editor-floor-map">
        <TextField label={t('mapTitle')} value={text(cfg.title)} onChange={(v) => setField({ title: v })} />
        <Asset label={t('mapImage')} kind="image" value={text(cfg.mapImageUrl) || text(cfg.mapAsset)} onChange={(v) => setField({ mapImageUrl: v, mapAsset: undefined })} />
        <List
          label={t('pins')}
          itemNoun={t('pinNoun')}
          help={t('pinsHelp')}
          value={cfg.pins}
          onChange={(v) => setField({ pins: v })}
          newItem={{ label: '', x: 50, y: 50, goToPage: '' }}
          fields={[
            { key: 'label', label: t('pinLabel'), type: 'text' },
            { key: 'x', label: t('pinX'), type: 'number' },
            { key: 'y', label: t('pinY'), type: 'number' },
            { key: 'goToPage', label: t('opensPage'), type: 'select', options: pageSelect(cfg.pins, '—') },
          ]}
        />
      </div>
    );
  }

  return null;
}
