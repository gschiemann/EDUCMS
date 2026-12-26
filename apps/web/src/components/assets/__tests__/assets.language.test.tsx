/** The media library's own dialogs in the operator's language. */
import * as React from 'react';
import { render, screen } from '@testing-library/react';
import { __setTestLocale } from '../../../../test-mocks/next-intl';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';
import { AssetInUseBlock, AssetUsageSection } from '../AssetUsageSection';
import { FolderPicker } from '../FolderPicker';

afterEach(() => __setTestLocale('en'));

const usage = {
  playlists: [{ id: 'p', name: '大堂', itemCount: 1, scheduled: true, activeNow: true, screensReached: 1 }],
  totals: { playlists: 1, screensReached: 1, locations: 1 },
  protectedEmergency: false,
};
const allText = () => [
  document.body.textContent ?? '',
  ...Array.from(document.body.querySelectorAll('[title],[aria-label],[placeholder]')).flatMap((e) =>
    ['title', 'aria-label', 'placeholder'].map((a) => e.getAttribute(a) ?? '')),
].join(' ');

it('in Chinese no English is left on the usage panel, the in-use dialog or the folder picker', () => {
  __setTestLocale('zh', zh);
  render(<AssetUsageSection usage={usage} isLoading={false} isError={false} />);
  render(<AssetInUseBlock assetName="照片" usage={usage} onReviewUsage={() => undefined} onDelete={() => undefined} onCancel={() => undefined} />);
  render(<FolderPicker folders={[{ id: 'f', name: '活动', parentId: null }]} title="移动" onConfirm={() => undefined} onClose={() => undefined} onCreateFolder={async () => null} />);
  expect(screen.getAllByText('大堂').length).toBeGreaterThan(0);
  expect(allText().match(/[A-Za-z]{2,}/g)).toBeNull();
});

it('in Spanish the folder picker asks in Spanish', () => {
  __setTestLocale('es', es);
  render(<FolderPicker folders={[]} title="Mover" onConfirm={() => undefined} onClose={() => undefined} />);
  expect(document.body.textContent).not.toMatch(/\b(folder|Cancel|Choose|Home)\b/);
});

it.each([['en', undefined, 'No folders yet. Use “New folder” to create one.'], ['es', es, 'Aún no hay carpetas. Usa “Nueva carpeta” para crear una.'], ['zh', zh, '还没有文件夹。请使用“新建文件夹”创建一个。']])(
  'the empty folder picker points at the button beside it, not at a sidebar (%s)', (locale, messages, sentence) => {
    __setTestLocale(locale, messages);
    render(<FolderPicker folders={[]} title="x" onConfirm={() => undefined} onClose={() => undefined} onCreateFolder={async () => null} />);
    expect(screen.getByText(sentence)).toBeInTheDocument();
  },
);
