import { ConsoleLogger } from '@nestjs/common';

/** Nest's lists of what it loaded: a line per module, controller and route. */
const START_LISTS: ReadonlySet<unknown> = new Set(['InstanceLoader', 'RoutesResolver', 'RouterExplorer']);

/**
 * The server's log without those lists. They are some 900 lines in the second
 * the server starts, and Railway keeps 500 lines a second and drops the rest,
 * whatever they say: a line that explains a failed start could be among them.
 * What these parts of Nest warn about is written as before.
 */
export class AppLogger extends ConsoleLogger {
  override log(message: unknown, ...rest: unknown[]): void {
    if (START_LISTS.has(rest.at(-1))) return;
    super.log(message, ...(rest as [string?]));
  }
}
