import { NextResponse, type NextRequest } from 'next/server';
import {
  SSO_FLOW_COOKIE_NAME,
  clearSsoFlowCookie,
  logSessionOutcome,
  verifySameOriginRequest,
} from '@/lib/session-bff';

/**
 * POST /api/session/sso-finish
 *
 * "Did this browser start the single sign-on it has just landed from?" Asked
 * by `/login/sso-complete` before it uses the token in its address. The
 * answer is `started: true` only when the cookie `/api/session/sso-start` set
 * is present; either way the cookie is cleared, so one started flow admits
 * exactly one landing.
 *
 * No cookie is the normal answer for a browser that merely opened a link, and
 * the page treats it — and every failure to get an answer — as a refusal.
 */
export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const gate = verifySameOriginRequest(req.headers);
  if (!gate.ok) {
    logSessionOutcome('sso-finish', `forbidden-${gate.reason}`);
    return NextResponse.json({ error: 'forbidden', reason: gate.reason }, { status: 403 });
  }
  const started = req.cookies.get(SSO_FLOW_COOKIE_NAME)?.value === '1';
  const res = NextResponse.json({ started });
  clearSsoFlowCookie(res.cookies, req.nextUrl.protocol === 'https:');
  logSessionOutcome('sso-finish', started ? 'started' : 'not-started');
  return res;
}
