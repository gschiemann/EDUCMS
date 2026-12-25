/**
 * /security ("Report a security issue") text lives outside the locale catalogs
 * (server-only, bundle budget), so the catalog parity gate cannot see it — this
 * test is its gate. It also keeps dates out of the page and SECURITY.md.
 */
import fs from 'fs';
import path from 'path';
import { SECURITY_POLICY_TEXT } from '../policy-text';

type Leaf = string;
const tags = (s: Leaf) => [...s.matchAll(/<(\w+)>/g)].map((m) => m[1]).sort().join(',');
const holes = (s: Leaf) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

/** Every string leaf, keyed by its path (`steps.0.body`, `rules.3` …). */
function leaves(node: unknown, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  if (typeof node === 'string') {
    out[prefix] = node;
  } else if (Array.isArray(node)) {
    node.forEach((v, i) => leaves(v, prefix ? `${prefix}.${i}` : String(i), out));
  } else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) leaves(v, prefix ? `${prefix}.${k}` : k, out);
  }
  return out;
}

const LOCALES = ['en', 'es', 'zh'] as const;
const en = leaves(SECURITY_POLICY_TEXT.en);
const SECURITY_MD = fs.readFileSync(path.resolve(__dirname, '../../../../../../SECURITY.md'), 'utf8');

describe('/security page text', () => {
  it.each(['es', 'zh'] as const)('%s has the same shape as English: every key, list length, link and placeholder', (loc) => {
    const tr = leaves(SECURITY_POLICY_TEXT[loc]);
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    for (const k of Object.keys(en)) {
      expect(tr[k].trim()).not.toBe('');
      expect(tags(tr[k])).toBe(tags(en[k]));
      expect(holes(tr[k])).toBe(holes(en[k]));
    }
  });

  it('is actually translated — no Spanish or Chinese line is left in English', () => {
    for (const loc of ['es', 'zh'] as const) {
      const tr = leaves(SECURITY_POLICY_TEXT[loc]);
      const same = Object.keys(en).filter((k) => tr[k] === en[k] && /[a-z]{4,}\s+[a-z]{3,}/i.test(en[k]));
      expect(same).toEqual([]);
    }
  });

  it('only uses the link tags the page knows', () => {
    for (const loc of LOCALES) {
      for (const v of Object.values(leaves(SECURITY_POLICY_TEXT[loc]))) {
        for (const t of tags(v).split(',').filter(Boolean)) {
          expect(['mail', 'overview', 'network', 'dpa', 'txt']).toContain(t);
        }
      }
    }
  });

  it('says what to send, what happens next, the safe harbor and the scope in every language', () => {
    for (const loc of LOCALES) {
      const t = SECURITY_POLICY_TEXT[loc];
      expect(t.send).toHaveLength(4);
      expect(t.steps).toHaveLength(5);
      expect(t.harbor.length).toBeGreaterThanOrEqual(3);
      expect(t.harborLimits).toMatch(/<mail>security@venue-os\.app<\/mail>/);
      expect(t.inScope.length).toBeGreaterThan(0);
      expect(t.outOfScope.length).toBeGreaterThan(0);
      expect(t.rules.length).toBeGreaterThan(0);
    }
  });

  // The owner asked for no promises on the public site (2026-12-24): what
  // happens next is said, a date for it is not — here and in SECURITY.md.
  it('names no response time or fix date, in any language or in SECURITY.md', () => {
    const DATED = /\b\d+\s*(business\s+)?(hours?|days?|weeks?)\b|\d+\s*(horas?|días?|semanas?)|\d+\s*(个工作日|小时|天|周)/i;
    for (const loc of LOCALES) {
      const dated = Object.entries(leaves(SECURITY_POLICY_TEXT[loc])).filter(([, v]) => DATED.test(v));
      expect(dated).toEqual([]);
    }
    const section = SECURITY_MD.slice(SECURITY_MD.indexOf('### What to expect'), SECURITY_MD.indexOf('## Scope'));
    expect(section.length).toBeGreaterThan(100);
    expect(section).not.toMatch(DATED);
  });

  it('SECURITY.md links the public page and its machine-readable twin', () => {
    expect(SECURITY_MD).toContain('https://venue-os.app/security');
    expect(SECURITY_MD).toContain('https://venue-os.app/.well-known/security.txt');
  });

  it('claims no certification VenueOS does not hold, and no bounty', () => {
    for (const loc of LOCALES) {
      const all = Object.values(leaves(SECURITY_POLICY_TEXT[loc])).join(' ');
      expect(all).not.toMatch(/SOC ?2|ISO ?27001|FedRAMP|HITRUST/i);
    }
    expect(SECURITY_POLICY_TEXT.en.bountyNote).toMatch(/do not run a paid bug bounty/);
  });
});
