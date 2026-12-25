/**
 * Which three live template examples the Getting Started guide shows.
 *
 * The guide used to show three school boards (Rainbow / Pep Rally / Varsity)
 * to every reader, so a restaurant or church owner read "examples from the
 * school gallery". The examples now come from the same per-industry flagship
 * list the marketing showcase uses (IndustryShowcase INDUSTRIES), so the two
 * can never disagree about what each industry's flagship is:
 *
 *   - signed in with a known industry: that industry's flagship first, then
 *     two others;
 *   - anonymous, or an industry the list does not carry: one each from three
 *     different industries.
 *
 * A missing industry never reads as "school" (normalizeVertical's K12
 * fallback is for wording, not for industry-specific content).
 */
import { isVertical } from '@cms/api-types';
import { INDUSTRIES, type Industry } from '@/components/marketing/IndustryShowcase';

export interface GuideExample {
  vertical: string;
  industry: string;
  label: string;
  tagline: string;
  src: string;
}

/** Shown to anonymous readers, in this order: three unlike industries. */
export const ANONYMOUS_EXAMPLE_VERTICALS = ['K12', 'QSR', 'CORPORATE'] as const;

const toExample = (ind: Industry): GuideExample => ({
  vertical: ind.vertical,
  industry: ind.name,
  label: ind.template.label,
  tagline: ind.tagline,
  src: ind.template.src,
});

export function guideTemplateExamples(tenantVertical: unknown): { ownIndustry: boolean; items: GuideExample[] } {
  const byVertical = (v: string) => INDUSTRIES.find((i) => i.vertical === v);
  const own = isVertical(tenantVertical) ? byVertical(tenantVertical) : undefined;
  const picked: Industry[] = [];
  if (own) picked.push(own);
  for (const v of ANONYMOUS_EXAMPLE_VERTICALS) {
    if (picked.length >= 3) break;
    const ind = byVertical(v);
    if (ind && !picked.includes(ind)) picked.push(ind);
  }
  return { ownIndustry: !!own, items: picked.slice(0, 3).map(toExample) };
}
