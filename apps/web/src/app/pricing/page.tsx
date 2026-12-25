import Link from 'next/link';
import { Check, ArrowRight } from 'lucide-react';
import { PublicShell } from '@/components/marketing/PublicShell';
import { REQUEST_INFO_HREF } from '@/lib/signup-gate';

export const metadata = {
  title: 'Pricing — VenueOS',
  description:
    'VenueOS is priced by the number of screens you run, on a 12-month agreement billed by invoice. Contact us for a quote.',
};

const NAVY = '#070a14';

/**
 * No price, trial or service level is published here (owner, 2026-12-24): customers are quoted
 * and invoiced for 12 months at a time, and what they are owed is what their quote says.
 */
const INCLUDED = [
  'Admin & operator logins for your team',
  '170+ templates + drag-and-drop builder',
  'Live sports scoreboards, ribbon boards & scorebug',
  'Emergency alerts with an immutable audit log',
  'Real-time sync across your whole screen fleet',
  'Runs on supported Android displays, media players & LED controllers',
  'Google, Microsoft & SSO sign-in',
  'Scheduling, playlists & content approvals',
];

const FAQ = [
  {
    q: 'How does pricing work?',
    a: 'We quote by the number of screens you run. Tell us roughly how many you have and where they are, and we’ll send you a quote.',
  },
  {
    q: 'How do we pay?',
    a: 'By invoice, for 12 months at a time. When the 12 months are up, we invoice you for the next 12. If you need a purchase order number on the invoice, tell us.',
  },
  {
    q: 'What counts as a screen?',
    a: 'Any display running the VenueOS player: a TV, a kiosk, an LED scoreboard, or a ribbon board.',
  },
  {
    q: 'What about AI features?',
    a: 'VenueOS can design boards, make images and help with writing. Ask us what to include in your quote, or connect your own OpenAI, Anthropic or Google key and pay your provider directly.',
  },
  {
    q: 'What hardware do we need?',
    a: 'Supported Android displays, media players and LED controllers run the VenueOS player app. Desktop and ChromeOS browsers also work on a best-effort basis, without standby wake or remote app updates. For anything else, ask us before you buy. The full list is in the help center under “How to pair a new screen”.',
  },
];

export default function PricingPage() {
  return (
    <PublicShell>
      {/* ── hero ──────────────────────────────────────────────── */}
      <section className="relative overflow-hidden" style={{ background: NAVY }}>
        <div
          aria-hidden
          className="pointer-events-none absolute left-1/2 -translate-x-1/2 -top-[360px] h-[760px] w-[760px]"
          style={{ background: 'radial-gradient(circle, rgba(99,102,241,0.18), transparent 62%)' }}
        />
        <div className="relative max-w-3xl mx-auto px-6 pt-20 pb-16 md:pt-24 md:pb-20 text-center">
          <span className="text-xs font-semibold tracking-[0.14em] uppercase text-indigo-300">
            Pricing
          </span>
          <h1 className="mt-5 text-4xl sm:text-5xl md:text-6xl font-semibold tracking-tight text-white leading-[1.08]">
            Pay for the screens
            <br />
            you run.
          </h1>
          <p className="mt-6 text-base md:text-lg text-slate-400 leading-relaxed max-w-xl mx-auto">
            Priced by the number of screens, on a 12-month agreement billed by invoice.
            Tell us what you have and we’ll send you a quote.
          </p>
          <Link
            href={REQUEST_INFO_HREF}
            className="mt-8 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-lg text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 transition-colors"
          >
            Request a quote <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </section>

      {/* ── everything included ───────────────────────────────── */}
      <section className="py-20 md:py-24 bg-[#fafbfc] border-y border-slate-200">
        <div className="max-w-6xl mx-auto px-6">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold tracking-[0.14em] uppercase text-indigo-600">
              What you get
            </p>
            <h2 className="mt-3 text-3xl md:text-4xl font-semibold tracking-tight text-slate-900">
              The whole product, for every customer.
            </h2>
            <p className="mt-3 text-base md:text-lg text-slate-600">
              Signage, emergency alerts and live sports come together. AI is optional.
            </p>
          </div>
          <div className="mt-10 grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
            {INCLUDED.map((f) => (
              <div key={f} className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" strokeWidth={3} />
                <span className="text-sm text-slate-700 leading-relaxed">{f}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── faq ───────────────────────────────────────────────── */}
      <section className="py-20 md:py-24">
        <div className="max-w-3xl mx-auto px-6">
          <h2 className="text-3xl md:text-4xl font-semibold tracking-tight text-slate-900 text-center mb-12">
            Pricing questions
          </h2>
          <div className="space-y-3">
            {FAQ.map((f) => (
              <details
                key={f.q}
                className="group rounded-xl bg-white border border-slate-200 p-5 open:shadow-md transition"
              >
                <summary className="cursor-pointer list-none flex items-start justify-between gap-4">
                  <span className="font-semibold text-slate-900">{f.q}</span>
                  <span className="text-indigo-600 font-bold text-xl leading-none group-open:rotate-45 transition-transform">
                    +
                  </span>
                </summary>
                <p className="mt-3 text-sm text-slate-600 leading-relaxed">{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>
    </PublicShell>
  );
}
