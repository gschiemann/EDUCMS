/**
 * "From where", for the details of an emergency audit row (2026-12-25): the
 * client's address and its browser, under the names and the 256-character
 * bound the sign-in rows use (`ip`, `ua`).
 *
 * The address comes from `clientIpFromRequest`, never `req.ip` (a changing
 * inner hop in production). A panic phone reaches the API through the web
 * server, so its own recorded address is used and the web server's agent is
 * left out. An alert the same-origin relay carried (the browser could not
 * reach the API) shows the web server's address and agent: the relay forwards
 * neither. An in-process caller adds nothing.
 *
 * Which page sent it is NOT recorded for a signed-in person: nothing in the
 * request says so, and the send bodies are strict, so a new field would be
 * refused by a server one deploy behind. A panic phone's rows already carry
 * `via: 'panic-device'` (the alert page). Never throws.
 */
import { clientIpFromRequest } from '../security/client-ip';

export function requestOriginAuditFields(req: unknown): { ip?: string; ua?: string } {
  const r = req as
    | { headers?: Record<string, unknown>; user?: { kind?: unknown; panicDeviceIp?: unknown } }
    | null
    | undefined;
  if (r?.user?.kind === 'panic-device') {
    const own = r.user.panicDeviceIp;
    return typeof own === 'string' && own ? { ip: own } : {};
  }
  const ip = clientIpFromRequest(req);
  const ua = r?.headers?.['user-agent'];
  return {
    ...(ip ? { ip } : {}),
    ...(typeof ua === 'string' && ua ? { ua: ua.slice(0, 256) } : {}),
  };
}
