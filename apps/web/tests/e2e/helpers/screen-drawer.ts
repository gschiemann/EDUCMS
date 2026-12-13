import { expect, type Locator } from '@playwright/test';

/**
 * Open a screen drawer's device details and measurements.
 *
 * Since the drawer redesign (PR #444, 2026-12-11) these live in
 * Settings → Support tools → "Device details and measurements" — the old
 * Overview → Technical details and Advanced → Device details merged. Both
 * disclosures start closed and mount nothing until opened, so a spec walks the
 * same three taps an operator does. Returns the opened details element
 * (`screen-technical-details`, the test id the merged section kept).
 */
export async function openDeviceDetails(drawer: Locator): Promise<Locator> {
  await openSupportTools(drawer);
  const tech = drawer.getByTestId('screen-technical-details');
  await tech.locator(':scope > summary').getByText('Device details and measurements', { exact: true }).click();
  await expect(tech).toHaveAttribute('open', '');
  return tech;
}

/** Open Settings → Support tools (closed by default since PR #444). */
export async function openSupportTools(drawer: Locator): Promise<Locator> {
  await drawer.getByRole('tab', { name: 'Settings', exact: true }).click();
  const support = drawer.getByTestId('screen-support-tools');
  if ((await support.getAttribute('open')) === null) await support.locator(':scope > summary').click();
  await expect(support).toHaveAttribute('open', '');
  return support;
}

/**
 * Open one Settings row (a `SettingsRow` by its test id — e.g. `support-android`,
 * `support-check`, `basics-address`). A row the drawer already opened for a
 * need (`defaultOpen`) is left open; tapping it again would close it.
 */
export async function openSettingsRow(scope: Locator, testId: string): Promise<Locator> {
  const row = scope.getByTestId(testId);
  if ((await row.getAttribute('data-open')) !== 'true') await row.locator(':scope > button[aria-expanded]').click();
  await expect(row).toHaveAttribute('data-open', 'true');
  return row;
}
