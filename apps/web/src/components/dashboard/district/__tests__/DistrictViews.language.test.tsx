/** The classic organisation views — the scorecards and the location roll-up — read in the operator's language. */
import * as React from 'react';
import { cleanup, fireEvent, render, screen as rtl } from '@testing-library/react';
import { __setTestLocale, createTestTranslator } from '../../../../../test-mocks/next-intl';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';
import type { DistrictPendingApprovals, DistrictReadinessResponse, FleetResponse } from '@/hooks/use-api';
import { DistrictCommandCenter } from '../DistrictCommandCenter';
import { FleetRollup } from '@/components/screens/FleetRollup';

jest.mock('@/hooks/use-tenant-switch', () => ({
  useTenantSwitch: () => ({ switchToTenant: jest.fn(), switchingId: null, error: null, clearError: () => {} }),
}));
jest.mock('next/dynamic', () => () => () => null);

afterEach(() => { cleanup(); __setTestLocale('en'); });

const locations = Array.from({ length: 10 }, (_, i) => ({ id: `${i}`, name: `#${i}`, slug: `${i}` }));
const row = (tenant: string, over: object) => ({
  id: `${tenant}-1`, name: '1', status: 'ONLINE', renderHealth: 'OK', renderStale: false, renderStaleSeconds: 5, geoSource: 'none',
  sourceTenant: { id: tenant, name: `#${tenant}`, slug: tenant }, ...over,
});
const fleet = {
  root: { id: '0', name: '#0', slug: '0' }, locations,
  stats: { total: 3, online: 2, offline: 1, locationCount: 10 },
  screens: [row('1', { status: 'OFFLINE' }), row('2', { renderHealth: 'STALE', renderStale: true, renderStaleSeconds: 900 }), row('3', {})],
} as unknown as FleetResponse;
const readiness = {
  delivery: { key: 'delivery', status: 'ok', label: '', detail: '', fixHint: '' },
  schools: locations.map((l, i) => ({
    tenantId: l.id, name: l.name, slug: l.slug, isSelf: i === 0, verdict: i === 4 ? 'NOT_CONFIGURED' : i === 5 ? 'NEEDS_ATTENTION' : 'READY',
    contentWired: 6, contentTotal: 6, lockdownWired: true, missingTypes: [], screensTotal: 1, screensOnline: 1,
  })),
} as unknown as DistrictReadinessResponse;
const approvals = { total: 1, schools: [{ tenantId: '6', name: '#6', slug: '6', pending: 1, count: 1 }] } as unknown as DistrictPendingApprovals;

const english = (root: HTMLElement) => {
  const attrs = [...root.querySelectorAll('[aria-label],[placeholder],[title]')]
    .flatMap((e) => ['aria-label', 'placeholder', 'title'].map((a) => e.getAttribute(a) ?? ''));
  return [root.textContent ?? '', ...attrs].join(' ').match(/[A-Za-z]{2,}/g)?.filter((w) => w !== 'VenueOS') ?? [];
};

it('the scorecards leave no English in Chinese', () => {
  __setTestLocale('zh', zh as Record<string, unknown>);
  const { container } = render(<DistrictCommandCenter fleet={fleet} readiness={readiness} approvals={approvals} />);
  expect(english(container)).toEqual([]);
  expect(rtl.getByText('1 块屏幕离线')).toBeInTheDocument();
});

it('the scorecards in Spanish: a location is a "ubicación" and the verb agrees', () => {
  __setTestLocale('es', es as Record<string, unknown>);
  render(<DistrictCommandCenter fleet={fleet} readiness={readiness} approvals={approvals} />);
  expect(rtl.getByText('1 ubicación no puede activar un confinamiento')).toBeInTheDocument();
  expect(rtl.getByText('Todas en #1.')).toBeInTheDocument();
  expect(rtl.getByText('#0: cada ubicación, en una sola vista')).toBeInTheDocument();
});

it('a school that cannot be alerted says why, and one healthy place is singular', () => {
  __setTestLocale('es', es as Record<string, unknown>);
  const down = { ...readiness, delivery: { ...readiness.delivery, status: 'missing' } } as unknown as DistrictReadinessResponse;
  const view = render(<DistrictCommandCenter fleet={fleet} readiness={readiness} approvals={approvals} />);
  expect(rtl.getByText('Sin conexión en la última comprobación')).toBeInTheDocument();
  expect(rtl.queryByText('No se pueden enviar alertas')).toBeNull();
  view.rerender(<DistrictCommandCenter fleet={fleet} readiness={down} approvals={approvals} />);
  expect(rtl.getByText('No se pueden enviar alertas')).toBeInTheDocument();
  const say = createTestTranslator();
  expect(say('fleetCommand.district.othersHealthy', { count: 1, place: 'ubicación' })).toBe('Otra ubicación está en buen estado');
  expect(say('fleetCommand.district.othersHealthy', { count: 3, place: 'ubicaciones' })).toBe('Otras 3 ubicaciones están en buen estado');
});

it('the location roll-up leaves no English in Chinese, opened location included', () => {
  __setTestLocale('zh', zh as Record<string, unknown>);
  const { container } = render(<FleetRollup fleet={fleet} />);
  fireEvent.click(rtl.getByText('其他'));
  fireEvent.click(rtl.getByText('#3'));
  expect(rtl.getByText('管理此地点')).toBeInTheDocument();
  expect(english(container)).toEqual([]);
});
