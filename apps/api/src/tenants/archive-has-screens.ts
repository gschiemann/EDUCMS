/**
 * The 409 a location's removal answers with while a screen is still paired in
 * it or below it: the screens of an archived location stop receiving alerts.
 *
 * The global AllExceptionsFilter reduces every error to `{ error, code,
 * message }`, which drops the count the page words its sentence from. So, like
 * `InUseDeleteConflictFilter`, one exception type and one filter scoped to the
 * route that throws it; every other error keeps the normal envelope.
 */
import { type ArgumentsHost, Catch, ConflictException, type ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';

export const TENANT_ARCHIVE_HAS_SCREENS = 'TENANT_ARCHIVE_HAS_SCREENS';

export class TenantArchiveHasScreens extends ConflictException {
  constructor(readonly count: number) {
    super({
      code: TENANT_ARCHIVE_HAS_SCREENS,
      count,
      message:
        `This location still has ${count} paired screen${count === 1 ? '' : 's'}. Unpair or move ${count === 1 ? 'it' : 'them'} first: ` +
        'the screens of a removed location stop receiving alerts.',
    });
  }
}

@Catch(TenantArchiveHasScreens)
export class TenantArchiveHasScreensFilter implements ExceptionFilter {
  catch(exception: TenantArchiveHasScreens, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const requestId = http.getRequest<{ requestId?: unknown }>()?.requestId;
    if (!res || res.headersSent) return;
    res.status(exception.getStatus()).json({
      ...(exception.getResponse() as object),
      error: true,
      ...(typeof requestId === 'string' ? { requestId } : {}),
    });
  }
}
