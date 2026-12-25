/**
 * The one way out for a page that is being rendered.
 *
 * Request interception sees what the page itself loads. A web socket, a shared
 * worker or a prefetch opens a connection of its own, so the browser is given
 * this proxy as its only route: SOCKS 5 on loopback, inside the disposable
 * render process, connecting to public addresses only. The check is the one
 * `safeFetch` makes, on the very address the socket is handed, so a name cannot
 * mean one address when it is checked and another when it is used.
 */
import { on, once } from 'node:events';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { pipeline } from 'node:stream';
import { bareHost, ssrfSafeLookup, SsrfError, validatePublicUrl } from '../branding/safe-fetch';

export interface RenderEgress {
  port: number;
  /** The Chromium flags that leave the browser no other route. */
  args: string[];
  close(): void;
}

/** One connection: read where it wants to go (RFC 1928), check that, join the two sockets. */
async function forward(client: Socket, lookup: typeof ssrfSafeLookup): Promise<void> {
  // One listener for the whole opening: a new one is told again about bytes that are already there.
  const arrivals = on(client, 'readable', { close: ['close'] });
  /** Exactly `size` bytes, however they arrive, or an error when the browser stops before that. */
  const take = async (size: number): Promise<Buffer> => {
    for (;;) {
      const bytes = client.read(size) as Buffer | null;
      if (bytes?.length === size) return bytes;
      if (bytes || (await arrivals.next()).done) throw new SsrfError('closed early');
    }
  };

  const [version, methods] = await take(2);
  if (version !== 5 || !methods) throw new SsrfError('not a SOCKS 5 greeting');
  await take(methods);
  client.write(Buffer.of(5, 0)); // no sign-in

  // Chromium asks to connect (1) and always by name (3), an address included.
  const [, command, , kind, length] = await take(5);
  if (command !== 1 || kind !== 3 || !length) throw new SsrfError('not a connection by name');
  const name = (await take(length)).toString('latin1');
  const port = (await take(2)).readUInt16BE();
  const url = validatePublicUrl(`http://${name.includes(':') ? `[${name}]` : name}:${port}/`);
  await arrivals.return?.(); // the rest is for the other side

  const far = connect({ host: bareHost(url.hostname), port, lookup });
  await once(far, 'connect');
  client.write(Buffer.of(5, 0, 0, 1, 0, 0, 0, 0, 0, 0)); // connected
  pipeline(client, far, client, () => {
    /* either side may hang up; `pipeline` has closed both */
  });
}

/** Open the proxy. Whatever it does not connect, it hangs up on: the browser reports a failed connection. */
export async function openRenderEgress(lookup = ssrfSafeLookup): Promise<RenderEgress> {
  const server = createServer((client) => {
    client.on('error', () => client.destroy());
    forward(client, lookup).catch(() => client.destroy());
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return {
    port,
    args: [
      `--proxy-server=socks5://127.0.0.1:${port}`,
      // Chromium leaves loopback out of a proxy by itself; this takes that exception away.
      '--proxy-bypass-list=<-loopback>',
      // WebRTC speaks UDP, which no proxy here carries.
      '--webrtc-ip-handling-policy=disable_non_proxied_udp',
    ],
    close: () => server.close(),
  };
}
