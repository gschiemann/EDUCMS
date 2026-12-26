/**
 * The one save rule (redesign R3, 2026-12-04), through the real shell:
 *
 *   - a form inside a page joins the page's ONE Save / Discard bar;
 *   - the bar is drawn only while something is unsaved — a page with nothing
 *     to edit shows no "No changes" button;
 *   - the leave-page prompt and the unsaved-work registry see that form;
 *   - a save that FAILS keeps the bar, says so, keeps what was typed, and a
 *     "Save" from the leave-page prompt does not leave.
 *
 * And the shell's own promises (R2): the title once, no breadcrumb, no tab
 * strip, and one rail that lists every area with its pages — the same rows
 * on the Overview and on every page (one navigation, 2026-12-11).
 */
import * as React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const ROUTER = { push: jest.fn(), replace: jest.fn() };
let PATH = '/t1/settings/ai';
jest.mock('next/navigation', () => ({
  useRouter: () => ROUTER,
  usePathname: () => PATH,
  useParams: () => ({ schoolId: 't1' }),
}));
jest.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
jest.mock('@/hooks/use-tenant-copy', () => ({ useTenantCopy: () => ({ vertical: 'K12' }) }));
jest.mock('@/store/ui-store', () => ({
  useUIStore: (sel: (s: { user: { role: string } }) => unknown) => sel({ user: { role: 'DISTRICT_ADMIN' } }),
}));
// The palette is its own surface with its own tests.
jest.mock('../SettingsCommandPalette', () => ({ SettingsCommandPalette: () => null }));

import { SettingsShellProvider, useSettingsSave } from '../SettingsShellContext';
import { SettingsShell } from '../SettingsShell';
import { SettingsPageFrame } from '../SettingsPageFrame';
import { EditorHead } from '../primitives';
import { hasUnsavedWork } from '@/lib/unsaved-work';

/** A card-level text form: no Save button of its own inside the shell. */
function VoiceForm({ save }: { save: (value: string) => Promise<void> }) {
  const [stored, setStored] = React.useState('');
  const [value, setValue] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const { managed } = useSettingsSave('voice', {
    dirty: value !== stored,
    onSave: async () => {
      setError(null);
      try {
        await save(value);
        setStored(value);
      } catch (e) {
        setError('Could not save. Try again.');
        throw e;
      }
    },
    onDiscard: () => { setValue(stored); setError(null); },
  });
  return (
    <div>
      <label>
        Voice
        <textarea value={value} onChange={(e) => setValue(e.target.value)} />
      </label>
      {error && <p role="alert" data-testid="field-error">{error}</p>}
      {!managed && <button type="button">Save voice</button>}
    </div>
  );
}

function renderPage(body: React.ReactNode, frame: { save?: React.ComponentProps<typeof SettingsPageFrame>['save'] } = {}) {
  return render(
    <SettingsShellProvider>
      <SettingsShell>
        <SettingsPageFrame section="integrations" title="AI" save={frame.save}>
          <EditorHead title="AI provider" description="Bring your own key." />
          {body}
        </SettingsPageFrame>
      </SettingsShell>
    </SettingsShellProvider>,
  );
}

/** One area's pages in the rail. */
const pagesOf = (area: string) =>
  screen.getAllByTestId('settings-rail-pages').find((ul) => ul.getAttribute('data-area') === area) as HTMLElement;

const type = (text: string) => fireEvent.change(screen.getByLabelText('Voice'), { target: { value: text } });

beforeEach(() => {
  ROUTER.push.mockClear();
  PATH = '/t1/settings/ai';
});

describe('the shell (R2)', () => {
  it('shows the page title once, as the only h1, and no second head from the page', () => {
    renderPage(<p>body</p>);
    const h1 = screen.getAllByRole('heading', { level: 1 });
    expect(h1).toHaveLength(1);
    expect(h1[0]).toHaveTextContent('AI');
    // The page's EditorHead keeps its sentence and drops its own title.
    expect(screen.queryByRole('heading', { name: 'AI provider' })).toBeNull();
    expect(screen.getByTestId('settings-page-lead')).toHaveTextContent('Bring your own key.');
  });

  it('has one navigation layer: the rail, with every area\'s pages listed in it', () => {
    renderPage(<p>body</p>);
    expect(screen.getAllByRole('navigation')).toHaveLength(1);
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
    expect(screen.queryByTestId('settings-tabs')).toBeNull();
    const rail = screen.getByTestId('settings-rail');
    const pages = pagesOf('connections');
    expect(within(pages).getAllByRole('link').map((a) => a.textContent)).toEqual(['All', 'Staff sync (Clever)', 'AI', 'Point of sale', 'Live video']);
    expect(within(pages).getByRole('link', { name: 'AI' })).toHaveAttribute('aria-current', 'page');
    // Every area with more than one page lists them, open or not — so the
    // rail does not change shape when another page is opened. (Until
    // 2026-12-11 only the open area was expanded.)
    expect(within(rail).getAllByTestId('settings-rail-pages').map((ul) => ul.getAttribute('data-area'))).toEqual(['organization', 'team', 'connections', 'advanced']);
    // One row is current, and it is the open page.
    expect(within(rail).getAllByRole('link', { current: 'page' }).map((a) => a.textContent)).toEqual(['AI']);
  });

  it('draws the Overview in the same shell: the same rail rows, Overview current, the title once', () => {
    const rows = () => within(screen.getByTestId('settings-rail')).getAllByRole('link').map((a) => `${a.textContent}|${a.getAttribute('href')}`);
    const onPage = renderPage(<p>body</p>);
    const pageRows = rows();
    expect(pageRows[0]).toBe('Overview|/t1/settings');
    onPage.unmount();

    PATH = '/t1/settings';
    render(
      <SettingsShellProvider>
        <SettingsShell><p>overview body</p></SettingsShell>
      </SettingsShellProvider>,
    );
    expect(screen.getByTestId('settings-shell')).toBeInTheDocument();
    expect(rows()).toEqual(pageRows);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Overview');
    expect(within(screen.getByTestId('settings-rail')).getAllByRole('link', { current: 'page' }).map((a) => a.textContent)).toEqual(['Overview']);
    expect(within(screen.getByTestId('settings-rail')).getByTestId('settings-search-button')).toBeInTheDocument();
    expect(screen.getByText('overview body')).toBeInTheDocument();
    // The Overview has its own Activity link; the page-end one is for pages.
    expect(screen.queryByTestId('settings-activity-link')).toBeNull();
  });

  it('names a single-page area and the Connections index after the area', () => {
    PATH = '/t1/settings/emergency';
    const view = renderPage(<p>body</p>);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Emergency');
    view.unmount();
    PATH = '/t1/settings/integrations';
    renderPage(<p>body</p>);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Connections');
  });

  it('keeps an alias address on the same page of the menu', () => {
    PATH = '/t1/settings/sso';
    renderPage(<p>body</p>);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Single sign-on');
    expect(within(pagesOf('team')).getByRole('link', { name: 'Single sign-on' })).toHaveAttribute('aria-current', 'page');
  });

  it('the Support access page links to the whole log: its rows are on more than one shelf', () => {
    PATH = '/t1/settings/support-access';
    renderPage(<p>body</p>);
    const link = screen.getByTestId('settings-activity-link');
    expect(link).toHaveAttribute('href', '/t1/audit');
    expect(link).toHaveTextContent('View all activity');
  });

  it('ends the page with one Activity link, and no Details button', () => {
    renderPage(<p>body</p>);
    const link = screen.getByTestId('settings-activity-link');
    expect(link).toHaveAttribute('href', '/t1/audit?category=integrations');
    expect(link).toHaveTextContent('See Connections activity');
    expect(screen.queryByRole('button', { name: 'Details' })).toBeNull();
  });
});

describe('the one save rule (R3)', () => {
  it('draws no Save, no Discard and no "No changes" on a page with nothing unsaved', () => {
    renderPage(<VoiceForm save={async () => {}} />);
    expect(screen.queryByTestId('settings-save-bar')).toBeNull();
    expect(screen.queryByText('No changes')).toBeNull();
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull();
    expect(hasUnsavedWork()).toBe(false);
  });

  it('a page with nothing to edit never gets a bar', () => {
    renderPage(<p>read-only</p>);
    expect(screen.queryByTestId('settings-save-bar')).toBeNull();
    expect(screen.queryByText('No changes')).toBeNull();
  });

  it('a form inside the page raises the shared bar, and saves and discards through it', async () => {
    const save = jest.fn(async () => {});
    renderPage(<VoiceForm save={save} />);
    type('Warm and plain.');

    const bar = screen.getByTestId('settings-save-bar');
    expect(bar).toHaveAttribute('data-state', 'dirty');
    // The card draws no Save of its own.
    expect(screen.queryByRole('button', { name: 'Save voice' })).toBeNull();
    expect(hasUnsavedWork()).toBe(true);

    fireEvent.click(within(bar).getByRole('button', { name: 'Discard' }));
    expect(screen.getByLabelText('Voice')).toHaveValue('');
    expect(screen.queryByTestId('settings-save-bar')).toBeNull();

    type('Warm and plain.');
    await act(async () => { fireEvent.click(screen.getByTestId('settings-save')); });
    expect(save).toHaveBeenCalledWith('Warm and plain.');
    await waitFor(() => expect(screen.queryByTestId('settings-save-bar')).toBeNull());
    expect(hasUnsavedWork()).toBe(false);
  });

  it('counts the page\'s own changes and the forms inside it as one Save', async () => {
    const pageSave = jest.fn(async () => {});
    const formSave = jest.fn(async () => {});
    const frameSave = { dirty: 2, onSave: pageSave, onDiscard: jest.fn() };
    renderPage(<VoiceForm save={formSave} />, { save: frameSave });
    expect(screen.getByTestId('settings-save')).toHaveTextContent('Save 2 changes');
    type('x');
    // The form only knows "dirty", so the button stops claiming a count.
    expect(screen.getByTestId('settings-save')).toHaveTextContent('Save changes');
    await act(async () => { fireEvent.click(screen.getByTestId('settings-save')); });
    expect(pageSave).toHaveBeenCalledTimes(1);
    expect(formSave).toHaveBeenCalledTimes(1);
  });

  it('leaving with an unsaved form asks first: Stay keeps the text, Discard leaves', () => {
    renderPage(<VoiceForm save={async () => {}} />);
    type('Warm.');
    fireEvent.click(within(screen.getByTestId('settings-rail')).getByRole('link', { name: 'Team' }));
    const prompt = screen.getByRole('alertdialog');
    expect(ROUTER.push).not.toHaveBeenCalled();

    fireEvent.click(within(prompt).getByRole('button', { name: 'Stay here' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByLabelText('Voice')).toHaveValue('Warm.');
    expect(ROUTER.push).not.toHaveBeenCalled();

    fireEvent.click(within(screen.getByTestId('settings-rail')).getByRole('link', { name: 'Team' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Discard and continue' }));
    expect(ROUTER.push).toHaveBeenCalledWith('/t1/settings/people');
  });

  describe('when the save fails', () => {
    it('the bar stays and says so, the text stays, the field shows why, and Try again works', async () => {
      let fail = true;
      const save = jest.fn(async () => { if (fail) throw new Error('500'); });
      renderPage(<VoiceForm save={save} />);
      type('Warm and plain.');
      await act(async () => { fireEvent.click(screen.getByTestId('settings-save')); });

      const bar = screen.getByTestId('settings-save-bar');
      expect(bar).toHaveAttribute('data-state', 'failed');
      const error = within(bar).getByTestId('settings-save-error');
      expect(error).toHaveAttribute('role', 'alert');
      expect(error).toHaveTextContent('Not saved. Check the message on this page, then try again.');
      expect(screen.getByTestId('field-error')).toHaveTextContent('Could not save. Try again.');
      expect(screen.getByLabelText('Voice')).toHaveValue('Warm and plain.');
      expect(hasUnsavedWork()).toBe(true);

      fail = false;
      const retry = screen.getByTestId('settings-save');
      expect(retry).toHaveTextContent('Try again');
      expect(retry).toBeEnabled();
      await act(async () => { fireEvent.click(retry); });
      expect(save).toHaveBeenCalledTimes(2);
      await waitFor(() => expect(screen.queryByTestId('settings-save-bar')).toBeNull());
      expect(screen.queryByTestId('field-error')).toBeNull();
    });

    it('"Save" in the leave-page prompt does not leave', async () => {
      const save = jest.fn(async () => { throw new Error('500'); });
      renderPage(<VoiceForm save={save} />);
      type('Warm.');
      fireEvent.click(within(screen.getByTestId('settings-rail')).getByRole('link', { name: 'Team' }));
      await act(async () => {
        fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Save changes' }));
      });
      expect(save).toHaveBeenCalledTimes(1);
      expect(ROUTER.push).not.toHaveBeenCalled();
      expect(screen.getByTestId('settings-save-bar')).toHaveAttribute('data-state', 'failed');
      expect(screen.getByLabelText('Voice')).toHaveValue('Warm.');
    });

    it('one failing form does not hold back the others, and Discard clears the failure', async () => {
      const pageSave = jest.fn(async () => {});
      const save = jest.fn(async () => { throw new Error('500'); });
      const onDiscard = jest.fn();
      renderPage(<VoiceForm save={save} />, { save: { dirty: 1, onSave: pageSave, onDiscard } });
      type('Warm.');
      await act(async () => { fireEvent.click(screen.getByTestId('settings-save')); });
      expect(pageSave).toHaveBeenCalledTimes(1);
      expect(save).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('settings-save-bar')).toHaveAttribute('data-state', 'failed');

      fireEvent.click(screen.getByTestId('settings-discard'));
      expect(onDiscard).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText('Voice')).toHaveValue('');
      expect(screen.queryByTestId('settings-save-error')).toBeNull();
    });
  });

  it('outside the shell a card keeps its own Save button', () => {
    render(<VoiceForm save={async () => {}} />);
    expect(screen.getByRole('button', { name: 'Save voice' })).toBeInTheDocument();
  });
});
