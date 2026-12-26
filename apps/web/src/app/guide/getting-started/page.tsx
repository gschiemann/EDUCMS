"use client";

/**
 * Customer-facing "Getting Started" guide.
 *
 * Designed to be both **read on screen** and **printed to PDF** with
 * proper typographic chapters, real screenshots/embeds, and clean
 * page breaks. The "Print PDF" button in the header opens the
 * browser's print dialog with print-only CSS that swaps the on-screen
 * navigation chrome for a paginated layout — same approach Linear,
 * Notion, and Stripe use for their public manuals (Headless Chrome
 * rendering on the server is a fine v2 if Sales wants to email a
 * one-click PDF, but browser print is what produces the bytes today).
 *
 * Structure:
 *   Cover  →  Welcome  →  TOC  →  5 chapters  →  Support
 *
 * Live template embeds appear in the Templates chapter exactly like
 * they appear on the marketing landing page — the reader's own
 * industry first when signed in (guide-examples.ts), so the buyer knows the screenshots aren't doctored —
 * those scenes are literally rendering in real time inside the iframe.
 *
 * To regenerate the PDF: open /guide/getting-started, click Print PDF
 * (or Cmd/Ctrl+P), choose "Save as PDF", set margins to "Default" and
 * scale to "Default."
 */

import { useEffect, useRef, useState } from 'react';
import {
  MonitorPlay,
  Upload,
  Layers,
  CalendarDays,
  Shield,
  Printer,
  CheckCircle2,
  ArrowRight,
  Tv,
  Sparkles,
} from 'lucide-react';
import localFont from 'next/font/local';
import { useUIStore } from '@/store/ui-store';
import { DEFAULT_DIRECT_VIDEO_BYTES, formatUploadCap } from '@/lib/direct-upload';
import { guideTemplateExamples } from './guide-examples';

// Load fonts via next/font (self-hosted .woff2 baked into the build)
// instead of an `@import url(fonts.googleapis.com)` inside the inline
// <style> tag. Chrome's print-to-PDF pipeline doesn't reliably block
// on @import font fetches before paint, so customers were getting
// "Cannot extract embedded font 'T3Font_42'" errors in Acrobat — that's
// the symptom of Chrome falling back to a Type 3 raster-glyph font
// because the real font binary wasn't ready when the print renderer
// captured the page. Self-hosted fonts via next/font are baked into
// the bundle and embed cleanly as Type 1/2 fonts in the PDF.
//
// 2026-09-22 — and self-hosted on the INPUT side too: these used to be
// `next/font/google`, which fetched the binaries from Google at every build
// (the flake that failed CI on 2026-09-21/22). They now come from the
// `@fontsource-variable/*` packages via `next/font/local` — see the note in
// app/layout.tsx. Variable files; the weight ranges cover the old sets.
const fontFredoka = localFont({
  src: '../../../../node_modules/@fontsource-variable/fredoka/files/fredoka-latin-wght-normal.woff2',
  weight: '300 700',
  style: 'normal',
  variable: '--guide-font-fredoka',
  display: 'swap',
});
const fontInter = localFont({
  src: '../../../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',
  weight: '100 900',
  style: 'normal',
  variable: '--guide-font-inter',
  display: 'swap',
});
const fontMono = localFont({
  src: '../../../../node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2',
  weight: '100 800',
  style: 'normal',
  variable: '--guide-font-mono',
  display: 'swap',
});

export default function GettingStartedGuide() {
  return (
    <div className={`guide-root ${fontInter.variable} ${fontFredoka.variable} ${fontMono.variable}`}>
      <PrintControls />
      <CoverPage />
      <Welcome />
      <TableOfContents />
      <Chapter1Pair />
      <Chapter2Upload />
      <Chapter3Playlists />
      <Chapter4Templates />
      <Chapter5Emergency />
      <SupportPage />
      <GuideStyles />
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────
   Print controls — sticky bar at the top with "Print PDF" + version.
   The bar is hidden in the print stylesheet so it doesn't show up
   on the saved PDF.
   ────────────────────────────────────────────────────────────────── */
function PrintControls() {
  const handlePrint = () => {
    if (typeof window === 'undefined') return;
    // Chrome's "Save as PDF" defaults its filename to document.title.
    // Stamp a dated, unique filename before opening the print dialog
    // so each save creates a fresh file — sidesteps the Windows
    // "file is in use" error that hits when the user tries to
    // overwrite a PDF that's still open in a viewer (Edge, Acrobat,
    // OneDrive sync, etc. hold file handles for surprisingly long).
    // Restore the original title once the dialog closes.
    const originalTitle = document.title;
    const stamp = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
    const hhmm = new Date().toTimeString().slice(0, 5).replace(':', '');
    document.title = `VenueOS — Quick-Start Guide — ${stamp} ${hhmm}`;
    // Restore on next tick so the print dialog has captured the title.
    // afterprint handles the modern path; setTimeout is the fallback.
    const restore = () => {
      document.title = originalTitle;
      window.removeEventListener('afterprint', restore);
    };
    window.addEventListener('afterprint', restore);
    setTimeout(restore, 60_000); // safety net if afterprint never fires
    window.print();
  };
  return (
    <div className="guide-controls">
      <div className="guide-controls-inner">
        <div className="guide-controls-meta">
          <span className="guide-controls-eyebrow">VenueOS</span>
          <span className="guide-controls-title">Getting Started Guide</span>
        </div>
        <div className="guide-controls-actions">
          <button
            type="button"
            onClick={handlePrint}
            className="guide-controls-print"
          >
            <Printer className="w-4 h-4" />
            Print PDF
          </button>
          <span className="guide-controls-hint">
            In the print dialog, choose &ldquo;Save as PDF&rdquo; and uncheck
            &ldquo;Headers and footers&rdquo; under More settings for the
            cleanest output. If saving fails with &ldquo;file in use,&rdquo;
            close any open PDF viewer or save to a non-OneDrive folder.
          </span>
        </div>
      </div>
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────
   Cover page — full bleed, centered branded headline + subtitle.
   Page-break-after:always pushes the welcome page to its own sheet
   when printed.
   ────────────────────────────────────────────────────────────────── */
function CoverPage() {
  return (
    <section className="guide-cover">
      <div className="guide-cover-bg" aria-hidden />
      <div className="guide-cover-stage">
        <div className="guide-cover-mark">
          <MonitorPlay strokeWidth={1.5} />
        </div>
        <p className="guide-cover-eyebrow">VenueOS Quick-Start</p>
        <h1 className="guide-cover-title">
          Light up your screens
          <br />
          <span className="guide-cover-grad">in one sitting.</span>
        </h1>
        <p className="guide-cover-lead">
          A printable walkthrough for new VenueOS operators. Everything you need
          to go from a fresh login to a live display rotating real content.
        </p>
        <div className="guide-cover-footer">
          <span>Version 1.0</span>
          <span>·</span>
          <span suppressHydrationWarning>{new Date().toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</span>
        </div>
      </div>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────────
   Welcome — sets expectation, "what you'll need" checklist, "what
   you'll have" deliverable. Single-page spread.
   ────────────────────────────────────────────────────────────────── */
function Welcome() {
  return (
    <section className="guide-page">
      <PageHeader chapter="Welcome" title="Before you start" />
      <p className="guide-lede">
        This guide takes you through the four moves every new VenueOS
        customer makes on day one: <strong>connect a screen</strong>,
        <strong> upload your content</strong>, <strong>pick a template</strong>,
        and <strong>publish a playlist</strong>. By the last page you&rsquo;ll
        have content rotating on a real screen.
      </p>

      <div className="guide-callout-grid">
        <div className="guide-callout">
          <h3>What you&rsquo;ll need</h3>
          <ul>
            <li>A laptop and a stable internet connection</li>
            <li>One screen: a supported Android display or media player, or a Chromebook or PC with a browser</li>
            <li>Your VenueOS sign-in (or the set-up link we emailed you, if you haven&rsquo;t opened it yet)</li>
            <li>A few images, videos, or PDFs to show on the screen</li>
          </ul>
        </div>
        <div className="guide-callout guide-callout-accent">
          <h3>What you&rsquo;ll have at the end</h3>
          <ul>
            <li>A paired display showing live content</li>
            <li>A reusable playlist your team can edit anytime</li>
            <li>A working schedule so the right content plays at the right time</li>
            <li>A clear path to set up emergency alerts (Chapter&nbsp;5)</li>
          </ul>
        </div>
      </div>

      <div className="guide-toc-tip">
        <Sparkles className="w-4 h-4" />
        <span>
          Each chapter is one printed page. Skip ahead any time — every
          chapter stands on its own.
        </span>
      </div>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────────
   Table of contents — clean numbered list with chapter blurbs.
   ────────────────────────────────────────────────────────────────── */
function TableOfContents() {
  const items = [
    { n: 1, title: 'Connect your first screen', blurb: 'Pair a supported Android display, media player or Chromebook in a few minutes.', icon: Tv },
    { n: 2, title: 'Upload your content', blurb: 'Drop images, videos, PDFs, or web links into your library.', icon: Upload },
    { n: 3, title: 'Build & publish a playlist', blurb: 'Choose what plays, when, and on which screen.', icon: CalendarDays },
    { n: 4, title: 'Or skip the slideshow — pick a template', blurb: 'Ready-made layouts, with a gallery for your industry. Same five steps, different content.', icon: Layers },
    { n: 5, title: 'Emergency alerts', blurb: 'Lockdown, weather, fire / evacuation — sent to every connected screen.', icon: Shield },
  ];
  return (
    <section className="guide-page">
      <PageHeader chapter="Contents" title="What&rsquo;s in this guide" />
      <ol className="guide-toc-list">
        {items.map((it) => {
          const Icon = it.icon;
          return (
            <li key={it.n}>
              <span className="guide-toc-num">{String(it.n).padStart(2, '0')}</span>
              <span className="guide-toc-icon"><Icon className="w-5 h-5" strokeWidth={2} /></span>
              <span className="guide-toc-body">
                <span className="guide-toc-title">{it.title}</span>
                <span className="guide-toc-blurb">{it.blurb}</span>
              </span>
              <span className="guide-toc-page">p.&nbsp;{it.n + 3}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────────
   Chapter 1 — Pair a screen.
   ────────────────────────────────────────────────────────────────── */
function Chapter1Pair() {
  return (
    <section className="guide-page">
      <PageHeader chapter="Chapter 1" title="Connect your first screen" />
      <p className="guide-lede">
        VenueOS runs as an app on supported Android displays, media
        players and LED controllers, and in a desktop or ChromeOS browser
        on a best-effort basis (a browser screen cannot be woken from
        standby or updated remotely). The Pair a screen help article has
        the full list. <strong>Don&rsquo;t
        have a screen handy?</strong> Pair a browser tab as your first display
        — see the test-it-from-your-laptop tip below the steps.
      </p>

      <div className="guide-steps">
        <Step n={1} title="Start the player on the screen">
          On a supported Android display, open the VenueOS player app; on a
          Chromebook or PC, open <code>venue-os.app/player</code>.
          You&rsquo;ll see a 6-character pairing code on a branded splash
          screen.
        </Step>
        <Step n={2} title="Open Screens in your dashboard">
          On your laptop, log in to the VenueOS dashboard and click
          <strong> Screens</strong> in the left sidebar. Click
          <strong> Pair screen</strong>.
        </Step>
        <Step n={3} title="Enter the code">
          Type the 6-character code from the screen, give the screen a
          friendly name (&ldquo;Lobby&rdquo;, &ldquo;Front Entrance&rdquo;,
          &ldquo;Main Hall 2&rdquo;), and click <strong>Pair Screen</strong>.
        </Step>
        <Step n={4} title="That&rsquo;s it">
          The display changes from the pairing code to
          <strong> Screen Paired Successfully</strong> and waits for its first
          schedule. In your dashboard the screen shows as
          <strong> Online</strong>.
        </Step>
      </div>

      <Tip>
        <strong>Test it from your laptop browser — no hardware needed.</strong>
        On a second tab (or a second window), open
        <code> venue-os.app/player</code> exactly like you would on a Chromebook.
        Pair it from the dashboard the same way. That browser tab now
        behaves as a real screen — anything you publish from the dashboard
        plays in it within a few seconds. It&rsquo;s the fastest way to
        rehearse the upload → playlist → publish flow before any
        actual hardware lands at your venue.
      </Tip>

      <Tip>
        {/* GW-01 (2026-09-02): this used to print
            `venue-os.app/api/v1/player/apk/latest` — a WEB-origin URL that
            only resolved through the blanket vercel.json rewrite, now
            deleted (that rewrite made the entire API reachable from this
            origin). The APK lives on the API origin; the dashboard's own
            download button and QR already point there
            (`connectPaths.ts` → `${API_URL}/player/apk/latest`), so the
            guide sends the operator to those instead of printing a URL
            that can drift from the one the app actually serves. */}
        <strong>Want to use the Android player APK instead?</strong> On your
        dashboard&rsquo;s <strong>Screens</strong> page, click
        <strong> How to connect a screen</strong> and pick
        &ldquo;Android display or TV box&rdquo; — it shows a QR code and a
        download link for the current APK. Sideload
        it, open it once, and it pairs the same way — except every future
        update lands automatically with no reinstall.
      </Tip>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────────
   Chapter 2 — Upload content.
   ────────────────────────────────────────────────────────────────── */
function Chapter2Upload() {
  // The video limit the upload page itself shows (storage's cap today) —
  // never a hand-typed number that drifts from what the server enforces.
  const VIDEO_LIMIT = formatUploadCap(DEFAULT_DIRECT_VIDEO_BYTES).replace(' ', '\u00a0');
  return (
    <section className="guide-page">
      <PageHeader chapter="Chapter 2" title="Upload your content" />
      <p className="guide-lede">
        The Assets library is the bucket every screen pulls from. Anything
        you put here can be added to a playlist — images for posters and
        announcements, videos for promotions and welcome loops, PDFs for
        menus and schedules, even live web URLs.
      </p>

      <div className="guide-steps">
        <Step n={1} title="Open Assets">
          From the dashboard sidebar, click <strong>Assets</strong>. You&rsquo;ll
          see your media library, organized into folders.
        </Step>
        <Step n={2} title="Choose Add asset, then Upload files">
          Click <strong>Add asset</strong> and choose <strong>Upload
          files</strong>. Pick the folder the files should go in (the top
          level is an option), then select them. To make a folder first, use
          the <strong>New Folder</strong> button.
        </Step>
        <Step n={3} title="Or drop files in, or add a web address">
          You can also drag images, videos and PDFs from your desktop onto
          the page; VenueOS asks which folder to put them in. For a web page,
          choose <strong>Add asset</strong>, then <strong>Add web
          URL</strong>, and paste the address — we&rsquo;ll fetch a
          screenshot for the preview.
        </Step>
        <Step n={4} title="What gets supported">
          Images (JPG, PNG, WebP, GIF, HEIC) up to 25&nbsp;MB; videos
          (MP4, WebM, MOV, AVI, MKV and more) up to {VIDEO_LIMIT}, converted
          automatically when a screen couldn&rsquo;t play them as they are;
          audio and PDFs up to 25&nbsp;MB; and any HTTPS URL.
        </Step>
      </div>

      <Tip>
        What an Editor schedules plays only after an Admin approves it under{' '}
        <strong>Reviews</strong>. To have it sent there by itself, turn on{' '}
        <strong>Send Editors&rsquo; content to review automatically</strong>{' '}
        under <strong>Settings &rarr; Team &rarr; People</strong>. Anything an
        Admin publishes goes straight through.
      </Tip>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────────
   Chapter 3 — Playlists (the primary publish path).
   ────────────────────────────────────────────────────────────────── */
function Chapter3Playlists() {
  return (
    <section className="guide-page">
      <PageHeader chapter="Chapter 3" title="Build & publish a playlist" />
      <p className="guide-lede">
        A playlist is the sequence of slides a screen plays. You can mix
        images, videos, and templates in any order, set how long each one
        shows, and decide which screens (and times) it runs on.
      </p>

      <div className="guide-steps">
        <Step n={1} title="Name & type">
          Click <strong>Playlists</strong> in the sidebar, then
          <strong> New playlist</strong>. Give it a name and choose
          <strong> Media Playlist</strong> for a slideshow of your files
          (<strong>From Template</strong> is Chapter 4), then
          click <strong>Next</strong>.
        </Step>
        <Step n={2} title="Pick content">
          Tap each file you want, or click <strong>Upload files</strong> to
          add new ones. Your choices appear under <strong>Selected
          media</strong>: drag them into order, top to bottom, and set how
          many seconds each one shows. Videos play their full length.
        </Step>
        <Step n={3} title="Pick screens">
          Choose one screen, several, or a whole screen group.
        </Step>
        <Step n={4} title="Publishing">
          <strong>Activate immediately</strong> plays the playlist around the
          clock until you stop it. <strong>Schedule a window</strong> plays it
          only on the days, times and dates you choose.
        </Step>
        <Step n={5} title="Review">
          Check the summary and click <strong>Create Playlist</strong>. The
          screens you picked get it over their live connection. If you are an
          Editor, the button reads <strong>Create &amp; Send for
          Review</strong> and an Admin approves it first.
        </Step>
      </div>

      <Tip>
        Getting ready early? Build next weekend&rsquo;s playlist on Monday
        with <strong>Schedule a window</strong> and a start date, and it
        begins by itself. To take a playlist down, open the menu on its card
        and choose <strong>Stop on every screen</strong>; <strong>Start
        again</strong> brings it back.
      </Tip>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────────
   Chapter 4 — Templates as the "second publish option".
   Not a detour from the playlist flow above — a sibling publish
   path. Same five-step New playlist wizard as Chapter 3, just with
   a full-screen layout instead of a discrete slideshow.
   ────────────────────────────────────────────────────────────────── */
function Chapter4Templates() {
  // The reader's own industry leads when they are signed in (the cached
  // session names it — no request); anonymous readers see three industries.
  // Read only after mount: the prerendered HTML is the anonymous set, so the
  // first client paint must match it (a signed-in swap before hydration is
  // React error #418).
  const tenantVertical = useUIStore((st) => (st.user as { tenantVertical?: string } | null)?.tenantVertical);
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  const examples = guideTemplateExamples(mounted ? tenantVertical : undefined);
  return (
    <section className="guide-page">
      <PageHeader chapter="Chapter 4" title="Or skip the slideshow — use a template" />
      <p className="guide-lede">
        A playlist of slides is one way to light up a screen. A
        <strong> template</strong> is the other. Templates are full-screen
        layouts we&rsquo;ve already designed — a lobby welcome board, a
        menu board, a schedule board — that you fill in with a title, a
        subtitle, and a few photos. Each industry gets its own gallery, so
        what you browse is built for your kind of venue.
      </p>

      <p className="guide-body">
        Below are three working examples as they actually render on a
        screen{examples.ownIndustry ? ' — the first from your industry’s gallery' : ', from three different industries'}.
        Each covers the whole display; no slideshow, no per-slide
        durations. Pick the look, put it on a screen, change the words.
      </p>

      <div className="guide-template-row">
        {examples.items.map((ex) => (
          <TemplateTile key={ex.vertical} src={ex.src} name={ex.label} tag={ex.industry} tagCls="ind" desc={ex.tagline} />
        ))}
      </div>

      <div className="guide-steps">
        <Step n={1} title="New playlist → From Template">
          Click <strong>New playlist</strong> on the Playlists page, give it a
          name, choose <strong>From Template</strong> instead of
          <strong> Media Playlist</strong>, and click <strong>Next</strong>.
        </Step>
        <Step n={2} title="Pick a template">
          Search the list or switch between <strong>My templates</strong> and
          <strong> Built-in</strong>, then click the one you want.
        </Step>
        <Step n={3} title="Pick screens, Publishing, Review">
          The last three steps are the same as in Chapter 3. The template
          fills the whole screen instead of cycling slides.
        </Step>
        <Step n={4} title="Change the words and pictures">
          Open the playlist and click <strong>Edit template</strong>. To get a
          ready-made template right before anyone sees it, start on the
          <strong> Templates</strong> page instead: open it, click
          <strong> Use this template</strong>, make your changes, and
          click <strong>Save to my templates</strong>. Your copy is then under
          <strong> My templates</strong> in step 2.
        </Step>
      </div>

      <Tip>
        Templates and slideshows aren&rsquo;t mutually exclusive —
        schedule a template to the lobby on weekdays, a slideshow of
        event photos on weekends. If a screen already has a playlist at the
        same time, VenueOS asks before it changes anything.
      </Tip>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────────
   Chapter 5 — Emergency.
   ────────────────────────────────────────────────────────────────── */
function Chapter5Emergency() {
  return (
    <section className="guide-page">
      <PageHeader chapter="Chapter 5" title="Emergency alerts" />
      <p className="guide-lede">
        VenueOS sends a lockdown, weather, or fire / evacuation message
        to every connected screen in your venue as a signed push, with an
        automatic polling backup. The same infrastructure that pushes
        daily content carries the alerts — no extra hardware, no
        separate app to install.
      </p>

      <div className="guide-steps">
        <Step n={1} title="Turn alerts on">
          Open <strong>Settings &rarr; Emergency</strong>. Schools and
          districts start with alerts on. Every other organization starts with
          them off: an Admin or Super Admin clicks <strong>Turn on emergency
          alerts</strong>. Every alert type then has a standard message ready;
          adding your own picture or video for a type is optional.
        </Step>
        <Step n={2} title="Know who can trigger">
          By default, Admins and Super Admins can trigger and clear alerts
          (Settings &rarr; Team &rarr; People shows who has which role).
          Letting a non-admin trigger is a separate, per-person capability
          &mdash; see the Delegating panic access help article.
        </Step>
        <Step n={3} title="Run a drill first">
          Click <strong>Emergency</strong> at the bottom of the left menu (if
          it says <strong>Set up alerts</strong>, open that first), or open
          <code> /panic</code> on your phone. Flip the
          <strong> LIVE | DRILL</strong> switch to <strong>DRILL</strong>{' '}
          &mdash; it always starts on LIVE. Pick a small target (a test group
          or one screen) and an alert type, then type the confirm word in the
          dashboard, or hold the button for 3 seconds on <code>/panic</code>.
          Targeted screens show your drill
          content (the standard message is marked
          <strong> &ldquo;THIS IS A DRILL&rdquo;</strong>; your own pictures and
          videos play as they are). End it with the all-clear. A live alert
          always wins over a drill.
        </Step>
        <Step n={4} title="Check that everything is working">
          On Settings &rarr; Emergency, <strong>Is everything working?</strong>{' '}
          shows your alert messages, delivery to screens, which screens are
          online, who can send alerts, and when you last practiced. The
          <strong> Drill log</strong>, on the <strong>Drill</strong> tab of the
          same page, lists the drills you have run.
        </Step>
      </div>

      <p className="guide-disclaimer">
        Important: VenueOS emergency features are a <em>communications
        layer</em>, not a replacement for fire alarms, PA systems, 911
        dispatch, or NFPA 72 / UL 2572 certified equipment. Every venue
        should run drills with their primary safety systems first; treat
        VenueOS as a high-reliability secondary channel.
      </p>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────────
   Support page — final spread.
   ────────────────────────────────────────────────────────────────── */
function SupportPage() {
  return (
    <section className="guide-page">
      <PageHeader chapter="Support" title="Need a hand?" />
      <p className="guide-lede">
        Something not working, or not sure how to do something? These are
        the ways to reach us and to check on the service yourself.
      </p>

      <div className="guide-support-grid">
        <div className="guide-support-card">
          <h3>Report a problem</h3>
          <p>
            Use the Report a problem button in the dashboard. It sends your
            note to our team along with the page you were on, so we can see
            what you saw.
          </p>
          <p className="guide-support-link">In the dashboard</p>
        </div>
        <div className="guide-support-card">
          <h3>Email Support</h3>
          <p>Write to us with a question or a problem, and a person on our team will answer.</p>
          <p className="guide-support-link">support@venue-os.app</p>
        </div>
        <div className="guide-support-card">
          <h3>Help Center</h3>
          <p>Step-by-step articles on setting up screens, content and alerts.</p>
          <p className="guide-support-link">venue-os.app/help</p>
        </div>
        <div className="guide-support-card">
          <h3>Status Page</h3>
          <p>Live health of the dashboard, the API, uploads and the emergency alert path.</p>
          <p className="guide-support-link">venue-os.app/status</p>
        </div>
      </div>

      <p className="guide-thanks">
        Thank you for choosing VenueOS. We built this for every operator
        that ever wished their venue&rsquo;s signage just <em>worked</em>.
      </p>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────────
   Helpers
   ────────────────────────────────────────────────────────────────── */
function PageHeader({ chapter, title }: { chapter: string; title: string }) {
  return (
    <header className="guide-page-header">
      <div className="guide-page-eyebrow">
        <span className="guide-page-mark" aria-hidden>
          <MonitorPlay className="w-4 h-4" strokeWidth={1.75} />
        </span>
        <span>{chapter}</span>
      </div>
      <h2 className="guide-page-title">{title}</h2>
      <hr className="guide-page-rule" />
    </header>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="guide-step">
      <div className="guide-step-num">{String(n).padStart(2, '0')}</div>
      <div className="guide-step-body">
        <h4 className="guide-step-title">{title}</h4>
        <p className="guide-step-copy">{children}</p>
      </div>
      <CheckCircle2 className="guide-step-check" />
    </div>
  );
}

function Tip({ children }: { children: React.ReactNode }) {
  return (
    <aside className="guide-tip">
      <ArrowRight className="w-4 h-4 guide-tip-icon" />
      <div>{children}</div>
    </aside>
  );
}

/**
 * Live template embed identical to the marketing landing page —
 * iframes the static template HTML and scales it via transform so
 * fixed-pixel typography reads correctly inside the small frame.
 */
function TemplateTile({ src, name, tag, tagCls, desc }: { src: string; name: string; tag: string; tagCls: string; desc: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const iframe = el.querySelector('iframe');
      if (!iframe) return;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const k = Math.min(r.width / 1920, r.height / 1080);
      iframe.style.transform = `scale(${k})`;
    };
    fit();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null;
    ro?.observe(el);
    const t1 = setTimeout(fit, 60);
    const t2 = setTimeout(fit, 400);
    return () => { ro?.disconnect(); clearTimeout(t1); clearTimeout(t2); };
  }, []);
  return (
    <div className="guide-template-tile">
      <div ref={ref} className="guide-template-frame">
        <iframe src={src} title={`${name} template preview`} loading="lazy" />
      </div>
      <div className="guide-template-meta">
        <div>
          <h4>{name}</h4>
          <p>{desc}</p>
        </div>
        <span className={`guide-template-chip guide-template-chip-${tagCls}`}>{tag}</span>
      </div>
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────
   All styles inline so the guide is self-contained — copying the
   page or printing it doesn't require any other CSS to load.
   ────────────────────────────────────────────────────────────────── */
function GuideStyles() {
  return (
    <style jsx global>{`
      /* Fonts now loaded via next/font (self-hosted .woff2 baked into the
         build). The previous @import url(fonts.googleapis.com) caused
         Acrobat to error with "Cannot extract embedded font 'T3Font_42'"
         when customers saved the page as PDF, because Chrome's print
         pipeline didn't always block on the @import network fetch and
         fell back to a Type 3 raster-glyph embedded font. */
      :root {
        --guide-ink: #0f172a;
        --guide-ink-soft: #475569;
        --guide-ink-faint: #94a3b8;
        --guide-bg: #ffffff;
        --guide-page-bg: #fafbfe;
        --guide-rule: #e2e8f0;
        --guide-accent: #6366f1;
        --guide-accent-2: #a855f7;
        --guide-accent-3: #d946ef;
      }

      .guide-root {
        background: var(--guide-page-bg);
        color: var(--guide-ink);
        font-family: var(--guide-font-inter), system-ui, -apple-system, sans-serif;
        font-size: 14px;
        line-height: 1.6;
        -webkit-font-smoothing: antialiased;
      }

      /* ─── Sticky controls bar ─── */
      .guide-controls {
        position: sticky; top: 0; z-index: 10;
        background: rgba(255,255,255,0.92);
        backdrop-filter: blur(12px);
        border-bottom: 1px solid var(--guide-rule);
      }
      .guide-controls-inner {
        max-width: 880px; margin: 0 auto;
        padding: 14px 24px;
        display: flex; align-items: center; justify-content: space-between; gap: 16px;
      }
      .guide-controls-meta { display: flex; flex-direction: column; }
      .guide-controls-eyebrow {
        font-size: 10px; font-weight: 700; letter-spacing: 0.16em;
        text-transform: uppercase; color: var(--guide-accent);
      }
      .guide-controls-title {
        font-family: var(--guide-font-fredoka), sans-serif; font-weight: 600;
        font-size: 16px; color: var(--guide-ink);
      }
      .guide-controls-print {
        display: inline-flex; align-items: center; gap: 8px;
        padding: 9px 16px; border-radius: 10px;
        background: linear-gradient(135deg, #4f46e5, #7c3aed);
        color: #fff; font-weight: 600; font-size: 13px; border: 0;
        cursor: pointer; box-shadow: 0 4px 14px rgba(99,102,241,0.32);
        transition: transform 0.15s, box-shadow 0.15s;
      }
      .guide-controls-print:hover {
        transform: translateY(-1px);
        box-shadow: 0 6px 20px rgba(99,102,241,0.42);
      }
      .guide-controls-actions {
        display: flex; flex-direction: column; align-items: flex-end; gap: 4px;
      }
      .guide-controls-hint {
        font-size: 10.5px; color: #94a3b8; max-width: 340px; text-align: right;
        line-height: 1.4;
      }

      /* ─── Cover page ─── */
      .guide-cover {
        position: relative; overflow: hidden;
        min-height: 90vh;
        display: grid; place-items: center;
        padding: 48px 24px;
        page-break-after: always;
      }
      .guide-cover-bg {
        position: absolute; inset: 0; z-index: 0;
        background:
          radial-gradient(ellipse 60% 50% at 30% 30%, rgba(99,102,241,0.18), transparent 70%),
          radial-gradient(ellipse 55% 45% at 80% 70%, rgba(217,70,239,0.16), transparent 70%),
          linear-gradient(180deg, #fafbfe 0%, #fff 100%);
      }
      .guide-cover-stage {
        position: relative; z-index: 1; text-align: center;
        max-width: 720px;
      }
      .guide-cover-mark {
        width: 80px; height: 80px; margin: 0 auto 32px;
        border-radius: 24px;
        background: linear-gradient(135deg, var(--guide-accent), var(--guide-accent-2));
        display: grid; place-items: center;
        color: #fff;
        box-shadow: 0 16px 40px rgba(99,102,241,0.35);
      }
      .guide-cover-mark > svg { width: 38px; height: 38px; }
      .guide-cover-eyebrow {
        font-size: 12px; font-weight: 700; letter-spacing: 0.18em;
        text-transform: uppercase; color: var(--guide-accent);
        margin: 0 0 16px;
      }
      .guide-cover-title {
        font-family: var(--guide-font-fredoka), sans-serif; font-weight: 600;
        font-size: clamp(40px, 6vw, 64px); line-height: 1.05;
        margin: 0 0 24px; color: var(--guide-ink);
        letter-spacing: -0.02em;
      }
      .guide-cover-grad {
        background: linear-gradient(135deg, var(--guide-accent) 0%, var(--guide-accent-2) 50%, var(--guide-accent-3) 100%);
        -webkit-background-clip: text; background-clip: text; color: transparent;
      }
      .guide-cover-lead {
        font-size: 18px; line-height: 1.55; color: var(--guide-ink-soft);
        max-width: 560px; margin: 0 auto;
      }
      .guide-cover-footer {
        position: absolute; bottom: 32px; left: 0; right: 0;
        display: flex; justify-content: center; gap: 12px;
        font-size: 12px; color: var(--guide-ink-faint);
        letter-spacing: 0.04em;
      }

      /* ─── Page (welcome / chapter / TOC / support) ─── */
      .guide-page {
        max-width: 760px; margin: 0 auto;
        padding: 56px 24px;
        page-break-after: always;
      }
      .guide-page-header { margin-bottom: 32px; }
      .guide-page-eyebrow {
        display: inline-flex; align-items: center; gap: 8px;
        font-size: 10px; font-weight: 700; letter-spacing: 0.16em;
        text-transform: uppercase; color: var(--guide-accent);
        margin: 0 0 10px;
      }
      .guide-page-mark {
        display: inline-flex; align-items: center; justify-content: center;
        width: 22px; height: 22px; border-radius: 6px;
        background: linear-gradient(135deg, var(--guide-accent), var(--guide-accent-2));
        color: #fff;
      }
      .guide-page-title {
        font-family: var(--guide-font-fredoka), sans-serif; font-weight: 600;
        font-size: 36px; line-height: 1.1; letter-spacing: -0.018em;
        margin: 0 0 12px; color: var(--guide-ink);
      }
      .guide-page-rule {
        height: 3px; border: 0; margin: 0;
        background: linear-gradient(90deg, var(--guide-accent), transparent);
        width: 80px;
      }

      .guide-lede {
        font-size: 16px; line-height: 1.7; color: var(--guide-ink-soft);
        margin: 0 0 28px;
      }
      .guide-body { color: var(--guide-ink-soft); margin: 0 0 24px; }

      /* ─── Step list ─── */
      .guide-steps { display: flex; flex-direction: column; gap: 14px; margin-bottom: 28px; }
      .guide-step {
        display: grid; grid-template-columns: auto 1fr auto; gap: 18px;
        padding: 18px 22px;
        background: #fff;
        border: 1px solid var(--guide-rule);
        border-radius: 16px;
        align-items: start;
      }
      .guide-step-num {
        width: 36px; height: 36px; border-radius: 10px;
        background: linear-gradient(135deg, var(--guide-accent), var(--guide-accent-2));
        color: #fff;
        font-family: var(--guide-font-mono), monospace;
        font-weight: 600; font-size: 14px;
        display: grid; place-items: center;
        flex-shrink: 0;
      }
      .guide-step-title {
        margin: 4px 0 4px; font-size: 16px; font-weight: 600;
        font-family: var(--guide-font-fredoka), sans-serif;
        color: var(--guide-ink);
      }
      .guide-step-copy { margin: 0; color: var(--guide-ink-soft); font-size: 14px; }
      .guide-step-copy code {
        font-family: var(--guide-font-mono), monospace;
        font-size: 12.5px;
        background: #f1f5f9;
        padding: 1px 6px; border-radius: 4px;
        color: #334155;
      }
      .guide-step-check { width: 18px; height: 18px; color: #10b981; margin-top: 8px; }

      /* ─── Tip callout ─── */
      .guide-tip {
        display: flex; gap: 12px;
        padding: 16px 20px;
        background: linear-gradient(180deg, #faf5ff 0%, #fdf2f8 100%);
        border: 1px solid #f3e8ff;
        border-left: 4px solid var(--guide-accent);
        border-radius: 12px;
        color: var(--guide-ink-soft); font-size: 13.5px; line-height: 1.6;
      }
      .guide-tip-icon { color: var(--guide-accent); margin-top: 3px; flex-shrink: 0; }

      /* ─── Welcome callouts ─── */
      .guide-callout-grid {
        display: grid; grid-template-columns: 1fr 1fr; gap: 16px;
        margin-bottom: 24px;
      }
      .guide-callout {
        background: #fff; border: 1px solid var(--guide-rule);
        border-radius: 14px; padding: 20px;
      }
      .guide-callout h3 {
        font-family: var(--guide-font-fredoka), sans-serif; font-weight: 600;
        font-size: 14px; margin: 0 0 12px; color: var(--guide-ink);
      }
      .guide-callout ul {
        margin: 0; padding: 0; list-style: none;
        display: flex; flex-direction: column; gap: 8px;
      }
      .guide-callout li {
        font-size: 13.5px; color: var(--guide-ink-soft);
        padding-left: 22px; position: relative; line-height: 1.55;
      }
      .guide-callout li::before {
        content: ''; position: absolute; left: 4px; top: 7px;
        width: 8px; height: 8px; border-radius: 50%;
        background: var(--guide-accent);
      }
      .guide-callout-accent { background: linear-gradient(180deg, #f5f3ff 0%, #fff 100%); border-color: #ede9fe; }

      .guide-toc-tip {
        display: inline-flex; align-items: center; gap: 8px;
        margin-top: 16px;
        padding: 10px 16px; border-radius: 999px;
        background: #f1f5f9; color: var(--guide-ink-soft);
        font-size: 13px;
      }
      .guide-toc-tip svg { color: var(--guide-accent); }

      /* ─── TOC list ─── */
      .guide-toc-list {
        list-style: none; padding: 0; margin: 0;
        display: flex; flex-direction: column; gap: 8px;
      }
      .guide-toc-list li {
        display: grid; grid-template-columns: auto auto 1fr auto; gap: 16px;
        align-items: center;
        padding: 16px 18px;
        background: #fff;
        border: 1px solid var(--guide-rule); border-radius: 14px;
      }
      .guide-toc-num {
        font-family: var(--guide-font-mono), monospace; font-weight: 600;
        font-size: 14px; color: var(--guide-ink-faint);
        width: 28px;
      }
      .guide-toc-icon {
        width: 36px; height: 36px; border-radius: 10px;
        background: linear-gradient(135deg, var(--guide-accent), var(--guide-accent-2));
        color: #fff;
        display: grid; place-items: center;
      }
      .guide-toc-body { display: flex; flex-direction: column; gap: 2px; }
      .guide-toc-title {
        font-family: var(--guide-font-fredoka), sans-serif; font-weight: 600;
        font-size: 15px; color: var(--guide-ink);
      }
      .guide-toc-blurb {
        font-size: 12.5px; color: var(--guide-ink-soft);
      }
      .guide-toc-page {
        font-family: var(--guide-font-mono), monospace; font-weight: 500;
        font-size: 12px; color: var(--guide-ink-faint);
      }

      /* ─── Template embeds (Chapter 3) ─── */
      .guide-template-row {
        display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 12px;
        margin: 24px 0;
      }
      .guide-template-tile {
        background: #fff; border: 1px solid var(--guide-rule);
        border-radius: 12px; overflow: hidden;
      }
      .guide-template-frame {
        position: relative;
        aspect-ratio: 16 / 9;
        background: #0f172a;
        overflow: hidden;
      }
      .guide-template-frame iframe {
        position: absolute; top: 0; left: 0;
        width: 1920px; height: 1080px;
        transform-origin: 0 0;
        border: 0;
        pointer-events: none;
        background: #0f172a;
      }
      .guide-template-meta {
        padding: 12px 14px;
        display: flex; align-items: flex-start; justify-content: space-between; gap: 10px;
      }
      .guide-template-meta h4 {
        margin: 0 0 2px; font-family: var(--guide-font-fredoka), sans-serif; font-weight: 600;
        font-size: 14px; color: var(--guide-ink);
      }
      .guide-template-meta p {
        margin: 0; font-size: 11.5px; color: var(--guide-ink-soft);
        line-height: 1.4;
      }
      .guide-template-chip {
        font-size: 9px; font-weight: 700; letter-spacing: 0.08em;
        text-transform: uppercase;
        padding: 3px 8px; border-radius: 5px;
        flex-shrink: 0;
      }
      .guide-template-chip-es { background: #fef3c7; color: #92400e; }
      .guide-template-chip-ms { background: #dbeafe; color: #1e40af; }
      .guide-template-chip-hs { background: #fce7f3; color: #9d174d; }
      .guide-template-chip-ind { background: #e0e7ff; color: #3730a3; }

      /* ─── Disclaimer ─── */
      .guide-disclaimer {
        margin-top: 28px; padding: 16px 20px;
        background: #fffbeb; border: 1px solid #fde68a;
        border-radius: 12px;
        font-size: 12.5px; line-height: 1.55; color: #78350f;
      }

      /* ─── Support ─── */
      .guide-support-grid {
        display: grid; grid-template-columns: 1fr 1fr; gap: 16px;
        margin: 28px 0;
      }
      .guide-support-card {
        background: #fff; border: 1px solid var(--guide-rule);
        border-radius: 14px; padding: 18px 20px;
      }
      .guide-support-card h3 {
        margin: 0 0 6px;
        font-family: var(--guide-font-fredoka), sans-serif; font-weight: 600;
        font-size: 15px; color: var(--guide-ink);
      }
      .guide-support-card p {
        margin: 0 0 8px; font-size: 13px; color: var(--guide-ink-soft); line-height: 1.55;
      }
      .guide-support-link {
        font-family: var(--guide-font-mono), monospace; font-weight: 500;
        font-size: 12px; color: var(--guide-accent);
        margin: 0;
      }
      .guide-thanks {
        margin: 36px 0 0; padding: 24px;
        text-align: center; font-size: 14.5px;
        color: var(--guide-ink-soft); font-style: italic;
        border-top: 1px solid var(--guide-rule);
      }

      /* ─── Print rules ─────────────────────────────────────────
         Browser Print to PDF flips on these. Hides the controls,
         normalizes margins, fits each chapter to its own sheet,
         and keeps the iframes from page-breaking down their middle.

         v2 print pass (partner feedback):
           - Killed the at-page bottom/top margins. Chrome adds the
             URL footer / page number into the at-page margin region;
             with zero margin Chrome has no room to draw them and
             defaults to "Headers and footers OFF" in the print
             dialog. (Customer can still toggle it back on, but the
             default output is now clean.) The page padding is moved
             inside .guide-page so layout still has breathing room.
           - Tightened the .guide-tip callout for print so a small
             tip cannot widow itself onto its own page after a
             chapter it belongs to.
           - Added break-before:avoid on .guide-tip so it stays
             with the preceding paragraph / steps. Combined with
             break-inside:avoid it gets glued to its parent. */
      @page {
        size: letter;
        margin: 0;
      }
      @media print {
        body { background: #fff !important; }
        .guide-controls { display: none !important; }

        /* Per-page padding lives inside .guide-page now (not @page),
           so Chrome can't draw the URL footer into the bottom margin. */
        .guide-cover, .guide-page {
          padding: 0.55in 0.6in !important;
          page-break-after: always;
        }
        .guide-cover { min-height: auto; }

        .guide-step, .guide-callout, .guide-toc-list li,
        .guide-template-tile, .guide-support-card, .guide-disclaimer {
          break-inside: avoid;
        }
        .guide-template-row {
          page-break-inside: avoid;
        }

        /* Tips: tighten, force them onto the same page as the
           paragraph / step list above. */
        .guide-tip {
          padding: 10px 14px !important;
          font-size: 12px !important;
          line-height: 1.45 !important;
          margin-top: 10px !important;
          gap: 8px !important;
          border-radius: 8px !important;
          break-inside: avoid !important;
          break-before: avoid !important;   /* glue to preceding block */
          page-break-before: avoid !important;
        }
        .guide-tip-icon {
          width: 12px !important; height: 12px !important;
          margin-top: 2px !important;
        }
      }
    `}</style>
  );
}
