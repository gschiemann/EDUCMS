/** The drawer around the articles speaks the reader's language (articles keep their own). */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { __setTestLocale } from '../../../../test-mocks/next-intl';
import zh from '@/i18n/messages/zh.json';
import { HelpDrawer } from '../HelpDrawer';

const realFetch = global.fetch;
afterEach(() => {
  __setTestLocale('en');
  global.fetch = realFetch;
});

it('Chinese: buttons, search, sections and topic names are Chinese', async () => {
  __setTestLocale('zh', zh);
  global.fetch = jest.fn(async () => ({
    json: async () => ({ articles: [{ slug: 'pair-a-screen', title: '配对', category: 'Emergency System', excerpt: '', body: '' }] }),
  })) as unknown as typeof fetch;
  render(<HelpDrawer />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '打开帮助' })); });
  const drawer = screen.getByRole('dialog', { name: '帮助中心' });
  expect(await screen.findByText('紧急系统')).toBeInTheDocument();
  expect(drawer.textContent!.match(/[A-Za-z]{3,}/g)?.filter((w) => !['APK', 'Android'].includes(w)) ?? []).toEqual([]);
  expect(screen.getByRole('searchbox')).toHaveAttribute('placeholder', zh.helpDrawer.search);
});
