"use client";

import { Lock, Unlock, ChevronUp, ChevronDown, Trash2, Copy, Image as ImageIcon, Hand } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useBuilderStore } from './useBuilderStore';
import { zoneVisibleInEditor } from './pages';
import { useTouchAggregate } from '@/hooks/use-api';
import { getZoneColor, widgetIcon, widgetLabel } from './constants';

/** A pseudo-layer for the canvas background — always at the bottom of
 *  the stack, can't be deleted or reordered. Clicking it deselects every
 *  zone (which makes PropertiesPanel show the template-level Backdrop
 *  section) and fires the same scroll-to-section event the canvas
 *  hotspots use, so the panel auto-scrolls to the Backdrop card.
 *  Mirrors how Canva surfaces "Page background" as the bottom layer. */
function BackgroundLayer({ selected, onSelect }: { selected: boolean; onSelect: () => void }) {
  const tx = useTranslations('builderLayers');
  return (
    <li>
      <div
        className={`group flex items-center gap-2 p-2 rounded-lg transition-colors ${
          selected ? 'bg-indigo-50 ring-1 ring-indigo-200' : 'hover:bg-slate-50'
        }`}
      >
        <button
          type="button"
          className="flex items-center gap-2 flex-1 min-w-0 text-left focus:outline-none focus:ring-2 focus:ring-indigo-400 rounded px-1 py-0.5"
          onClick={onSelect}
          aria-pressed={selected}
        >
          <span
            className="w-6 h-6 rounded flex items-center justify-center shrink-0 bg-gradient-to-br from-pink-200 via-violet-200 to-sky-200 border border-slate-200"
            aria-hidden
          >
            <ImageIcon className="w-3.5 h-3.5 text-slate-600" />
          </span>
          <span className="flex-1 min-w-0">
            <span className="text-xs font-semibold text-slate-700 truncate block">{tx('background')}</span>
            <span className="text-[10px] uppercase font-medium text-slate-400 block">{tx('colorGradientImage')}</span>
          </span>
        </button>
      </div>
    </li>
  );
}

export function LayersPanel() {
  const tx = useTranslations('builderLayers');
  // Atomic selectors — one subscription per key.
  const allZones = useBuilderStore((s) => s.zones);
  const activeSceneId = useBuilderStore((s) => s.activeSceneId);
  const hasPages = useBuilderStore((s) => s.scenes.length > 0);
  const tPages = useTranslations('builderPages');
  const selectedIds = useBuilderStore((s) => s.selectedIds);
  const select = useBuilderStore((s) => s.select);
  const moveLayer = useBuilderStore((s) => s.moveLayer);
  const toggleLock = useBuilderStore((s) => s.toggleLock);
  const duplicateZone = useBuilderStore((s) => s.duplicateZone);
  const removeSelected = useBuilderStore((s) => s.removeSelected);
  const templateId = useBuilderStore((s) => s.templateId);
  const isTouchEnabled = useBuilderStore((s) => s.isTouchEnabled);

  // Phase D5 — fetch tap aggregates so the operator can see which
  // zones are getting tapped. Only fires for touch-enabled templates
  // (non-touch templates have no edu:touch-action events to count) and
  // only when we have a saved templateId (new drafts have none yet).
  const { data: tapAgg } = useTouchAggregate(templateId, {
    enabled: isTouchEnabled && !!templateId,
    sinceDays: 30,
  });
  const tapsByZone = tapAgg?.byZone || {};
  const hasTapData = (tapAgg?.total || 0) > 0;

  // 2026-12-12 (owner-reported) — Layers lists what the canvas shows: the
  // page being edited plus the shared layer. It used to list EVERY page's
  // widgets, so on Events the operator could select Home's "Admission" and
  // Delete it without ever seeing it. Same filter as BuilderCanvas.
  const zones = allZones.filter((z) => zoneVisibleInEditor(z, activeSceneId));
  const sorted = [...zones].sort((a, b) => b.zIndex - a.zIndex);

  // Click the Background pseudo-layer → deselect every zone (so
  // PropertiesPanel shows template-level fields) AND fire the
  // template-edit-field event so the panel scrolls to + flashes the
  // Backdrop section.
  const selectBackground = () => {
    select(null);
    try {
      window.dispatchEvent(new CustomEvent('template-edit-field', {
        detail: { fieldKey: 'backdrop', sectionKey: 'backdrop' },
      }));
    } catch { /* CustomEvent unsupported */ }
  };

  if (zones.length === 0) {
    return (
      <div>
        <ul className="p-2 space-y-1" aria-label={tx('layers')}>
          <BackgroundLayer selected={selectedIds.length === 0} onSelect={selectBackground} />
        </ul>
        <div className="p-6 text-center space-y-3">
          <p className="text-xs text-slate-500 leading-relaxed">
            {tPages.rich('layersAbout', { b: (c) => <strong>{c}</strong> })}
          </p>
          <p className="text-xs text-slate-400 leading-relaxed">
            {tPages.rich('layersAddZone', { b: (c) => <strong>{c}</strong> })}
          </p>
        </div>
      </div>
    );
  }

  return (
    <ul className="p-2 space-y-1" aria-label={tx('layers')}>
      {/* Phase D5 — surface aggregate tap counts when the template has
          ANY tap data. The per-zone counts render inline below. Hidden
          when there's nothing to show so the panel stays clean for
          freshly-built templates that haven't been deployed yet. */}
      {isTouchEnabled && hasTapData && (
        <li className="px-2 pt-1 pb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
          <Hand className="w-3 h-3 text-violet-500" />
          {tx('tapsLastDays', { total: tapAgg!.total, sinceDays: tapAgg!.sinceDays })}
        </li>
      )}
      {sorted.map(zone => {
        const c = getZoneColor(zone.widgetType);
        const Icon = widgetIcon(zone.widgetType);
        const isSelected = selectedIds.includes(zone.id);
        const tapCount = tapsByZone[zone.id] || 0;
        return (
          <li key={zone.id}>
            <div
              className={`group flex items-center gap-2 p-2 rounded-lg transition-colors ${
                isSelected ? 'bg-indigo-50 ring-1 ring-indigo-200' : 'hover:bg-slate-50'
              }`}
            >
              <button
                type="button"
                className="flex items-center gap-2 flex-1 min-w-0 text-left focus:outline-none focus:ring-2 focus:ring-indigo-400 rounded px-1 py-0.5"
                onClick={(e) => select([zone.id], e.shiftKey || e.metaKey || e.ctrlKey, { source: 'panel' })}
                aria-pressed={isSelected}
              >
                <span
                  className="w-6 h-6 rounded flex items-center justify-center shrink-0"
                  style={{ background: c.bg, border: `1px solid ${c.border}` }}
                  aria-hidden
                >
                  <Icon className="w-3.5 h-3.5" style={{ color: c.accent }} />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="text-xs font-semibold text-slate-700 truncate block">{zone.name}</span>
                  <span className="text-[10px] uppercase font-medium text-slate-400 block">
                    {widgetLabel(zone.widgetType)}
                    {/* A shared widget is on every page: deleting or moving it
                        here changes them all, so the row says so. */}
                    {hasPages && !zone.sceneId && (
                      <><span aria-hidden> · </span><span className="normal-case text-violet-600">{tPages('sharedHint')}</span></>
                    )}
                  </span>
                </span>
                {/* Phase D5 — tap count badge per zone. Only shown when
                    the template is touch-enabled AND this zone has at
                    least one recorded tap. Compact integer; tooltip
                    spells out the time window. */}
                {isTouchEnabled && tapCount > 0 && (
                  <span
                    className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-violet-100 text-violet-700 text-[10px] font-bold"
                    title={tx('tapsInTheLastDays', { tapCount, sinceDays: tapAgg!.sinceDays })}
                  >
                    <Hand className="w-2.5 h-2.5" />
                    {tapCount}
                  </span>
                )}
              </button>
              <div className="flex items-center opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                <button
                  type="button"
                  onClick={() => moveLayer(zone.id, 'up')}
                  className="p-1 rounded hover:bg-slate-200 text-slate-400 hover:text-slate-700"
                  aria-label={tx('bringForward', { name: zone.name })}
                  title={tx('bringForward2')}
                >
                  <ChevronUp className="w-3 h-3" aria-hidden />
                </button>
                <button
                  type="button"
                  onClick={() => moveLayer(zone.id, 'down')}
                  className="p-1 rounded hover:bg-slate-200 text-slate-400 hover:text-slate-700"
                  aria-label={tx('sendBack', { name: zone.name })}
                  title={tx('sendBack2')}
                >
                  <ChevronDown className="w-3 h-3" aria-hidden />
                </button>
                <button
                  type="button"
                  onClick={() => toggleLock(zone.id)}
                  className="p-1 rounded hover:bg-slate-200 text-slate-400 hover:text-slate-700"
                  aria-label={zone.locked ? tx('unlock', { name: zone.name }) : tx('lock', { name: zone.name })}
                  title={zone.locked ? tx('unlock2') : tx('lock2')}
                >
                  {zone.locked ? <Lock className="w-3 h-3" aria-hidden /> : <Unlock className="w-3 h-3" aria-hidden />}
                </button>
                <button
                  type="button"
                  onClick={() => duplicateZone(zone.id)}
                  className="p-1 rounded hover:bg-slate-200 text-slate-400 hover:text-slate-700"
                  aria-label={tx('duplicate', { name: zone.name })}
                  title={tx('duplicate2')}
                >
                  <Copy className="w-3 h-3" aria-hidden />
                </button>
                {/* M0-7 (2026-09-12) — a locked zone is not deletable, and the
                    store now enforces that. Disabling the button is what keeps
                    the control HONEST: an enabled trash that silently does
                    nothing is exactly the "control that lies" class this wave
                    exists to remove. The Lock button one slot to the left is
                    the way out. */}
                <button
                  type="button"
                  disabled={!!zone.locked}
                  onClick={() => {
                    select([zone.id], false, { source: 'panel' });
                    removeSelected();
                  }}
                  className="p-1 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600 disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-slate-400 disabled:cursor-not-allowed"
                  aria-label={zone.locked ? tx('isLockedUnlockItToDelete', { name: zone.name }) : tx('delete', { name: zone.name })}
                  title={zone.locked ? tx('lockedUnlockToDelete') : tx('delete2')}
                >
                  <Trash2 className="w-3 h-3" aria-hidden />
                </button>
              </div>
            </div>
          </li>
        );
      })}
      {/* Background pseudo-layer at the bottom of the stack — always
          the bottom-most layer, always visible, can't be deleted. */}
      <BackgroundLayer selected={selectedIds.length === 0} onSelect={selectBackground} />
    </ul>
  );
}
