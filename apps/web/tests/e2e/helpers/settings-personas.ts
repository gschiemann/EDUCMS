/**
 * Synthetic accounts for the Settings e2e specs (2026-12-04). Every name,
 * address and domain here is invented (example.test); nothing points at a
 * real account.
 *
 * Customer types: a K-12 district, a restaurant group and a sports venue
 * (vertical SPORTS), each the way Settings fits itself to it.
 *
 * A persona = a customer type x a role shape:
 *   single — the owner of a one-location account (DISTRICT_ADMIN, no children)
 *   org    — an organization admin (DISTRICT_ADMIN) of a parent with two locations
 *   local  — a location admin (SCHOOL_ADMIN) of one location in an organization
 *   viewer — RESTRICTED_VIEWER of one location in an organization
 *   editor — CONTRIBUTOR of one location in an organization
 */

export type CustomerKey = 'k12' | 'restaurant' | 'sports';
export type RoleShape = 'single' | 'org' | 'local' | 'viewer' | 'editor';

export interface Customer {
  key: CustomerKey;
  vertical: string;
  orgName: string;
  orgSlug: string;
  domain: string;
  /** Two locations for the organization shape. */
  locations: { name: string; slug: string; address: string; timeZone: string }[];
  /** Name used when the account has only one location. */
  singleName: string;
  singleSlug: string;
  primaryColor: string;
  secondaryColor: string;
  admin: { first: string; last: string };
  /** Display names for invented teammates. */
  team: { first: string; last: string; role: string }[];
  hasPos: boolean;
  hasStreaming: boolean;
  hasSports: boolean;
  emergencyEnabled: boolean;
}

export const CUSTOMERS: Record<CustomerKey, Customer> = {
  k12: {
    key: 'k12', vertical: 'K12', orgName: 'Riverbend Unified School District', orgSlug: 'riverbend-usd', domain: 'riverbend.example.test',
    locations: [
      { name: 'Riverbend High School', slug: 'riverbend-high', address: '1200 River Rd, Springfield, IL 62701', timeZone: 'America/Chicago' },
      { name: 'Oak Hollow Middle School', slug: 'oak-hollow-middle', address: '45 Oak Hollow Ln, Springfield, IL 62702', timeZone: 'America/Chicago' },
    ],
    singleName: 'Lincoln Elementary School', singleSlug: 'lincoln-elementary',
    primaryColor: '#1d4ed8', secondaryColor: '#f59e0b',
    admin: { first: 'Dana', last: 'Whitfield' },
    team: [
      { first: 'Marcus', last: 'Ortega', role: 'SCHOOL_ADMIN' },
      { first: 'Priya', last: 'Natarajan', role: 'CONTRIBUTOR' },
      { first: 'Jordan', last: 'Lee', role: 'CONTRIBUTOR' },
      { first: 'Hannah', last: 'Kowalski', role: 'RESTRICTED_VIEWER' },
    ],
    hasPos: false, hasStreaming: true, hasSports: true, emergencyEnabled: true,
  },
  restaurant: {
    key: 'restaurant', vertical: 'RESTAURANT', orgName: 'Harbor Grill Group', orgSlug: 'harbor-grill',
    domain: 'harborgrill.example.test',
    locations: [
      { name: 'Harbor Grill Downtown', slug: 'harbor-grill-downtown', address: '210 Pier St, Portland, OR 97204', timeZone: 'America/Los_Angeles' },
      { name: 'Harbor Grill Airport', slug: 'harbor-grill-airport', address: '7000 NE Airport Way, Portland, OR 97218', timeZone: 'America/Los_Angeles' },
    ],
    singleName: 'Harbor Grill', singleSlug: 'harbor-grill-pdx',
    primaryColor: '#b91c1c', secondaryColor: '#0f766e',
    admin: { first: 'Elena', last: 'Marchetti' },
    team: [
      { first: 'Tomas', last: 'Reyes', role: 'SCHOOL_ADMIN' },
      { first: 'Grace', last: 'Huang', role: 'CONTRIBUTOR' },
      { first: 'Sam', last: 'Okafor', role: 'RESTRICTED_VIEWER' },
    ],
    hasPos: true, hasStreaming: true, hasSports: false, emergencyEnabled: false,
  },
  sports: {
    key: 'sports', vertical: 'SPORTS', orgName: 'Lakeshore Sports Complex', orgSlug: 'lakeshore-sports',
    domain: 'lakeshoresports.example.test',
    locations: [
      { name: 'Lakeshore Arena', slug: 'lakeshore-arena', address: '500 Shoreline Dr, Duluth, MN 55802', timeZone: 'America/Chicago' },
      { name: 'Lakeshore Fieldhouse', slug: 'lakeshore-fieldhouse', address: '520 Shoreline Dr, Duluth, MN 55802', timeZone: 'America/Chicago' },
    ],
    singleName: 'Lakeshore Arena', singleSlug: 'lakeshore-arena-mn',
    primaryColor: '#0e7490', secondaryColor: '#facc15',
    admin: { first: 'Riley', last: 'Brennan' },
    team: [
      { first: 'Aisha', last: 'Coleman', role: 'SCHOOL_ADMIN' },
      { first: 'Ben', last: 'Novak', role: 'CONTRIBUTOR' },
      { first: 'Mia', last: 'Torres', role: 'RESTRICTED_VIEWER' },
    ],
    hasPos: false, hasStreaming: true, hasSports: true, emergencyEnabled: false,
  },
};

export interface Persona {
  id: string;            // e.g. k12-single
  customer: Customer;
  shape: RoleShape;
  role: 'DISTRICT_ADMIN' | 'SCHOOL_ADMIN' | 'CONTRIBUTOR' | 'RESTRICTED_VIEWER';
  /** The tenant the user is signed into (the URL's schoolId). */
  tenant: { id: string; name: string; slug: string; parentId: string | null; address: string; timeZone: string };
  /** The organization (parent) tenant, when there is one. */
  org: { id: string; name: string; slug: string } | null;
  /** Locations under the organization (empty for single). */
  children: { id: string; name: string; slug: string; address: string; timeZone: string }[];
  user: { id: string; email: string; firstName: string; lastName: string };
}

export function persona(key: CustomerKey, shape: RoleShape): Persona {
  const c = CUSTOMERS[key];
  const org = { id: c.orgSlug, name: c.orgName, slug: c.orgSlug };
  const children = c.locations.map((l) => ({ id: l.slug, name: l.name, slug: l.slug, address: l.address, timeZone: l.timeZone }));
  const user = { id: `${key}-${shape}-user`, email: `${c.admin.first.toLowerCase()}@${c.domain}`, firstName: c.admin.first, lastName: c.admin.last };
  if (shape === 'single') {
    return {
      id: `${key}-single`, customer: c, shape, role: 'DISTRICT_ADMIN',
      tenant: { id: c.singleSlug, name: c.singleName, slug: c.singleSlug, parentId: null, address: c.locations[0].address, timeZone: c.locations[0].timeZone },
      org: null, children: [], user,
    };
  }
  if (shape === 'org') {
    return {
      id: `${key}-org`, customer: c, shape, role: 'DISTRICT_ADMIN',
      tenant: { id: org.id, name: org.name, slug: org.slug, parentId: null, address: c.locations[0].address, timeZone: c.locations[0].timeZone },
      org, children, user,
    };
  }
  const loc = children[0];
  const role = shape === 'local' ? 'SCHOOL_ADMIN' : shape === 'viewer' ? 'RESTRICTED_VIEWER' : 'CONTRIBUTOR';
  const t = c.team.find((m) => m.role === role) ?? c.team[0];
  return {
    id: `${key}-${shape}`, customer: c, shape, role,
    tenant: { id: loc.id, name: loc.name, slug: loc.slug, parentId: org.id, address: loc.address, timeZone: loc.timeZone },
    org, children, user: { id: `${key}-${shape}-user`, email: `${t.first.toLowerCase()}@${c.domain}`, firstName: t.first, lastName: t.last },
  };
}

/** Parse "k12-single" / "restaurant-org" etc. */
export function personaFromId(id: string): Persona {
  const [k, s] = id.split('-') as [CustomerKey, RoleShape];
  if (!CUSTOMERS[k]) throw new Error(`unknown customer ${k}`);
  return persona(k, s);
}
