'use client';
/**
 * A template SLIDE — one item of a mixed playlist that shows a template for
 * its duration between images and videos (templates mixed into playlists,
 * 2026-12-11). The rules (start page only, touch holds the rotation, sync is
 * never held) are in `templateSlideRules.ts`.
 *
 * It draws the template the way the full-screen template path in page.tsx
 * does — the same background, the same TemplateScaler, the same per-zone
 * text-style contract and the same lazily-loaded widget renderer — minus what
 * belongs only to a template that owns the screen: page navigation, zone tap
 * actions, native video zones and the emergency face layout. A template
 * playlist still renders through page.tsx exactly as before; this component
 * is only ever mounted for a slide.
 *
 * Taurus (Chromium 83): no `inset` shorthand, no flex `gap`; positioned boxes
 * spell out their sides (3 sides + size where a 4-side object could collapse
 * to `inset`).
 */
import { Suspense, useEffect, type CSSProperties } from 'react';
import { LazyPlayerZoneWidget } from './lazyRenderer';
import { TemplateScaler } from './TemplateScaler';
import { withDefaultTimeZone } from './screenTimeZone';
import { templateSlideZones } from './templateSlideRules';
import { templateBackground } from '@/lib/template-background';
import { templateBrandVars } from '@/lib/template-brand';
import { OnGlassProvider } from '@/components/widgets/render-surface';
import { buildTextStyleRules, buildFieldOnlyStyleRules, textBoxRadius } from '@/components/widgets/text-style-contract';
import { zoneBackgroundFillsBox } from '@/components/widgets/zone-background';
import { cssStringValue } from '@/components/template-builder/css-string-value';

export interface TemplateSlideTemplate {
  id?: string;
  name?: string;
  screenWidth?: number;
  screenHeight?: number;
  bgColor?: string | null;
  bgGradient?: string | null;
  bgImage?: string | null;
  /** The template's OWN brand colours; absent when it follows the organisation's. */
  brandPalette?: unknown;
  isTouchEnabled?: boolean;
  zones?: Array<Record<string, any>>;
  scenes?: Array<{ id: string; isDefault?: boolean | null }>;
}

function parsedConfig(raw: unknown): Record<string, any> {
  let cfg: unknown = raw;
  if (typeof cfg === 'string') {
    try { cfg = JSON.parse(cfg); } catch { cfg = {}; }
  }
  return cfg && typeof cfg === 'object' ? (cfg as Record<string, any>) : {};
}

function bgRule(s: any): string | null {
  if (!s || typeof s !== 'object') return null;
  const bg = typeof s.bgColor === 'string' && s.bgColor.trim();
  if (!bg || bg === 'transparent' || bg === 'inherit') return null;
  return `background-color: ${bg} !important; background: ${bg} !important; background-image: none !important`;
}

/** The scoped CSS a zone's text-style overrides compile to (same contract as the full-screen path). */
export function slideZoneCss(zoneId: string, widgetType: string, cfg: Record<string, any>): string {
  const chunks: string[] = [];
  const sel = `[data-slide-zone-id="${zoneId}"]`;
  const zoneRules = buildTextStyleRules(cfg);
  if (zoneRules.length) chunks.push(`${sel} *:not(svg):not(svg *) { ${zoneRules.join('; ')} }`);
  const zoneBg = zoneBackgroundFillsBox(widgetType, cfg) ? bgRule(cfg) : null;
  if (zoneBg) chunks.push(`${sel}, ${sel} *:not(svg):not(svg *) { ${zoneBg} }`);
  const radius = textBoxRadius(widgetType, cfg);
  if (radius) chunks.push(`${sel} { border-radius: ${radius} !important }`);
  const perField = cfg._styles && typeof cfg._styles === 'object' ? cfg._styles : {};
  for (const [fieldKey, fieldStyle] of Object.entries(perField)) {
    const r = buildTextStyleRules(fieldStyle as any);
    const fieldOnly = buildFieldOnlyStyleRules(fieldStyle as any);
    if (!r.length && !fieldOnly.length) continue;
    const fsel = `${sel} [data-field="${cssStringValue(fieldKey)}"]`;
    if (r.length) chunks.push(`${fsel}, ${fsel} *:not(svg):not(svg *) { ${r.join('; ')} }`);
    if (fieldOnly.length) chunks.push(`${fsel} { ${fieldOnly.join('; ')} }`);
  }
  return chunks.join('\n');
}

export function TemplateSlide({
  template,
  screenTimeZone,
  brandPalette = null,
  fitMode = 'auto',
  active = false,
  onShown,
  interactive = false,
  onInteract,
}: {
  template: TemplateSlideTemplate;
  screenTimeZone: string | null;
  /** The organisation's brand colours (brandPalette.ts); `false` = this is alert content, which takes no brand. */
  brandPalette?: object | null | false;
  fitMode?: 'contain' | 'cover' | 'auto';
  /** This slide is the one on the glass (not the hidden next-up). */
  active?: boolean;
  /**
   * Called once each time the slide becomes the one on the glass. A slide
   * fetches no file of its own, so being mounted active is its success
   * (the page's markItemSucceeded — the same proof an image's onLoad gives).
   */
  onShown?: () => void;
  /** A touch template's slide takes taps; any other slide is signage. */
  interactive?: boolean;
  /** Called on every press inside an interactive slide (holds the rotation). */
  onInteract?: () => void;
}) {
  useEffect(() => {
    if (active) onShown?.();
    // onShown is a stable page callback; re-run only on the active edge.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
  const zones = templateSlideZones(template.zones as Array<{ sceneId?: string | null } & Record<string, any>>, template.scenes);
  // The same background stack as the full-screen template path (and the
  // editor and Preview): lib/template-background.ts. The picture is painted by
  // TemplateScaler on the composition rectangle; this box paints only the calm
  // colour around it (owner-reported 2026-12-13: on a square display the
  // background slid away from the foreground).
  const paint = templateBackground(template);
  const bg: CSSProperties = { background: paint.base };
  const brandVars = brandPalette === false ? undefined : templateBrandVars(template.brandPalette) ?? templateBrandVars(brandPalette);
  return (
    <div
      data-template-slide={template.id ?? ''}
      onPointerDown={interactive ? () => onInteract?.() : undefined}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        pointerEvents: interactive ? undefined : 'none',
        ...bg,
        ...brandVars,
      }}
    >
      <TemplateScaler
        designW={template.screenWidth || 1920}
        designH={template.screenHeight || 1080}
        fitMode={fitMode}
        backdrop={{ key: paint.form, style: paint.layer }}
      >
        {zones.map((zone: Record<string, any>) => {
          const cfg = parsedConfig(zone.defaultConfig);
          const css = slideZoneCss(String(zone.id), String(zone.widgetType), cfg);
          const rot = typeof cfg._zoneRotation === 'number' ? cfg._zoneRotation : 0;
          const opa = typeof cfg._zoneOpacity === 'number' ? cfg._zoneOpacity : 1;
          return (
            <div
              key={String(zone.id)}
              data-slide-zone-id={String(zone.id)}
              style={{
                position: 'absolute',
                overflow: 'hidden',
                left: `${zone.x}%`,
                top: `${zone.y}%`,
                width: `${zone.width}%`,
                height: `${zone.height}%`,
                zIndex: zone.zIndex || 0,
                ...(rot ? { transform: `rotate(${rot}deg)` } : {}),
                ...(opa < 1 ? { opacity: opa } : {}),
              }}
            >
              {css ? <style>{css}</style> : null}
              <Suspense fallback={null}>
                <OnGlassProvider value={active}>
                  <LazyPlayerZoneWidget
                    zoneId={String(zone.id)}
                    widgetType={String(zone.widgetType)}
                    config={withDefaultTimeZone(cfg, screenTimeZone)}
                    width={zone.width}
                    height={zone.height}
                  />
                </OnGlassProvider>
              </Suspense>
            </div>
          );
        })}
      </TemplateScaler>
    </div>
  );
}
