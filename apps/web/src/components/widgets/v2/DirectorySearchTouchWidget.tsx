"use client";
/**
 * Directory search — a touch widget that works on the glass (2026-12-11).
 *
 * Entries are a list edited in Properties (name, department, room, an
 * optional page to open, optional directions). The department buttons are the
 * distinct departments; the search box opens the shared on-screen keyboard
 * and filters by name, department and room, with accents folded on both
 * sides (foldForSearch); the keyboard is sized from the widget's height and
 * always fits inside it (directoryKeyboardMetrics); tapping a row opens its page (the same "Go to page" a
 * Button sends) or shows its directions over the list. The player remounts
 * every zone on the touch idle return, so a search, a department and an open
 * directions panel all clear for the next visitor.
 *
 * Builder vs screen: with no entries the builder shows sample entries, marked
 * as samples; a real screen shows no invented names (render-surface.tsx).
 *
 * Ships to Chromium-83 LED controllers: margins, not flex `gap`; no `inset`.
 */
import React, { useMemo, useReducer } from 'react';
import { useTranslations } from 'next-intl';
import { resolveStyle, frameStyle } from './_shared/styleSystem';
import type { BaseCfg, WidgetProps } from './_shared/types';
import { useRenderSurface } from '../render-surface';
import { OnScreenKeyboard, TOUCH_MIN_PX } from '../OnScreenKeyboard';
import { goToTouchPage } from './touch-go-to-page';
import { TOUCH_WIDGET_MIN_ASPECT } from './_shared/scaleToFit';

export interface DirectoryTouchEntry {
  name: string;
  department?: string;
  room?: string;
  /** Page (scene) id a tap opens. */
  goToPage?: string;
  /** Text shown when the row is tapped and it opens no page. */
  directions?: string;
  // Older saved shape (the picture-only widget): title → department, where → room.
  title?: string;
  where?: string;
  color?: string;
}

export interface DirectorySearchTouchCfg extends BaseCfg {
  heading?: string;
  /** Older field: "Find a {searchOf}". */
  searchOf?: string;
  entries?: DirectoryTouchEntry[];
}

export interface NormalEntry {
  name: string;
  department: string;
  room: string;
  goToPage: string;
  directions: string;
}

export const SAMPLE_DIRECTORY: NormalEntry[] = [
  { name: 'Dr. Aisha Pereira', department: 'Cardiology', room: 'Heart Institute · 4-North', goToPage: '', directions: 'Take elevator B to floor 4, turn left.' },
  { name: 'Dr. Marcus Chen', department: 'Cardiology', room: 'Heart Institute · 4-North', goToPage: '', directions: 'Take elevator B to floor 4, turn left.' },
  { name: 'Dr. Lila Park', department: 'Pediatrics', room: 'East Tower · 2-South', goToPage: '', directions: 'Cross the lobby to the East Tower, floor 2.' },
];

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Pure: saved entries (either shape) → the rows the screen shows. Nameless rows are dropped. */
export function normalizeDirectoryEntries(raw: unknown): NormalEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalEntry[] = [];
  for (const e of raw) {
    if (!e || typeof e !== 'object') continue;
    const r = e as DirectoryTouchEntry;
    const name = str(r.name);
    if (!name) continue;
    out.push({
      name,
      department: str(r.department) || str(r.title),
      room: str(r.room) || str(r.where),
      goToPage: str(r.goToPage),
      directions: str(r.directions),
    });
  }
  return out;
}

/** Pure: the distinct departments, in the order they first appear (case-insensitive). */
export function directoryDepartments(entries: NormalEntry[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const e of entries) {
    const key = e.department.toLowerCase();
    if (!e.department || seen.has(key)) continue;
    seen.add(key);
    out.push(e.department);
  }
  return out;
}

/**
 * Pure: text as the search compares it — lower case, accents removed
 * ("Núñez" → "nunez"), so a visitor typing on a plain A–Z keyboard finds
 * accented names. NFD + strip combining marks (U+0300–U+036F) works on
 * Chromium 83; an engine without String.prototype.normalize just lowercases.
 */
export function foldForSearch(text: string): string {
  const lower = String(text ?? '').toLowerCase();
  try {
    return typeof lower.normalize === 'function' ? lower.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : lower;
  } catch {
    return lower;
  }
}

/** Pure: the rows that match the department (null = all) and the search
 *  (name, department or room, accents folded on both sides). */
export function filterDirectory(entries: NormalEntry[], department: string | null, query: string): NormalEntry[] {
  const q = foldForSearch(query.trim());
  const d = department ? department.toLowerCase() : null;
  return entries.filter((e) =>
    (d === null || e.department.toLowerCase() === d) &&
    (!q || foldForSearch(e.name).includes(q) || foldForSearch(e.department).includes(q) || foldForSearch(e.room).includes(q)),
  );
}

export interface KeyboardMetrics {
  /** Key height, px (never under 44). */
  key: number;
  /** Space between keys and rows, px. */
  space: number;
  /** Panel padding, px. */
  pad: number;
  /** The query row's height, px. */
  header: number;
  /** Key label size, px. */
  fontSize: number;
  /** The panel's laid-out height: 2·pad + header + space + 4 rows + 3 spaces. */
  panelHeight: number;
  /** The narrowest panel width the top row of 44 px keys needs, px. */
  minWidth: number;
  /** Scale applied to the panel so it fits the widget (1 = no scaling). */
  scale: number;
}

/**
 * Pure: the keyboard panel's sizes for a widget `height` px tall. Sized from
 * the height like the rest of the widget, with 44 px keys as the floor. The
 * panel takes at most three quarters of the widget while 44 px keys fit
 * there, else the whole height; a zone too short even for that scales the
 * panel down (transform, from the bottom edge) so the bottom row is never
 * cut off. The width is checked the same way against the narrowest box
 * withScaleToFit ever lays this widget out in (TOUCH_WIDGET_MIN_ASPECT ×
 * height), so ten 44 px keys never run off the side either.
 */
export function directoryKeyboardMetrics(height: number): KeyboardMetrics {
  const h = Number.isFinite(height) && height > 0 ? height : 480;
  const pad = Math.min(16, Math.max(4, Math.round(h * 0.015)));
  const space = Math.min(12, Math.max(3, Math.round(h * 0.009)));
  const fixed = (budget: number) => budget - 2 * pad - space - 3 * space;
  // Header and keys share the budget: header is 0.8 of a key (min 44).
  const keyFor = (budget: number) => Math.floor(fixed(budget) / 4.8);
  let key = Math.min(96, keyFor(h * 0.75));
  if (key < TOUCH_MIN_PX) key = Math.max(TOUCH_MIN_PX, Math.min(96, keyFor(h)));
  const header = Math.max(TOUCH_MIN_PX, Math.round(key * 0.8));
  const panelHeight = 2 * pad + header + space + 4 * key + 3 * space;
  const minWidth = 2 * pad + 10 * TOUCH_MIN_PX + 9 * space;
  const boxW = h * TOUCH_WIDGET_MIN_ASPECT;
  const fitH = panelHeight > h ? h / panelHeight : 1;
  const fitW = minWidth > boxW ? boxW / minWidth : 1;
  const scale = Math.min(fitH, fitW) < 1 ? Math.floor(Math.min(fitH, fitW) * 1000) / 1000 : 1;
  const fontSize = Math.max(16, Math.round(key * 0.4));
  return { key, space, pad, header, fontSize, panelHeight, minWidth, scale };
}

export type RowTap = { kind: 'page'; sceneId: string } | { kind: 'directions'; entry: NormalEntry };

/** Pure: what a tap on a row does. A page wins; otherwise the directions panel. */
export function directoryRowTap(entry: NormalEntry): RowTap {
  if (entry.goToPage) return { kind: 'page', sceneId: entry.goToPage };
  return { kind: 'directions', entry };
}

export interface DirectoryState {
  department: string | null;
  query: string;
  keyboardOpen: boolean;
  open: NormalEntry | null;
}

export const INITIAL_DIRECTORY_STATE: DirectoryState = { department: null, query: '', keyboardOpen: false, open: null };

export type DirectoryEvent =
  | { type: 'department'; department: string | null }
  | { type: 'query'; query: string }
  | { type: 'keyboard'; open: boolean }
  | { type: 'open'; entry: NormalEntry | null }
  | { type: 'reset' };

/** Pure: the widget's whole state machine. */
export function directoryReducer(s: DirectoryState, e: DirectoryEvent): DirectoryState {
  switch (e.type) {
    case 'department':
      // Tapping the selected department again shows everyone.
      return { ...s, department: e.department !== null && s.department === e.department ? null : e.department, open: null };
    case 'query':
      return { ...s, query: e.query, open: null };
    case 'keyboard':
      return { ...s, keyboardOpen: e.open, open: e.open ? null : s.open };
    case 'open':
      return { ...s, open: e.entry, keyboardOpen: false };
    case 'reset':
      return INITIAL_DIRECTORY_STATE;
    default:
      return s;
  }
}

function px(z: number, f: number): number { return Math.max(8, Math.round(z * f)); }

function initials(name: string): string {
  return name.replace(/^(dr|mr|mrs|ms|mx)\.?\s+/i, '').split(/\s+/).map((x) => x[0] || '').slice(0, 2).join('').toUpperCase();
}

const ROW_COLORS = ['#13a6ad', '#3955d1', '#dc2626', '#7b5cff', '#16a34a', '#d97706'];

export function DirectorySearchTouchWidget({ config, height = 480 }: WidgetProps<DirectorySearchTouchCfg>) {
  const t = useTranslations('touchWidgets.directory');
  const surface = useRenderSurface();
  const c = config ?? {};
  const r = resolveStyle({ bgColor: '#fff', textColor: '#0b0c0e', accentColor: '#3955d1', ...c.style });
  const accent = r.accent?.primary || '#3955d1';
  const saved = useMemo(() => normalizeDirectoryEntries(c.entries), [c.entries]);
  const isSample = saved.length === 0 && surface === 'builder';
  const entries = isSample ? SAMPLE_DIRECTORY : saved;
  const departments = useMemo(() => directoryDepartments(entries), [entries]);
  const [s, send] = useReducer(directoryReducer, INITIAL_DIRECTORY_STATE);
  const rows = filterDirectory(entries, s.department, s.query);
  const kb = directoryKeyboardMetrics(height);
  const heading = str(c.heading) || (str(c.searchOf) ? t('findWhat', { what: str(c.searchOf) }) : t('heading'));

  const tapRow = (e: NormalEntry) => {
    const what = directoryRowTap(e);
    if (what.kind === 'page') {
      if (!goToTouchPage(what.sceneId)) send({ type: 'open', entry: e });
    } else {
      send({ type: 'open', entry: what.entry });
    }
  };

  const chip = (label: string, value: string | null, i: number) => {
    const on = s.department === value;
    return (
      <button
        key={`${i}-${label}`}
        type="button"
        data-testid="directory-chip"
        aria-pressed={on}
        onClick={() => send({ type: 'department', department: value })}
        style={{
          background: on ? accent : '#fff', color: on ? '#fff' : '#404249',
          border: '1px solid #e7e6e1', padding: `${px(height, 0.013)}px ${px(height, 0.0185)}px`,
          borderRadius: 999, fontWeight: 700, fontSize: px(height, 0.026), minHeight: 44,
          marginRight: px(height, 0.0093), marginBottom: px(height, 0.0093), cursor: 'pointer',
        }}
      >{label}</button>
    );
  };

  return (
    <div style={frameStyle(r)} data-testid="directory-search">
      <div style={{
        position: 'absolute', top: 0, right: 0, bottom: 0, left: 0,
        padding: '6%', display: 'flex', flexDirection: 'row',
      }}>
        <div style={{ flex: 1, minWidth: 0, marginRight: px(height, 0.037), display: 'flex', flexDirection: 'column' }}>
          <div style={{ color: '#0b0c0e', fontWeight: 800, fontSize: px(height, 0.08), letterSpacing: '-0.02em', lineHeight: 1.05 }}>{heading}</div>
          <button
            type="button"
            data-testid="directory-search-box"
            aria-label={t('searchAria')}
            onClick={() => send({ type: 'keyboard', open: true })}
            style={{
              marginTop: px(height, 0.022), background: '#fafaf7', border: `2px solid ${s.keyboardOpen ? accent : '#e7e6e1'}`, borderRadius: px(height, 0.0167),
              padding: `${px(height, 0.024)}px ${px(height, 0.0278)}px`, display: 'flex', alignItems: 'center', textAlign: 'left',
              minHeight: 44, cursor: 'pointer', width: '100%',
            }}
          >
            <span aria-hidden style={{ fontSize: px(height, 0.031), marginRight: px(height, 0.0167) }}>🔍</span>
            <span data-testid="directory-query" style={{ color: s.query ? '#0b0c0e' : '#74767d', fontWeight: 600, fontSize: px(height, 0.031), overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {s.query || t('searchPlaceholder')}
            </span>
          </button>
          {departments.length > 0 && (
            <div style={{ marginTop: px(height, 0.022), display: 'flex', flexWrap: 'wrap' }}>
              {chip(t('all'), null, -1)}
              {departments.map((d, i) => chip(d, d, i))}
            </div>
          )}
          {isSample && (
            <div style={{ marginTop: 'auto', color: '#74767d', fontWeight: 600, fontSize: px(height, 0.022) }}>{t('sample')}</div>
          )}
        </div>
        <div style={{
          flex: 1, minWidth: 0, background: '#fafaf7', border: '1px solid #e7e6e1', borderRadius: px(height, 0.022),
          padding: px(height, 0.0296), display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative',
        }}>
          {entries.length > 0 && (
            <div data-testid="directory-count" style={{ color: '#74767d', fontWeight: 700, fontSize: px(height, 0.022), letterSpacing: '0.04em', marginBottom: px(height, 0.0167) }}>
              {t('matches', { count: rows.length })}
            </div>
          )}
          <div style={{ flex: 1, overflow: 'auto' }}>
            {rows.map((d, i) => (
              <button
                key={`${i}-${d.name}`}
                type="button"
                data-testid="directory-row"
                onClick={() => tapRow(d)}
                style={{
                  width: '100%', textAlign: 'left', cursor: 'pointer', minHeight: 44,
                  background: '#fff', border: '1px solid #e7e6e1', borderRadius: px(height, 0.0148),
                  padding: `${px(height, 0.022)}px ${px(height, 0.024)}px`, display: 'flex', alignItems: 'center',
                  marginBottom: px(height, 0.0167),
                }}
              >
                <span aria-hidden style={{
                  width: px(height, 0.074), height: px(height, 0.074), borderRadius: '50%',
                  background: ROW_COLORS[i % ROW_COLORS.length], color: '#fff', fontWeight: 800, fontSize: px(height, 0.0278),
                  display: 'flex', alignItems: 'center', justifyContent: 'center', marginRight: px(height, 0.0185), flexShrink: 0,
                }}>{initials(d.name)}</span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', color: '#0b0c0e', fontWeight: 700, fontSize: px(height, 0.0315) }}>{d.name}</span>
                  <span style={{ display: 'block', color: '#74767d', fontWeight: 600, fontSize: px(height, 0.022) }}>{[d.department, d.room].filter(Boolean).join(' · ')}</span>
                </span>
                <span style={{
                  background: accent, color: '#fff', padding: `${px(height, 0.011)}px ${px(height, 0.0167)}px`, marginLeft: px(height, 0.0148),
                  borderRadius: px(height, 0.0093), fontWeight: 700, fontSize: px(height, 0.022), whiteSpace: 'nowrap',
                }}>{d.goToPage ? t('open') : t('directions')} →</span>
              </button>
            ))}
          </div>
          {s.open && (
            <div
              role="dialog"
              aria-label={s.open.name}
              data-testid="directory-directions"
              style={{
                position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, background: '#fff',
                padding: px(height, 0.037), display: 'flex', flexDirection: 'column',
              }}
            >
              <div style={{ color: accent, fontWeight: 700, fontSize: px(height, 0.024), letterSpacing: '0.06em' }}>{t('directions')}</div>
              <div style={{ color: '#0b0c0e', fontWeight: 800, fontSize: px(height, 0.05), marginTop: px(height, 0.011) }}>{s.open.name}</div>
              <div style={{ color: '#404249', fontWeight: 600, fontSize: px(height, 0.03), marginTop: px(height, 0.011) }}>{[s.open.department, s.open.room].filter(Boolean).join(' · ')}</div>
              {s.open.directions && (
                <div data-testid="directory-directions-text" style={{ color: '#0b0c0e', fontWeight: 600, fontSize: px(height, 0.034), marginTop: px(height, 0.022), whiteSpace: 'pre-wrap' }}>{s.open.directions}</div>
              )}
              <button
                type="button"
                data-testid="directory-directions-close"
                onClick={() => send({ type: 'open', entry: null })}
                style={{
                  marginTop: 'auto', background: accent, color: '#fff', border: 0, borderRadius: px(height, 0.013),
                  padding: px(height, 0.022), fontWeight: 800, fontSize: px(height, 0.03), minHeight: 44, cursor: 'pointer',
                }}
              >{t('close')}</button>
            </div>
          )}
        </div>
      </div>
      {s.keyboardOpen && (
        <div
          data-testid="directory-keyboard"
          style={{
            // Three sides + an explicit height: never four, never `inset`.
            position: 'absolute', left: 0, bottom: 0,
            width: kb.scale === 1 ? '100%' : `${100 / kb.scale}%`, height: kb.panelHeight,
            transform: kb.scale === 1 ? undefined : `scale(${kb.scale})`, transformOrigin: '0 100%',
            overflow: 'hidden',
            background: '#f1f5f9', borderTop: '1px solid #e2e8f0', padding: kb.pad, boxSizing: 'border-box',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: kb.space, height: kb.header }}>
            <div style={{ flex: 1, minWidth: 0, background: '#fff', border: '2px solid #cbd5e1', borderRadius: 10, padding: '0 12px', fontSize: kb.fontSize, fontWeight: 600, height: kb.header, display: 'flex', alignItems: 'center', boxSizing: 'border-box', color: '#0b0c0e', overflow: 'hidden', whiteSpace: 'nowrap' }}>
              {s.query || <span style={{ color: '#94a3b8' }}>{t('searchPlaceholder')}</span>}
            </div>
            {s.query && (
              <button type="button" onClick={() => send({ type: 'query', query: '' })} style={{ marginLeft: kb.space, height: kb.header, minWidth: 44, padding: '0 14px', borderRadius: 10, border: '1px solid #cbd5e1', background: '#fff', fontWeight: 700, fontSize: kb.fontSize, cursor: 'pointer' }}>{t('clear')}</button>
            )}
            <button type="button" data-testid="directory-keyboard-done" onClick={() => send({ type: 'keyboard', open: false })} style={{ marginLeft: kb.space, height: kb.header, minWidth: 44, padding: '0 16px', borderRadius: 10, border: 0, background: accent, color: '#fff', fontWeight: 800, fontSize: kb.fontSize, cursor: 'pointer' }}>{t('done')}</button>
          </div>
          <OnScreenKeyboard
            value={s.query}
            onChange={(v) => send({ type: 'query', query: v })}
            onSubmit={() => send({ type: 'keyboard', open: false })}
            submitLabel={t('done')}
            keyHeight={kb.key}
            keySpace={kb.space}
            fontSize={kb.fontSize}
          />
        </div>
      )}
    </div>
  );
}
