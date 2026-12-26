/**
 * BrandingSettingsCard: the "Reset to default" action under the branding
 * wizard on /settings/branding.
 *
 * The wizard above it shows the adopted brand (logo, palette, source,
 * re-scan, apply to templates), so this card is only the way to wipe the
 * brand and start over. It renders nothing until a brand is adopted, and
 * nothing at all while the AUTO_BRANDING feature flag is off.
 */
'use client';

import { settingsButtonClass } from '@/components/settings/shell/kit';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiFetch } from '@/lib/api-client';
import { RotateCcw, AlertTriangle } from 'lucide-react';
import { isFeatureEnabled, FLAGS } from '@/lib/feature-flags';
import { useTenantBranding, useInvalidateTenantBranding } from '@/hooks/use-api';

export function BrandingSettingsCard() {
  const tw = useTranslations('uiKit.branding');
  const t = useTranslations();
  // Single shared `/branding/me` subscription — same hook every other
  // branding-aware component uses (60s staleTime + 5min gcTime). The
  // raw `apiFetch` this used to do was the 4th of ~8 duplicate calls
  // per navigation; now it dedupes through React Query.
  const featureEnabled = isFeatureEnabled(FLAGS.AUTO_BRANDING);
  const brandingQuery = useTenantBranding();
  const invalidateBranding = useInvalidateTenantBranding();
  const branding = featureEnabled ? (brandingQuery.data ?? null) : null;
  const loading = featureEnabled && brandingQuery.isLoading;
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  const handleReset = async () => {
    setResetting(true);
    setResetError(null);
    try {
      await apiFetch('/branding/me', { method: 'DELETE' });
      // Drop the shared cache so every subscriber (sidebar, dashboard
      // hero, brand-style injector) repaints with the default palette.
      invalidateBranding();
      // 2026-05-26 — also clear the wizard's scan cache so the "Logos
      // found" + "Colors discovered" grids don't keep showing the OLD
      // brand's scan after reset. Match every tenant-scoped key plus
      // the legacy un-scoped one.
      try {
        if (typeof window !== 'undefined') {
          const toRemove: string[] = [];
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            // The wizard's scan cache AND the saved copy of the brand itself
            // (per-tenant + legacy key). The reload below repaints from that
            // copy first, so leaving it put the OLD logo back after a reset.
            if (k && (k.startsWith('edu-cms-branding-scan-cache-v1') || k.startsWith('edu-cms-branding-cache-v1'))) {
              toRemove.push(k);
            }
          }
          toRemove.forEach((k) => localStorage.removeItem(k));
        }
      } catch {}
      setConfirmReset(false);
      // Force a reload so all CSS variables / SSR-injected branding clear immediately.
      // Avoids a half-themed UI showing the old palette until the next navigation.
      window.location.reload();
    } catch (e: any) {
      setResetError(e?.message || tw('failedToResetBranding'));
    } finally {
      setResetting(false);
    }
  };

  if (!isFeatureEnabled(FLAGS.AUTO_BRANDING)) return null;

  if (loading) {
    return (
      <div>
        <div className="text-sm text-slate-400">{t('brandingCard.loading')}</div>
      </div>
    );
  }
  if (!branding) return null;
  return (
    <div>
      {/* NUKE / Reset row — the single action on this card now. */}
      <div>
        {!confirmReset ? (
          <button
            type="button"
            onClick={() => { setConfirmReset(true); setResetError(null); }}
            className="flex items-center gap-2 min-h-[44px] text-sm font-medium text-slate-600 hover:text-rose-600 transition-colors"
          >
            <RotateCcw className="h-4 w-4" />
            {t('brandingCard.resetToDefault')}
          </button>
        ) : (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="h-5 w-5 text-rose-600 flex-shrink-0 mt-0.5" />
              <div className="flex-1">
                <div className="font-semibold text-rose-900 text-sm">
                  {t('brandingCard.wipeConfirmTitle')}
                </div>
                <div className="text-xs text-rose-700/90 mt-1">
                  {t('brandingCard.wipeConfirmBody')}
                </div>
                {resetError && (
                  <div className="text-xs text-rose-800 mt-2 font-mono bg-rose-100 px-2 py-1 rounded">
                    {resetError}
                  </div>
                )}
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={handleReset}
                    disabled={resetting}
                    className={settingsButtonClass('danger')}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    {resetting ? t('brandingCard.resetting') : t('brandingCard.yesWipeReset')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    disabled={resetting}
                    className={settingsButtonClass('secondary')}
                  >
                    {t('brandingCard.cancel')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
