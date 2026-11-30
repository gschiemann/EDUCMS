import Link from 'next/link';
import { ArrowRight, Shield, Palette, Zap, KeyRound } from 'lucide-react';
import { PublicShell } from '@/components/marketing/PublicShell';
import { TemplateEmbed } from '@/components/marketing/TemplateEmbed';
import { IndustryShowcase } from '@/components/marketing/IndustryShowcase';
import { SessionEntryRedirect } from '@/components/layout/SessionEntryRedirect';
import { SIGNUP_OPEN, signupHref } from '@/lib/signup-gate';

/**
 * VenueOS landing page.
 *
 * 2026-05-16 — design refresh: "minimal & precise" (Linear/Vercel
 * territory). Dark navy hero, professional indigo (no rainbow
 * gradients), Inter throughout (the rounded Fredoka display font is
 * retired here — it read as a K-12 toy). Built around the hexagonal
 * network mark. K-12 still leads the industry list as the proven
 * pilot, but nothing on the page reads as a school-only product.
 */

export const metadata = {
  title: 'VenueOS — the operating system for every screen you run',
  description:
    'One platform for digital signage, interactive kiosks, live sports scoreboards, and emergency alerts — across K-12 schools, sports venues, restaurants, retail, gyms, healthcare, hotels, and corporate venues.',
};

const NAVY = '#070a14';

export default function LandingPage() {
  return (
    <PublicShell>
      <SessionEntryRedirect />
      <Hero />
      <LogoStrip />
      <IndustryShowcase />
      <Gallery />
      <SportsShowcase />
      <Features />
      <EmergencyCallout />
      <PricingTeaser />
      <CTA />
    </PublicShell>
  );
}

// ── hero ─────────────────────────────────────────────────────────

function Hero() {
  return (
    <section className="relative overflow-hidden" style={{ background: NAVY }}>
      {/* radial indigo glow */}
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 -translate-x-1/2 -top-[420px] h-[900px] w-[900px]"
        style={{ background: 'radial-gradient(circle, rgba(99,102,241,0.18), transparent 62%)' }}
      />
      {/* faint hexagon network field */}
      <svg
        aria-hidden
        className="pointer-events-none absolute top-0 left-0 h-full w-full opacity-40"
        viewBox="0 0 1120 560"
        preserveAspectRatio="xMidYMid slice"
      >
        <g stroke="#26304d" strokeWidth="1.25" fill="none">
          <polygon points="120,90 165,116 165,168 120,194 75,168 75,116" />
          <polygon points="210,142 255,168 255,220 210,246 165,220 165,168" />
          <polygon points="1000,360 1045,386 1045,438 1000,464 955,438 955,386" />
          <polygon points="910,308 955,334 955,386 910,412 865,386 865,334" />
          <polygon points="990,150 1035,176 1035,228 990,254 945,228 945,176" />
          <polygon points="60,360 105,386 105,438 60,464 15,438 15,386" />
        </g>
      </svg>

      <div className="relative max-w-5xl mx-auto px-6 pt-24 pb-24 md:pt-28 md:pb-28 text-center">
        <span className="text-xs font-semibold tracking-[0.14em] uppercase text-indigo-300">
          Signage · Kiosks · Scoreboards · Emergency alerts
        </span>
        <h1 className="mt-5 text-4xl sm:text-5xl md:text-6xl font-semibold tracking-tight text-white leading-[1.08] max-w-4xl mx-auto">
          The operating system for{' '}
          <span className="text-indigo-300">every screen</span> you run.
        </h1>
        <p className="mt-6 text-base md:text-lg text-slate-400 max-w-2xl mx-auto leading-relaxed">
          One platform for digital signage, interactive kiosks, live scoreboards, and
          life-safety alerts — across schools, stadiums, restaurants, retail, healthcare,
          hospitality, and corporate venues.
        </p>
        <div className="mt-9 flex flex-col sm:flex-row gap-3 justify-center">
          <Link
            href={signupHref()}
            className="group inline-flex items-center justify-center gap-2 px-5 py-3 rounded-lg text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 transition-colors"
          >
            {SIGNUP_OPEN ? 'Start free trial' : 'Request info'}
            <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
          </Link>
          <Link
            href="/pricing"
            className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-lg text-sm font-semibold text-white border border-[#2b3550] hover:border-[#46527a] transition-colors"
          >
            See pricing
          </Link>
        </div>
        <p className="mt-5 text-sm text-slate-500">
          {SIGNUP_OPEN
            ? 'No credit card · 14-day free trial, any industry · Up and running in 10 minutes'
            : 'Every industry · Email us and we’ll send you more information'}
        </p>
      </div>
    </section>
  );
}

// ── trusted strip ────────────────────────────────────────────────

function LogoStrip() {
  return (
    <div className="border-b border-slate-200 bg-[#fafbfc]">
      <div className="max-w-5xl mx-auto px-6 py-7 flex flex-wrap items-center justify-center gap-x-9 gap-y-3">
        {/* Honest social proof: name the verticals VenueOS is built for, not
            fabricated customers. The previous strip listed invented orgs
            ("Lincoln USD", "Riverside Arena", …) under "Running on screens at"
            — a false claim on a public marketing page (2026-06-09 Fable audit).
            Swap to vertical categories until we have named, consented logos. */}
        <span className="text-[11px] font-semibold tracking-[0.12em] uppercase text-slate-400">
          Built for every screen in
        </span>
        {['K-12 Districts', 'Sports Venues', 'Restaurants & QSR', 'Fitness & Gyms', 'Hotels & Worship'].map(
          (d) => (
            <span key={d} className="text-sm font-semibold text-slate-400">
              {d}
            </span>
          ),
        )}
      </div>
    </div>
  );
}

// ── template gallery ─────────────────────────────────────────────

const GALLERY = [
  {
    src: '/demo/templates/rainbow.html',
    staticImage: '/demo/templates/rainbow.jpg',
    name: 'Elementary Lobby',
    blurb: 'A friendly welcome board for K-5 schools.',
    chip: 'K-12',
  },
  {
    src: '/templates/hs/ath-gameday.html',
    staticImage: '/demo/templates/sports-gameday.jpg',
    name: 'Game Day Hub',
    blurb: 'Live scoreboard and game-day show control.',
    chip: 'Sports',
  },
  // 2026-07-30 — the old drive-thru board here was QUARANTINED (placeholder
  // render) and shipped on the public homepage anyway. Swapped to the
  // Roaster's Ledger counter menu — a current flagship with live pricing.
  {
    src: '/templates/signage/qsr/redesign-coffee-v1-roasters-ledger.html',
    staticImage: '/demo/templates/qsr-coffee.jpg',
    name: 'Café Counter Menu',
    blurb: 'A counter menu board with live pricing.',
    chip: 'Restaurant',
  },
];

function Gallery() {
  return (
    <section id="templates" className="py-20 md:py-24">
      <div className="max-w-6xl mx-auto px-6">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold tracking-[0.14em] uppercase text-indigo-600">
            170+ templates, every industry
          </p>
          <h2 className="mt-3 text-3xl md:text-4xl font-semibold tracking-tight text-slate-900">
            A look for every space.
          </h2>
          <p className="mt-3 text-base md:text-lg text-slate-600">
            Start from a polished template, change the text, recolor it to your brand —
            then drop it on your screens.
          </p>
        </div>
        <div className="mt-10 grid grid-cols-1 md:grid-cols-3 gap-5">
          {GALLERY.map((t) => (
            <div
              key={t.name}
              className="bg-white rounded-xl overflow-hidden border border-slate-200 hover:border-indigo-300 hover:-translate-y-0.5 transition-all"
            >
              <TemplateEmbed
                src={t.src}
                staticImage={t.staticImage}
                title={`${t.name} template preview`}
              />
              <div className="px-5 py-4 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-semibold tracking-tight text-slate-900">{t.name}</h3>
                  <p className="text-xs text-slate-500 mt-0.5">{t.blurb}</p>
                </div>
                <span className="shrink-0 text-[10px] font-semibold tracking-wider uppercase px-2 py-1 rounded-md bg-indigo-50 text-indigo-600">
                  {t.chip}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── sports showcase ──────────────────────────────────────────────
// VenueOS Sports on the splash page — a faithful CSS mock of the live
// scoreboard plus the perimeter ribbon ticker (a real CSS marquee).
// A mock, not a live /board embed, so it has no game-data dependency
// and always renders pixel-perfect.

const TICKER = [
  'LINCOLN 21',
  'RIVERSIDE 14',
  '3RD QTR · 4:32',
  'GO TIGERS',
  'NEXT HOME GAME · FRI 7:00',
  'SPONSORED BY NORTHGATE MARKET',
];

function ScoreboardTeam({
  name,
  sub,
  score,
  color,
}: {
  name: string;
  sub: string;
  score: number;
  color: string;
}) {
  return (
    <div
      className="flex flex-col items-center justify-center py-6 md:py-9"
      style={{
        background: `linear-gradient(165deg, ${color}26, transparent 72%)`,
        borderTop: `4px solid ${color}`,
      }}
    >
      <span className="text-sm md:text-lg font-black tracking-wide text-white">{name}</span>
      <span className="mt-0.5 text-[10px] font-bold tracking-[0.2em]" style={{ color }}>
        {sub}
      </span>
      <span className="mt-1 text-6xl md:text-7xl font-black tabular-nums text-white leading-none">
        {score}
      </span>
    </div>
  );
}

function ScoreboardMock() {
  return (
    <div
      className="rounded-2xl overflow-hidden border border-[#1c2438] shadow-2xl"
      style={{ background: '#05070d' }}
    >
      <div className="flex items-center justify-between px-5 py-3 border-b border-[#141b2e]">
        <span className="text-xs md:text-sm font-bold tracking-[0.15em] text-slate-300">
          FOOTBALL
        </span>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-red-600 text-white text-[10px] font-black tracking-[0.15em]">
          <span className="w-1.5 h-1.5 rounded-full bg-white" />
          LIVE
        </span>
      </div>
      <div className="grid grid-cols-3">
        <ScoreboardTeam name="LINCOLN" sub="HOME" score={21} color="#dc2626" />
        <div className="flex flex-col items-center justify-center py-6 md:py-9">
          <span className="text-[10px] md:text-xs font-bold tracking-[0.2em] text-slate-500">
            3RD QTR
          </span>
          <span
            className="mt-1 text-4xl md:text-6xl font-black tabular-nums text-amber-400 leading-none"
            style={{ textShadow: '0 0 26px rgba(251,191,36,0.4)' }}
          >
            4:32
          </span>
          <span className="mt-2 text-[9px] md:text-[10px] font-bold tracking-[0.25em] text-slate-600">
            VENUEOS
          </span>
        </div>
        <ScoreboardTeam name="RIVERSIDE" sub="AWAY" score={14} color="#2563eb" />
      </div>
    </div>
  );
}

function RibbonTicker() {
  return (
    <div
      className="relative overflow-hidden rounded-xl border border-[#1c2438]"
      style={{ background: '#0a0e1a' }}
    >
      <div className="flex w-max venueTickerTrack">
        {[0, 1].map((dup) => (
          <div key={dup} className="flex items-center shrink-0" aria-hidden={dup === 1}>
            {TICKER.map((t, i) => (
              <span key={`${dup}-${i}`} className="flex items-center">
                <span className="px-6 py-3 text-sm font-black tracking-wide text-amber-300 whitespace-nowrap">
                  {t}
                </span>
                <span className="text-indigo-500">◆</span>
              </span>
            ))}
          </div>
        ))}
      </div>
      <style>{`
        @keyframes venueTickerScroll { from { transform: translateX(0); } to { transform: translateX(-50%); } }
        .venueTickerTrack { animation: venueTickerScroll 28s linear infinite; }
        @media (prefers-reduced-motion: reduce) { .venueTickerTrack { animation: none; } }
      `}</style>
    </div>
  );
}

function SportsShowcase() {
  return (
    <section className="relative overflow-hidden" style={{ background: NAVY }}>
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 -translate-x-1/2 -top-40 h-[620px] w-[900px]"
        style={{ background: 'radial-gradient(circle, rgba(99,102,241,0.16), transparent 64%)' }}
      />
      <div className="relative max-w-6xl mx-auto px-6 py-20 md:py-24">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold tracking-[0.14em] uppercase text-indigo-300">
            VenueOS Sports
          </p>
          <h2 className="mt-3 text-3xl md:text-4xl font-semibold tracking-tight text-white">
            Game night, on every board you own.
          </h2>
          <p className="mt-3 text-base md:text-lg text-slate-400 leading-relaxed">
            A live scoreboard, a perimeter ribbon ticker, and a broadcast scorebug — every
            sport, run from one phone. VenueOS drives the LED boards you already have, with
            no proprietary controller to buy.
          </p>
        </div>
        <div className="mt-10">
          <ScoreboardMock />
        </div>
        <div className="mt-4">
          <RibbonTicker />
        </div>
      </div>
    </section>
  );
}

// ── features ─────────────────────────────────────────────────────

const FEATURES = [
  {
    icon: Shield,
    title: 'Emergency alerts, hold to trigger',
    desc:
      'A lockdown, fire / evacuation, or weather alert goes to every connected screen as a signed push, with an automatic polling backup — audited, and hold-to-trigger so nothing fires by accident.',
  },
  {
    icon: Palette,
    title: 'Templates for every industry',
    desc:
      'Schools, stadiums, restaurants, gyms, retail, healthcare, hotels. Pick one, change the text, recolor it to your brand — done.',
  },
  {
    icon: Zap,
    title: 'No proprietary hardware',
    desc:
      'Supported Android displays, media players and LED controllers, plus desktop and ChromeOS browsers on a best-effort basis.',
  },
  {
    icon: KeyRound,
    title: 'Logs in with what you use',
    desc:
      'Single sign-on with Google and Microsoft — staff sign in with the accounts they already use.',
  },
];

function Features() {
  return (
    <section id="features" className="py-20 md:py-24 bg-[#fafbfc] border-y border-slate-200">
      <div className="max-w-6xl mx-auto px-6">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold tracking-[0.14em] uppercase text-indigo-600">
            Why teams choose VenueOS
          </p>
          <h2 className="mt-3 text-3xl md:text-4xl font-semibold tracking-tight text-slate-900">
            Serious infrastructure, run by anyone.
          </h2>
        </div>
        <div className="mt-10 grid gap-x-10 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map((f) => (
            <div key={f.title}>
              <div className="w-10 h-10 rounded-lg bg-indigo-50 flex items-center justify-center">
                <f.icon className="w-5 h-5 text-indigo-600" strokeWidth={2.1} />
              </div>
              <h3 className="mt-4 font-semibold tracking-tight text-slate-900">{f.title}</h3>
              <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">{f.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── emergency callout ────────────────────────────────────────────

function EmergencyCallout() {
  return (
    <section className="py-20 md:py-24">
      <div className="max-w-6xl mx-auto px-6">
        <div
          className="relative overflow-hidden rounded-2xl p-10 md:p-14 text-white"
          style={{ background: NAVY }}
        >
          <div
            aria-hidden
            className="pointer-events-none absolute -top-24 -right-24 w-80 h-80 rounded-full"
            style={{ background: 'radial-gradient(circle, rgba(239,68,68,0.18), transparent 70%)' }}
          />
          <div className="relative grid md:grid-cols-2 gap-10 items-center">
            <div>
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-red-500/15 border border-red-400/25 text-xs font-semibold text-red-200">
                <Shield className="w-3.5 h-3.5" />
                Built for safety
              </div>
              <h2 className="mt-5 text-3xl md:text-4xl font-semibold tracking-tight leading-tight text-white">
                Built for the moment that matters.
              </h2>
              <p className="mt-4 text-slate-400 leading-relaxed max-w-lg">
                A hold-to-trigger panic button, a private signed alert channel, and every
                action written to an immutable log. Forged for K-12 lockdown drills — and
                just as ready for a stadium, an office, or a hospital.
              </p>
            </div>
            <ul className="space-y-3 text-sm">
              {[
                'Lockdown, shelter-in-place, fire / evacuation, and weather alerts',
                '3-second hold to trigger — no accidental taps',
                'Every action logged for the life of your account, viewable by admins',
                'A screen already showing an alert keeps it through a network drop',
              ].map((item) => (
                <li key={item} className="flex items-start gap-3 text-slate-300">
                  <span
                    aria-hidden
                    className="mt-1.5 inline-block w-1.5 h-1.5 shrink-0 rounded-full bg-indigo-400"
                  />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}

// ── pricing teaser ───────────────────────────────────────────────

function PricingTeaser() {
  return (
    <section className="py-8 md:py-12">
      <div className="max-w-3xl mx-auto px-6 text-center">
        <h2 className="text-3xl md:text-4xl font-semibold tracking-tight text-slate-900">
          Simple per-screen pricing.
        </h2>
        <p className="mt-3 text-base md:text-lg text-slate-600">
          $20 per screen per month, or $200 a year — $25 / $250 with AI. Signage and
          emergency alerts on every plan, unlimited users.
        </p>
        <div className="mt-7">
          <Link
            href="/pricing"
            className="inline-flex items-center gap-2 px-5 py-3 rounded-lg text-sm font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 transition-colors"
          >
            See pricing <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </div>
    </section>
  );
}

// ── final CTA ────────────────────────────────────────────────────

function CTA() {
  return (
    <section className="py-20 md:py-24">
      <div className="max-w-5xl mx-auto px-6">
        <div
          className="relative overflow-hidden rounded-2xl px-8 py-16 md:px-16 md:py-20 text-center"
          style={{ background: NAVY }}
        >
          <div
            aria-hidden
            className="pointer-events-none absolute left-1/2 -translate-x-1/2 -top-40 h-[520px] w-[520px]"
            style={{ background: 'radial-gradient(circle, rgba(99,102,241,0.2), transparent 64%)' }}
          />
          <div className="relative">
            <h2 className="text-3xl md:text-4xl font-semibold tracking-tight text-white">
              Put it on every screen.
            </h2>
            <p className="mt-4 text-slate-400 text-base md:text-lg max-w-xl mx-auto">
              {SIGNUP_OPEN
                ? '14-day free trial, any industry. Up and running in under ten minutes — no card, no hardware, no sales call.'
                : 'Any industry. Email us and we’ll send you more information.'}
            </p>
            <div className="mt-8 flex flex-col sm:flex-row gap-3 justify-center">
              <Link
                href={signupHref()}
                className="group inline-flex items-center justify-center gap-2 px-5 py-3 rounded-lg text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 transition-colors"
              >
                {SIGNUP_OPEN ? 'Start free trial' : 'Request info'}
                <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
              </Link>
              <Link
                href="/help"
                className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-lg text-sm font-semibold text-white border border-[#2b3550] hover:border-[#46527a] transition-colors"
              >
                Browse help center
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
