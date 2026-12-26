/**
 * What the Screens page builds in `screenOps.ts` reads in the operator's
 * language (2026-12-25): each reported state and device fact carries a
 * catalogue reference that says exactly the English beside it, and leaves no
 * English word in Chinese. Also renders the "Add screens" dialog in Spanish
 * and Chinese. Every fixture is made up.
 */
import * as React from 'react';
import { cleanup, fireEvent, render, screen as rtl } from '@testing-library/react';
import { __setTestLocale, createTestTranslator } from '../../../../../test-mocks/next-intl';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';
import {
  contentStatusLine, contentStatusMessage, deriveDeviceFacts, deriveReportedContent, deriveVideoPlayback,
  type ExpectedContent, type OpsPart, type OpsScreen, type ReportedContent,
} from '../screenOps';
import type { OpsMessage } from '../../contentDownload';
import { AddScreensToGroupDialog } from '../AddScreensToGroupDialog';

jest.mock('@/hooks/use-api', () => ({ useUpdateScreen: () => ({ mutateAsync: jest.fn(), isPending: false }) }));

afterEach(() => { cleanup(); __setTestLocale('en'); });

const NOW = Date.parse('2026-12-20T15:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const screenOf = (over: Partial<OpsScreen> = {}): OpsScreen => ({
  id: 's1', name: 'X', status: 'ONLINE', lastPingAt: ago(8_000), lastRenderedAt: ago(5 * 60_000), lastRenderedHash: '', ...over,
} as OpsScreen);
const expectedOf = (over: Partial<ExpectedContent> = {}) => ({ name: null, ...over }) as ExpectedContent;

const STATES: [string, OpsScreen, ExpectedContent | null][] = [
  ['offline', screenOf({ status: 'OFFLINE', lastPingAt: ago(3 * 3_600_000) }), null],
  ['offline, never heard', screenOf({ status: 'OFFLINE', lastPingAt: null }), null],
  ['alert unconfirmed', screenOf({ lastRenderedHash: 'unconfirmed|em:1' }), null],
  ['alert', screenOf({ lastRenderedHash: 'em:1' }), null],
  ['stalled', screenOf({ lastRenderedHash: 'stall|pl:1' }), null],
  ['paused', screenOf({ lastRenderedHash: 'paused|pl:1' }), null],
  ['waiting, scheduled', screenOf({ lastRenderedHash: 'idle:idle' }), expectedOf({ name: '7' })],
  ['waiting, window closed', screenOf({ lastRenderedHash: 'idle:idle' }), expectedOf({ name: '7', windowClosed: true })],
  ['waiting, nothing scheduled', screenOf({ lastRenderedHash: 'idle:idle' }), expectedOf()],
  ['the scheduled board', screenOf({ lastRenderedHash: 'tpl:9:1' }), expectedOf({ name: '7', templateId: '9' })],
  ['another board', screenOf({ lastRenderedHash: 'tpl:9:1' }), expectedOf({ name: '7', templateId: '8' })],
  ['an unscheduled board', screenOf({ lastRenderedHash: 'tpl:9:1' }), expectedOf()],
  ['a playlist', screenOf({ lastRenderedHash: 'pl:9' }), expectedOf({ name: '7' })],
  ['an unscheduled playlist', screenOf({ lastRenderedHash: 'pl:9' }), expectedOf()],
  ['an unknown proof', screenOf({ lastRenderedHash: 'content:9' }), expectedOf()],
  ['no proof', screenOf({ lastRenderedAt: null, lastRenderedHash: null }), expectedOf()],
];

const say = (m: OpsMessage | undefined) => (m ? createTestTranslator()(m.key, m.values) : '');
const lineOf = (r: ReportedContent) => say(contentStatusMessage(r));
const detailOf = (r: ReportedContent) => [say(r.messages?.detail), say(r.messages?.confirmed)].filter(Boolean).join(' ');

describe('what a screen reports, in the reader’s language', () => {
  it.each(STATES)('%s', (_name, screen, expected) => {
    const r = deriveReportedContent(screen, null, NOW, null, expected);
    expect(lineOf(r)).toBe(contentStatusLine(r));
    expect(detailOf(r)).toBe(r.detail ?? '');
    __setTestLocale('zh', zh as Record<string, unknown>);
    expect(`${lineOf(r)} ${detailOf(r)}`).not.toMatch(/[A-Za-z]{2,}/);
    __setTestLocale('es', es as Record<string, unknown>);
    expect(lineOf(r)).not.toBe(contentStatusLine(r));
  });
});

const joined = (list: OpsPart[]) => list
  .map((p) => (typeof p === 'string' ? p : 'dateMs' in p ? new Date(p.dateMs).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : say(p)))
  .join(' · ');

describe('the device card and the video sample', () => {
  const screen = screenOf({
    resolution: '1080x1920', orientation: 'portrait', ipAddress: '10.0.0.4', pushChannel: 'stale',
    pairedAt: '2026-11-02T10:00:00.000Z', lastCrashAt: ago(2 * 3_600_000),
    lastCacheReport: { playlist: { count: 1, bytes: 2_000_000 }, emergency: { count: 3, bytes: 4_000 } }, lastCacheReportAt: ago(5_000),
  } as Partial<OpsScreen>);

  it('every fact says in the catalogue what it says in English', () => {
    const facts = deriveDeviceFacts(screen, { state: 'missed', line: null }, NOW);
    expect(facts.map((f) => f.key)).toEqual(['panel', 'player', 'network', 'contact', 'paired', 'cache', 'crash']);
    for (const f of facts) expect(f.valueParts ? joined(f.valueParts) : say(f.valueMsg)).toBe(f.value);
    __setTestLocale('zh', zh as Record<string, unknown>);
    const words = facts.filter((f) => f.key !== 'paired').map((f) => (f.valueParts ? joined(f.valueParts) : say(f.valueMsg))).join(' ');
    expect(words.replace(/\b[KM]B\b/g, '')).not.toMatch(/[A-Za-z]{2,}/);
  });

  it('the video line too, pauses included', () => {
    const video = deriveVideoPlayback(screenOf({
      lastVideoReport: { url: 'https://x.test/7.mp4', totalFrames: 1830, droppedFrames: 12, stalls: 4, stalledMs: 9_000, width: 1920, height: 1080, at: ago(120_000) },
    } as Partial<OpsScreen>), NOW)!;
    expect(joined(video.detailParts!)).toBe(video.detail);
    __setTestLocale('zh', zh as Record<string, unknown>);
    expect(joined(video.detailParts!)).not.toMatch(/[A-Za-z]{2,}/);
  });
});

describe('the "Add screens" dialog', () => {
  const open = () => render(
    <AddScreensToGroupDialog group={{ id: 'g1', name: '7' }} onClose={jest.fn()} onAdded={jest.fn()}
      screens={[{ id: 'a', name: '1', status: 'ONLINE', screenGroupId: null }, { id: 'b', name: '2', status: 'OFFLINE', screenGroupId: null }] as OpsScreen[]} />,
  );
  it('has no English in Chinese', () => {
    __setTestLocale('zh', zh as Record<string, unknown>);
    const { container } = open();
    const attrs = [...container.querySelectorAll('[aria-label],[placeholder],[title]')]
      .map((e) => `${e.getAttribute('aria-label')} ${e.getAttribute('placeholder')} ${e.getAttribute('title')}`.replace(/null/g, '')).join(' ');
    expect(`${container.textContent} ${attrs}`).not.toMatch(/[A-Za-z]{2,}/);
  });
  it('counts the picked screens in Spanish', () => {
    __setTestLocale('es', es as Record<string, unknown>);
    open();
    fireEvent.click(rtl.getByLabelText('Agregar 1'));
    expect(rtl.getByRole('button', { name: 'Agregar 1 pantalla' })).toBeEnabled();
    fireEvent.click(rtl.getByLabelText('Agregar 2'));
    expect(rtl.getByRole('button', { name: 'Agregar 2 pantallas' })).toBeEnabled();
  });
});
