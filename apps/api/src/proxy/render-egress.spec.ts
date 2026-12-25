/**
 * The proxy a render's browser is given as its only route: it joins the browser
 * to a public address and hangs up on everything else.
 *
 * Real sockets, all on loopback. The one arrangement: whatever address and port
 * the proxy ends up connecting to, the connection arrives at `site`. So a
 * connection that should not have been made is one that `site` has seen.
 */
jest.mock('node:dns', () => ({ ...jest.requireActual('node:dns'), lookup: jest.fn() }));
jest.mock('node:net', () => ({ ...jest.requireActual('node:net'), connect: jest.fn() }));

import * as dns from 'node:dns';
import { once } from 'node:events';
import * as net from 'node:net';
import { openRenderEgress, type RenderEgress } from './render-egress';

const actual = jest.requireActual<typeof net>('node:net');
type Lookup = (name: string, options: { all?: boolean }, callback: (error: Error | null, address: unknown) => void) => void;

/** What Chromium sends: a greeting that offers no sign-in, then "connect to this name and port". */
const GREETING = Buffer.of(5, 1, 0);
const to = (name: string, port = 443, command = 1) =>
  Buffer.concat([Buffer.of(5, command, 0, 3, name.length), Buffer.from(name), Buffer.of(port >> 8, port & 255)]);
const SIGNED_IN = '0500';
const JOINED = '05000001000000000000';

describe('the route out of a render', () => {
  let site: net.Server;
  let received: string[];
  let egress: RenderEgress;

  beforeEach(async () => {
    received = [];
    site = actual.createServer((socket) => {
      const visit = received.push('') - 1;
      socket.on('error', () => undefined);
      socket.on('data', (bytes) => {
        received[visit] += bytes.toString();
        socket.end('hello');
      });
    });
    site.listen(0, '127.0.0.1');
    await once(site, 'listening');
    const { port } = site.address() as net.AddressInfo;
    (net.connect as unknown as jest.Mock).mockImplementation((asked: { host: string; lookup: Lookup }) =>
      actual.connect({
        host: actual.isIP(asked.host) ? '127.0.0.1' : asked.host,
        port,
        // The proxy's own lookup decides; only then does the way lead to `site`.
        lookup: (name, options, callback) =>
          asked.lookup(name, options, (error) => callback(error, [{ address: '127.0.0.1', family: 4 }])),
      }),
    );
    egress = await openRenderEgress();
  });

  afterEach(() => {
    egress.close();
    site.close();
  });

  const resolvesTo = (...addresses: string[]) =>
    (dns.lookup as unknown as jest.Mock).mockImplementation(((_name, _options, callback) =>
      callback(null, addresses.map((address) => ({ address, family: actual.isIP(address) })))) as Lookup);

  /** Everything the proxy answers, as hex, once it or we have hung up. */
  async function ask(...parts: Buffer[]): Promise<string> {
    const socket = actual.connect(egress.port, '127.0.0.1');
    let answer = '';
    socket.on('data', (bytes) => (answer += bytes.toString('hex')));
    socket.on('error', () => undefined);
    for (const part of parts) {
      socket.write(part);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    if (!socket.closed) await once(socket, 'close');
    return answer;
  }

  it('is the only one the browser is given, loopback and UDP included', () => {
    expect(egress.args).toEqual([
      `--proxy-server=socks5://127.0.0.1:${egress.port}`,
      '--proxy-bypass-list=<-loopback>',
      '--webrtc-ip-handling-policy=disable_non_proxied_udp',
    ]);
  });

  it('joins the browser to a public address and passes bytes both ways', async () => {
    resolvesTo('93.184.216.34', '2606:2800:220:1::1');
    const answer = await ask(GREETING, to('site.example'), Buffer.from('hi'));
    expect(answer).toBe(SIGNED_IN + JOINED + Buffer.from('hello').toString('hex'));
    expect(received).toEqual(['hi']);
    expect(net.connect).toHaveBeenCalledWith(expect.objectContaining({ host: 'site.example', port: 443 }));
  });

  it('reads a request that arrives in pieces, or all at once', async () => {
    resolvesTo('93.184.216.34');
    const whole = Buffer.concat([GREETING, to('site.example', 80)]);
    expect(await ask(...[...whole].map((byte) => Buffer.of(byte)), Buffer.from('hi'))).toContain(JOINED);
    expect(await ask(Buffer.concat([whole, Buffer.from('hi')]))).toContain(JOINED);
    expect(received).toEqual(['hi', 'hi']);
  });

  it.each([
    ['a private address', ['10.0.0.5']],
    ['loopback', ['127.0.0.1']],
    ['a private IPv6 address', ['fd00::1']],
    ['a public and a private address', ['93.184.216.34', '169.254.169.254']],
  ])('hangs up on a name that means %s when the socket connects', async (_label, addresses) => {
    resolvesTo(...addresses);
    expect(await ask(GREETING, to('inner.example'))).toBe(SIGNED_IN);
    expect(received).toEqual([]);
  });

  it.each([
    ['a private address', to('10.0.0.5')],
    ['loopback', to('127.0.0.1')],
    ['IPv6 loopback', to('::1')],
    ['a port that is not the web', to('93.184.216.34', 6379)],
    ['something other than a connection', to('93.184.216.34', 443, 3)],
  ])('hangs up on %s', async (_label, request) => {
    expect(await ask(GREETING, request)).toBe(SIGNED_IN);
    expect(received).toEqual([]);
  });

  it('hangs up on anything that does not speak its language', async () => {
    expect(await ask(Buffer.from('GET http://site.example/ HTTP/1.1\r\n\r\n'))).toBe('');
    expect(received).toEqual([]);
  });
});
