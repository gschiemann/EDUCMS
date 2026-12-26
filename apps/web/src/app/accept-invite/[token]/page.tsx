"use client";

/**
 * /accept-invite/[token] — the page an invited teammate opens from their
 * invitation. QA 2026-10-23: it was the pre-rebrand dark card with the old
 * monitor icon, English-only, and showed the raw role code ("CONTRIBUTOR")
 * where the People page calls the same person an "Editor". It now uses the
 * /login card (AuthCardShell), the en/es/zh catalogue and the localized role
 * label every other surface uses. Behaviour unchanged.
 *
 * 2026-10-24 (launch QA S2): an invited teammate was signed straight in and
 * never saw the End User License Agreement. The form now carries the same
 * required checkbox as the sign-in page, and the acceptance is recorded on
 * their account by the same request that sets their password.
 *
 * First and last name (optional): typed here, saved through the ordinary
 * profile update (PUT /users/me) once the accept has signed the person in, so
 * the dashboard greets them by name. Best effort: the accept has already
 * succeeded, a failed name save never blocks it, and My account edits it.
 * When the organization requires two-step sign-in there is no session yet;
 * the name is then added later (the dashboard's first steps point there).
 */
import { useState, useEffect, use } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Loader2, AlertCircle } from 'lucide-react';
import { API_URL } from '@/lib/api-url';
import { isServerBusy, requestErrorText } from '@/i18n/request-errors';
import { apiFetch } from '@/lib/api-client';
import { useUIStore } from '@/store/ui-store';
import { useLocaleSwitch } from '@/i18n/I18nProvider';
import { localizedRoleLabel } from '@/i18n/vertical-copy';
import { ResetShell as AuthCardShell, RESET_INPUT_CLS, RESET_BUTTON_CLS } from '@/components/auth/AuthCardShell';
import { EULA_VERSION, recordEulaAcceptance } from '@/lib/eula-acceptance';

interface InvitePreview {
  email: string;
  role: string;
  tenantName: string;
  expiresAt: string;
}

export default function AcceptInvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = use(params);
  const t = useTranslations('acceptInvite');
  const tAuth = useTranslations('auth');
  const { locale } = useLocaleSwitch();
  const router = useRouter();
  const login = useUIStore((s) => s.login);
  const setUser = useUIStore((s) => (s as { setUser?: (u: unknown) => void }).setUser);

  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  /** The End User License Agreement — required, never pre-ticked (S2). */
  const [eulaChecked, setEulaChecked] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_URL}/invites/${encodeURIComponent(token)}`);
        const data = await res.json();
        if (cancelled) return;
        if (res.ok) setPreview(data);
        else setPreviewError(isServerBusy(data) ? requestErrorText('busy') : data.message || t('invalid'));
      } catch {
        if (!cancelled) setPreviewError(t('unreachable'));
      }
    })();
    return () => { cancelled = true; };
  }, [token, t]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password.length < 8) { setError(t('tooShort')); return; }
    if (password !== confirm) { setError(t('mismatch')); return; }
    if (!eulaChecked) { setError(tAuth('eulaRequired')); return; }

    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/invites/${encodeURIComponent(token)}/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, termsVersion: EULA_VERSION }),
      });
      const data = await res.json();
      // The invite is accepted (with or without a session): this browser's
      // own record of the tick, as the sign-in page keeps it.
      if (res.ok && preview?.email) recordEulaAcceptance(preview.email);
      if (res.ok && data.access_token) {
        login(data.access_token, data.user);
        const first = firstName.trim();
        const last = lastName.trim();
        if (first || last) {
          try {
            const updated = await apiFetch<{ firstName?: string | null; lastName?: string | null }>('/users/me', {
              method: 'PUT',
              body: JSON.stringify({ firstName: first || null, lastName: last || null }),
            });
            setUser?.({ ...data.user, firstName: updated?.firstName ?? null, lastName: updated?.lastName ?? null });
          } catch { /* the account is live; the name can be added in My account */ }
        }
        router.push(`/${data.user.tenantSlug || data.user.tenantId}/dashboard`);
      } else if (res.ok && data.mfaRequired) {
        // 2026-09-11 — the invite SUCCEEDED and the password is set; this
        // organization requires two-factor, so there is no session yet. Send
        // them to /login, which already owns the forced-enrollment flow. Before
        // this branch existed the page fell into the `else` below and told the
        // user "Could not accept the invitation" about an invite that had in
        // fact been accepted — a dead end on an account that was already live.
        router.push('/login?reason=invite-mfa');
      } else {
        setError(isServerBusy(data) ? requestErrorText('busy') : data.message || t('acceptFailed'));
      }
    } catch {
      setError(t('unreachable'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthCardShell title={t('title')}>
      {previewError ? (
        <div role="alert" className="flex items-start gap-2 px-3 py-2.5 bg-red-50 border border-red-200 rounded-lg">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden />
          <p className="text-xs text-red-700 font-medium">{previewError}</p>
        </div>
      ) : !preview ? (
        <div className="flex items-center justify-center py-6">
          <Loader2 className="w-6 h-6 text-indigo-500 animate-spin" aria-label={t('loading')} />
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <dl className="rounded-lg bg-slate-50 border border-slate-200 p-3.5 text-xs text-slate-700 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            <dt className="text-slate-500">{t('workspace')}</dt>
            <dd className="font-semibold text-slate-900 break-words">{preview.tenantName}</dd>
            <dt className="text-slate-500">{t('email')}</dt>
            <dd className="break-all">{preview.email}</dd>
            <dt className="text-slate-500">{t('role')}</dt>
            <dd>{localizedRoleLabel(locale, preview.role)}</dd>
          </dl>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="invite-first-name" className="block text-xs font-semibold text-slate-700 mb-1.5">{t('firstName')}</label>
              <input
                id="invite-first-name"
                type="text"
                maxLength={80}
                autoComplete="given-name"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                className={RESET_INPUT_CLS}
              />
            </div>
            <div>
              <label htmlFor="invite-last-name" className="block text-xs font-semibold text-slate-700 mb-1.5">{t('lastName')}</label>
              <input
                id="invite-last-name"
                type="text"
                maxLength={80}
                autoComplete="family-name"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                className={RESET_INPUT_CLS}
              />
            </div>
          </div>
          <p className="-mt-2 text-[11px] text-slate-500">{t('nameHint')}</p>
          <div>
            <label htmlFor="invite-password" className="block text-xs font-semibold text-slate-700 mb-1.5">{t('password')}</label>
            <input
              id="invite-password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={RESET_INPUT_CLS}
            />
            <p className="mt-1 text-[11px] text-slate-500">{t('passwordHint')}</p>
          </div>
          <div>
            <label htmlFor="invite-confirm-password" className="block text-xs font-semibold text-slate-700 mb-1.5">{t('confirmPassword')}</label>
            <input
              id="invite-confirm-password"
              type="password"
              required
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className={RESET_INPUT_CLS}
            />
          </div>
          <label className="flex items-start gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={eulaChecked}
              onChange={(e) => { setEulaChecked(e.target.checked); setError(''); }}
              aria-describedby="invite-eula-text"
              data-testid="invite-eula-checkbox"
              className="mt-0.5 w-4 h-4 accent-indigo-600 shrink-0"
            />
            <span id="invite-eula-text" className="text-[11px] leading-snug text-slate-600">
              {tAuth.rich('eulaAgree', {
                link: (chunks) => (
                  <Link
                    href="/terms/eula"
                    target="_blank"
                    className="text-indigo-600 hover:text-indigo-700 underline underline-offset-2 font-semibold"
                  >
                    {chunks}
                  </Link>
                ),
              })}
            </span>
          </label>
          {error && (
            <div role="alert" className="flex items-start gap-2 px-3 py-2.5 bg-red-50 border border-red-200 rounded-lg">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden />
              <p className="text-xs text-red-700 font-medium">{error}</p>
            </div>
          )}
          <button type="submit" disabled={loading} className={RESET_BUTTON_CLS}>
            {loading ? <><Loader2 className="w-4 h-4 animate-spin" aria-hidden /> {t('joining')}</> : t('join')}
          </button>
        </form>
      )}
    </AuthCardShell>
  );
}
