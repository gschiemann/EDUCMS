import { Controller, Get, Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppLogger } from './app-logger';

@Controller('one')
class OneController {
  @Get()
  read() {
    return 1;
  }
}

@Module({ controllers: [OneController] })
class OneModule {}

/** What a server writes from its start on, through `write`. */
async function startUp(options: { logger?: AppLogger }, more?: () => void): Promise<string> {
  let written = '';
  const keep = (chunk: unknown) => {
    written += String(chunk);
    return true;
  };
  const out = jest.spyOn(process.stdout, 'write').mockImplementation(keep);
  const err = jest.spyOn(process.stderr, 'write').mockImplementation(keep);
  try {
    const app = await NestFactory.create(OneModule, options);
    await app.init();
    more?.();
    await app.close();
  } finally {
    out.mockRestore();
    err.mockRestore();
  }
  return written;
}

describe('AppLogger', () => {
  it('leaves out the lists of modules, controllers and routes that Nest writes', async () => {
    const lists = /Mapped \{\/one, GET\}|OneController|dependencies initialized/;
    expect(await startUp({})).toMatch(lists);
    const written = await startUp({ logger: new AppLogger() });
    expect(written).not.toMatch(lists);
    expect(written).toContain('Nest application successfully started');
  });

  it('writes everything else, with its context', async () => {
    const written = await startUp({ logger: new AppLogger() }, () => {
      new Logger('Billing').log('ready');
      new Logger('Billing').error('no price');
      new Logger('RouterExplorer').warn('two routes answer the same path');
      Logger.log('no context');
    });
    expect(written).toMatch(/Billing.*ready/);
    expect(written).toMatch(/Billing.*no price/);
    expect(written).toContain('two routes answer the same path');
    expect(written).toContain('no context');
  });
});
