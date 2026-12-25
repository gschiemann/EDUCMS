/**
 * StarterBoardCard — the "this is what your screens will show" simulated TV.
 *
 * These are RENDER tests, not a static trace: the real component mounts against
 * the real `useStarterBoard` resolver, so the gate logic and the resolver are
 * exercised together. What they lock down:
 *
 *   1. It RETIRES three ways, because "zero screens" alone kept the beginner
 *      hero on screen forever for an operator who had no hardware yet but had
 *      already built his own boards: a paired screen, content of his own
 *      (a second playlist, or slides added to the seeded one), or the dismiss X
 *      — which persists per tenant and is the backstop for everything the
 *      content signal cannot see.
 *   2. It never FLASHES. While `useScreens` is still in flight, "zero screens"
 *      is not yet a fact, so nothing renders (a tenant with a live wall of
 *      displays must never see a "you have no screens" card, even for a frame).
 *   3. It renders the REAL board — a live ScaledTemplateThumbnail at the
 *      template's own resolution — plus the two moves that follow it.
 *   4. A read-only viewer, who can neither edit a template nor pair a screen,
 *      gets nothing instead of two buttons that would 403.
 *   5. It costs NOTHING for tenants it doesn't apply to: the template fetch is
 *      never issued when the fleet is non-empty or no starter board exists.
 */
import { render, screen, fireEvent } from '@testing-library/react';

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, ...props }: any) => <a {...props}>{children}</a>,
}));

// The real thumbnail lazy-loads the entire widget catalog through next/dynamic.
// Stand in for it — this suite is about the GATE + the wiring, and the live
// render itself is covered by the templates gallery suites.
jest.mock('@/components/templates/ScaledTemplateThumbnail', () => ({
  ScaledTemplateThumbnail: (props: any) => (
    <div
      data-testid="board-render"
      data-width={props.screenWidth}
      data-height={props.screenHeight}
      data-freeze={String(props.freeze)}
      data-zones={props.zones.length}
    />
  ),
}));

const useScreens = jest.fn();
const usePlaylists = jest.fn();
const useTemplate = jest.fn();
jest.mock('@/hooks/use-api', () => ({
  useScreens: (...a: any[]) => useScreens(...a),
  usePlaylists: (...a: any[]) => usePlaylists(...a),
  useTemplate: (...a: any[]) => useTemplate(...a),
}));

let role = 'DISTRICT_ADMIN';
jest.mock('@/store/ui-store', () => ({
  useUIStore: (selector: any) => selector({ user: { role } }),
}));

import { StarterBoardCard } from '../StarterBoardCard';
import { __setTestLocale } from '../../../../test-mocks/next-intl';
import esMessages from '@/i18n/messages/es.json';

const TEMPLATE = {
  id: 'tpl-1',
  name: 'Welcome — Rosewood Elementary',
  screenWidth: 3840,
  screenHeight: 2160,
  bgColor: '#BFE8FF',
  bgGradient: null,
  bgImage: null,
  zones: [{ id: 'z1', widgetType: 'ANIMATED_WELCOME', x: 0, y: 0, width: 100, height: 100 }],
};

const STARTER_PLAYLIST = {
  id: 'pl-1',
  name: 'My first playlist',
  createdAt: '2026-08-24T00:00:00.000Z',
  template: { id: 'tpl-1', name: TEMPLATE.name, screenWidth: 3840, screenHeight: 2160 },
};

/** Wire the three data hooks for one scenario. */
function setup(opts: {
  screens?: any[];
  screensSettled?: boolean;
  playlists?: any[];
  template?: any;
}) {
  const { screens = [], screensSettled = true, playlists = [STARTER_PLAYLIST], template = TEMPLATE } = opts;
  useScreens.mockReturnValue({ data: screens, isSuccess: screensSettled });
  usePlaylists.mockReturnValue({ data: playlists });
  // Mirror useTemplate's real `enabled: !!id` behavior so the "never fetched"
  // assertions mean what they say.
  useTemplate.mockImplementation((id: string) => ({ data: id ? template : undefined }));
}

beforeEach(() => {
  jest.clearAllMocks();
  role = 'DISTRICT_ADMIN';
  // The dismiss flag is per-tenant localStorage — a leaked key would silently
  // retire the card in every later test.
  localStorage.clear();
});

describe('<StarterBoardCard />', () => {
  it('shows the simulated screen when the fleet is empty and a starter board exists', () => {
    setup({});
    render(<StarterBoardCard schoolId="rosewood" />);

    expect(screen.getByText('This is what your screens will show')).toBeInTheDocument();
    expect(screen.getByText('Your first board is ready')).toBeInTheDocument();
    // The REAL board, at its own resolution, live (not the static poster).
    const board = screen.getByTestId('board-render');
    expect(board).toHaveAttribute('data-width', '3840');
    expect(board).toHaveAttribute('data-height', '2160');
    expect(board).toHaveAttribute('data-freeze', 'false');
    expect(board).toHaveAttribute('data-zones', '1');
  });

  it('offers both next moves — customize the board, or pair a screen', () => {
    setup({});
    render(<StarterBoardCard schoolId="rosewood" />);

    expect(screen.getByRole('link', { name: /customize this board/i })).toHaveAttribute(
      'href',
      '/rosewood/templates/builder/tpl-1',
    );
    expect(screen.getByRole('link', { name: /pair a screen/i })).toHaveAttribute(
      'href',
      '/rosewood/screens',
    );
  });

  it('names the board + playlist so the operator can find them again', () => {
    setup({});
    render(<StarterBoardCard schoolId="rosewood" />);
    // One catalogue sentence carries both names (the test stand-in for
    // next-intl renders rich text flat, so match inside it).
    expect(screen.getByText(/We built Welcome — Rosewood Elementary for you/)).toBeInTheDocument();
    expect(screen.getByText(/put it in My first playlist\./)).toBeInTheDocument();
  });

  it('RETIRES the moment a real screen is paired — and never fetches the template', () => {
    setup({ screens: [{ id: 'scr-1', status: 'ONLINE' }] });
    const { container } = render(<StarterBoardCard schoolId="rosewood" />);

    expect(container).toBeEmptyDOMElement();
    expect(useTemplate).toHaveBeenCalledWith('');
  });

  it('renders nothing while the screens query is still in flight (no flash)', () => {
    setup({ screens: undefined, screensSettled: false });
    const { container } = render(<StarterBoardCard schoolId="rosewood" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing for a tenant with no starter board (pre-seed tenants)', () => {
    setup({ playlists: [{ id: 'pl-9', name: 'Assets only', createdAt: '2026-01-01', template: null }] });
    const { container } = render(<StarterBoardCard schoolId="rosewood" />);
    expect(container).toBeEmptyDOMElement();
    expect(useTemplate).toHaveBeenCalledWith('');
  });

  it('renders nothing for a read-only viewer', () => {
    role = 'RESTRICTED_VIEWER';
    setup({});
    const { container } = render(<StarterBoardCard schoolId="rosewood" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('still finds the board when the seeded playlist was renamed', () => {
    // The resolver prefers the name "My first playlist" but falls back to the
    // oldest template-backed playlist, so a rename must not vanish the card.
    setup({
      playlists: [
        { id: 'pl-a', name: 'Our lobby board', createdAt: '2026-08-24T00:00:00Z', items: [], template: { id: 'tpl-1', name: TEMPLATE.name } },
      ],
    });
    render(<StarterBoardCard schoolId="rosewood" />);
    expect(useTemplate).toHaveBeenCalledWith('tpl-1');
    expect(screen.getByText(/put it in Our lobby board\./)).toBeInTheDocument();
  });

  // ─── Graduation: the operator built something of their own ───────────────
  // The bug this closes (2026-08-25): retirement keyed ONLY on hardware, so a
  // tenant with real self-made boards and no screens yet was stuck with the
  // beginner hero forever. Operator: "it never goes away, even if i make the
  // templaet".

  it('RETIRES once the operator has a playlist of their own — no screens needed', () => {
    setup({
      playlists: [
        STARTER_PLAYLIST,
        { id: 'pl-2', name: 'Sunday service loop', createdAt: '2026-08-26T00:00:00Z', items: [], template: { id: 'tpl-9', name: 'Worship' } },
      ],
    });
    const { container } = render(<StarterBoardCard schoolId="rosewood" />);

    expect(container).toBeEmptyDOMElement();
    // ...and it costs nothing: no template is fetched for a graduated tenant.
    expect(useTemplate).toHaveBeenCalledWith('');
  });

  it('RETIRES once the operator has put slides into the playlist we seeded', () => {
    // The seed leaves it EMPTY, so any item in it is the operator's own work.
    setup({ playlists: [{ ...STARTER_PLAYLIST, items: [{ id: 'i1' }] }] });
    const { container } = render(<StarterBoardCard schoolId="rosewood" />);
    expect(container).toBeEmptyDOMElement();
    expect(useTemplate).toHaveBeenCalledWith('');
  });

  it('STILL SHOWS for a genuinely fresh tenant — one empty seeded playlist, no screens', () => {
    setup({ playlists: [STARTER_PLAYLIST] });
    render(<StarterBoardCard schoolId="rosewood" />);
    expect(screen.getByText('This is what your screens will show')).toBeInTheDocument();
  });

  // ─── The safety valve ────────────────────────────────────────────────────

  it('RETIRES when dismissed, and stays gone on the next dashboard load', () => {
    setup({});
    const first = render(<StarterBoardCard schoolId="rosewood" />);
    fireEvent.click(screen.getByRole('button', { name: /hide the starter board card/i }));
    expect(first.container).toBeEmptyDOMElement();

    first.unmount();
    const { container } = render(<StarterBoardCard schoolId="rosewood" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('scopes the dismissal to ONE tenant — a sibling location still gets its card', () => {
    setup({});
    const first = render(<StarterBoardCard schoolId="rosewood" />);
    fireEvent.click(screen.getByRole('button', { name: /hide the starter board card/i }));
    first.unmount();

    render(<StarterBoardCard schoolId="oakridge" />);
    expect(screen.getByText('This is what your screens will show')).toBeInTheDocument();
  });

  it('never renders before localStorage has been read (no flash of a dismissed card)', () => {
    setup({});
    localStorage.setItem('edu_starter_board_dismissed:rosewood', '1');
    const { container } = render(<StarterBoardCard schoolId="rosewood" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('still hides for the session when localStorage throws (private mode)', () => {
    setup({});
    const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    try {
      const { container } = render(<StarterBoardCard schoolId="rosewood" />);
      fireEvent.click(screen.getByRole('button', { name: /hide the starter board card/i }));
      expect(container).toBeEmptyDOMElement();
    } finally {
      setItem.mockRestore();
    }
  });
});

// 2026-12-05 — the first-run card is the centrepiece of a new tenant's first
// screen; under es it must not be English.
describe('<StarterBoardCard /> under the es catalogue', () => {
  beforeAll(() => __setTestLocale('es', esMessages as Record<string, unknown>));
  afterAll(() => __setTestLocale('en'));

  it('renders no English copy (customer names stay as they are)', () => {
    setup({});
    render(<StarterBoardCard schoolId="rosewood" />);
    const text = document.body.textContent ?? '';
    for (const english of ['Your first board is ready', 'This is what your screens will show', 'We built', 'Customize this board', 'Pair a screen', 'Nothing is published yet']) {
      expect(text).not.toContain(english);
    }
    expect(text).toContain('Tu primer tablero está listo');
    expect(text).toContain('Welcome — Rosewood Elementary');
    expect(screen.getByRole('button', { name: 'Ocultar la tarjeta del tablero inicial' })).toBeInTheDocument();
  });
});
