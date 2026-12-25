"use client";

import { Suspense, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Loader2, AlertCircle } from 'lucide-react';
import { useUIStore } from '@/store/ui-store';
import { API_URL } from '@/lib/api-url';
import { finishSsoFlow } from '@/lib/session-client';
import { commitPendingEulaAcceptance, parkServerTermsAcceptance } from '@/lib/eula-acceptance';

/**
 * SSO Completion landing page.
 *
 * The API callback redirects here with a JWT in the URL fragment, e.g.
 *   /login/sso-complete#token=eyJ...&tenant=acme-district
 *
 * We pull it out of the hash (which never hits the server), exchange it for
 * a user object via /auth/me, persist to the auth store, and route to the
 * dashboard. The hash is cleared before we leave this page.
 *
 * An address can be built by anyone, so the token is used only when THIS
 * browser started a single sign-on (`finishSsoFlow` — an HttpOnly mark set
 * when the sign-in page left for the identity provider, spent here). A
 * defect found in review: without that, opening someone else's link signed
 * the browser into their organization. No mark, or no answer → the token is
 * dropped unused. And a tab already signed in as a different account is never
 * switched to another one from here.
 */

function SsoCompleteInner() {
  const router = useRouter();
  const login = useUIStore((s) => s.login);
  const t = useTranslations('auth');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const run = async () => {
      try {
        const hash = window.location.hash.replace(/^#/, '');
        const params = new URLSearchParams(hash);
        const token = params.get('token');
        const tenant = params.get('tenant');
        if (!token) {
          setError('SSO completed but no token was returned. Try again or contact your admin.');
          return;
        }

        // The token leaves the address now, whatever happens next.
        window.history.replaceState(null, '', '/login/sso-complete');

        // Only the browser that started this sign-in may finish it. Fails
        // closed: anything but an explicit yes drops the token unused — it
        // is not stored and not presented to the API.
        if (!(await finishSsoFlow())) {
          setError(t('ssoNotStartedHere'));
          return;
        }

        // Best-effort user lookup. If /auth/me isn't available we still have
        // enough from the JWT to route — decode the payload client-side.
        let user: { id: string; email: string; role: string; tenantId: string; tenantSlug?: string } | null = null;
        try {
          const res = await fetch(`${API_URL}/auth/me`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (res.ok) user = await res.json();
        } catch {
          /* fall through */
        }
        if (!user) {
          const payload = JSON.parse(atob(token.split('.')[1] || ''));
          user = {
            id: payload.sub,
            email: payload.email,
            role: payload.role,
            tenantId: payload.tenantId,
            tenantSlug: tenant || payload.tenantId,
          };
        }

        // Never switch a signed-in tab to a different account from a
        // landing. The sign-in page sends a signed-in tab away before it can
        // start a flow, so this is not a path a person takes on purpose.
        const current = useUIStore.getState();
        if (
          current.token &&
          current.user &&
          (String(current.user.id) !== String(user.id) || String(current.user.tenantId) !== String(user.tenantId))
        ) {
          setError(t('ssoOtherAccountSignedIn'));
          return;
        }

        login(token, user);
        // A first-time browser ticked the EULA on the sign-in page before
        // leaving for the identity provider. The sign-in has now actually
        // finished, so that tick becomes the record (2026-10-04). Nothing
        // parked → nothing recorded.
        // Launch QA S2: a tick given before the single sign-on round trip is
        // recorded on the ACCOUNT too (TermsGate commits it on arrival).
        if (commitPendingEulaAcceptance(user.email || '') && user?.id) parkServerTermsAcceptance(String(user.id));
        router.replace(`/${user.tenantSlug || user.tenantId}/dashboard`);
      } catch (e) {
        setError((e as Error).message || 'SSO completion failed');
      }
    };
    run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 text-white p-4">
      <div className="max-w-sm text-center">
        {error ? (
          <div className="flex flex-col items-center gap-3">
            <AlertCircle className="w-8 h-8 text-red-400" />
            <h1 className="text-lg font-bold">SSO sign-in failed</h1>
            <p className="text-sm text-slate-400">{error}</p>
            <button
              onClick={() => router.replace('/login')}
              className="mt-3 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 rounded-lg text-sm font-semibold"
            >
              Back to sign in
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3">
            <Loader2 className="w-8 h-8 text-indigo-400 animate-spin" />
            <p className="text-sm text-slate-400">Signing you in via SSO...</p>
          </div>
        )}
      </div>
    </div>
  );
}

export default function SsoCompletePage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-950" />}>
      <SsoCompleteInner />
    </Suspense>
  );
}
