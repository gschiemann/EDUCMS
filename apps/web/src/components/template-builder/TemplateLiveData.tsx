'use client';

/**
 * Properties → "Live data" for the template as a whole.
 *
 * A VIEW of the widgets' own live-data settings (lib/live-data/
 * template-live-data.ts): what it shows is derived from the zones every time,
 * and every choice writes the zones — never a template-level copy, which the
 * API never kept and which reopened as "Not connected" over live widgets.
 *
 * It claims only what a screen does:
 *   CTS    — a scoreboard element shows a live score on a screen only when it
 *            reads a game, so CTS is "connected" only once a game is chosen.
 *   POS    — "connected" exactly when a board reads the menu on a screen.
 *   Custom — the feed shows in the editor preview; a paired screen cannot ask
 *            for it yet (the feed route accepts a signed-in editor only), so
 *            the picker says so.
 */
import { useId, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useBuilderStore } from './useBuilderStore';
import { useGames } from '@/hooks/use-api';
import {
  DATA_CONSUMER_TYPES,
  GAME_STATE_WIDGET_TYPES,
  deriveTemplateLiveData,
  isPosCapableZone,
} from '@/lib/live-data/template-live-data';

type Zone = ReturnType<typeof useBuilderStore.getState>['zones'][number];
type Cfg = Record<string, unknown>;
const cfgOf = (z: Zone): Cfg => ((z.defaultConfig || {}) as Cfg);

const card = (on: boolean, onBorder: string, onBg: string) => ({
  borderRadius: 10,
  border: '1px solid',
  borderColor: on ? onBorder : '#e2e8f0',
  background: on ? onBg : '#f8fafc',
  padding: '10px 12px',
});
const dot = (on: boolean, onColor: string) => ({
  display: 'inline-block', width: 8, height: 8, borderRadius: '50%',
  background: on ? onColor : '#94a3b8', marginRight: 8, flexShrink: 0,
});
const statusText = (on: boolean, onColor: string) => ({
  fontSize: 11, fontWeight: 700, color: on ? onColor : '#64748b', letterSpacing: 1,
});
const fieldLabel = (on: boolean, onColor: string) => ({
  display: 'block', fontSize: 10, fontWeight: 600, color: on ? onColor : '#64748b', marginBottom: 4,
});
const select = (on: boolean, border: string, bg: string, color: string) => ({
  width: '100%', padding: '6px 8px', borderRadius: 6,
  border: '1px solid', borderColor: on ? border : '#cbd5e1',
  background: on ? bg : '#ffffff', color: on ? color : '#334155',
  fontSize: 11, fontWeight: 600, cursor: 'pointer', appearance: 'auto' as const,
});

export function TemplateLiveData() {
  const zones = useBuilderStore((s) => s.zones);
  const live = useMemo(() => deriveTemplateLiveData(zones), [zones]);
  const hasSportElements = zones.some((z) => /^(SCOREBOARD|SCORE_|GAME_)/.test(z.widgetType));
  const hasMenuElements = zones.some(isPosCapableZone);
  const hasDataConsumers = zones.some((z) => DATA_CONSUMER_TYPES.has(z.widgetType));
  if (hasSportElements) return <CtsSection zones={zones} gameId={live.cts?.gameId ?? ''} differs={!!live.cts?.differs} />;
  if (hasMenuElements) return <PosSection zones={zones} connected={live.pos} />;
  if (hasDataConsumers) return <CustomSection zones={zones} feed={live.custom} />;
  return null;
}

function Heading() {
  const t = useTranslations('builderLiveData');
  return <h3 className="text-[10px] font-bold text-slate-500 uppercase tracking-widest pl-1">{t('heading')}</h3>;
}

// ── CTS: a game for the scoreboard elements to read ─────────────────────────

function CtsSection({ zones, gameId, differs }: { zones: Zone[]; gameId: string; differs: boolean }) {
  const t = useTranslations('builderLiveData');
  const updateZones = useBuilderStore((s) => s.updateZones);
  const pickerId = useId();
  // "CTS" chosen, no game yet: shown as the choice in progress, never as live.
  const [choosing, setChoosing] = useState(false);
  const connected = !!gameId;
  const value = connected || choosing ? 'CTS' : 'NONE';
  const gameZoneIds = zones.filter((z) => GAME_STATE_WIDGET_TYPES.has(z.widgetType)).map((z) => z.id);

  const bind = (next: string) => {
    if (gameZoneIds.length === 0) return;
    updateZones(
      gameZoneIds,
      (z) => {
        const rest = { ...cfgOf(z) };
        delete rest.gameId;
        return { defaultConfig: next ? { ...rest, gameId: next } : rest };
      },
      true,
    );
  };

  return (
    <section className="space-y-2">
      <Heading />
      <div style={card(connected, '#166534', '#052e16')}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}>
          <span style={dot(connected, '#22c55e')} />
          <span style={statusText(connected, '#86efac')}>
            {connected ? <CtsStatus gameId={gameId} /> : t('statusNotConnected')}
          </span>
        </div>
        <div style={{ marginBottom: value === 'CTS' ? 10 : 0 }}>
          <label htmlFor={pickerId} style={fieldLabel(connected, '#86efac')}>{t('drivenBy')}</label>
          <select
            id={pickerId}
            value={value}
            onChange={(e) => {
              if (e.target.value === 'CTS') { setChoosing(true); return; }
              setChoosing(false);
              if (connected) bind('');
            }}
            style={select(connected, '#166534', '#14532d', '#bbf7d0')}
          >
            <option value="NONE">{t('optionNone')}</option>
            <option value="CTS">{t('optionCts')}</option>
          </select>
        </div>
        {value === 'CTS' && (
          <CtsGamePicker
            connected={connected}
            value={gameId}
            onChange={(next) => { bind(next); setChoosing(!next); }}
          />
        )}
        {!connected && value === 'CTS' && (
          <p style={{ fontSize: 10, color: '#64748b', lineHeight: 1.5, margin: '8px 0 0' }}>{t('ctsNeedsGame')}</p>
        )}
        {connected && (
          <div style={{ fontSize: 10, color: '#86efac', lineHeight: 1.6, borderTop: '1px solid #166534', paddingTop: 8, marginTop: 10 }}>
            {differs && <div style={{ marginBottom: 6, color: '#fde68a' }}>{t('ctsDiffers')}</div>}
            <div style={{ fontWeight: 700, marginBottom: 4, color: '#4ade80' }}>{t('defaultsTitle')}</div>
            <div>{t('ctsDefaultScore')}</div>
            <div>{t('ctsDefaultClock')}</div>
            <div>{t('ctsDefaultPeriod')}</div>
            <div>{t('ctsDefaultShot')}</div>
            <div>{t('ctsDefaultFouls')}</div>
            <div style={{ marginTop: 6, color: '#6ee7b7', fontStyle: 'italic' }}>{t('ctsDefaultHint')}</div>
          </div>
        )}
      </div>
    </section>
  );
}

type GameRow = { id: string; homeTeam?: string; awayTeam?: string; status?: string; createdAt?: string };
const gameName = (g: GameRow) => `${g.homeTeam || 'Home'} vs ${g.awayTeam || 'Away'}`;

/** The status names the game when the list has it; the games list loads only here. */
function CtsStatus({ gameId }: { gameId: string }) {
  const t = useTranslations('builderLiveData');
  const { data } = useGames();
  const game = (Array.isArray(data) ? (data as GameRow[]) : []).find((g) => g.id === gameId);
  return <>{t('statusCts', { game: (game ? gameName(game) : t('gameFallback')).toUpperCase() })}</>;
}

function CtsGamePicker({ connected, value, onChange }: { connected: boolean; value: string; onChange: (gameId: string) => void }) {
  const t = useTranslations('builderLiveData');
  const id = useId();
  const { data } = useGames();
  const rank: Record<string, number> = { LIVE: 0, HALFTIME: 0, PRE_GAME: 1, SCHEDULED: 2, FINAL: 3 };
  const games = [...(Array.isArray(data) ? (data as GameRow[]) : [])].sort((a, b) => {
    const d = (rank[a.status || ''] ?? 2) - (rank[b.status || ''] ?? 2);
    return d !== 0 ? d : String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });
  const known = !value || games.some((g) => g.id === value);
  return (
    <div>
      <label htmlFor={id} style={fieldLabel(connected, '#86efac')}>{t('gameLabel')}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} style={select(connected, '#166534', '#14532d', '#bbf7d0')}>
        <option value="">{t('gameChoose')}</option>
        {!known && <option value={value}>{t('gameFallback')}</option>}
        {games.map((g) => <option key={g.id} value={g.id}>{gameName(g)}</option>)}
      </select>
    </div>
  );
}

// ── POS: the boards that read the menu ─────────────────────────────────────

function PosSection({ zones, connected }: { zones: Zone[]; connected: boolean }) {
  const t = useTranslations('builderLiveData');
  const updateZones = useBuilderStore((s) => s.updateZones);
  const pickerId = useId();
  return (
    <section className="space-y-2">
      <Heading />
      <div style={card(connected, '#b45309', '#431407')}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}>
          <span style={dot(connected, '#f59e0b')} />
          <span style={statusText(connected, '#fcd34d')}>{connected ? t('statusPos') : t('statusNotConnected')}</span>
        </div>
        <div style={{ marginBottom: connected ? 10 : 0 }}>
          <label htmlFor={pickerId} style={fieldLabel(connected, '#fcd34d')}>{t('drivenBy')}</label>
          <select
            id={pickerId}
            value={connected ? 'POS' : 'NONE'}
            onChange={(e) => {
              const on = e.target.value === 'POS';
              // Every board that can read the menu is switched together; the
              // operator overrides one board in its own card. A packaged board
              // also carries the `dataSource` label its own POS controls read
              // (PosDriverPicker, MenuMatchReport, the board text editor), so
              // it is written with the same meaning, as PosDriverPicker does.
              const ids = zones.filter(isPosCapableZone).map((z) => z.id);
              if (ids.length > 0) {
                updateZones(ids, (z) => ({
                  defaultConfig: {
                    ...cfgOf(z),
                    posSync: on,
                    ...(z.widgetType === 'EXTERNAL_HTML' ? { dataSource: on ? 'POS' : 'NONE' } : {}),
                  },
                }), true);
              }
            }}
            style={select(connected, '#b45309', '#7c2d12', '#fde68a')}
          >
            <option value="NONE">{t('optionNone')}</option>
            <option value="POS">{t('optionPos')}</option>
          </select>
        </div>
        {connected && (
          <div style={{ fontSize: 10, color: '#fcd34d', lineHeight: 1.6, borderTop: '1px solid #b45309', paddingTop: 8 }}>
            <div style={{ fontWeight: 700, marginBottom: 4, color: '#fbbf24' }}>{t('defaultsTitle')}</div>
            <div>{t('posDefaultBoards')}</div>
            <div>{t('posDefaultFields')}</div>
            <div>{t('posDefaultUpdates')}</div>
            <div style={{ marginTop: 6, color: '#fde68a', fontStyle: 'italic' }}>{t('posDefaultHint')}</div>
          </div>
        )}
      </div>
    </section>
  );
}

// ── Custom: a REST / CSV feed for the tickers ──────────────────────────────

function CustomSection({ zones, feed }: { zones: Zone[]; feed: { url: string; format: 'json' | 'csv'; differs: boolean } | null }) {
  const t = useTranslations('builderLiveData');
  const updateZones = useBuilderStore((s) => s.updateZones);
  const pickerId = useId();
  const urlId = useId();
  const formatId = useId();
  const on = !!feed;
  const consumerIds = zones.filter((z) => DATA_CONSUMER_TYPES.has(z.widgetType)).map((z) => z.id);
  const setAll = (patch: (cfg: Cfg) => Cfg, commit: boolean) => {
    if (consumerIds.length > 0) updateZones(consumerIds, (z) => ({ defaultConfig: patch(cfgOf(z)) }), commit);
  };
  return (
    <section className="space-y-2">
      <Heading />
      <div style={card(on, '#4338ca', '#1e1b4b')}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}>
          <span style={dot(on, '#818cf8')} />
          <span style={statusText(on, '#c7d2fe')}>{on ? t('statusCustom') : t('statusNotConnected')}</span>
        </div>
        <div style={{ marginBottom: on ? 10 : 0 }}>
          <label htmlFor={pickerId} style={fieldLabel(on, '#c7d2fe')}>{t('drivenBy')}</label>
          <select
            id={pickerId}
            value={on ? 'CUSTOM' : 'NONE'}
            onChange={(e) => {
              const next = e.target.value === 'CUSTOM';
              // A ticker keeps its own address and format when switched off, so
              // switching back on restores the feed it had; a ticker that never
              // had one takes the address another ticker has.
              const known = zones.map(cfgOf).find((c) => typeof c.customUrl === 'string' && c.customUrl);
              setAll((cfg) => ({
                ...cfg,
                customSync: next,
                ...(next && !cfg.customUrl && known ? { customUrl: known.customUrl, customFormat: known.customFormat ?? 'json' } : {}),
              }), true);
            }}
            style={select(on, '#4338ca', '#312e81', '#e0e7ff')}
          >
            <option value="NONE">{t('optionNone')}</option>
            <option value="CUSTOM">{t('optionCustom')}</option>
          </select>
        </div>
        {on && feed && (
          <>
            <p style={{ fontSize: 10, color: '#fde68a', lineHeight: 1.5, margin: '0 0 10px' }}>{t('customNotOnScreens')}</p>
            {feed.differs && <p style={{ fontSize: 10, color: '#c7d2fe', lineHeight: 1.5, margin: '0 0 10px' }}>{t('customDiffers')}</p>}
            <div style={{ marginBottom: 10 }}>
              <label htmlFor={urlId} style={fieldLabel(true, '#c7d2fe')}>{t('feedUrl')}</label>
              <input
                id={urlId}
                type="url"
                value={feed.url}
                placeholder="https://example.com/feed.json"
                onChange={(e) => { const url = e.target.value; setAll((cfg) => ({ ...cfg, customUrl: url }), false); }}
                style={{
                  width: '100%', padding: '6px 8px', boxSizing: 'border-box', borderRadius: 6,
                  border: '1px solid #4338ca', background: '#312e81', color: '#e0e7ff', fontSize: 11, fontWeight: 500,
                }}
              />
              <span style={{ fontSize: 9, color: '#a5b4fc', display: 'block', marginTop: 3 }}>{t('feedUrlHint')}</span>
            </div>
            <div style={{ marginBottom: 10 }}>
              <label htmlFor={formatId} style={fieldLabel(true, '#c7d2fe')}>{t('format')}</label>
              <select
                id={formatId}
                value={feed.format}
                onChange={(e) => { const fmt = e.target.value === 'csv' ? 'csv' : 'json'; setAll((cfg) => ({ ...cfg, customFormat: fmt }), false); }}
                style={select(true, '#4338ca', '#312e81', '#e0e7ff')}
              >
                <option value="json">{t('formatJson')}</option>
                <option value="csv">{t('formatCsv')}</option>
              </select>
            </div>
            <div style={{ fontSize: 10, color: '#c7d2fe', lineHeight: 1.6, borderTop: '1px solid #4338ca', paddingTop: 8 }}>
              <div style={{ fontWeight: 700, marginBottom: 4, color: '#a5b4fc' }}>{t('defaultsTitle')}</div>
              <div>{t('customDefaultRows')}</div>
              <div>{t('customDefaultColumn')}</div>
              <div>{t('customDefaultRefresh')}</div>
              <div style={{ marginTop: 6, color: '#a5b4fc', fontStyle: 'italic' }}>{t('customDefaultHint')}</div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
