/** "Busy, try again in a moment" (ServiceBusyException) is a limit doing its job, not a fault. */
jest.mock('@sentry/nestjs', () => ({ withScope: jest.fn() }));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const sentry = require('@sentry/nestjs') as { withScope: jest.Mock };

import { ServiceUnavailableException } from '@nestjs/common';
import { AllExceptionsFilter } from './all-exceptions.filter';
import { ServiceBusyException } from './service-busy.exception';

function run(exception: unknown) {
  const json = jest.fn();
  const res: any = {
    headersSent: false,
    status: jest.fn(() => ({ json })),
    setHeader: jest.fn(),
  };
  const filter = new AllExceptionsFilter();
  const logged = jest
    .spyOn((filter as any).logger, 'error')
    .mockImplementation(() => undefined);
  filter.catch(exception, {
    switchToHttp: () => ({
      getRequest: () => ({ method: 'POST', url: '/x' }),
      getResponse: () => res,
    }),
  } as any);
  return { res, body: json.mock.calls[0][0], logged };
}

beforeEach(() => sentry.withScope.mockClear());

it('is answered 503 with its own code, its own words and Retry-After, and is not reported', () => {
  const { res, body, logged } = run(
    new ServiceBusyException('UPLOAD_BUSY', 'Try again in a few seconds.', 10),
  );
  expect(res.status).toHaveBeenCalledWith(503);
  expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '10');
  expect(body).toMatchObject({
    error: true,
    code: 'UPLOAD_BUSY',
    message: 'Try again in a few seconds.',
  });
  expect(sentry.withScope).not.toHaveBeenCalled();
  expect(logged).not.toHaveBeenCalled();
});

it('every other 503 is still reported and promises no time', () => {
  const { res, logged } = run(
    new ServiceUnavailableException('storage is down'),
  );
  expect(res.status).toHaveBeenCalledWith(503);
  expect(res.setHeader).not.toHaveBeenCalled();
  expect(sentry.withScope).toHaveBeenCalledTimes(1);
  expect(logged).toHaveBeenCalledTimes(1);
});

describe('a database that is busy', () => {
  class PrismaClientKnownRequestError extends Error {
    constructor(readonly code: string) {
      super('Invalid prisma.screen.update() invocation: internal detail');
    }
  }
  const nodeEnv = process.env.NODE_ENV;
  afterEach(() => {
    process.env.NODE_ENV = nodeEnv;
  });

  it.each([
    ['P2034', 'production'],
    ['P2034', 'test'],
    ['P2028', 'production'],
    ['P2028', 'test'],
  ])('%s in %s: 503, Retry-After, words a person can act on', (code, env) => {
    process.env.NODE_ENV = env;
    const { res, body, logged } = run(new PrismaClientKnownRequestError(code));
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '2');
    expect(body).toMatchObject({
      error: true,
      code: 'DATABASE_BUSY',
      message: 'The server is busy right now. Please try again in a moment.',
    });
    expect(JSON.stringify(body)).not.toContain('prisma');
    // Still written to the log, where the Prisma text belongs.
    expect(logged).toHaveBeenCalledTimes(1);
  });

  it('any other database error is answered as before', () => {
    process.env.NODE_ENV = 'production';
    const { res, body } = run(new PrismaClientKnownRequestError('P2010'));
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.setHeader).not.toHaveBeenCalled();
    expect(body).toMatchObject({ code: 'DATABASE_ERROR', message: 'Internal server error' });
  });
});
