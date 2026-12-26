/**
 * Organisations that are never customers and never belong in the customer
 * roster: the security-event sink and the "VenueOS automated checks" org the
 * CI production smoke signs into (seeded as Springfield; renamed 2026-10-11).
 */
export const NOT_CUSTOMER_SLUGS: ReadonlySet<string> = new Set(['__system__', 'springfield-district']);
