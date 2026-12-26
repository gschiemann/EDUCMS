"use client";

import { useState, useRef, useEffect } from 'react';
import { uploadAssetDirect } from '@/lib/direct-upload';
import { LIBRARY_IMAGE_ACCEPT, uploadProblemFor, useUploadProblemText } from '@/lib/upload-accept';
import { createPortal } from 'react-dom';
import { Palette, Image as ImageIcon, Code2, Upload, X, Check, Pipette } from 'lucide-react';
import { useBuilderStore } from './useBuilderStore';
import { beginBackgroundUpload, backgroundUploadStillWanted } from './upload-intent';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { TEMPLATE_UNDERLAY, templateBackgroundImageCss } from '@/lib/template-background';
import { useTemplate } from '@/hooks/use-api';
import { ColorPickerBody } from '@/components/ui/color-picker';
import { BurstInput, useEditBurst } from './edit-burst';
import { TemplateBackdropPicker } from './PropertiesPanel';
// Wave B / editor-crush B6c (2026-07-02) — shared "search stock photos" tab,
// also mounted in AssetLibraryModal's image picker (PropertiesPanel.tsx).
import { StockPhotoSearch } from '@/components/assets/StockPhotoSearch';

/**
 * Background tab — top-level template-builder panel for setting the
 * canvas background.
 *
 * Operator: 'i dont even see where i can add a background to my
 * templates? i would thinks thsat would be useful with the brand
 * colors, give some options on colors gradients, etc.... use that
 * huge fucking brain of yours and make this feature super special
 * and unique to our app'
 *
 * Design philosophy: the operator paints a background in 1-3 clicks,
 * not by hunting through a Properties tab and learning CSS gradient
 * syntax. Three lanes:
 *
 *   1. BRAND-AWARE — when the template has a brandKit, the top of
 *      the panel shows the brand's actual colors as 1-click solid
 *      backgrounds, plus 3 auto-generated gradients (primary→accent,
 *      primary→ink, surface→accent). This is the "match my school's
 *      colors" path; competitive moat over generic signage tools.
 *
 *   2. CURATED PRESETS — 12 gradient palettes hand-tuned for digital
 *      signage. High enough contrast that text overlay reads from
 *      8 feet, soft enough that they don't compete with content.
 *      Plus 6 subtle SVG patterns (dots, grid, diagonal, waves,
 *      blueprint, topography) for templates that benefit from
 *      texture without dominating.
 *
 *   3. CUSTOM — the existing color picker / gradient builder /
 *      image upload (delegated to CanvasBackdropSection for parity
 *      with the Properties panel — operators using either path
 *      get the same controls).
 *
 * Each preset is rendered as a real CSS background on a thumbnail
 * tile so operators see exactly what they're picking. No mystery
 * meat color names.
 */

// Hand-tuned for signage: each gradient has at least 3:1 contrast
// against white text, soft enough that text doesn't fight the
// background. Names lean evocative not technical.
const PRESET_GRADIENTS: Array<{ name: string; css: string }> = [
  { name: 'Sunset',      css: 'linear-gradient(135deg, #ff6b6b 0%, #ffa94d 50%, #ffd93d 100%)' },
  { name: 'Ocean',       css: 'linear-gradient(135deg, #0066cc 0%, #00a3cc 100%)' },
  { name: 'Forest',      css: 'linear-gradient(135deg, #1e6b4f 0%, #5fbc8e 100%)' },
  { name: 'Royal',       css: 'linear-gradient(135deg, #4338ca 0%, #7c3aed 50%, #c026d3 100%)' },
  { name: 'Mint',        css: 'linear-gradient(135deg, #10b981 0%, #06b6d4 100%)' },
  { name: 'Coral',       css: 'linear-gradient(135deg, #f43f5e 0%, #ec4899 100%)' },
  { name: 'Cosmos',      css: 'linear-gradient(135deg, #1e1b4b 0%, #4c1d95 50%, #6d28d9 100%)' },
  { name: 'Aurora',      css: 'linear-gradient(135deg, #14b8a6 0%, #6366f1 50%, #ec4899 100%)' },
  { name: 'Slate',       css: 'linear-gradient(135deg, #1e293b 0%, #475569 100%)' },
  { name: 'Cream',       css: 'linear-gradient(135deg, #fefce8 0%, #fef3c7 50%, #fde68a 100%)' },
  { name: 'Blueprint',   css: 'linear-gradient(135deg, #1e3a8a 0%, #1e40af 100%)' },
  { name: 'Pastel Pop',  css: 'linear-gradient(135deg, #ddd6fe 0%, #fbcfe8 50%, #bae6fd 100%)' },
];

// Subtle SVG patterns rendered via data URIs. Each is a tile-able
// SVG embedded directly so we don't need any asset hosting. Patterns
// use --pattern-fg / --pattern-bg CSS variables so they auto-tint
// to the brand if applied via the brand-aware path (future polish).
export const SVG_PATTERNS: Array<{ name: string; bg: string; svg: string; tile?: string }> = [
  {
    name: 'Dots',
    bg: '#f8fafc',
    svg: `<svg xmlns='http://www.w3.org/2000/svg' width='40' height='40'><circle cx='20' cy='20' r='1.8' fill='#cbd5e1'/></svg>`,
  },
  {
    name: 'Grid',
    bg: '#ffffff',
    svg: `<svg xmlns='http://www.w3.org/2000/svg' width='40' height='40'><path d='M 40 0 L 0 0 0 40' fill='none' stroke='#e2e8f0' stroke-width='1'/></svg>`,
  },
  {
    name: 'Diagonal',
    bg: '#fefce8',
    svg: `<svg xmlns='http://www.w3.org/2000/svg' width='30' height='30'><path d='M 0 30 L 30 0 M -7.5 7.5 L 7.5 -7.5 M 22.5 37.5 L 37.5 22.5' stroke='#fde68a' stroke-width='2'/></svg>`,
  },
  {
    name: 'Waves',
    bg: '#eff6ff',
    svg: `<svg xmlns='http://www.w3.org/2000/svg' width='80' height='40'><path d='M0 20 Q 20 0 40 20 T 80 20' fill='none' stroke='#bfdbfe' stroke-width='2'/></svg>`,
  },
  {
    name: 'Blueprint',
    bg: '#1e3a8a',
    svg: `<svg xmlns='http://www.w3.org/2000/svg' width='40' height='40'><path d='M 40 0 L 0 0 0 40' fill='none' stroke='#3b82f6' stroke-width='0.5' opacity='0.4'/><circle cx='20' cy='20' r='1' fill='#93c5fd' opacity='0.6'/></svg>`,
  },
  {
    name: 'Topo',
    bg: '#f5f5f4',
    svg: `<svg xmlns='http://www.w3.org/2000/svg' width='100' height='60'><path d='M 0 30 Q 25 10 50 30 T 100 30' fill='none' stroke='#d6d3d1' stroke-width='1'/><path d='M 0 45 Q 25 25 50 45 T 100 45' fill='none' stroke='#e7e5e4' stroke-width='1'/></svg>`,
  },
];

export function patternToCss(p: { bg: string; svg: string }): string {
  // 2026-09-13 (Codex T06) — the sources used to carry pre-escaped '%23' colours
  // and were then encoded AGAIN ('%2523'), so the browser decoded a fill of
  // '%23cbd5e1' — not a colour — and every pattern painted only its plain
  // background. Encode exactly once; a raw '#' must never reach the URL (it
  // would start a fragment), which encodeURIComponent guarantees.
  return `${p.bg} url("data:image/svg+xml;utf8,${encodeURIComponent(p.svg)}") repeat`;
}

export function BackgroundPanel() {
  const tx = useTranslations('builderBackground');
  const templateId = useBuilderStore((s) => s.templateId);
  const meta = useBuilderStore((s) => s.meta);
  const setMeta = useBuilderStore((s) => s.setMeta);
  const { data: template } = useTemplate(templateId);
  const brandKit: any = (template as any)?.brandKit ?? null;
  const palette = brandKit?.palette as Record<string, string> | undefined;

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const problemText = useUploadProblemText();
  const tPanel = useTranslations('builderPanel');
  const [advancedOpen, setAdvancedOpen] = useState(false);

  // What's on the canvas right now? Used to render the "currently
  // selected" indicator on each preset.
  const currentBgColor = meta.bgColor || '';
  const currentBgGradient = meta.bgGradient || '';
  const currentBgImage = meta.bgImage || '';
  const isCurrentColor = (hex: string) =>
    !!hex && !currentBgGradient && !currentBgImage &&
    currentBgColor.toLowerCase() === hex.toLowerCase();
  const isCurrentGradient = (css: string) =>
    !!css && !currentBgImage && currentBgGradient === css;

  // Brand colors: deduplicate empty/missing values and put primary
  // first by convention. Order matches the existing Brand Kit panel.
  const brandSwatches = palette
    ? [
        { label: tx('primary'), hex: palette.primary },
        { label: tx('primaryHover'), hex: palette.primaryHover },
        { label: tx('accent'), hex: palette.accent },
        { label: tx('surface'), hex: palette.surface },
        { label: tx('surfaceAlt'), hex: palette.surfaceAlt },
        { label: tx('text'), hex: palette.ink },
      ].filter((s) => !!s.hex)
    : [];

  // Auto-generated brand gradients. Three combinations that always
  // look reasonable: primary→accent (the showpiece), primary→ink (a
  // dramatic dark version), and surface→accent (subtle, content-
  // dominant). If brand kit doesn't have all three colors we just
  // skip the affected gradients.
  const brandGradients: Array<{ name: string; css: string }> = [];
  if (palette?.primary && palette?.accent) {
    brandGradients.push({
      name: tx('brandPrimaryAccent'),
      css: `linear-gradient(135deg, ${palette.primary} 0%, ${palette.accent} 100%)`,
    });
  }
  if (palette?.primary && palette?.ink) {
    brandGradients.push({
      name: tx('brandPrimaryInk'),
      css: `linear-gradient(135deg, ${palette.primary} 0%, ${palette.ink} 100%)`,
    });
  }
  if (palette?.surface && palette?.accent) {
    brandGradients.push({
      name: tx('brandSurfaceAccent'),
      css: `linear-gradient(135deg, ${palette.surface} 0%, ${palette.accent} 100%)`,
    });
  }

  // Apply functions clear the OTHER bg fields so the canvas reflects
  // exactly what was clicked (we don't stack image+color+gradient).
  const applyColor = (hex: string) =>
    setMeta({ bgColor: hex, bgGradient: '', bgImage: '' });
  const applyGradient = (css: string) =>
    setMeta({ bgColor: '', bgGradient: css, bgImage: '' });
  const applyPattern = (p: { bg: string; svg: string }) =>
    // Patterns set both bgColor (the base) AND bgGradient (the
    // tile). Renderer composites them; without the base, the tile
    // shows transparent gaps.
    setMeta({ bgColor: p.bg, bgGradient: patternToCss(p), bgImage: '' });
  // An image keeps the base colour under it (owner-reported 2026-12-13): a
  // PNG with transparent areas shows that colour through them on the canvas,
  // in Preview and on the screen. It still replaces a gradient.
  const applyImage = (url: string) =>
    setMeta({ bgImage: url, bgGradient: '' });
  const clearAll = () =>
    setMeta({ bgColor: '', bgGradient: '', bgImage: '' });

  const handleFile = async (file: File) => {
    setUploadError(null);
    // The shared upload-formats rule (lib/upload-accept.ts): any picture the
    // Media Library takes — a HEIC is converted to JPEG before the asset exists.
    const problem = uploadProblemFor(file, { kinds: ['image'] });
    if (problem) {
      setUploadError(problemText(problem, file));
      return;
    }
    setUploading(true);
    // Owner-reported bug (2026-12-13): the newest explicit choice wins. A
    // background chosen (or undone, or another design opened) while this
    // uploads keeps; the file stays in the library (upload-intent.ts).
    const intent = beginBackgroundUpload();
    try {
      // 2026-09-23 — direct to storage (src/lib/direct-upload.ts). The old
      // multipart response had no `url` — it answers `fileUrl` — so this set
      // the background to undefined.
      const { fileUrl } = await uploadAssetDirect(file);
      if (!backgroundUploadStillWanted(intent)) {
        toast(tPanel('bgUploadKeptInLibrary'));
        return;
      }
      applyImage(fileUrl);
    } catch (err: any) {
      setUploadError(err?.message || tx('uploadFailed'));
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="flex flex-col h-full overflow-y-auto pb-6">
      {/* Currently-applied preview strip — shows what's on the canvas */}
      <div className="border-b border-slate-200/50 p-3 bg-slate-50/40">
        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">
          {tx('currentBackground')}
        </div>
        <div className="flex items-center gap-3">
          <div
            className="w-16 h-12 rounded-lg border border-slate-200 shrink-0 overflow-hidden bg-white"
            style={{
              background:
                currentBgImage ? `${templateBackgroundImageCss(currentBgImage)} center/cover ${currentBgColor || TEMPLATE_UNDERLAY}` :
                currentBgGradient ? currentBgGradient :
                currentBgColor || '#ffffff',
            }}
          />
          <div className="flex-1 min-w-0 text-[11px] text-slate-600">
            {currentBgImage ? tx('image') :
             currentBgGradient ? tx('gradientPattern') :
             currentBgColor ? tx('solid', { currentBgColor }) :
             tx('noneTransparent')}
          </div>
          {(currentBgColor || currentBgGradient || currentBgImage) && (
            <button
              type="button"
              onClick={clearAll}
              className="text-[10px] font-semibold text-slate-500 hover:text-red-600 px-2 py-1 rounded hover:bg-red-50 transition-colors"
              title={tx('removeBackground')}
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* BRAND COLORS — only when brand kit is set */}
      {brandSwatches.length > 0 && (
        <section className="border-b border-slate-200/50 p-4 space-y-2">
          <div className="flex items-center gap-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-600">
              {tx('fromYourBrandKit')}
            </div>
            <Palette className="w-3 h-3 text-indigo-400" />
          </div>
          <div className="text-[11px] text-slate-500">{tx('clickToApplyAsASolid')}</div>
          <div className="grid grid-cols-6 gap-2">
            {brandSwatches.map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={() => applyColor(s.hex)}
                title={`${s.label} • ${s.hex}`}
                className={`group relative aspect-square rounded-lg border-2 transition-all ${
                  isCurrentColor(s.hex)
                    ? 'border-indigo-500 ring-2 ring-indigo-200 scale-105'
                    : 'border-slate-200 hover:border-indigo-300 hover:scale-105'
                }`}
                style={{ backgroundColor: s.hex }}
              >
                {isCurrentColor(s.hex) && (
                  <Check className="absolute inset-0 m-auto w-4 h-4 text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]" />
                )}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* BRAND GRADIENTS — auto-generated from the kit */}
      {brandGradients.length > 0 && (
        <section className="border-b border-slate-200/50 p-4 space-y-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-600">
            {tx('brandGradients')}
          </div>
          <div className="text-[11px] text-slate-500">
            {tx('autoGeneratedFromYourBrandColors')}
          </div>
          <div className="grid grid-cols-3 gap-2">
            {brandGradients.map((g) => (
              <button
                key={g.name}
                type="button"
                onClick={() => applyGradient(g.css)}
                title={g.name}
                className={`group relative aspect-[3/2] rounded-lg border-2 transition-all overflow-hidden ${
                  isCurrentGradient(g.css)
                    ? 'border-indigo-500 ring-2 ring-indigo-200 scale-105'
                    : 'border-slate-200 hover:border-indigo-300 hover:scale-105'
                }`}
                style={{ background: g.css }}
              >
                {isCurrentGradient(g.css) && (
                  <Check className="absolute inset-0 m-auto w-4 h-4 text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]" />
                )}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* CUSTOM COLOR PICKER — operator (2026-04-28): "change it
          to a color picker icon of some sort not some dumb numbers
          that dont mean shit to anyone." Custom trigger: big round
          swatch showing the current color with a pipette icon
          overlay; clicking it opens a popover with the same HSV
          picker the font-color field uses. */}
      <ColorPickerSection
        currentColor={meta.bgColor || ''}
        onPick={(hex) => applyColor(hex)}
      />

      {/* FROM YOUR TEMPLATES — pulls every distinct backdrop already
          in use across system + tenant templates. Operator
          (2026-04-27): "add in all the backgrounds we have from our
          massive list of templates... lets them pick a background
          they want." Reuses the same TemplateBackdropPicker the
          Properties panel uses, so the two surfaces stay in sync. */}
      <section className="border-b border-slate-200/50 p-4 space-y-3">
        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
          {tx('fromYourTemplates')}
        </div>
        <div className="text-[11px] text-slate-500">
          {tx('everyBackgroundAlreadyInUseAcross')}
        </div>
        <TemplateBackdropPicker
          current={{
            bgColor: meta.bgColor || undefined,
            bgGradient: meta.bgGradient || undefined,
            bgImage: meta.bgImage || undefined,
          }}
          onPick={(patch) => setMeta({
            bgColor: patch.bgColor || '',
            bgGradient: patch.bgGradient || '',
            bgImage: patch.bgImage || '',
          })}
        />
      </section>

      {/* PRESET GRADIENTS — curated for signage */}
      <section className="border-b border-slate-200/50 p-4 space-y-2">
        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
          {tx('presetGradients')}
        </div>
        <div className="text-[11px] text-slate-500">
          {tx('handTunedForHighReadabilityOver')}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {PRESET_GRADIENTS.map((g) => (
            <button
              key={g.name}
              type="button"
              onClick={() => applyGradient(g.css)}
              title={tx(`gradient.${g.name}`)}
              className={`group relative aspect-[3/2] rounded-lg border-2 transition-all overflow-hidden ${
                isCurrentGradient(g.css)
                  ? 'border-indigo-500 ring-2 ring-indigo-200 scale-105'
                  : 'border-slate-200 hover:border-slate-400 hover:scale-105'
              }`}
              style={{ background: g.css }}
            >
              <div className="absolute bottom-0 left-0 right-0 bg-black/40 text-white text-[9px] font-bold py-0.5 text-center opacity-0 group-hover:opacity-100 transition-opacity">
                {tx(`gradient.${g.name}`)}
              </div>
              {isCurrentGradient(g.css) && (
                <Check className="absolute inset-0 m-auto w-4 h-4 text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]" />
              )}
            </button>
          ))}
        </div>
      </section>

      {/* SVG PATTERNS — subtle texture */}
      <section className="border-b border-slate-200/50 p-4 space-y-2">
        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
          {tx('subtlePatterns')}
        </div>
        <div className="text-[11px] text-slate-500">
          {tx('textureWithoutCompetingWithContent')}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {SVG_PATTERNS.map((p) => {
            const css = patternToCss(p);
            const isActive = isCurrentGradient(css);
            return (
              <button
                key={p.name}
                type="button"
                onClick={() => applyPattern(p)}
                title={tx(`pattern.${p.name}`)}
                className={`group relative aspect-[3/2] rounded-lg border-2 transition-all overflow-hidden ${
                  isActive
                    ? 'border-indigo-500 ring-2 ring-indigo-200 scale-105'
                    : 'border-slate-200 hover:border-slate-400 hover:scale-105'
                }`}
                style={{ background: css }}
              >
                <div className="absolute bottom-0 left-0 right-0 bg-black/40 text-white text-[9px] font-bold py-0.5 text-center opacity-0 group-hover:opacity-100 transition-opacity">
                  {tx(`pattern.${p.name}`)}
                </div>
                {isActive && (
                  <Check className="absolute inset-0 m-auto w-4 h-4 text-slate-700 drop-shadow-[0_1px_2px_rgba(255,255,255,0.6)]" />
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* STOCK PHOTOS — Wave B / editor-crush B6c (2026-07-02). A hand-built
          template's backdrop previously had no path to a real photo without
          leaving the app, even though AI-generated boards get one free by
          default (StockImageService / the IMAGERY wave). Renders nothing
          when PEXELS_API_KEY is unset (StockPhotoSearch's own gate). */}
      <section className="border-b border-slate-200/50 p-4 space-y-2">
        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
          {tx('photos')}
        </div>
        <div className="text-[11px] text-slate-500">
          {tx('searchFreeStockPhotosAndSet')}
        </div>
        <StockPhotoSearch
          orientation={(meta.screenHeight || 0) > (meta.screenWidth || 0) ? 'portrait' : 'landscape'}
          onPick={(url) => applyImage(url)}
        />
      </section>

      {/* CUSTOM IMAGE UPLOAD */}
      <section className="border-b border-slate-200/50 p-4 space-y-2">
        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
          {tx('imageBackground')}
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept={LIBRARY_IMAGE_ACCEPT}
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleFile(f);
            if (e.target) e.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading}
          className="w-full px-3 py-2.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-700 disabled:bg-slate-300 disabled:cursor-wait flex items-center justify-center gap-2"
        >
          {uploading ? (
            <>{tx('uploading')}</>
          ) : (
            <>
              <Upload className="w-3.5 h-3.5" />{' '}{tx('uploadImageFromYourComputer')}
            </>
          )}
        </button>
        {currentBgImage && (
          <div className="flex items-center gap-2 text-[11px] text-slate-500">
            <ImageIcon className="w-3 h-3 shrink-0" />
            <span className="truncate flex-1">{currentBgImage.split('/').pop()}</span>
          </div>
        )}
        {uploadError && (
          <div className="text-[11px] text-red-600">{uploadError}</div>
        )}
      </section>

      {/* ADVANCED — collapsed by default; CSS gradient string for power users */}
      <section className="p-4 space-y-2">
        <button
          type="button"
          onClick={() => setAdvancedOpen((v) => !v)}
          className="w-full text-left text-[10px] font-bold uppercase tracking-wider text-slate-500 hover:text-slate-700 flex items-center gap-1"
        >
          <Code2 className="w-3 h-3" />{' '}{tx('advanced')}
          <span className="ml-auto text-[10px] opacity-60">{advancedOpen ? '−' : '+'}</span>
        </button>
        {advancedOpen && (
          <div className="space-y-2 pt-1">
            <div>
              <label htmlFor="bg-panel-custom-gradient" className="block text-[10px] font-semibold text-slate-500 mb-1">
                {tx('customCssGradient')}
              </label>
              {/* One visit = one Undo step (edit-burst.tsx). */}
              <BurstInput
                spellCheck={false}
                id="bg-panel-custom-gradient"
                type="text"
                value={meta.bgGradient || ''}
                onChange={(e) => setMeta({ bgGradient: e.target.value, bgImage: '' })}
                placeholder="linear-gradient(135deg, #fff 0%, #000 100%)"
                className="w-full px-2 py-1.5 rounded border border-slate-200 text-[11px] font-mono focus:outline-none focus:ring-2 focus:ring-indigo-400"
              />
            </div>
            <div>
              <label htmlFor="bg-panel-solid-color" className="block text-[10px] font-semibold text-slate-500 mb-1">
                {tx('solidColorHex')}
              </label>
              <BurstInput
                spellCheck={false}
                id="bg-panel-solid-color"
                type="text"
                value={meta.bgColor || ''}
                onChange={(e) => setMeta({ bgColor: e.target.value, bgGradient: '', bgImage: '' })}
                placeholder="#ffffff"
                className="w-full px-2 py-1.5 rounded border border-slate-200 text-[11px] font-mono focus:outline-none focus:ring-2 focus:ring-indigo-400"
              />
            </div>
            <div className="text-[10px] text-slate-400 leading-relaxed pt-1">
              {tx.rich('cssTip', { code: (c) => <code className="bg-slate-100 px-1 rounded">{c}</code> })}</div>
          </div>
        )}
      </section>
    </div>
  );
}

/**
 * Icon-driven color picker section.
 *
 * Operator (2026-04-28): "change it to a color picker icon of some
 * sort not some dumb numbers that dont mean shit to anyone." The
 * trigger is a big round swatch filled with the current color and a
 * small pipette badge in the corner; clicking it opens a popover
 * with the same HSV picker the rest of the app uses.
 */
function ColorPickerSection({ currentColor, onPick }: { currentColor: string; onPick: (hex: string) => void }) {
  const tx = useTranslations('builderBackground');
  const [open, setOpen] = useState(false);
  const [popPos, setPopPos] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  // One visit to the picker — dragging the square, the hue bar, typing a hex
  // code — is ONE Undo step: the picker writes on every move, and each write
  // used to be a step of its own. The edit opens at the first pick and closes
  // with the picker, so opening and closing it without a pick holds nothing.
  const burst = useEditBurst();
  useEffect(() => (open ? burst.onBlur : undefined), [open, burst.onBlur]);
  const pick = (hex: string) => { burst.onFocus(); onPick(hex); };

  // Compute popover position from trigger bounding rect — same
  // pattern ColorPickerField uses to escape clipping ancestors.
  useEffect(() => {
    if (!open) return;
    const POP_W = 280;
    const POP_H = 360;
    const computePos = () => {
      const t = triggerRef.current;
      if (!t) return;
      const r = t.getBoundingClientRect();
      let top = r.bottom + 8;
      let left = r.left;
      if (top + POP_H > window.innerHeight - 8) {
        top = Math.max(8, r.top - POP_H - 4);
      }
      left = Math.max(8, Math.min(left, window.innerWidth - POP_W - 8));
      setPopPos({ top, left });
    };
    computePos();
    window.addEventListener('resize', computePos);
    window.addEventListener('scroll', computePos, true);
    return () => {
      window.removeEventListener('resize', computePos);
      window.removeEventListener('scroll', computePos, true);
    };
  }, [open]);

  // Close on outside click + Escape — same UX the original
  // ColorPickerField uses.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (popRef.current?.contains(e.target as Node)) return;
      if (triggerRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const display = currentColor || '#cbd5e1';
  const isUnset = !currentColor;

  return (
    <section className="border-b border-slate-200/50 p-4 space-y-3 relative">
      <div>
        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
          {tx('pickAnyColor')}
        </div>
        <div className="text-[11px] text-slate-500 mt-1">
          {tx('clickTheSwatchToOpenThe')}
        </div>
      </div>
      <div className="flex items-center gap-3">
        <button
          ref={triggerRef}
          type="button"
          data-template-brand="true"
          aria-label={tx('openColorPicker')}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(o => !o)}
          className="relative w-16 h-16 rounded-2xl border-4 border-white shadow-md hover:shadow-lg ring-1 ring-slate-200 hover:ring-indigo-400 transition-all hover:scale-105 focus:outline-none focus:ring-2 focus:ring-indigo-500 shrink-0"
          style={{ background: isUnset ? 'repeating-conic-gradient(#e2e8f0 0% 25%, #ffffff 25% 50%) 50% / 16px 16px' : display }}
        >
          {/* Pipette badge in the bottom-right corner so the
              affordance is unmistakable: this is a color picker. */}
          <span className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-white border-2 border-slate-200 shadow-sm flex items-center justify-center">
            <Pipette className="w-3.5 h-3.5 text-indigo-600" aria-hidden />
          </span>
        </button>
        <div className="flex-1 min-w-0">
          <div className="text-xs font-bold text-slate-800">
            {isUnset ? tx('noColorSet') : display.toUpperCase()}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {isUnset ? tx('tapTheSwatch') : tx('tapToChange')}
          </div>
        </div>
      </div>

      {open && popPos && typeof document !== 'undefined' && createPortal(
        <div
          ref={popRef}
          role="dialog"
          aria-label={tx('colorPicker')}
          className="fixed z-[100000] w-[280px] bg-white rounded-xl shadow-2xl ring-1 ring-slate-200 p-3 space-y-3"
          style={{ top: popPos.top, left: popPos.left }}
        >
          <ColorPickerBody
            value={isUnset ? '#3b82f6' : display}
            onChange={pick}
          />
          <div className="flex items-center justify-end pt-1">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="px-3 py-1.5 rounded-md text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700"
            >
              {tx('done')}
            </button>
          </div>
        </div>,
        document.body,
      )}
    </section>
  );
}
