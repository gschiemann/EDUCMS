import { NextResponse, type NextRequest } from 'next/server';
import { fetchWithTimeout } from '@/lib/fetch-timeout';
import { verifySameOriginRequest } from '@/lib/session-bff';
import {
  EMERGENCY_RELAY_MAX_BODY_BYTES,
  EMERGENCY_RELAY_UPSTREAM_HEADER,
  EMERGENCY_RELAY_UPSTREAM_UNREACHABLE,
  isBearer,
  parseRelayRequest,
} from '@/lib/emergency-relay';

/**
 * POST /api/emergency/send — the same-origin relay for the alert trigger and
 * the all-clear (2026-12-05). Contract: `lib/emergency-relay.ts`.
 *
 * The browser uses it only when its direct request to the API failed before
 * any HTTP response (`lib/emergency-send.ts`). It does exactly what the
 * Server Action it replaces did, from the web server: one bounded POST to the
 * API's trigger or all-clear, with the caller's bearer and no cookie, and the
 * API's status and body handed back unchanged (the 409 codes included).
 *
 * Gate: the same custom header + same-origin `Origin` check as the session
 * and panic routes (`verifySameOriginRequest`). The bearer is what authorizes;
 * the API decides, exactly as before. No cookie is read or forwarded, and no
 * header of the API's response but its content type is copied.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The same bounds the action had: 12 s for the API to answer, then 3 s for
// its body. Past the body budget the status is still passed on, bodiless —
// every caller already reads "no JSON body" as "no detail".
const UPSTREAM_TIMEOUT_MS = 12000;
const UPSTREAM_BODY_TIMEOUT_MS = 3000;

function apiBase(): string {
  // The base the action used: the private address first, then the public one.
  const raw = process.env.INTERNAL_API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8080/api/v1';
  return raw.replace(/\/+$/, '');
}

async function readTextWithin(res: Response, ms: number): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([res.text().catch(() => null), late]);
  } finally {
    clearTimeout(timer);
  }
}

function log(op: string, outcome: string, status?: number): void {
  // One line per relay use, so a drill can see it in the web logs. Never the bearer or the body.
  console.info(`[emergency-relay] op=${op} outcome=${outcome}${status !== undefined ? ` status=${status}` : ''}`);
}

const refuse = (status: number, reason: string) =>
  NextResponse.json({ error: true, code: 'EMERGENCY_RELAY_REFUSED', message: reason }, { status });

export async function POST(req: NextRequest) {
  const gate = verifySameOriginRequest(req.headers);
  if (!gate.ok) {
    log('-', `forbidden-${gate.reason}`);
    return refuse(403, gate.reason);
  }

  const text = await req.text().catch(() => '');
  if (text.length > EMERGENCY_RELAY_MAX_BODY_BYTES) return refuse(413, 'too-large');
  let raw: unknown = null;
  try {
    raw = JSON.parse(text);
  } catch {
    return refuse(400, 'bad-json');
  }
  const parsed = parseRelayRequest(raw);
  if (!parsed.ok) {
    log('-', `refused-${parsed.reason}`);
    return refuse(400, parsed.reason);
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const auth = req.headers.get('authorization');
  if (isBearer(auth)) headers.Authorization = auth;

  let upstream: Response;
  try {
    upstream = await fetchWithTimeout(
      `${apiBase()}${parsed.upstreamPath}`,
      { method: 'POST', headers, body: JSON.stringify(parsed.body), cache: 'no-store', redirect: 'manual' },
      UPSTREAM_TIMEOUT_MS,
    );
  } catch (err) {
    // No answer from the API. Said in a header the API can never set, so the
    // browser reports it as the connectivity failure it is ("NOT sent").
    const msg = err instanceof Error ? err.message : String(err);
    log(parsed.op, 'api-unreachable');
    return NextResponse.json(
      { error: true, code: 'EMERGENCY_RELAY_UPSTREAM_UNREACHABLE', message: msg },
      { status: 502, headers: { [EMERGENCY_RELAY_UPSTREAM_HEADER]: EMERGENCY_RELAY_UPSTREAM_UNREACHABLE } },
    );
  }

  const body = await readTextWithin(upstream, UPSTREAM_BODY_TIMEOUT_MS);
  log(parsed.op, body === null ? 'passed-through-no-body' : 'passed-through', upstream.status);
  const out = new Headers({ 'Cache-Control': 'no-store' });
  const type = upstream.headers.get('content-type');
  if (type) out.set('Content-Type', type);
  // Status and body exactly as the API sent them (a status that may not carry
  // a body is passed on without one).
  const bodiless = upstream.status === 204 || upstream.status === 205 || upstream.status === 304;
  return new Response(bodiless ? null : (body ?? null), { status: upstream.status, headers: out });
}
