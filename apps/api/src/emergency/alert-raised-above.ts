/**
 * An alert raised by an organisation ABOVE the caller (2026-12-25).
 *
 * THE DEFECT. A district alert writes its one id on every school. A school
 * all-clear naming that id was accepted: it cleared the school's row, answered
 * success and dropped the alert from the school's list. The school's screens
 * kept showing it, because the manifest reads an active alert from the
 * organisations above (`resolveAncestorEmergencyState`). Keeping it on the
 * glass is right. Telling the school it was over was not.
 *
 * THE RULE. The alert an organisation above the CALLER holds can be ended only
 * there. An all-clear that would end it is refused, 403 `ALERT_RAISED_ABOVE`
 * with the raiser's name, before anything is dispatched or written, and the
 * refusal is audited. `GET /emergency/active` lists the alert with
 * `raisedAbove`. An alert raised AT the caller's organisation (by whoever) is
 * the caller's to end, exactly as before.
 *
 * "Above" is read from the caller's own session and the organisation tree,
 * never from the request.
 *
 * FAILURE DIRECTION (2026-12-26): in doubt the alert stays. When it cannot be
 * established whose alert it is (the organisations above could not be read),
 * the all-clear is refused before anything is dispatched or written, 503
 * `ALERT_RAISER_UNKNOWN`, audited, and the person can try again. Until then it
 * went ahead: the signed push released the screens of an alert only the
 * organisation above may end, until their next manifest raised it again.
 *
 * KILL SWITCH. `EMERGENCY_ALERT_IDENTITY_DISABLED` turns this off with the
 * rest of the alert-identity rule (tenant-alert-identity.ts).
 */
import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Response } from 'express';
import { MAX_TENANT_TREE_DEPTH } from './tenant-hierarchy';
import {
  isTenantAlertActive,
  type TenantAlertState,
} from './tenant-alert-identity';

/** The code the dashboard and /panic route on. */
export const ALERT_RAISED_ABOVE_CODE = 'ALERT_RAISED_ABOVE';

/** Whose alert it is could not be read: nothing was cleared, and a retry may work. */
export const ALERT_RAISER_UNKNOWN_CODE = 'ALERT_RAISER_UNKNOWN';

/** An organisation above the caller, with the tenant-wide alert its row holds. */
export interface OrganisationAbove extends TenantAlertState {
  id: string;
  name?: string | null;
  parentId?: string | null;
  archivedAt?: Date | string | null;
}

/** The slice of `prisma.client.tenant` the walk needs. */
interface TenantReader {
  findUnique(args: any): Promise<any>;
}

/**
 * Every organisation above, nearest first, starting at `parentId`. One read
 * per level (a district above a school = one), none for an organisation with
 * no parent. Stops at an archived organisation, as the manifest's own walk
 * does; depth-bounded and cycle-guarded. Throws when a read throws, and when an
 * organisation the tree names is not found: that is not "nothing above".
 */
export async function organisationsAbove(
  tenants: TenantReader,
  parentId: string | null | undefined,
): Promise<OrganisationAbove[]> {
  const out: OrganisationAbove[] = [];
  const seen = new Set<string>();
  let cursor = parentId ?? null;
  for (let hop = 0; hop < MAX_TENANT_TREE_DEPTH && cursor; hop++) {
    if (seen.has(cursor)) break;
    seen.add(cursor);
    const row = (await tenants.findUnique({
      where: { id: cursor },
      select: {
        id: true,
        name: true,
        parentId: true,
        archivedAt: true,
        emergencyStatus: true,
        emergencyType: true,
        emergencyIsDrill: true,
        emergencyAlertId: true,
        emergencyTriggeredAt: true,
      },
    })) as OrganisationAbove | null;
    if (!row) throw new Error(`organisation ${cursor} was not found`);
    if (row.archivedAt) break;
    out.push(row);
    cursor = row.parentId ?? null;
  }
  return out;
}

/**
 * The organisation above that raised the alert `alertId`, or null. The
 * trigger writes one id on the raiser and everything below it, so the raiser
 * is the TOPMOST one still holding it.
 */
export function raiserAbove(
  above: readonly OrganisationAbove[],
  alertId: string | null | undefined,
): OrganisationAbove | null {
  if (!alertId) return null;
  let raiser: OrganisationAbove | null = null;
  for (const org of above) {
    if (isTenantAlertActive(org) && org.emergencyAlertId === alertId)
      raiser = org;
  }
  return raiser;
}

/**
 * The alert the caller's screens inherit: the nearest active one above, which
 * is the one the manifest falls back to when their own row is calm.
 */
export function nearestAlertAbove(
  above: readonly OrganisationAbove[],
): OrganisationAbove | null {
  return above.find((org) => isTenantAlertActive(org)) ?? null;
}

/** The 503 an all-clear answers with when nobody can say whose alert it is. */
export class AlertRaiserUnknown extends ServiceUnavailableException {
  constructor() {
    super({
      code: ALERT_RAISER_UNKNOWN_CODE,
      message:
        'Could not confirm who raised this alert, so nothing was cleared and it is still on. Try again.',
    });
  }
}

/** The 403 an all-clear for an alert raised above answers with. */
export class AlertRaisedAbove extends ForbiddenException {
  constructor(
    readonly raisedByName: string | null,
    readonly raisedById: string,
  ) {
    super({
      code: ALERT_RAISED_ABOVE_CODE,
      message: `This alert was raised by ${raisedByName ?? 'an organization above yours'}. Only they can end it, so nothing was cleared.`,
      raisedByName,
      raisedById,
    });
  }
}

/**
 * Puts the raiser's name and id on the wire: the global filter keeps only
 * `{ error, code, message }` (see tenant-alert-changed.filter.ts, the same
 * remedy). Both are what the school's own alert list already shows; the id lets
 * a person who also works in that organisation switch to it.
 */
@Catch(AlertRaisedAbove)
export class AlertRaisedAboveFilter implements ExceptionFilter {
  catch(exception: AlertRaisedAbove, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const { requestId } = http.getRequest<{ requestId?: unknown }>();
    if (!res || res.headersSent) return;
    res.status(exception.getStatus()).json({
      error: true,
      code: ALERT_RAISED_ABOVE_CODE,
      message: exception.message,
      raisedByName: exception.raisedByName,
      raisedById: exception.raisedById,
      ...(typeof requestId === 'string' ? { requestId } : {}),
    });
  }
}
