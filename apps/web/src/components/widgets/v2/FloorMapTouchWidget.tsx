"use client";
/**
 * Floor map — a display widget with the operator's own map (2026-12-11).
 *
 * The map is an image picked from Assets; the pins are a list edited in
 * Properties (label, across %, down %, optional page). A tap on a pin opens
 * its page (the same "Go to page" a Button sends) or, with no page, shows its
 * label. The player remounts every zone on the idle return, so a selected pin
 * clears for the next visitor.
 *
 * Builder vs screen: with no image the builder says where to pick one; a real
 * screen shows no invented floor plan (render-surface.tsx).
 *
 * Ships to Chromium-83 LED controllers: no `inset`, no flex `gap`.
 */
import React, { useState } from 'react';
import { useTranslations } from 'next-intl';
import { resolveStyle, frameStyle } from './_shared/styleSystem';
import type { BaseCfg, WidgetProps } from './_shared/types';
import { useRenderSurface } from '../render-surface';
import { resolveAssetUrl } from '@/lib/asset-cdn';
import { goToTouchPage } from './touch-go-to-page';

export interface FloorMapPin { label?: string; x?: number | string; y?: number | string; goToPage?: string }

export interface FloorMapTouchCfg extends BaseCfg {
  title?: string;
  mapImageUrl?: string;
  /** Older field name on the picture-only widget. */
  mapAsset?: string | null;
  pins?: FloorMapPin[];
  alt?: string;
}

export interface NormalPin { label: string; x: number; y: number; goToPage: string }

function pct(v: unknown, fallback: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(100, Math.max(0, n));
}

/** Pure: saved pins → pins on the map (positions clamped to 0–100, unlabelled + page-less dropped). */
export function normalizePins(raw: unknown): NormalPin[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalPin[] = [];
  for (const p of raw) {
    if (!p || typeof p !== 'object') continue;
    const r = p as FloorMapPin;
    const label = typeof r.label === 'string' ? r.label.trim() : '';
    const goToPage = typeof r.goToPage === 'string' ? r.goToPage.trim() : '';
    if (!label && !goToPage) continue;
    out.push({ label, x: pct(r.x, 50), y: pct(r.y, 50), goToPage });
  }
  return out;
}

/** Pure: the map image to draw ('' = none). */
export function floorMapImage(cfg: FloorMapTouchCfg | null | undefined): string {
  const c = cfg ?? {};
  const raw = (typeof c.mapImageUrl === 'string' && c.mapImageUrl.trim()) || (typeof c.mapAsset === 'string' && c.mapAsset.trim()) || '';
  return raw ? resolveAssetUrl(raw) : '';
}

export type PinTap = { kind: 'page'; sceneId: string } | { kind: 'select'; index: number | null };

/** Pure: what a tap on pin `index` does, given which pin is selected now. */
export function floorPinTap(pins: NormalPin[], index: number, selected: number | null): PinTap {
  const p = pins[index];
  if (p && p.goToPage) return { kind: 'page', sceneId: p.goToPage };
  return { kind: 'select', index: selected === index ? null : index };
}

function px(z: number, f: number): number { return Math.max(8, Math.round(z * f)); }

export function FloorMapTouchWidget({ config, height = 480 }: WidgetProps<FloorMapTouchCfg>) {
  const t = useTranslations('touchWidgets.floorMap');
  const surface = useRenderSurface();
  const c = config ?? {};
  const r = resolveStyle({ bgColor: '#0b0c0e', textColor: '#fff', accentColor: '#7b5cff', ...c.style });
  const accent = r.accent?.primary || '#7b5cff';
  const img = floorMapImage(c);
  const pins = normalizePins(c.pins);
  const [selected, setSelected] = useState<number | null>(null);
  const title = typeof c.title === 'string' ? c.title.trim() : '';
  const dot = Math.max(28, px(height, 0.05));

  const tap = (i: number) => {
    const what = floorPinTap(pins, i, selected);
    if (what.kind === 'page') {
      if (!goToTouchPage(what.sceneId)) setSelected(i);
    } else {
      setSelected(what.index);
    }
  };

  return (
    <div style={frameStyle(r)} data-testid="floor-map">
      <div style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, padding: '4%', display: 'flex', flexDirection: 'column' }}>
        {title && (
          <div style={{ fontWeight: 800, fontSize: px(height, 0.06), letterSpacing: '-0.01em', marginBottom: px(height, 0.02) }}>{title}</div>
        )}
        <div style={{ flex: 1, position: 'relative', overflow: 'hidden', borderRadius: px(height, 0.0167), background: '#11161e' }}>
          {img ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={img}
              alt={c.alt || title || ''}
              data-testid="floor-map-image"
              style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', objectFit: 'contain' }}
            />
          ) : surface === 'builder' ? (
            <div style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#9aa3b2', fontWeight: 700, fontSize: px(height, 0.035), textAlign: 'center', padding: 16, boxSizing: 'border-box' }}>
              {t('noImage')}
            </div>
          ) : null}
          {pins.map((p, i) => {
            const on = selected === i;
            return (
              <button
                key={i}
                type="button"
                data-testid="floor-map-pin"
                aria-label={p.label || t('opensPage')}
                aria-pressed={on}
                onClick={() => tap(i)}
                style={{
                  position: 'absolute', left: `${p.x}%`, top: `${p.y}%`,
                  transform: 'translate(-50%, -50%)', minWidth: 44, minHeight: 44,
                  background: 'transparent', border: 0, padding: 0, cursor: 'pointer',
                  display: 'flex', flexDirection: 'column', alignItems: 'center',
                }}
              >
                <span aria-hidden style={{
                  display: 'block', width: dot, height: dot, borderRadius: '50%',
                  background: on ? '#22c55e' : accent, border: '3px solid #fff', boxShadow: '0 2px 8px rgba(0,0,0,.45)',
                }} />
                {(on || p.goToPage) && p.label && (
                  <span data-testid="floor-map-pin-label" style={{
                    marginTop: 6, background: 'rgba(11,12,14,.85)', color: '#fff', borderRadius: 8,
                    padding: `${px(height, 0.008)}px ${px(height, 0.014)}px`, fontWeight: 700, fontSize: px(height, 0.03), whiteSpace: 'nowrap',
                  }}>{p.label}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
