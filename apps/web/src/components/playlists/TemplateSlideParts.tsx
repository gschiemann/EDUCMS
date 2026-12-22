'use client';
/**
 * Templates mixed into playlists (2026-12-11) — the dashboard half.
 *
 * Owner: "templates should be able to be mixed in — a template mixed in with
 * images and videos. Basically anything I want to do, I should be able to do
 * there." A playlist item is a file (`assetId`) OR a template slide
 * (`templateId`); a slide plays for its duration between the images and
 * videos, with the same reorder, seconds, transition and remove as an image.
 *
 * One module for both editors — the playlist Content tab
 * (ClassicPlaylistsPage, which PlaylistWorkspace embeds) and the New playlist
 * wizard (PlaylistCreateWizard) — so they save the same item shape:
 *   - `playlistItemPayload`   the PUT /playlists/:id/items row for either kind
 *   - `TemplateSlidePicker`   choose a template to add as a slide (poster preview)
 *   - `TemplateSlidePreview`  the large preview a row's thumbnail opens
 *   - `SortableTemplateSlideRow` the wizard drawer's row for a slide
 *
 * Emergency content never takes a slide: the API refuses one on a protected
 * playlist, and neither editor offers the button there.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useTranslations } from 'next-intl';
import { useSortable } from '@dnd-kit/sortable';
import { CSS as DndCss } from '@dnd-kit/utilities';
import { GripVertical, LayoutTemplate, Search, Trash2, X } from 'lucide-react';
import { PlaylistPreviewThumb } from './PlaylistPreviewThumb';

export interface SlideTemplate {
  id: string;
  name?: string | null;
  screenWidth?: number | null;
  screenHeight?: number | null;
  category?: string | null;
  isTouchEnabled?: boolean | null;
  isSystem?: boolean | null;
  [k: string]: unknown;
}

/** True for a playlist item (saved or in the working copy) that is a template slide. */
export function isTemplateSlide(item: { templateId?: string | null; template?: unknown } | null | undefined): boolean {
  return !!item && (!!item.templateId || (!!item.template && typeof item.template === 'object'));
}

/**
 * The PUT /playlists/:id/items row for one working-copy item, in position
 * `index`. A template slide sends `templateId` and no asset; a file keeps the
 * exact row it always sent (assetId, duration, transition, `muted` only
 * meaningful for video).
 */
export function playlistItemPayload(item: any, index: number) {
  const base = {
    durationMs: item.durationMs || 10000,
    sequenceOrder: index,
    daysOfWeek: item.daysOfWeek || null,
    timeStart: item.timeStart || null,
    timeEnd: item.timeEnd || null,
    transitionType: item.transitionType || null,
  };
  if (isTemplateSlide(item)) {
    return { ...base, templateId: (item.templateId || item.template?.id) as string, muted: true };
  }
  return {
    ...base,
    assetId: item.assetId || item.asset?.id,
    muted: item.asset?.mimeType?.startsWith('video/') ? (item.muted === false ? false : true) : true,
  };
}

function newRowId(): string {
  try { return crypto.randomUUID(); } catch { return Math.random().toString(36).slice(2, 10); }
}

/** A new working-copy item for the Content tab: a template slide, 10 s, fading in. */
export function newTemplateSlideItem(template: SlideTemplate, sequenceOrder: number) {
  return {
    id: `new-${newRowId()}`,
    templateId: template.id,
    template,
    durationMs: 10_000,
    sequenceOrder,
    transitionType: 'FADE',
    muted: true,
  };
}

/** The template's saved artwork, the same thumb the library card draws (hover runs it live). */
export function TemplateSlideThumb({ template, size = 'list', className }: { template: SlideTemplate; size?: 'tile' | 'list'; className?: string }) {
  return <PlaylistPreviewThumb playlist={{ name: template.name ?? '', template, items: [] }} size={size} className={className} />;
}

function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
}

export function TemplateSlidePreview({ template, name, onClose }: { template: SlideTemplate; name: string; onClose: () => void }) {
  const t = useTranslations('playlistsPage');
  useEscape(onClose);
  return (
    <div
      className="fixed top-0 right-0 bottom-0 left-0 z-[60] bg-black/70 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={name}
      data-testid="template-slide-preview"
    >
      <button type="button" className="absolute top-0 right-0 bottom-0 left-0 cursor-default" aria-label={t('templateSlideClose')} onClick={onClose} />
      <div className="relative z-10 w-full max-w-3xl bg-white rounded-2xl overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-100">
          <p className="text-sm font-semibold text-slate-800 truncate">{name}</p>
          <button type="button" onClick={onClose} aria-label={t('templateSlideClose')} className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100">
            <X className="w-4 h-4" aria-hidden />
          </button>
        </div>
        <div className="p-4">
          <TemplateSlideThumb template={template} size="tile" />
        </div>
      </div>
    </div>
  );
}

/**
 * Choose a template to add as a slide. Every template the caller can use (the
 * templates list is already tenant-scoped: own + system presets); search by
 * name; a tap adds it and closes. The API re-checks ownership on save.
 */
export function TemplateSlidePicker({
  templates,
  onPick,
  onClose,
}: {
  templates: SlideTemplate[] | undefined;
  onPick: (template: SlideTemplate) => void;
  onClose: () => void;
}) {
  const t = useTranslations('playlistsPage');
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement | null>(null);
  useEscape(onClose);
  useEffect(() => { searchRef.current?.focus(); }, []);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (templates || []).filter((tpl) => tpl && typeof tpl.id === 'string');
    return q ? list.filter((tpl) => String(tpl.name || '').toLowerCase().includes(q)) : list;
  }, [templates, query]);
  return (
    <div
      className="fixed top-0 right-0 bottom-0 left-0 z-[60] bg-black/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('addTemplateSlideTitle')}
      data-testid="template-slide-picker"
    >
      <button type="button" className="absolute top-0 right-0 bottom-0 left-0 cursor-default" aria-label={t('templateSlideClose')} onClick={onClose} />
      <div className="relative z-10 w-full max-w-3xl max-h-[85vh] bg-white rounded-2xl shadow-2xl overflow-hidden flex flex-col">
        <div className="px-4 sm:px-5 py-3 border-b border-slate-100 flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-bold text-slate-800">{t('addTemplateSlideTitle')}</h3>
            <p className="text-[11px] text-slate-500 leading-snug">{t('addTemplateSlideHelp')}</p>
          </div>
          <button type="button" onClick={onClose} aria-label={t('templateSlideClose')} className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100">
            <X className="w-4 h-4" aria-hidden />
          </button>
        </div>
        <div className="px-4 sm:px-5 py-2 border-b border-slate-100">
          <label className="relative block">
            <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden />
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('templateSlideSearch')}
              aria-label={t('templateSlideSearch')}
              className="w-full pl-8 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-violet-300"
            />
          </label>
        </div>
        <div className="flex-1 overflow-y-auto p-4">
          {shown.length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-10">{t('templateSlideNone')}</p>
          ) : (
            <ul className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {shown.map((tpl) => (
                <li key={tpl.id}>
                  <button
                    type="button"
                    onClick={() => { onPick(tpl); onClose(); }}
                    data-testid={`template-slide-option-${tpl.id}`}
                    className="w-full text-left rounded-xl border border-slate-200 hover:border-violet-400 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 p-2 transition"
                  >
                    <TemplateSlideThumb template={tpl} size="tile" />
                    <p className="mt-1.5 text-xs font-semibold text-slate-700 truncate" title={tpl.name || ''}>{tpl.name || t('templateSlideKind')}</p>
                    <p className="text-[10px] text-slate-400 truncate">
                      {(tpl.screenWidth || 1920)}×{(tpl.screenHeight || 1080)}
                      {tpl.isTouchEnabled ? ` · ${t('templateItemTouch')}` : ''}
                    </p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

/** The "Add template" button both editors show beside "Add media". */
export function AddTemplateSlideButton({ onClick, disabled, className }: { onClick: () => void; disabled?: boolean; className?: string }) {
  const t = useTranslations('playlistsPage');
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-testid="add-template-slide"
      className={className ?? 'px-3 py-2 md:py-1.5 bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold rounded-lg flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed'}
    >
      <LayoutTemplate className="w-3.5 h-3.5" aria-hidden /> {t('addTemplateSlide')}
    </button>
  );
}

/**
 * The wizard drawer's row for a template slide: grip, number, the template's
 * artwork (opens the preview), name, seconds, remove. Keyed by the row key the
 * wizard gives it (`item.assetId`, which holds `template:<id>:<n>` for a slide).
 */
export function SortableTemplateSlideRow({
  index,
  item,
  template,
  onDuration,
  onRemove,
}: {
  index: number;
  item: { assetId: string; durationMs: number };
  template: SlideTemplate | null;
  onDuration: (rowKey: string, seconds: number) => void;
  onRemove: (rowKey: string) => void;
}) {
  const t = useTranslations('playlistsPage');
  const [preview, setPreview] = useState(false);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.assetId });
  const style: CSSProperties = {
    transform: DndCss.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.55 : 1,
    zIndex: isDragging ? 10 : 'auto',
  };
  const name = template?.name || t('templateSlideKind');
  return (
    <li ref={setNodeRef} style={style} data-testid="wizard-template-slide-row" className={`flex items-center bg-violet-50/60 border border-violet-200 rounded-lg p-1.5 ${isDragging ? 'shadow-md ring-2 ring-violet-200 bg-white' : ''}`}>
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={t('dragToReorder')}
        className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-400 hover:text-slate-700 cursor-grab active:cursor-grabbing shrink-0 -ml-1 mr-0.5 touch-none"
      >
        <GripVertical className="w-5 h-5" aria-hidden />
      </button>
      <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-violet-100 text-violet-700 text-[10px] font-bold shrink-0 mr-2">{index + 1}</span>
      <button
        type="button"
        onClick={() => setPreview(true)}
        aria-label={`${t('templateSlidePreview')} ${name}`}
        className="w-12 h-8 rounded-md overflow-hidden bg-slate-100 shrink-0 mr-2 cursor-zoom-in"
      >
        {template ? <TemplateSlideThumb template={template} size="list" className="w-full h-full" /> : <LayoutTemplate className="w-4 h-4 text-violet-500 m-auto" aria-hidden />}
      </button>
      <div className="min-w-0 flex-1 mr-2">
        <div className="flex items-center min-w-0">
          <LayoutTemplate className="w-3 h-3 text-violet-500 mr-1.5 shrink-0" aria-hidden />
          <p className="text-[11px] font-semibold text-slate-700 truncate">{name}</p>
          <span className="ml-1.5 text-[9px] font-bold text-violet-700 bg-violet-100 rounded-sm px-1 leading-tight uppercase shrink-0">{t('templateSlideKind')}</span>
        </div>
      </div>
      <input
        type="number"
        min={1}
        max={600}
        value={Math.round((item.durationMs || 0) / 1000)}
        onChange={(e) => { const n = parseInt(e.target.value, 10); if (!isNaN(n)) onDuration(item.assetId, n); }}
        aria-label={t('durationSeconds')}
        className="w-14 text-xs text-right px-1.5 py-1 border border-slate-200 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-violet-300 mr-1"
      />
      <span className="text-[10px] font-bold text-slate-400 uppercase mr-1">{t('sec')}</span>
      <button
        type="button"
        onClick={() => onRemove(item.assetId)}
        aria-label={t('removeSlide')}
        className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50"
      >
        <Trash2 className="w-4 h-4" aria-hidden />
      </button>
      {preview && template && <TemplateSlidePreview template={template} name={name} onClose={() => setPreview(false)} />}
    </li>
  );
}
