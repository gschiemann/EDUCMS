'use client';

/**
 * StatusBoard — live component grid for /status.
 *
 * Reads the public, unauthenticated, @SkipThrottle health endpoints:
 *   GET /health                → API + db + redis (always HTTP 200; truth in body)
 *   GET /health/emergency-path → db + redis + push + ws_signer (503 when db or signer
 *                                fails; 200 with status "degraded" when push is down)
 *   GET /health/storage        → upload transport probe (503 when down)
 *
 * Polls every 60s, and ONLY while the tab is visible (mobile perf standard:
 * never poll a backgrounded tab) — refreshes immediately on return.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { API_URL } from '@/lib/api-url';

type Tone = 'ok' | 'degraded' | 'down' | 'unknown';

/** `name` / `detail` are keys under `publicSite.status` (en / es / zh). */
interface ComponentStatus {
  name: string;
  detail: string;
  tone: Tone;
}

const TONE_STYLES: Record<Tone, { dot: string; label: string; text: string }> = {
  ok: { dot: 'bg-emerald-500', label: 'toneOk', text: 'text-emerald-600' },
  degraded: { dot: 'bg-amber-500', label: 'toneDegraded', text: 'text-amber-600' },
  down: { dot: 'bg-red-500', label: 'toneDown', text: 'text-red-600' },
  unknown: { dot: 'bg-slate-300', label: 'toneUnknown', text: 'text-slate-400' },
};

async function fetchJson(path: string): Promise<{ httpOk: boolean; body: any } | null> {
  try {
    const res = await fetch(`${API_URL}${path}`, { cache: 'no-store' });
    // 503 bodies carry the same JSON report — parse regardless of status.
    const body = await res.json().catch(() => null);
    return { httpOk: res.ok, body };
  } catch {
    return null; // network-level failure: API unreachable
  }
}

interface Snapshot {
  components: ComponentStatus[];
  version?: string;
  checkedAt: Date;
}

async function takeSnapshot(): Promise<Snapshot> {
  const [live, emergency, storage] = await Promise.all([
    fetchJson('/health'),
    fetchJson('/health/emergency-path'),
    fetchJson('/health/storage'),
  ]);

  const components: ComponentStatus[] = [];

  // Web dashboard — this page rendering IS the check (served by a separate
  // deploy surface than the API).
  components.push({ name: 'web', detail: 'webOk', tone: 'ok' });

  // API
  if (!live) {
    components.push({ name: 'api', detail: 'apiDown', tone: 'down' });
  } else {
    components.push({ name: 'api', detail: 'apiOk', tone: 'ok' });
  }

  // Database
  const db = live?.body?.db;
  components.push(
    !live
      ? { name: 'database', detail: 'unknownApi', tone: 'unknown' }
      : db === 'ok'
        ? { name: 'database', detail: 'dbOk', tone: 'ok' }
        : { name: 'database', detail: 'dbDown', tone: 'down' },
  );

  // Realtime delivery — 'fallback'/'off' is a designed mode: screens poll
  // instead of receiving pushes. Honest amber, not red.
  const redis = live?.body?.redis;
  components.push(
    !live
      ? { name: 'realtime', detail: 'unknownApi', tone: 'unknown' }
      : redis === 'ok'
        ? { name: 'realtime', detail: 'realtimeOk', tone: 'ok' }
        : { name: 'realtime', detail: 'realtimeDegraded', tone: 'degraded' },
  );

  // Emergency alert path — the life-safety chain (DB + signing + push).
  // The endpoint answers 503 only when the database or the signer fails.
  // A lost instant-push channel stays HTTP 200 with body status 'degraded'
  // and checks.push 'degraded' (screens still get alerts when they poll),
  // so read the body too: that state is amber, never green.
  const emergencyBody = emergency?.body;
  const emergencyDegraded =
    emergencyBody?.status === 'degraded' || emergencyBody?.checks?.push === 'degraded';
  components.push(
    !emergency
      ? { name: 'emergencyPath', detail: 'unknownApi', tone: 'unknown' }
      : !emergency.httpOk
        ? { name: 'emergencyPath', detail: 'emergencyDown', tone: 'down' }
        : emergencyDegraded
          ? { name: 'emergencyPath', detail: 'emergencyDegraded', tone: 'degraded' }
          : { name: 'emergencyPath', detail: 'emergencyOk', tone: 'ok' },
  );

  // File storage
  // The endpoint answers a status string only: 'ok' (primary transport),
  // 'degraded' (backup transport, still 200) or 'down' (503).
  const storageStatus = storage?.body?.status;
  components.push(
    !storage
      ? { name: 'storage', detail: 'unknownApi', tone: 'unknown' }
      : storage.httpOk && storageStatus === 'ok'
        ? { name: 'storage', detail: 'storageOk', tone: 'ok' }
        : storage.httpOk
          ? { name: 'storage', detail: 'storageBackup', tone: 'degraded' }
          : { name: 'storage', detail: 'storageDown', tone: 'down' },
  );

  return {
    components,
    version: typeof live?.body?.version === 'string' ? live.body.version.slice(0, 7) : undefined,
    checkedAt: new Date(),
  };
}

function overallTone(components: ComponentStatus[]): Tone {
  if (components.some((c) => c.tone === 'down')) return 'down';
  if (components.some((c) => c.tone === 'degraded')) return 'degraded';
  if (components.some((c) => c.tone === 'unknown')) return 'unknown';
  return 'ok';
}

const OVERALL_COPY: Record<Tone, string> = {
  ok: 'overallOk',
  degraded: 'overallDegraded',
  down: 'overallDown',
  unknown: 'overallUnknown',
};

export function StatusBoard() {
  const t = useTranslations('publicSite.status');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const refreshing = useRef(false);

  const refresh = useCallback(async () => {
    if (refreshing.current) return;
    refreshing.current = true;
    try {
      setSnapshot(await takeSnapshot());
    } finally {
      refreshing.current = false;
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  const components: ComponentStatus[] =
    snapshot?.components ??
    ['web', 'api', 'database', 'realtime', 'emergencyPath', 'storage'].map((name) => ({
      name,
      detail: 'checking',
      tone: 'unknown' as Tone,
    }));

  const overall = snapshot ? overallTone(snapshot.components) : 'unknown';
  const overallStyle = TONE_STYLES[overall];

  return (
    <main className="max-w-3xl mx-auto px-6 py-16">
      <h1 className="text-3xl font-bold tracking-tight">{t('title')}</h1>
      <p className="mt-2 text-slate-500 text-sm">{t('subtitle')}</p>

      <div
        className={`mt-8 rounded-xl border px-5 py-4 flex items-center gap-3 ${
          overall === 'ok'
            ? 'border-emerald-200 bg-emerald-50'
            : overall === 'degraded'
              ? 'border-amber-200 bg-amber-50'
              : overall === 'down'
                ? 'border-red-200 bg-red-50'
                : 'border-slate-200 bg-slate-50'
        }`}
      >
        <span className={`h-3 w-3 rounded-full ${overallStyle.dot}`} aria-hidden />
        <span className="font-semibold">{t(OVERALL_COPY[overall])}</span>
      </div>

      <ul className="mt-6 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
        {components.map((c) => {
          const s = TONE_STYLES[c.tone];
          return (
            <li key={c.name} className="flex items-center justify-between px-5 py-4">
              <div>
                <div className="font-medium text-slate-900">{t(c.name)}</div>
                <div className="text-sm text-slate-500">{t(c.detail)}</div>
              </div>
              <div className="flex items-center gap-2">
                <span className={`h-2.5 w-2.5 rounded-full ${s.dot}`} aria-hidden />
                <span className={`text-sm font-medium ${s.text}`}>{t(s.label)}</span>
              </div>
            </li>
          );
        })}
      </ul>

      <p className="mt-4 text-xs text-slate-400">
        {snapshot
          ? [
              t('lastChecked', { time: snapshot.checkedAt.toLocaleTimeString() }),
              snapshot.version ? t('apiBuild', { version: snapshot.version }) : null,
            ]
              .filter(Boolean)
              .join(' · ')
          : t('firstCheck')}
        {' · '}
        {t.rich('offlineNote', {
          help: (chunks) => (
            <Link href="/help/emergency-system" className="underline hover:text-slate-600">
              {chunks}
            </Link>
          ),
        })}
      </p>
    </main>
  );
}
