"use client";

import type { ComponentType, FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import { settingsButtonClass, settingsControlClass } from '@/components/settings/shell/kit';

/**
 * "Type your password to go on": the panel a card opens before it adds a way
 * to sign in — a passkey (PasskeyCard) or an authenticator app (MfaCard). The
 * card owns the password and says what went wrong; this only draws the panel.
 */
export function ConfirmPasswordForm({ id, title, why, icon: Icon, value, onChange, busy, onSubmit, onCancel }: {
  id: string;
  title: string;
  why: string;
  icon: ComponentType<{ className?: string }>;
  value: string;
  onChange: (password: string) => void;
  busy: boolean;
  onSubmit: (e: FormEvent) => void;
  onCancel: () => void;
}) {
  const t = useTranslations();
  return (
    <form onSubmit={onSubmit} className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
      <p className="text-xs font-semibold text-slate-700">{title}</p>
      <p className="text-[12px] text-slate-500">{why}</p>
      <label htmlFor={id} className="sr-only">{t('mfaCard.yourPassword')}</label>
      <input
        id={id}
        type="password"
        autoComplete="current-password"
        // The panel only ever appears on purpose (a button, or
        // `?add=passkey`), and the password is its one field.
        autoFocus
        placeholder={t('mfaCard.yourPassword')}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={settingsControlClass}
      />
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={settingsButtonClass('primary')}>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Icon className="w-4 h-4" />} {t('passkeys.continueAdd')}
        </button>
        <button type="button" onClick={onCancel} className={settingsButtonClass('secondary')}>
          {t('mfaCard.cancel')}
        </button>
      </div>
    </form>
  );
}
