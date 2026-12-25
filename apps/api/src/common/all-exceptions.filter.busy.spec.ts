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
