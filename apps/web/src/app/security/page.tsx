import { PublicShell } from '@/components/marketing/PublicShell';
import { SecurityPolicy } from './SecurityPolicy';

export const metadata = {
  title: 'Report a security issue — VenueOS',
  description:
    'How to report a security issue in VenueOS privately, what to send, what happens next, and the safe harbor for good-faith research.',
};

/**
 * "Report a security issue" — the vulnerability disclosure page (2026-10-22,
 * redesigned 2026-10-24). `/.well-known/security.txt` points its `Policy:`
 * field here, and the public footer, the sign-in and sign-up footers and
 * SECURITY.md all link it. It names no
 * response times or fix dates, and neither does the repository's SECURITY.md
 * (owner, 2026-12-24); `security-text.test.ts` reads both.
 * Prerendered: listed in `CSP_UNNONCEABLE_PREFIXES` (`lib/csp-script-policy.ts`).
 */
export default function SecurityPage() {
  return (
    <PublicShell>
      <SecurityPolicy />
    </PublicShell>
  );
}
