/**
 * The browser contrast sweep (`tests/e2e/properties-active-section-contrast.spec.ts`)
 * opens the Properties panel for one variant of EVERY registered widget type.
 * A Playwright spec cannot load the widget registry (it imports React
 * components), so the list it walks is this fixture, and this test keeps the
 * fixture equal to the registry: a widget type added later fails here until
 * the fixture is regenerated (`WRITE_WIDGET_FIXTURE=1 pnpm exec jest
 * properties-widget-types-fixture`), and the sweep then walks it.
 * The selection rule is the one `properties-focus-blur-sweep.test.tsx` uses.
 */
import { readFileSync, writeFileSync } from 'fs';
import * as path from 'path';
import '@/components/widgets/variants-register';
import { listVariants, listVariantTypes } from '@/components/widgets/variants';

const FIXTURE = path.join(__dirname, '../../../../tests/e2e/fixtures/properties-widget-types.json');

function current() {
  const all = listVariants({ includeHidden: true });
  const types = new Set<string>([...listVariantTypes().map(String), 'EXTERNAL_HTML', 'EMPTY', 'TEXT', 'IMAGE', 'VIDEO']);
  return Array.from(types).sort().map((type) => {
    const v = all.find((x) => String(x.widgetType) === type);
    return { type, variant: v?.id ?? null, config: JSON.parse(JSON.stringify(v?.defaultConfig ?? {})) as Record<string, unknown> };
  });
}

it('the browser sweep\'s widget list is every registered widget type', () => {
  const now = current();
  if (process.env.WRITE_WIDGET_FIXTURE) writeFileSync(FIXTURE, JSON.stringify(now, null, 2) + '\n');
  const saved = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  expect(saved).toEqual(now);
  expect(now.length).toBeGreaterThan(50);
});
