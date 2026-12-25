import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * "Busy, try again in a moment": a limit doing its job, not a fault.
 *
 * Answered as 503 with `Retry-After`. `AllExceptionsFilter` writes the header
 * and keeps this one 5xx out of the error log and out of Sentry, where every
 * other 5xx goes. `message` is read by people: plain words, and what to do next.
 */
export class ServiceBusyException extends HttpException {
  constructor(
    code: string,
    message: string,
    readonly retryAfterSeconds: number,
  ) {
    super({ code, message }, HttpStatus.SERVICE_UNAVAILABLE);
  }
}
