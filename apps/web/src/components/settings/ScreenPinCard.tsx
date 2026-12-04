"use client";

/**
 * ScreenPinCard — the organization's screen PIN (2026-11-09, player stability
 * gap 6). Mounted in Settings → Organization → Organization defaults, next to
 * `LedPosterStandardCard`, with the same look.
 *
 * What it does: when set, a screen's on-screen menu asks for this PIN before
 * it can unpair the screen (which would take it off the emergency alert
 * channel). The API verifies it (`apps/api/src/screens/screen-pin.ts`).
 * Removing a screen from the dashboard never needs it — that is the
 * forgotten-PIN recovery, and the copy says so.
 *
 * The PIN is typed twice, masked, sent once and never shown or read back:
 * the API only ever answers "set / not set". No optimistic success.
 *
 * 2026-12-04 (one save rule) — on a Settings page the new PIN saves with the
 * page's Save bar and is covered by the leave-page prompt; the card draws no
 * Save button of its own there. "Remove PIN" stays a button: it is an action
 * with no draft. Rendered anywhere else, the card keeps its own button.
 */

import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useClearScreenPin, useScreenPin, useSetScreenPin } from '@/hooks/use-api';
import { useUIStore } from '@/store/ui-store';
import { useSettingsSave } from '@/components/settings/shell/SettingsShellContext';
import { Button } from '@/components/settings/shell/kit';

/** Mirrors the server's RequireRoles on PUT / DELETE. */
const WRITE_ROLES = ['SUPER_ADMIN', 'DISTRICT_ADMIN'];
const PIN_RE = /^[0-9]{4,8}$/;

export function ScreenPinCard() {
  const t = useTranslations('screenPin');
  const role = useUIStore((s) => s.user?.role as string | undefined);
  const canWrite = !!role && WRITE_ROLES.includes(role);
  const status = useScreenPin();
  const save = useSetScreenPin();
  const clear = useClearScreenPin();

  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [result, setResult] = useState<'none' | 'saved' | 'cleared'>('none');

  const isSet = status.data?.set === true;
  const valid = PIN_RE.test(pin);
  const matches = pin === again;
  const busy = save.isPending || clear.isPending;

  const onlyDigits = (v: string) => v.replace(/[^0-9]/g, '').slice(0, 8);

  function submit() {
    if (!valid || !matches) return;
    setResult('none');
    save.mutate(pin, {
      onSuccess: () => { setPin(''); setAgain(''); setResult('saved'); },
    });
  }

  // The page's Save. Rejects while the two entries are not a valid, matching
  // PIN (the line under the fields says which) and when the server refuses.
  const [attempted, setAttempted] = useState(false);
  const { managed } = useSettingsSave('screen-pin', {
    dirty: canWrite && (pin.length > 0 || again.length > 0),
    saving: save.isPending,
    onSave: async () => {
      setAttempted(true);
      if (!valid || !matches) throw new Error('screen-pin-invalid');
      setResult('none');
      await save.mutateAsync(pin);
      setPin(''); setAgain(''); setResult('saved'); setAttempted(false);
    },
    onDiscard: () => { setPin(''); setAgain(''); setResult('none'); setAttempted(false); save.reset(); },
  });
  const showMismatch = valid && !matches && (again.length > 0 || attempted);

  return (
    <div id="screen-pin" className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden mt-4 scroll-mt-20" data-testid="screen-pin-card">
      <div className="px-6 py-4 border-b border-slate-100 flex items-start gap-3">
        <div className="w-9 h-9 rounded-lg bg-rose-50 flex items-center justify-center shrink-0">
          <KeyRound className="w-4 h-4 text-rose-600" />
        </div>
        <div className="min-w-0">
          <h2 className="text-[14px] font-medium text-slate-900">{t('title')}</h2>
          <p className="text-[12px] leading-[17px] text-slate-500 mt-0.5">{t('desc')}</p>
        </div>
      </div>

      <div className="px-6 py-4">
        <p className="text-[13px] text-slate-700" data-testid="screen-pin-status">
          {status.isLoading ? '…' : isSet ? t('statusSet') : t('statusUnset')}
        </p>

        <form
          className="flex flex-wrap items-end gap-3 mt-3"
          onSubmit={(e) => { e.preventDefault(); submit(); }}
        >
          <label className="flex flex-col gap-1">
            <span className="text-[13px] font-medium text-slate-800">{t('pinLabel')}</span>
            <input
              type="password" inputMode="numeric" autoComplete="new-password" maxLength={8}
              value={pin}
              disabled={!canWrite || busy}
              onChange={(e) => { setPin(onlyDigits(e.target.value)); setResult('none'); }}
              aria-invalid={(pin.length > 0 && !valid) || undefined}
              className="w-32 min-h-[44px] px-3 text-[16px] md:text-[13px] font-mono text-slate-900 bg-white border border-slate-300 rounded-[10px] aria-[invalid=true]:border-red-500 disabled:opacity-50 disabled:cursor-not-allowed"
              data-testid="screen-pin-input"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[13px] font-medium text-slate-800">{t('confirmLabel')}</span>
            <input
              type="password" inputMode="numeric" autoComplete="new-password" maxLength={8}
              value={again}
              disabled={!canWrite || busy}
              onChange={(e) => { setAgain(onlyDigits(e.target.value)); setResult('none'); }}
              aria-invalid={showMismatch || undefined}
              className="w-32 min-h-[44px] px-3 text-[16px] md:text-[13px] font-mono text-slate-900 bg-white border border-slate-300 rounded-[10px] aria-[invalid=true]:border-red-500 disabled:opacity-50 disabled:cursor-not-allowed"
              data-testid="screen-pin-confirm"
            />
          </label>

          {/* On a Settings page the PIN saves with the page's Save bar. */}
          {!managed && (
            <Button type="submit" variant="primary" disabled={!canWrite || busy || !valid || !matches} loading={save.isPending}>
              {isSet ? t('change') : t('save')}
            </Button>
          )}

          {isSet && (
            <Button
              variant="danger"
              disabled={!canWrite || busy}
              onClick={() => { setResult('none'); clear.mutate(undefined, { onSuccess: () => setResult('cleared') }); }}
            >
              {t('clear')}
            </Button>
          )}
        </form>

        <div className="text-[12px] leading-[17px] text-slate-500 mt-3 flex flex-wrap items-center gap-x-2 gap-y-1" role="status" data-testid="screen-pin-messages">
          {pin.length > 0 && !valid && <span className="font-medium text-red-700">{t('invalid')}</span>}
          {showMismatch && <span className="font-medium text-red-700">{t('mismatch')}</span>}
          {(save.isError || clear.isError) && <span className="font-medium text-red-700" data-testid="screen-pin-save-failed">{t('saveFailed')}</span>}
          {result === 'saved' && !busy && <span className="text-emerald-700">{t('saved')}</span>}
          {result === 'cleared' && !busy && <span className="text-emerald-700">{t('cleared')}</span>}
          {!canWrite && <span className="text-slate-500">{t('readOnly')}</span>}
        </div>
        <p className="text-[12px] leading-[17px] text-slate-500 mt-2">{t('recovery')}</p>
      </div>
    </div>
  );
}
