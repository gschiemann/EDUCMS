/**
 * The splash tells the truth about the network (2026-10-26, on site): the chip
 * was a hard-coded "Online" and "Connecting to your CMS…" spun for ever with
 * the Wi-Fi removed.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { KioskSplash, type SplashNetwork } from '../KioskSplash';
import { __setTestLocale } from '../../../../test-mocks/next-intl';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';

const net = (over: Partial<SplashNetwork>): SplashNetwork => ({ status: 'online', card: true, parkFocus: true, ...over });
const chip = () => document.querySelector('[data-edu-network-chip]');
const card = () => document.querySelector('[data-edu-network-card]');

describe('KioskSplash — network chip', () => {
  it('server render / first pass: "Checking…", never a claim it cannot make', () => {
    render(<KioskSplash mode="registering" />);
    expect(chip()).toHaveAttribute('data-edu-network-chip', 'checking');
    expect(chip()).toHaveTextContent('Checking…');
    expect(screen.getByText(/Connecting to VenueOS/)).toBeInTheDocument();
  });

  it.each([
    ['online', 'Online'],
    ['unreachable', 'No internet'],
    ['offline', 'Offline'],
  ] as const)('%s → "%s"', (status, label) => {
    render(<KioskSplash mode="registering" network={net({ status, card: false })} />);
    expect(chip()).toHaveTextContent(label);
  });
});

describe('KioskSplash — the network card', () => {
  it('offline: the card replaces the spinner copy, the button is focused, OK opens the Network screen', () => {
    const open = jest.fn();
    render(<KioskSplash mode="registering" network={net({ status: 'offline', onOpenSettings: open })} />);
    expect(screen.getByRole('heading', { name: 'No network connection' })).toBeInTheDocument();
    expect(screen.getByText(/This screen isn.t connected to/)).toHaveTextContent("This screen isn't connected to Wi-Fi or Ethernet.");
    expect(screen.queryByText(/Connecting to VenueOS/)).toBeNull();
    const button = screen.getByRole('button', { name: 'Open network settings' });
    expect(button).toHaveFocus();
    fireEvent.click(button);
    expect(open).toHaveBeenCalledTimes(1);
    expect(screen.getByText('This screen reconnects by itself as soon as the network is back.')).toBeInTheDocument();
  });

  it('unreachable: says the network is up but VenueOS is not', () => {
    render(<KioskSplash mode="registering" network={net({ status: 'unreachable', onOpenSettings: () => {} })} />);
    expect(screen.getByRole('heading', { name: "Connected, but can't reach VenueOS" })).toBeInTheDocument();
    expect(screen.getByText("Check this network's internet connection.")).toBeInTheDocument();
    expect(card()).toHaveAttribute('data-edu-network-card', 'unreachable');
  });

  it('no Network screen on this APK / in a browser: the instruction instead of a button', () => {
    render(<KioskSplash mode="registering" network={net({ status: 'offline', hint: 'Press Back, choose Exit to launcher, then open Wi-Fi settings.' })} />);
    expect(screen.queryByRole('button', { name: 'Open network settings' })).toBeNull();
    expect(screen.getByText('Press Back, choose Exit to launcher, then open Wi-Fi settings.')).toBeInTheDocument();
  });

  it('never while an alert is up: card=false keeps the plain splash (the chip stays honest)', () => {
    render(<KioskSplash mode="registering" network={net({ status: 'offline', card: false, onOpenSettings: () => {} })} />);
    expect(card()).toBeNull();
    expect(screen.getByText(/Connecting to VenueOS/)).toBeInTheDocument();
    expect(chip()).toHaveTextContent('Offline');
  });

  it('online / checking: no card', () => {
    const { rerender } = render(<KioskSplash mode="registering" network={net({ status: 'online' })} />);
    expect(card()).toBeNull();
    rerender(<KioskSplash mode="registering" network={net({ status: 'checking' })} />);
    expect(card()).toBeNull();
  });

  it('pairing: the card takes the pairing block’s place, and the code returns with the network', () => {
    const { rerender } = render(
      <KioskSplash mode="pairing" pairingCode="ABC123" network={net({ status: 'offline', onOpenSettings: () => {} })} />,
    );
    expect(card()).not.toBeNull();
    expect(document.querySelector('.kiosk-code-row')).toBeNull();
    rerender(<KioskSplash mode="pairing" pairingCode="ABC123" network={net({ status: 'online' })} />);
    expect(card()).toBeNull();
    expect(document.querySelector('.kiosk-code-row')).not.toBeNull();
  });

  it('the Back menu owns the remote while open; focus is parked again when it closes', () => {
    const { rerender } = render(
      <KioskSplash mode="registering" network={net({ status: 'offline', onOpenSettings: () => {}, parkFocus: false })} />,
    );
    const button = screen.getByRole('button', { name: 'Open network settings' });
    expect(button).not.toHaveFocus();
    rerender(<KioskSplash mode="registering" network={net({ status: 'offline', onOpenSettings: () => {}, parkFocus: true })} />);
    expect(button).toHaveFocus();
  });

  it('its CSS outranks the flattened Tailwind preflight (the first cut rendered a 16px title)', () => {
    render(<KioskSplash mode="registering" network={net({ status: 'offline', onOpenSettings: () => {} })} />);
    const css = card()?.querySelector('style')?.textContent ?? '';
    // Boosted above preflight's (2,0,x) by sceneCss…
    expect(css).toContain(':not(#\\#):not(#\\#):not(#\\#) .kiosk-net-title');
    expect(css).toContain(':not(#\\#):not(#\\#):not(#\\#) .kiosk-net-button:focus');
    // …except the narrow-LED rules: <html> has no ancestor, so they stay
    // unboosted and carry !important instead (a boosted copy never matches).
    expect(css).toMatch(/(^|\n)html\[data-led-narrow\] \.kiosk-net-card \{/);
    expect(css).not.toContain(':not(#\\#):not(#\\#):not(#\\#) html');
  });

  it('never takes focus from a control that has it', () => {
    const outside = document.createElement('input');
    document.body.appendChild(outside);
    outside.focus();
    render(<KioskSplash mode="registering" network={net({ status: 'offline', onOpenSettings: () => {} })} />);
    expect(outside).toHaveFocus();
    outside.remove();
  });
});

// The corner strip ("VP 1920×1080 LED … cfg✗") is an LED-canvas set-up aid:
// shown on LED-canvas hardware or with ?debug=1, never on an ordinary screen.
describe('KioskSplash — the canvas dimension strip', () => {
  const strip = () => document.querySelector('[data-edu-canvas-strip]');
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('an ordinary screen shows no engineering text', () => {
    render(<KioskSplash mode="registering" hardwareModel="goodview-ep6n" />);
    expect(strip()).toBeNull();
    // Rendered text only: the splash's <style> blocks name `data-led-cfg` selectors.
    const clone = document.body.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('style, script').forEach((n) => n.remove());
    expect(clone.textContent).not.toMatch(/\bVP \d|cfg[✓✗]/);
  });

  it('an unknown screen shows none either', () => {
    render(<KioskSplash mode="pairing" pairingCode="ABC123" />);
    expect(strip()).toBeNull();
  });

  it('LED-canvas hardware keeps it (it is how the canvas is set up)', () => {
    render(<KioskSplash mode="registering" hardwareModel="novastar-taurus" />);
    expect(strip()).not.toBeNull();
  });

  it('?debug=1 shows it on any screen', () => {
    window.history.replaceState(null, '', '/player?debug=1');
    render(<KioskSplash mode="registering" />);
    expect(strip()).not.toBeNull();
  });
});

describe('KioskSplash — the network card in the screen’s own language', () => {
  afterEach(() => __setTestLocale('en'));

  it.each([
    ['es', es, 'offline', 'Sin conexión de red'],
    ['es', es, 'unreachable', 'Hay conexión, pero no se puede llegar a VenueOS'],
    ['zh', zh, 'offline', '没有网络连接'],
    ['zh', zh, 'unreachable', '已连接网络，但无法访问 VenueOS'],
  ] as const)('%s: no English line is left on the card', (locale, messages, status, title) => {
    __setTestLocale(locale, messages);
    render(<KioskSplash mode="registering" network={net({ status, onOpenSettings: () => {} })} />);
    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: messages.playerSplash.netCardOpen })).toBeInTheDocument();
    const words = Array.from(card()!.querySelectorAll('h2, p, button')).map((el) => el.textContent).join(' ');
    expect(words).not.toMatch(/\b(this|network|connected|open|the)\b/i);
  });
});
