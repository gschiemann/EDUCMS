"use client";

import { EditorSection, StatusPill } from '@/components/settings/shell/primitives';
import { cn } from '@/lib/utils';
import { settingsButtonClass, settingsControlClass, settingsLabelClass, IconButton } from '@/components/settings/shell/kit';
import { ConfirmPasswordForm } from '@/components/settings/ConfirmPasswordForm';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import QRCode from 'qrcode';
import {
  ShieldCheck,
  ShieldOff,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Copy,
  Download,
  KeyRound,
} from 'lucide-react';
import {
  useMfaEnroll,
  useMfaVerify,
  useMfaDisable,
  useMfaRegenerateBackupCodes,
  useMfaStatus,
  type MfaEnrollResponse,
} from '@/hooks/use-api';
import { codeRefusalKey } from '@/lib/mfa-other-ways';

/**
 * MfaCard — enroll / manage TOTP two-factor auth for the signed-in user.
 *
 * Drives the already-built, audited backend at
 * apps/api/src/auth/mfa.controller.ts:
 *   password (a person who has one) → enroll → QR (rendered client-side
 *   from the otpauth URL) + manual secret → user types a code → verify →
 *   backup codes shown ONCE → enabled. Plus Disable (password re-auth) +
 *   Regenerate backup codes.
 *
 * Cold-load state comes from GET /auth/mfa/status (wired 2026-05-28): on
 * mount the card reflects the persisted enrolled state. It also still reacts
 * to backend signals — clicking Enable when already enrolled → 400
 * MFA_ALREADY_ENABLED → manage view; completing verify → enabled; disabling
 * → back to the enable posture.
 */

type View = 'idle' | 'confirming' | 'enrolling' | 'codes' | 'enabled';

function friendlyError(err: any, fallback: string): string {
  // apiFetch attaches err.code + err.message from the normalized envelope.
  return (err && (err.message as string)) || fallback;
}

export function MfaCard() {
  const t = useTranslations();
  const [view, setView] = useState<View>('idle');
  const [error, setError] = useState<string | null>(null);

  // Enrollment artifacts (shown once).
  const [enroll, setEnroll] = useState<MfaEnrollResponse | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [verifyCode, setVerifyCode] = useState('');

  // Backup codes (shown once, after verify OR regenerate).
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [copiedCodes, setCopiedCodes] = useState(false);

  // Enable / disable / regenerate password re-auth.
  const [showDisable, setShowDisable] = useState(false);
  const [showRegen, setShowRegen] = useState(false);
  const [password, setPassword] = useState('');

  const enrollMut = useMfaEnroll();
  const verifyMut = useMfaVerify();
  const disableMut = useMfaDisable();
  const regenMut = useMfaRegenerateBackupCodes();

  // Cold-load enrolled state from GET /auth/mfa/status — only promote from
  // the initial 'idle' posture, never clobber an in-progress enroll/codes view.
  const { data: mfaStatus, isLoading: statusLoading } = useMfaStatus();
  useEffect(() => {
    if (mfaStatus?.enabled && view === 'idle') setView('enabled');
  }, [mfaStatus?.enabled, view]);

  // Render the otpauth URL into a scannable QR data-URL whenever a new
  // enrollment arrives. qrcode.toDataURL is a pure client computation —
  // the secret never round-trips for QR rendering.
  useEffect(() => {
    let cancelled = false;
    if (enroll?.otpauthUrl) {
      QRCode.toDataURL(enroll.otpauthUrl, { width: 220, margin: 1 })
        .then((url) => { if (!cancelled) setQrDataUrl(url); })
        .catch(() => { if (!cancelled) setQrDataUrl(null); });
    } else {
      setQrDataUrl(null);
    }
    return () => { cancelled = true; };
  }, [enroll?.otpauthUrl]);

  const startEnroll = async (body: { password?: string }) => {
    setError(null);
    try {
      const data = await enrollMut.mutateAsync(body);
      setPassword('');
      setEnroll(data);
      setVerifyCode('');
      setView('enrolling');
    } catch (err: any) {
      switch (err?.code) {
        // Already enrolled — surface the manage view rather than a dead-end.
        case 'MFA_ALREADY_ENABLED':
          setPassword('');
          setView('enabled');
          return;
        case 'MFA_PASSWORD_REQUIRED':
          setView('confirming');
          return;
        case 'MFA_BAD_PASSWORD':
          setError(t('passkeys.errWrongPassword'));
          return;
        case 'MFA_SIGN_IN_AGAIN':
          setError(t('mfaCard.signInAgain'));
          return;
        default:
          setError(err?.status === 429 ? t('passkeys.errTooMany') : friendlyError(err, t('mfaCard.couldNotStart')));
      }
    }
  };

  const handleEnable = () => {
    // Nothing to ask a person who signs in with their organization's single
    // sign-on and has no password here: the sign-in itself is what counts.
    if (mfaStatus?.hasPassword === false) {
      void startEnroll({});
      return;
    }
    setError(null);
    setPassword('');
    setView('confirming');
  };

  const handleConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) {
      setError(t('passkeys.enterPasswordToAdd'));
      return;
    }
    void startEnroll({ password });
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const code = verifyCode.trim();
    if (!code) {
      setError(t('mfaCard.enterCodeError'));
      return;
    }
    try {
      const res = await verifyMut.mutateAsync({ code });
      setBackupCodes(res.backupCodes);
      setEnroll(null);
      setQrDataUrl(null);
      setVerifyCode('');
      setView('codes');
    } catch (err: any) {
      const key = codeRefusalKey(err?.code);
      setError(key ? t(`auth.${key}`) : friendlyError(err, t('mfaCard.codeMismatch')));
    }
  };

  const handleDisable = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!password) {
      setError(t('mfaCard.enterPasswordDisable'));
      return;
    }
    try {
      await disableMut.mutateAsync({ password });
      setPassword('');
      setShowDisable(false);
      setBackupCodes(null);
      setView('idle');
    } catch (err: any) {
      setError(friendlyError(err, t('mfaCard.couldNotDisable')));
    }
  };

  const handleRegen = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!password) {
      setError(t('mfaCard.enterPasswordRegen'));
      return;
    }
    try {
      const res = await regenMut.mutateAsync({ password });
      setBackupCodes(res.backupCodes);
      setPassword('');
      setShowRegen(false);
      setView('codes');
    } catch (err: any) {
      setError(friendlyError(err, t('mfaCard.couldNotRegen')));
    }
  };

  const copyCodes = async () => {
    if (!backupCodes) return;
    try {
      await navigator.clipboard.writeText(backupCodes.join('\n'));
      setCopiedCodes(true);
      setTimeout(() => setCopiedCodes(false), 1500);
    } catch { /* ignore */ }
  };

  const downloadCodes = () => {
    if (!backupCodes) return;
    const blob = new Blob(
      [
        t('mfaCard.backupFileHeader') + '\n',
        t('mfaCard.backupFileNote') + '\n\n',
        backupCodes.join('\n'),
        '\n',
      ],
      { type: 'text/plain' },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'venueos-backup-codes.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <EditorSection
      title={t('mfaCard.twoFactorAuthTitle')}
      description={t('mfaCard.subtitle')}
      action={(view === 'enabled' || view === 'codes') ? <StatusPill kind="ready" label={t('mfaCard.statusOn')} /> : undefined}
    >
      <div className="space-y-5">
        {view === 'idle' && (
          <button
            type="button"
            onClick={handleEnable}
            // Until the first answer the card does not know whether there is a
            // password to ask for.
            disabled={enrollMut.isPending || statusLoading}
            className={settingsButtonClass('primary', 'shrink-0')}
          >
            {enrollMut.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
            {t('mfaCard.enable2fa')}
          </button>
        )}
        {error && (
          <div className="flex items-start gap-2 px-3 py-2.5 bg-rose-50 border border-rose-200 rounded-lg">
            <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
            <p className="text-xs text-rose-700 font-medium">{error}</p>
          </div>
        )}

        {/* ── IDLE ─────────────────────────────────────────────── */}
        {view === 'idle' && (
          <p className="text-xs text-slate-500 leading-relaxed">
            {t('mfaCard.idleDescription')}
          </p>
        )}

        {/* ── CONFIRMING (the password, before anything starts) ── */}
        {view === 'confirming' && (
          <ConfirmPasswordForm
            id="mfa-enable-password"
            title={t('mfaCard.confirmPasswordEnable')}
            why={t('mfaCard.confirmPasswordEnableWhy')}
            icon={ShieldCheck}
            value={password}
            onChange={setPassword}
            busy={enrollMut.isPending}
            onSubmit={handleConfirm}
            onCancel={() => { setView('idle'); setPassword(''); setError(null); }}
          />
        )}

        {/* ── ENROLLING (QR + verify) ──────────────────────────── */}
        {view === 'enrolling' && enroll && (
          <div className="space-y-5">
            <ol className="text-xs text-slate-600 space-y-1.5 list-decimal list-inside">
              <li>{t('mfaCard.step1')}</li>
              <li>{t('mfaCard.step2')}</li>
              <li>{t('mfaCard.step3')}</li>
            </ol>

            <div className="flex flex-col sm:flex-row items-center gap-5">
              <div className="shrink-0 rounded-xl border border-slate-200 p-3 bg-white">
                {qrDataUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={qrDataUrl} alt={t('mfaCard.qrAlt')} width={180} height={180} className="block" />
                ) : (
                  <div className="w-[180px] h-[180px] flex items-center justify-center text-slate-300">
                    <Loader2 className="w-6 h-6 animate-spin" />
                  </div>
                )}
              </div>
              <div className="flex-1 min-w-0 w-full">
                <p className="text-[12px] font-bold text-slate-400 uppercase mb-1">{t('mfaCard.manualEntryKey')}</p>
                <div className="flex items-center gap-2">
                  <code className="text-xs text-slate-700 select-all break-all flex-1 bg-slate-50 rounded-lg px-2.5 py-2 font-mono">
                    {enroll.secret}
                  </code>
                  <IconButton
                    icon={Copy}
                    onClick={() => { navigator.clipboard?.writeText(enroll.secret); }}
                    label={t('mfaCard.copySetupKey')}
                  />
                </div>
                <p className="text-[12px] text-slate-400 mt-2">
                  {t('mfaCard.account')} <span className="font-medium text-slate-500">{enroll.label}</span>
                </p>
              </div>
            </div>

            <form onSubmit={handleVerify} className="space-y-3">
              <div>
                <label htmlFor="mfa-verify-code" className={settingsLabelClass}>
                  {t('mfaCard.enterCodeLabel')}
                </label>
                <input
                  spellCheck={false}
                  id="mfa-verify-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="123456"
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value)}
                  className={cn(settingsControlClass, 'font-mono tracking-[0.4em] text-center')}
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={verifyMut.isPending}
                  className={settingsButtonClass('primary')}
                >
                  {verifyMut.isPending ? <><Loader2 className="w-4 h-4 animate-spin" /> {t('mfaCard.verifying')}</> : t('mfaCard.verifyTurnOn')}
                </button>
                <button
                  type="button"
                  onClick={() => { setView('idle'); setEnroll(null); setError(null); }}
                  className={settingsButtonClass('secondary')}
                >
                  {t('mfaCard.cancel')}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* ── CODES (show once) ────────────────────────────────── */}
        {view === 'codes' && backupCodes && (
          <div className="space-y-4">
            <div className="flex items-start gap-2 px-3 py-2.5 bg-emerald-50 border border-emerald-200 rounded-lg">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <p className="text-xs text-emerald-800 font-medium">
                {t('mfaCard.codesSuccess')}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-4">
              {backupCodes.map((c) => (
                <code key={c} className="text-sm font-mono text-slate-700 select-all text-center">
                  {c}
                </code>
              ))}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={copyCodes}
                className={settingsButtonClass('secondary')}
              >
                {copiedCodes ? <CheckCircle2 className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
                {copiedCodes ? t('mfaCard.copied') : t('mfaCard.copyCodes')}
              </button>
              <button
                type="button"
                onClick={downloadCodes}
                className={settingsButtonClass('secondary')}
              >
                <Download className="w-4 h-4" /> {t('mfaCard.download')}
              </button>
              <button
                type="button"
                onClick={() => { setBackupCodes(null); setView('enabled'); }}
                className={settingsButtonClass('primary', 'ml-auto')}
              >
                {t('mfaCard.savedThem')}
              </button>
            </div>
          </div>
        )}

        {/* ── ENABLED (manage) ─────────────────────────────────── */}
        {view === 'enabled' && (
          <div className="space-y-4">
            <p className="text-xs text-slate-500 leading-relaxed">
              {t('mfaCard.enabledDescription')}
            </p>

            {/* Regenerate backup codes */}
            {!showRegen ? (
              <button
                type="button"
                onClick={() => { setShowRegen(true); setShowDisable(false); setError(null); setPassword(''); }}
                className={settingsButtonClass('secondary')}
              >
                <KeyRound className="w-4 h-4" /> {t('mfaCard.regenerateBackupCodes')}
              </button>
            ) : (
              <form onSubmit={handleRegen} className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
                <p className="text-xs font-semibold text-slate-700">{t('mfaCard.confirmPasswordRegen')}</p>
                <p className="text-[12px] text-slate-500">{t('mfaCard.regenInvalidates')}</p>
                <input
                  type="password"
                  autoComplete="current-password"
                  placeholder={t('mfaCard.yourPassword')}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={settingsControlClass}
                />
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={regenMut.isPending}
                    className={settingsButtonClass('primary')}
                  >
                    {regenMut.isPending ? <><Loader2 className="w-4 h-4 animate-spin" /> {t('mfaCard.working')}</> : t('mfaCard.generateNewCodes')}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setShowRegen(false); setPassword(''); setError(null); }}
                    className={settingsButtonClass('secondary')}
                  >
                    {t('mfaCard.cancel')}
                  </button>
                </div>
              </form>
            )}

            {/* Disable */}
            {!showDisable ? (
              <button
                type="button"
                onClick={() => { setShowDisable(true); setShowRegen(false); setError(null); setPassword(''); }}
                className={settingsButtonClass('danger')}
              >
                <ShieldOff className="w-4 h-4" /> {t('mfaCard.disable2fa')}
              </button>
            ) : (
              <form onSubmit={handleDisable} className="rounded-lg border border-rose-200 bg-rose-50/60 p-4 space-y-3">
                <p className="text-xs font-semibold text-rose-800">{t('mfaCard.confirmPasswordDisable')}</p>
                <input
                  type="password"
                  autoComplete="current-password"
                  placeholder={t('mfaCard.yourPassword')}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={settingsControlClass}
                />
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={disableMut.isPending}
                    className={settingsButtonClass('danger')}
                  >
                    {disableMut.isPending ? <><Loader2 className="w-4 h-4 animate-spin" /> {t('mfaCard.disabling')}</> : t('mfaCard.disable2fa')}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setShowDisable(false); setPassword(''); setError(null); }}
                    className={settingsButtonClass('secondary')}
                  >
                    {t('mfaCard.cancel')}
                  </button>
                </div>
              </form>
            )}

            <p className="text-[12px] text-slate-400">
              {t('mfaCard.alreadySetUp')}{' '}
              <button
                type="button"
                onClick={() => { setView('idle'); setError(null); }}
                className="font-semibold text-indigo-600 hover:text-indigo-700"
              >
                {t('mfaCard.startOver')}
              </button>
              .
            </p>
          </div>
        )}
      </div>
    </EditorSection>
  );
}
