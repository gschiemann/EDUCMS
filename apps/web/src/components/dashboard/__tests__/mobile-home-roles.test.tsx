/**
 * The phone home offers each role what works for it: a Viewer no create
 * action, an Editor uploading and playlists (both allowed by the API) but no
 * pairing or scheduling.
 */
import * as React from 'react';
import { render, screen } from '@testing-library/react';

jest.mock('next/link', () => ({ __esModule: true, default: ({ children, ...props }: any) => <a {...props}>{children}</a> }));
jest.mock('next-intl', () => ({ useTranslations: () => (k: string) => k, useLocale: () => 'en' }));
jest.mock('@/hooks/use-tenant-copy', () => ({ useTenantCopy: () => ({ vertical: 'RESTAURANT' }) }));
jest.mock('@/components/dashboard/StarterBoardCard', () => ({ StarterBoardCard: () => null }));
jest.mock('@/hooks/use-api', () => ({
  useFleet: () => ({ data: undefined, isPending: false }),
  useDistrictReadiness: () => ({ data: undefined }),
  useDistrictPendingApprovals: () => ({ data: undefined }),
  useSchedules: () => ({ data: [] }),
  useScreens: () => ({ data: [] }),
  usePlaylists: () => ({ data: [] }),
  useAssets: () => ({ data: [] }),
  useSubmissions: () => ({ data: [] }),
  useTenantStatus: () => ({ data: { name: 'Harbor Grill' } }),
}));

import { MobileDashboard } from '../MobileDashboard';
import { useAppStore } from '@/lib/store';

beforeAll(() => { global.fetch = jest.fn(async () => ({ ok: false })) as any; });

const show = (role: string) => {
  useAppStore.setState({ user: { id: 'u1', email: 'a@b.c', role, tenantId: 'hq' } as never });
  render(<MobileDashboard schoolId="hq" />);
};
const tile = (label: string) => screen.queryByText(`dashboard.${label}`);

it('a Viewer is offered no create action', () => {
  show('RESTRICTED_VIEWER');
  for (const label of ['uploadAsset', 'newPlaylist', 'scheduleLabel']) expect(tile(label)).toBeNull();
  expect(tile('screens')).not.toBeNull();
});

it('an Editor uploads and makes playlists, and schedules nothing', () => {
  show('CONTRIBUTOR');
  expect(tile('uploadAsset')).not.toBeNull();
  expect(tile('newPlaylist')).not.toBeNull();
  expect(tile('scheduleLabel')).toBeNull();
});
