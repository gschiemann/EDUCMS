/**
 * Clicking a text on the board jumps to its row in the panel and puts the
 * caret in that row's text box, so the next keystrokes edit the text.
 *
 * Each row renders its Hide toggle before the input. Focusing the first
 * focusable control in the row therefore landed on Hide: letters went
 * nowhere and the first Space or Enter pressed it, removing the text from
 * the board. Rows without a text box (photos, video, actions) still focus
 * their first button.
 */
import { render, screen, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ContentFields } from '../PropertiesPanel';

jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual('@/lib/api-client'),
  apiFetch: jest.fn(() => new Promise(() => undefined)),
}));

const BOARD = `<!doctype html><html><body><main id="stage">
  <div data-field="brand.name">HAVEN CHURCH</div>
  <div data-field="brand.story">We gather every Sunday morning at nine and again at eleven, and everyone is welcome to stay for coffee afterwards in the hall.</div>
</main></body></html>`;

beforeAll(() => {
  // jsdom has no layout, so it does not implement scrollIntoView.
  Element.prototype.scrollIntoView = jest.fn();
});

function mount() {
  (global as unknown as { fetch: unknown }).fetch = jest.fn(() =>
    Promise.resolve({ ok: true, text: () => Promise.resolve(BOARD) }));
  const updateZone = jest.fn();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ContentFields
        zone={{ id: 'z', widgetType: 'EXTERNAL_HTML', defaultConfig: { url: '/templates/signage/worship/x.html' } }}
        updateZone={updateZone}
      />
    </QueryClientProvider>,
  );
  return { updateZone };
}

/** The message a board posts when one of its fields is clicked. `source` is
 *  this window, which the panel accepts (the builder replays clicks that way). */
function boardClick(key: string, kind = 'text') {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'educms-field-click', key, kind },
      source: window,
    }));
  });
}

it('a click on a one-line text focuses its input, not the Hide button', async () => {
  mount();
  const input = await screen.findByDisplayValue('HAVEN CHURCH');
  boardClick('brand.name');
  expect(document.activeElement).toBe(input);
  expect(document.activeElement?.tagName).toBe('INPUT');
});

it('a click on a long text focuses its textarea', async () => {
  mount();
  const area = await screen.findByDisplayValue(/We gather every Sunday/);
  boardClick('brand.story');
  expect(document.activeElement).toBe(area);
});

it('the focused control is never the row’s hide toggle', async () => {
  mount();
  await screen.findByDisplayValue('HAVEN CHURCH');
  boardClick('brand.name');
  expect(document.activeElement?.getAttribute('aria-pressed')).toBeNull();
  expect(document.activeElement?.getAttribute('aria-label') ?? '').not.toMatch(/hide|restore/i);
});
