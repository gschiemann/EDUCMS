import { NextResponse, type NextRequest } from 'next/server';
import { logSessionOutcome, setSsoFlowCookie, verifySameOriginRequest } from '@/lib/session-bff';

/**
 * POST /api/session/sso-start
 *
 * "This browser is about to leave for its identity provider." The sign-in
 * page calls it just before the navigation; the answer sets a short-lived
 * HttpOnly cookie that `/api/session/sso-finish` reads and clears when the
 * browser lands on `/login/sso-complete`.
 *
 * Why it exists: the landing page receives its token in the address, and an
 * address can be built by anyone. Without proof that THIS browser asked to
 * sign in, opening someone else's link signed the browser into their
 * organization (a defect found in review). The same-origin gate below is what
 * makes the cookie that proof — another site cannot make this call, so it
 * cannot plant the mark ahead of its own link.
 *
 * It talks to nothing and knows nothing about who is signing in.
 */
export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const gate = verifySameOriginRequest(req.headers);
  if (!gate.ok) {
    logSessionOutcome('sso-start', `forbidden-${gate.reason}`);
    return NextResponse.json({ error: 'forbidden', reason: gate.reason }, { status: 403 });
  }
  const res = NextResponse.json({ started: true });
  setSsoFlowCookie(res.cookies, req.nextUrl.protocol === 'https:');
  logSessionOutcome('sso-start', 'started');
  return res;
}
