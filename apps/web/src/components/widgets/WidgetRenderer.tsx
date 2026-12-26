"use client";

import { withCalendarFeed } from './CalendarFeedBoundary';
import { QrCodeWidget, type QrCodeConfig } from './QrCodeWidget';
// 2026-09-12 — the real Instagram / Facebook Page feed. Static import (not a
// lazy chunk) because SOCIAL_FEED is dispatched from the player's own type
// switch, and the player must never wait on a chunk to paint a zone.
import { SocialFeedWidget, SocialFeedTile } from './SocialFeedWidget';
// 2026-09-28 — Website Tabs. Static for the same reason as SOCIAL_FEED: it is
// dispatched from the type switch below, and a kiosk must never wait on a
// chunk to paint the tab bar its visitors are about to touch.
import { WebsiteTabsWidget } from './WebsiteTabsWidget';
// 2026-12-25 — a Google Slides zone. Static for the same reason.
import { GoogleSlidesDeck } from './GoogleSlidesDeck';
import { slidesDeckUrl } from '@/lib/slides-deck';
import { buildQrPayload } from './qr-payload';
import { GoogleReviewsWidget, type GoogleReviewsConfig } from './GoogleReviewsWidget';
import { withMeasuredHeight } from './v2/_shared/measured';
import { useState, useEffect, useRef, useMemo, useCallback, type ReactElement } from 'react';
import { useTranslations } from 'next-intl';
import { textWidgetAlignment } from './text-alignment';
import { OnScreenKeyboard, TouchPressable, TOUCH_MIN_PX } from './OnScreenKeyboard';
// P1-1 (2026-09-03) — the widget-chunk loader. `useWidgetChunk` is used
// directly only by VariantDispatch below; every OTHER lazily-loaded widget
// comes through the proxies in ./widget-families.
import { loadWidgetChunk, useWidgetChunk, type WidgetChunkLoader } from './lazy-widget';
import { getVariant } from './variants';
import { CurrentWeatherBoundary, hasCurrentWeather } from './CurrentWeatherBoundary';
import {
  Clock, Cloud, Sun, CloudRain, CloudSnow, CloudLightning, Wind, Droplets,
  Megaphone, CalendarDays, Bell, UtensilsCrossed, Users, Globe, Rss, Share2,
  Image as ImageIcon, Play, ArrowRight, Timer, Shield, FileText, Square,
  ChevronRight, Thermometer, Eye, Sunrise, Sunset, MapPin, Star, Heart, Sparkles,
  // Phase D2.9 touch widgets.
  Hand, MousePointerClick, ArrowLeft, ArrowUp, ArrowDown, Circle,
  // Phase D2.10 kiosk nav vocabulary.
  Home, X, Menu, HelpCircle,
  // Phase D2.11 comm + engagement + utility touch widgets.
  // Heart/Star already imported above; reuse those.
  Info, Search, Phone, Mail, Volume2, Printer, QrCode,
} from 'lucide-react';
// 2026-05-03 — single source of truth for time display. Operator
// reported military-time leakage on the bell schedule canvas; every
// renderer now passes period start/end through formatTime12 so 24-hour
// inputs ("13:30") and loose inputs ("8") all surface as "1:30pm" /
// "8:00am" consistently across legacy, themed, and v2 widgets.
import { formatTime12 } from '@/lib/format-time';
import { activeWindowIndex, formatInZone, readClock, SCHOOL_DAYS } from '@/lib/time-truth';
import { useNowTick } from './v2/_shared/useNowTick';
import { useCustomData } from '@/lib/data/use-custom-data';
import { GAME_STATE_WIDGET_TYPES as LIVE_GAME_STATE_WIDGET_TYPES, packagedBoardReadsMenu } from '@/lib/live-data/template-live-data';
import { usePosMenuItems } from '@/lib/menu/use-pos-menu-items';
import { menuSourceConfigured } from '@/lib/menu/device-menu';
import { normalizeMenuName } from '@/lib/menu/menu-matching';
import { useBoardTextRestore } from './use-board-text-restore';
import {
  boardLangOf,
  countMenuBindings,
  designerPosPayload,
  glassLabelsFor,
  parseMenuBindings,
  resolvedBindingText,
  resolveMenuBindings,
  stripBindingTokens,
  type MenuBindings,
  type ResolvedMenuBindings,
} from '@/lib/menu/resolve-menu-bindings';
import { useGymMedia } from './fitness/use-gym-media';
import { buildSafeDesignerSrcdoc } from '@/lib/designer-safe-srcdoc';
import { registerKioskFrame, unregisterKioskFrame } from '@/lib/kiosk-frame-registry';
// Launch Sprint FEEDS domain (2026-07-01) — real RSS/Atom + ICS backend for
// RSSWidget / CalendarWidget. See use-live-feed.ts for the auth-model note
// (no JWT — this hits the public, SSRF-guarded /api/v1/feeds/* endpoints so
// it works identically in the authed builder preview AND the unauthed player).
import { useLiveRssFeed, useLiveIcsFeed } from './use-live-feed';
// SEC-006 (2026-09-04) — the WEBPAGE widget's static (SSR) mode is the only
// caller of the server's Chromium renderer, which is no longer reachable
// anonymously. See WebpageWidget below and lib/render-capability.ts.
import { renderCapabilityParam } from '@/lib/render-capability';
import type { FeedItem, CalendarFeedEvent } from './feed-types';
import { formatCalendarEventDate, formatCalendarEventTime, sortCalendarEventsForScreen } from './calendar-feed-format';
// ════════════════════════════════════════════════════════════════════════
// LAZY WIDGET FAMILIES (P1-1, 2026-09-03 — efficiency audit, "Player bundle").
//
// These 427 symbols were 159 static imports of 159 widget modules, which is why
// every surface that mounts WidgetPreview — the player, the builder, the
// gallery — downloaded ONE 3.37 MB chunk holding the entire widget catalog.
// They are now lazy proxies (widget-families.tsx / lazy-widget.tsx): identical
// call sites, identical props, one chunk per family, fetched only when a
// manifest actually names that widget. The original per-family comments moved
// in here with their symbols.
//
// ⚠ NEVER turn one of these back into a direct `from './<family>'` import —
// a single static edge pulls that family's chunk back into the renderer
// island for every screen in the fleet.
// ════════════════════════════════════════════════════════════════════════
import {
  // NEW AUTOGENERATED IMPORTS
  // → ./themes/gym-pe
  GymPEText, GymPEWeather, GymPEBellSchedule, GymPEAnnouncement, GymPETicker,
  // → ./themes/principals-office
  PrincipalsOfficeLogo, PrincipalsOfficeText, PrincipalsOfficeClock, PrincipalsOfficeAnnouncement,
  PrincipalsOfficeRichText, PrincipalsOfficeTicker,
  // → ./themes/office-dashboard
  OfficeDashboardLogo, OfficeDashboardText, OfficeDashboardClock, OfficeDashboardAnnouncement,
  OfficeDashboardStaff, OfficeDashboardCalendar, OfficeDashboardTicker,
  // AUTOGENERATED IMPORTS
  // → ./themes/back-to-school
  BackToSchoolText, BackToSchoolClock, BackToSchoolAnnouncement, BackToSchoolCalendar,
  BackToSchoolStaff, BackToSchoolCountdown, BackToSchoolLogo, BackToSchoolTicker,
  BackToSchoolWeather, BackToSchoolImageCarousel,
  // → ./themes/bus-loop
  BusLoopText, BusLoopClock, BusLoopTicker, BusLoopWeather, BusLoopAnnouncement, BusLoopCalendar,
  // → ./themes/diner-chalkboard
  DinerChalkboardText, DinerChalkboardClock, DinerChalkboardLunchMenu, DinerChalkboardAnnouncement,
  DinerChalkboardCountdown, DinerChalkboardTicker, DinerChalkboardCalendar, DinerChalkboardStaff,
  DinerChalkboardLogo, DinerChalkboardWeather, DinerChalkboardImageCarousel,
  // → ./themes/final-chance
  FinalChanceClock, FinalChanceWeather, FinalChanceText, FinalChanceLogo, FinalChanceAnnouncement,
  FinalChanceCalendar, FinalChanceCountdown, FinalChanceStaff, FinalChanceImageCarousel,
  FinalChanceTicker,
  // → ./themes/high-school-athletics
  AthleticsLogo, AthleticsCountdown, AthleticsAnnouncement, AthleticsText, AthleticsTicker,
  // → ./themes/library-quiet
  LibraryQuietText, LibraryQuietClock, LibraryQuietImage, LibraryQuietRichText, LibraryQuietLunch,
  LibraryQuietTicker,
  // → ./themes/middle-school-hall
  MSHallClock, MSHallBellSchedule, MSHallTicker, MSHallAnnouncement, MSHallImageCarousel,
  MSHallWeather, MSHallText, MSHallCountdown, MSHallStaff, MSHallLogo,
  // → ./themes/music-arts
  MusicArtsText, MusicArtsCountdown, MusicArtsRichText, MusicArtsSpotlight, MusicArtsTicker,
  // → ./themes/stem-science
  StemScienceText, StemScienceCountdown, StemScienceRichText, StemScienceImageCarousel,
  StemScienceTicker,
  // → ./themes/sunshine-academy
  SunshineAcademyClock, SunshineAcademyWeather, SunshineAcademyCountdown, SunshineAcademyText,
  SunshineAcademyAnnouncement, SunshineAcademyTicker, SunshineAcademyCalendar,
  SunshineAcademyStaffSpotlight, SunshineAcademyImageCarousel,
  // Two shape-based elementary themes ported from the design-lab mockups.
  // Every widget is a real SVG shape (pennants, speech bubbles, stopwatches,
  // medals, jerseys) — not a rectangle with a background color.
  // → ./themes/rainbow-ribbon
  RainbowRibbonLogo, RainbowRibbonText, RainbowRibbonClock, RainbowRibbonWeather,
  RainbowRibbonCountdown, RainbowRibbonAnnouncement, RainbowRibbonCalendar,
  RainbowRibbonStaffSpotlight, RainbowRibbonImageCarousel, RainbowRibbonTicker,
  // → ./themes/rainbow-animated
  RainbowAnimatedLogo, RainbowAnimatedTitle, RainbowAnimatedClock, RainbowAnimatedWeather,
  RainbowAnimatedCountdown, RainbowAnimatedAnnouncement, RainbowAnimatedStaff,
  RainbowAnimatedBirthdays, RainbowAnimatedTicker,
  // → ./themes/field-day
  FieldDayLogo, FieldDayText, FieldDayClock, FieldDayWeather, FieldDayCountdown,
  FieldDayAnnouncement, FieldDayCalendar, FieldDayStaffSpotlight, FieldDayImageCarousel,
  FieldDayTicker,
  // → ./themes/bulletin-board
  BulletinBoardLogo, BulletinBoardText, BulletinBoardClock, BulletinBoardWeather,
  BulletinBoardCountdown, BulletinBoardAnnouncement, BulletinBoardCalendar,
  BulletinBoardStaffSpotlight, BulletinBoardImageCarousel, BulletinBoardTicker,
  // → ./themes/storybook
  StorybookLogo, StorybookText, StorybookClock, StorybookWeather, StorybookCountdown,
  StorybookAnnouncement, StorybookCalendar, StorybookStaffSpotlight, StorybookImageCarousel,
  StorybookTicker,
  // → ./themes/track-day
  TrackDayLogo, TrackDayText, TrackDayClock, TrackDayWeather, TrackDayCountdown,
  TrackDayAnnouncement, TrackDayCalendar, TrackDayStaffSpotlight, TrackDayImageCarousel,
  TrackDayTicker,
  // → ./themes/scorebug
  ScorebugLogo, ScorebugText, ScorebugClock, ScorebugWeather, ScorebugCountdown,
  ScorebugAnnouncement, ScorebugCalendar, ScorebugStaffSpotlight, ScorebugImageCarousel,
  ScorebugTicker,
  // → ./themes/jumbotron-pro
  JumbotronProLogo, JumbotronProText, JumbotronProClock, JumbotronProWeather,
  JumbotronProCountdown, JumbotronProAnnouncement, JumbotronProCalendar,
  JumbotronProStaffSpotlight, JumbotronProImageCarousel, JumbotronProTicker,
  // 8 generic (theme-agnostic) widgets for launch: QUOTE, STATS,
  // MENU_ITEM, SCOREBOARD, SCHEDULE_GRID, ATTENDANCE, BIRTHDAYS, HONOR_ROLL.
  // → ./themes/GenericWidgets
  QuoteWidget, StatsWidget, MenuItemWidget, ScoreboardWidget, ScheduleGridWidget, AttendanceWidget,
  BirthdaysWidget, HonorRollWidget,
  // → ./AnimatedWelcomeWidget
  AnimatedWelcomeWidget,
  // → ./AnimatedWelcomePortraitWidget
  AnimatedWelcomePortraitWidget,
  // Sprint 13 — sport-bound widget primitives. These read live Game
  // state from <GameStateProvider gameId> wrapped around the template
  // render on /board /ribbon /scorebug; in the builder canvas (no
  // provider) they render the config's `placeholder` instead.
  // → ./sports/SportWidgets
  ScoreHomeWidget, ScoreAwayWidget, GameClockWidget, GameSegmentWidget, GameStatWidget,
  // 2026-07-01 — swim/dive sport split flagship widgets. SWIM_LANE_GRID is
  // the lane/heat/time board; DIVE_LEADERBOARD is the judged running-total
  // leaderboard (diving has NO lanes/clock/splits — a different sport).
  // 2026-07-01 DEPTH PASS — swim/dive widgets #3-6 (relay exchange, splits
  // panel, record line, dive judges panel). See SwimDiveWidgets.tsx header.
  // → ./sports/SwimDiveWidgets
  SwimLaneGridWidget, DiveLeaderboardWidget, SwimRelayExchangeWidget, SwimSplitsPanelWidget,
  SwimRecordLineWidget, DiveJudgesPanelWidget,
  // S6 #288 (2026-07-03) — "Stadium Lane" flagship swim-meet broadcast
  // board (v1 "Broadcast" only — v2/v3 reserved for later). A NEW widget
  // file, not a SwimDiveWidgets reskin, so it doesn't collide with the
  // concurrent no-fake-data sweep on that file. See
  // StadiumMeetBoardWidget.tsx header for the full live-data mapping.
  // → ./sports/StadiumMeetBoardWidget
  StadiumMeetBoardWidget,
  // ── Fitness vertical (Phase 1) — these are the first widgets for a
  // non-EDU vertical. Kept in a dedicated /fitness subdir so the EDU
  // import list up top stays readable + so we can fan these into
  // `variants-register` later without mixing verticals. ──
  // → ./fitness/FitnessMusicPlayerWidget
  FitnessMusicPlayerWidget,
  // → ./fitness/FitnessLiveTVWidget
  FitnessLiveTVWidget,
  // → ./fitness/FitnessAdBannerWidget
  FitnessAdBannerWidget,
  // → ./fitness/FitnessClassScheduleWidget
  FitnessClassScheduleWidget,
  // → ./fitness/FitnessTrainingVideoWidget
  FitnessTrainingVideoWidget,
  // 2026-05-03 — Sprint 8c streaming integrations. New STREAMING widget
  // type backs the gym/bar/restaurant streaming framework: HLS / DASH /
  // iframe playback + scheduled ad overlays. Channels resolve to a
  // playback URL via /streaming/channels/:id (server-side signed URLs
  // for providers that need auth).
  // → ./StreamingWidget
  StreamingWidget,
  // 2026-05-25 monetize-audit — drop-in widget for the "house-only"
  // ad network. Operator-uploaded creatives rotate with sponsor
  // disclosure + optional CTA chip. NOT wired to the paid impression
  // endpoint — running up impression counts for house ads would
  // distort revenue reporting.
  // → ./HouseAdsBannerWidget
  HouseAdsBannerWidget,
  // 2026-05-25 music-overhaul — Spotify-for-Business / Apple Music for
  // Business / SomaFM / NPR / NTS / generic stream. One widget, many
  // source providers, server-resolved station list.
  // → ./MusicPlayerWidget
  MusicPlayerWidget,
  // → ./fitness/FitnessWorkoutTimerWidget
  FitnessWorkoutTimerWidget,
  // → ./fitness/FitnessMotivationalQuoteWidget
  FitnessMotivationalQuoteWidget,
  // → ./fitness/FitnessAppLibraryWidget
  FitnessAppLibraryWidget,
  // 4K themed fitness scenes — full-canvas widgets ported from
  // scratch/design/fitness/01-15.html. One drop-zone fills the canvas;
  // every editable text node has a `data-field` attribute that the
  // auto-form generator in PropertiesPanel picks up via DEFAULTS exports.
  // → ./fitness/FitnessStadiumWidget
  FitnessStadiumWidget,
  // → ./fitness/FitnessIronWidget
  FitnessIronWidget,
  // → ./fitness/FitnessMarqueeWidget
  FitnessMarqueeWidget,
  // → ./fitness/FitnessChannelGuideWidget
  FitnessChannelGuideWidget,
  // → ./fitness/FitnessDiscothequeWidget
  FitnessDiscothequeWidget,
  // → ./fitness/FitnessLockerWidget
  FitnessLockerWidget,
  // → ./fitness/FitnessSplashWidget
  FitnessSplashWidget,
  // → ./fitness/FitnessTelemetryWidget
  FitnessTelemetryWidget,
  // → ./fitness/FitnessCragWidget
  FitnessCragWidget,
  // → ./fitness/FitnessCornermanWidget
  FitnessCornermanWidget,
  // → ./fitness/FitnessRecessWidget
  FitnessRecessWidget,
  // → ./fitness/FitnessReformerWidget
  FitnessReformerWidget,
  // → ./fitness/FitnessTrailheadWidget
  FitnessTrailheadWidget,
  // → ./fitness/FitnessVaultWidget
  FitnessVaultWidget,
  // → ./fitness/FitnessLobbyWidget
  FitnessLobbyWidget,
  // → ./fitness/FitnessStickLauncherWidget
  FitnessStickLauncherWidget,
  // ── Restaurant / QSR vertical (2026-05-02) — menu boards, combos,
  // loyalty, wait-time, specials. Same /restaurant subdir convention as
  // /fitness so the EDU import list above stays uncluttered. ──
  // → ./restaurant/MenuBoardWidget
  MenuBoardWidget,
  // → ./restaurant/ComboCarouselWidget
  ComboCarouselWidget,
  // → ./restaurant/WaitTimeWidget
  WaitTimeWidget,
  // → ./restaurant/LoyaltyTickerWidget
  LoyaltyTickerWidget,
  // → ./restaurant/SpecialsCalloutWidget
  SpecialsCalloutWidget,
  // → ./restaurant/AllergyLegendWidget
  AllergyLegendWidget,
  // ── BAR / nightlife vertical (2026-05-02) — taproom + sports pub +
  // nightclub widgets. Visual DNA: charcoal + amber + neon, hand-drawn
  // chalkboard for cocktails, stadium scoreboard for trivia / game-day.
  // Lives in /bar so the file list stays grouped per vertical. ──
  // → ./bar/TapListWidget
  TapListWidget,
  // → ./bar/CocktailMenuWidget
  CocktailMenuWidget,
  // → ./bar/HappyHourCountdownWidget
  HappyHourCountdownWidget,
  // → ./bar/GameDayScheduleWidget
  GameDayScheduleWidget,
  // → ./bar/EventTonightWidget
  EventTonightWidget,
  // → ./bar/TriviaScoreboardWidget
  TriviaScoreboardWidget,
  // Retail widget imports — paired with the dispatch cases below.
  // Parallel agent shipped these files but ran out of tokens before
  // adding the imports + case statements; finishing now.
  // → ./retail/RetailProductGridWidget
  RetailProductGridWidget,
  // → ./retail/RetailPriceCalloutWidget
  RetailPriceCalloutWidget,
  // → ./retail/RetailSaleCountdownWidget
  RetailSaleCountdownWidget,
  // → ./retail/RetailWayfindingMapWidget
  RetailWayfindingMapWidget,
  // → ./retail/RetailLoyaltyQRWidget
  RetailLoyaltyQRWidget,
  // → ./retail/RetailLookbookCarouselWidget
  RetailLookbookCarouselWidget,
  // → ./retail/RetailStorefrontHoursWidget
  RetailStorefrontHoursWidget,
  // → ./AnimatedWelcomeMiddleWidget
  AnimatedWelcomeMiddleWidget,
  // → ./AnimatedWelcomeHighWidget
  AnimatedWelcomeHighWidget,
  // → ./AnimatedCafeteriaElementaryWidget
  AnimatedCafeteriaElementaryWidget,
  // → ./AnimatedBackgroundWidget
  AnimatedBackgroundWidget,
  // Claude-designed HS lobby pack (2026-04-23). Each scene is a 4K
  // stage from scratch/design/hs/*.html, wrapped in HsStage for
  // transform:scale. Eight themes total; Varsity ships first as the
  // exemplar; the rest land in a follow-up commit.
  // → ./hs/HsVarsityWidget
  HsVarsityWidget,
  // → ./hs/HsBroadcastWidget
  HsBroadcastWidget,
  // → ./hs/HsYearbookWidget
  HsYearbookWidget,
  // → ./hs/HsTerminalWidget
  HsTerminalWidget,
  // → ./hs/HsTransitWidget
  HsTransitWidget,
  // → ./hs/HsGalleryWidget
  HsGalleryWidget,
  // → ./hs/HsBlueprintWidget
  HsBlueprintWidget,
  // → ./hs/HsZineWidget
  HsZineWidget,
  // MS Pack — first port (Arcade), pattern matches HS templates.
  // → ./ms/MsArcadeWidget
  MsArcadeWidget,
  // → ./ms/MsAtlasWidget
  MsAtlasWidget,
  // → ./ms/MsFieldnotesWidget
  MsFieldnotesWidget,
  // → ./ms/MsGreenhouseWidget
  MsGreenhouseWidget,
  // → ./ms/MsHomeroomWidget
  MsHomeroomWidget,
  // → ./ms/MsPaperWidget
  MsPaperWidget,
  // → ./ms/MsPlaylistWidget
  MsPlaylistWidget,
  // → ./ms/MsStudioWidget
  MsStudioWidget,
  // → ./ms/MsArcadePortraitWidget
  MsArcadePortraitWidget,
  // → ./ms/MsAtlasPortraitWidget
  MsAtlasPortraitWidget,
  // → ./ms/MsFieldnotesPortraitWidget
  MsFieldnotesPortraitWidget,
  // → ./ms/MsGreenhousePortraitWidget
  MsGreenhousePortraitWidget,
  // → ./ms/MsHomeroomPortraitWidget
  MsHomeroomPortraitWidget,
  // → ./ms/MsPaperPortraitWidget
  MsPaperPortraitWidget,
  // → ./ms/MsPlaylistPortraitWidget
  MsPlaylistPortraitWidget,
  // → ./ms/MsStudioPortraitWidget
  MsStudioPortraitWidget,
  // 16 templates ported from scratch/design/*.html (4 parallel agents, 2026-04-20).
  // Each widget is a full-screen scene (transform:scale 1920×1080 pattern, live-
  // gated hotspots, ticker-speed helper). See docs/design/TEMPLATE-DESIGN-WORKFLOW-LEGACY.md "Template Design
  // Workflow" for the port rules.
  // → ./AnimatedCafeteriaMiddleWidget
  AnimatedCafeteriaMiddleWidget,
  // → ./AnimatedCafeteriaHighWidget
  AnimatedCafeteriaHighWidget,
  // → ./AnimatedBusBoardWidget
  AnimatedBusBoardWidget,
  // → ./AnimatedMainEntranceWidget
  AnimatedMainEntranceWidget,
  // → ./AnimatedHallwayScheduleWidget
  AnimatedHallwayScheduleWidget,
  // → ./AnimatedBellScheduleWidget
  AnimatedBellScheduleWidget,
  // → ./AnimatedMorningNewsWidget
  AnimatedMorningNewsWidget,
  // → ./AnimatedAchievementShowcaseWidget
  AnimatedAchievementShowcaseWidget,
  // → ./ScrapbookHallwayWidget
  ScrapbookHallwayWidget,
  // Real 4K portrait companions — vertical re-flow at 2160x3840.
  // → ./AnimatedHallwaySchedulePortraitWidget
  AnimatedHallwaySchedulePortraitWidget,
  // → ./AnimatedBellSchedulePortraitWidget
  AnimatedBellSchedulePortraitWidget,
  // → ./AnimatedCafeteriaFoodtruckPortraitWidget
  AnimatedCafeteriaFoodtruckPortraitWidget,
  // Sprint 11i pre-demo wave (2026-04-27): 8 more real 4K portrait widgets
  // dispatched in parallel agent batch. Each is 2160x3840 native, NOT a
  // landscape letterboxed into a vertical frame.
  // → ./AnimatedBusBoardPortraitWidget
  AnimatedBusBoardPortraitWidget,
  // → ./AnimatedMainEntrancePortraitWidget
  AnimatedMainEntrancePortraitWidget,
  // → ./AnimatedMorningNewsPortraitWidget
  AnimatedMorningNewsPortraitWidget,
  // → ./AnimatedAchievementShowcasePortraitWidget
  AnimatedAchievementShowcasePortraitWidget,
  // → ./AnimatedCafeteriaElementaryPortraitWidget
  AnimatedCafeteriaElementaryPortraitWidget,
  // → ./AnimatedWelcomeHighPortraitWidget
  AnimatedWelcomeHighPortraitWidget,
  // → ./hs/HsBlueprintPortraitWidget
  HsBlueprintPortraitWidget,
  // → ./hs/HsVarsityPortraitWidget
  HsVarsityPortraitWidget,
  // Sprint 11i second wave (2026-04-27): the rest of the HS portrait pack
  // + middle-school welcome / cafeteria portrait companions.
  // → ./AnimatedWelcomeMiddlePortraitWidget
  AnimatedWelcomeMiddlePortraitWidget,
  // → ./AnimatedCafeteriaMiddlePortraitWidget
  AnimatedCafeteriaMiddlePortraitWidget,
  // → ./hs/HsBroadcastPortraitWidget
  HsBroadcastPortraitWidget,
  // → ./hs/HsGalleryPortraitWidget
  HsGalleryPortraitWidget,
  // → ./hs/HsTerminalPortraitWidget
  HsTerminalPortraitWidget,
  // → ./hs/HsTransitPortraitWidget
  HsTransitPortraitWidget,
  // → ./hs/HsYearbookPortraitWidget
  HsYearbookPortraitWidget,
  // → ./hs/HsZinePortraitWidget
  HsZinePortraitWidget,
  // Sprint 11i FINAL wave (2026-04-27): 8 themed-cafeteria + hallway
  // portraits — closes out the LETTERBOXED denylist. Catalog is now
  // 100% real-portrait when the preset is marked PORTRAIT.
  // → ./BulletinCafeteriaPortraitWidget
  BulletinCafeteriaPortraitWidget,
  // → ./BulletinHallwayPortraitWidget
  BulletinHallwayPortraitWidget,
  // → ./AnimatedCafeteriaHighPortraitWidget
  AnimatedCafeteriaHighPortraitWidget,
  // → ./AnimatedCafeteriaChalkboardPortraitWidget
  AnimatedCafeteriaChalkboardPortraitWidget,
  // → ./ScrapbookCafeteriaPortraitWidget
  ScrapbookCafeteriaPortraitWidget,
  // → ./ScrapbookHallwayPortraitWidget
  ScrapbookHallwayPortraitWidget,
  // → ./StorybookCafeteriaPortraitWidget
  StorybookCafeteriaPortraitWidget,
  // → ./StorybookHallwayPortraitWidget
  StorybookHallwayPortraitWidget,
  // Sprint 11h pre-launch: drag-drop animations as a generic decoration widget.
  // → ./DecorationWidget
  DecorationWidget,
  // Wave B / editor-crush B2/B5 (2026-07-02) — static SHAPE + ICON elements.
  // → ./ShapeWidget
  ShapeWidget,
  // → ./IconWidget
  IconWidget,
  // Holiday lobby pack — Halloween, Thanksgiving, Christmas, Valentine's,
  // St. Patrick's, Easter × ES/MS/HS. Each renders a designed full-canvas
  // scene from /public/holiday-templates/*.html via iframe (CSS isolation).
  // → ./HolidayWidget
  HolidayWidget,
  // → ./ScrapbookCafeteriaWidget
  ScrapbookCafeteriaWidget,
  // → ./StorybookHallwayWidget
  StorybookHallwayWidget,
  // → ./BulletinHallwayWidget
  BulletinHallwayWidget,
  // → ./StorybookCafeteriaWidget
  StorybookCafeteriaWidget,
  // → ./BulletinCafeteriaWidget
  BulletinCafeteriaWidget,
  // → ./AnimatedCafeteriaChalkboardWidget
  AnimatedCafeteriaChalkboardWidget,
  // → ./AnimatedCafeteriaFoodtruckWidget
  AnimatedCafeteriaFoodtruckWidget,
  // → ./themes/scrapbook
  ScrapbookLogo, ScrapbookText, ScrapbookClock, ScrapbookWeather, ScrapbookCountdown,
  ScrapbookAnnouncement, ScrapbookCalendar, ScrapbookStaffSpotlight, ScrapbookImageCarousel,
  ScrapbookTicker,
  // → ./themes/locker-hallway
  LockerHallwayLogo, LockerHallwayText, LockerHallwayClock, LockerHallwayWeather,
  LockerHallwayCountdown, LockerHallwayAnnouncement, LockerHallwayCalendar,
  LockerHallwayStaffSpotlight, LockerHallwayImageCarousel, LockerHallwayTicker,
  // → ./themes/spirit-rally
  SpiritRallyLogo, SpiritRallyText, SpiritRallyClock, SpiritRallyWeather, SpiritRallyCountdown,
  SpiritRallyAnnouncement, SpiritRallyCalendar, SpiritRallyStaffSpotlight,
  SpiritRallyImageCarousel, SpiritRallyTicker,
  // → ./themes/stem-lab
  StemLabLogo, StemLabText, StemLabClock, StemLabWeather, StemLabCountdown, StemLabAnnouncement,
  StemLabCalendar, StemLabStaffSpotlight, StemLabImageCarousel, StemLabTicker,
  // → ./themes/morning-news
  MorningNewsLogo, MorningNewsText, MorningNewsClock, MorningNewsWeather, MorningNewsCountdown,
  MorningNewsAnnouncement, MorningNewsCalendar, MorningNewsStaffSpotlight,
  MorningNewsImageCarousel, MorningNewsTicker,
  // → ./themes/art-studio
  ArtStudioLogo, ArtStudioText, ArtStudioClock, ArtStudioWeather, ArtStudioCountdown,
  ArtStudioAnnouncement, ArtStudioCalendar, ArtStudioStaffSpotlight, ArtStudioImageCarousel,
  ArtStudioTicker,
  // → ./themes/varsity-athletic
  VarsityAthleticLogo, VarsityAthleticText, VarsityAthleticClock, VarsityAthleticWeather,
  VarsityAthleticCountdown, VarsityAthleticAnnouncement, VarsityAthleticCalendar,
  VarsityAthleticStaffSpotlight, VarsityAthleticImageCarousel, VarsityAthleticTicker,
  // → ./themes/senior-countdown
  SeniorCountdownLogo, SeniorCountdownText, SeniorCountdownClock, SeniorCountdownWeather,
  SeniorCountdownCountdown, SeniorCountdownAnnouncement, SeniorCountdownCalendar,
  SeniorCountdownStaffSpotlight, SeniorCountdownImageCarousel, SeniorCountdownTicker,
  // → ./themes/news-studio-pro
  NewsStudioProLogo, NewsStudioProText, NewsStudioProClock, NewsStudioProWeather,
  NewsStudioProCountdown, NewsStudioProAnnouncement, NewsStudioProCalendar,
  NewsStudioProStaffSpotlight, NewsStudioProImageCarousel, NewsStudioProTicker,
  // → ./themes/campus-quad
  CampusQuadLogo, CampusQuadText, CampusQuadClock, CampusQuadWeather, CampusQuadCountdown,
  CampusQuadAnnouncement, CampusQuadCalendar, CampusQuadStaffSpotlight, CampusQuadImageCarousel,
  CampusQuadTicker,
  // → ./themes/achievement-hall
  AchievementHallLogo, AchievementHallText, AchievementHallClock, AchievementHallWeather,
  AchievementHallCountdown, AchievementHallAnnouncement, AchievementHallCalendar,
  AchievementHallStaffSpotlight, AchievementHallImageCarousel, AchievementHallTicker,
} from './widget-families';
// Sports Wave S2 (2026-07-02) — the per-zone `config.gameId` binding
// (GameStateProvider) + RenderSurfaceContext (the builder-vs-real-screen
// signal the no-fake-data guard needs). See GameStateContext.tsx's
// file-header comment and the WidgetPreview wrapper below.
import { GameStateProvider, RenderSurfaceProvider, useHasAmbientGameProvider } from './sports/GameStateContext';
import { useRenderSurface } from './render-surface';
// Countdown helpers (recurring period support — used by every Countdown variant)
import { resolveCountdownTarget } from './countdown-utils';
import { toCssTextStyleMap } from './text-style-contract';
import { sceneCss } from './scene-css';
import { NativeImageCarousel } from './NativeImageCarousel';
import { resolveCarouselFit } from './carousel-fit';
import { withNestedFieldValues } from './scene-field-keys';

// ═══════════════════════════════════════════════════════════════════════════
// THEME SYSTEM
// Widgets can render a themed variant when config.theme is set. Themes live
// alongside the default implementation — zero breaking change for existing
// templates. To add a new theme: (1) create a *_THEME_NAME component in this
// file, (2) add a case to the theme switch at the top of each widget.
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════
// Helper — resolve relative asset URLs to full URLs
// ═══════════════════════════════════════════════════════
const API_BASE = (typeof window !== 'undefined' && process.env.NEXT_PUBLIC_API_URL)
  ? process.env.NEXT_PUBLIC_API_URL.replace('/api/v1', '')
  : 'http://localhost:8080';

function resolveUrl(url: string | undefined | null): string {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  return `${API_BASE}${url}`;
}

type BellPeriod = { label: string; start: string; end?: string };
type CalendarEvent = { title: string; date: string; color?: string };

const TICKER_SEPARATOR = '     \u2022     ';
const DEFAULT_TICKER_MESSAGES = ['Welcome to our school!', 'Stay tuned for updates', 'Have a great day!'];
const DEFAULT_MENU_LINES = [
  'Monday: Pizza, Garden Salad, Fruit Cup',
  'Tuesday: Chicken Tacos, Spanish Rice',
  'Wednesday: Pasta Bar, Garlic Bread',
  'Thursday: Grilled Chicken, Mashed Potatoes',
  'Friday: Burgers, Fries, Coleslaw',
];
const DEFAULT_BELL_PERIODS: BellPeriod[] = [
  { label: 'Period 1', start: '8:00', end: '8:50' },
  { label: 'Period 2', start: '8:55', end: '9:45' },
  { label: 'Period 3', start: '9:50', end: '10:40' },
  { label: 'Lunch', start: '10:45', end: '11:15' },
  { label: 'Period 4', start: '11:20', end: '12:10' },
  { label: 'Period 5', start: '12:15', end: '1:05' },
  { label: 'Period 6', start: '1:10', end: '2:00' },
];
const DEFAULT_EVENTS: CalendarEvent[] = [
  { title: 'Spring Assembly', date: 'Today, 10:00 AM', color: '#6366f1' },
  { title: 'PTA Meeting', date: 'Tomorrow, 6:30 PM', color: '#f59e0b' },
  { title: 'Science Fair', date: 'This Week', color: '#22c55e' },
  { title: 'Staff Development Day', date: 'Next Week', color: '#ec4899' },
  { title: 'Spring Break Begins', date: 'Soon', color: '#0ea5e9' },
];

/**
 * Phase 3 — pick a sensible default column from a custom-feed row when the
 * operator hasn't chosen one. Prefers the first column whose value is a
 * non-empty, non-purely-numeric string (so a ticker shows "Lincoln HS"
 * rather than an id/score column); falls back to the first non-empty
 * column, then the first key.
 */
function pickDefaultColumn(row: Record<string, string> | undefined): string | null {
  if (!row) return null;
  const keys = Object.keys(row);
  if (keys.length === 0) return null;
  const textual = keys.find((k) => {
    const v = row[k];
    return typeof v === 'string' && v.trim().length > 0 && !/^-?\d+(\.\d+)?$/.test(v.trim());
  });
  if (textual) return textual;
  const nonEmpty = keys.find((k) => typeof row[k] === 'string' && row[k].trim().length > 0);
  return nonEmpty || keys[0];
}

function normalizeTickerMessages(config: any): string[] {
  if (Array.isArray(config.messages)) {
    const messages = config.messages.map((m: unknown) => String(m).trim()).filter(Boolean);
    if (messages.length) return messages;
  }
  if (typeof config.text === 'string' && config.text.trim()) {
    return config.text.split(/\n|\u2022/).map((m: string) => m.trim()).filter(Boolean);
  }
  return DEFAULT_TICKER_MESSAGES;
}

function parseBellLine(line: string): BellPeriod {
  const [labelPart, restPart = ''] = line.split(':');
  const [start = '', end = ''] = restPart.split('-').map((part) => part.trim());
  return {
    label: labelPart?.trim() || 'Period',
    start,
    end: end || undefined,
  };
}

function normalizeBellSchedule(value: unknown): BellPeriod[] {
  if (Array.isArray(value) && value.length) {
    return value.map((p, idx) => ({
      label: String((p as any)?.label || `Period ${idx + 1}`),
      start: String((p as any)?.start || ''),
      end: (p as any)?.end ? String((p as any).end) : undefined,
    }));
  }
  if (typeof value === 'string' && value.trim()) {
    return value.split('\n').filter(Boolean).map(parseBellLine);
  }
  return DEFAULT_BELL_PERIODS;
}

function normalizeMenuLines(value: unknown): string[] {
  if (typeof value === 'string' && value.trim()) return value.split('\n').filter(Boolean);
  return DEFAULT_MENU_LINES;
}

function normalizeCalendarEvents(value: unknown, maxEvents: number): CalendarEvent[] {
  if (Array.isArray(value) && value.length) {
    return value.map((ev, idx) => ({
      title: String((ev as any)?.title || 'Event'),
      date: String((ev as any)?.date || ''),
      color: (ev as any)?.color || DEFAULT_EVENTS[idx % DEFAULT_EVENTS.length]?.color,
    })).slice(0, maxEvents);
  }
  return DEFAULT_EVENTS.slice(0, maxEvents);
}

/** "Jul 5 · 2:00 PM" (timed) or "Jul 5" (all-day) — compact, signage-safe.
 *  Exported for its test only. */
export function formatIcsEventDate(ev: CalendarFeedEvent): string {
  // calendar-feed-format.ts owns the zone rule: an all-day date is printed as
  // the calendar date it is, never shifted into the screen's zone.
  const datePart = formatCalendarEventDate(ev, 'en-US');
  if (!datePart || ev.allDay) return datePart;
  return `${datePart} · ${formatCalendarEventTime(ev, 'en-US')}`;
}

/**
 * Launch Sprint FEEDS domain (2026-07-01) — merges a live ICS feed with the
 * operator's manually-entered `config.events`. MANUAL WINS ON CONFLICT: a
 * manual event whose title matches a live event (case-insensitive) is kept
 * as the manual entry (the operator's own wording/color take precedence);
 * remaining live events are appended chronologically until `maxEvents`.
 *
 * When there are no manual events at all, live events alone are shown (no
 * DEFAULT_EVENTS placeholder — that fallback only applies when NEITHER a
 * feed nor manual entries are configured, handled by the caller choosing
 * `normalizeCalendarEvents` instead of this function when `feedUrl` unset).
 */
function mergeCalendarEvents(
  manualValue: unknown,
  liveEvents: CalendarFeedEvent[] | null,
  maxEvents: number,
): CalendarEvent[] {
  const manual: CalendarEvent[] = Array.isArray(manualValue) && manualValue.length
    ? manualValue.map((ev, idx) => ({
        title: String((ev as any)?.title || 'Event'),
        date: String((ev as any)?.date || ''),
        color: (ev as any)?.color || DEFAULT_EVENTS[idx % DEFAULT_EVENTS.length]?.color,
      }))
    : [];

  if (!liveEvents || !liveEvents.length) {
    return manual.length ? manual.slice(0, maxEvents) : DEFAULT_EVENTS.slice(0, maxEvents);
  }

  const manualTitles = new Set(manual.map((m) => m.title.trim().toLowerCase()));
  const liveAsCalendarEvents: CalendarEvent[] = sortCalendarEventsForScreen(liveEvents)
    .filter((ev) => !manualTitles.has(ev.title.trim().toLowerCase()))
    .map((ev, idx) => ({
      title: ev.title,
      date: formatIcsEventDate(ev),
      color: DEFAULT_EVENTS[idx % DEFAULT_EVENTS.length]?.color,
    }));

  return [...manual, ...liveAsCalendarEvents].slice(0, maxEvents);
}

// ═══════════════════════════════════════════════════════
// Master renderer — picks the right widget by type
// ═══════════════════════════════════════════════════════

// Sports Wave S2 (2026-07-02) — every widgetType that reads
// GameStateContext's `useGameState()`. Used by the WidgetPreview wrapper
// below to decide which zones are eligible for the per-zone
// `config.gameId` → `<GameStateProvider>` wrap (S2-2). Kept as an
// explicit allowlist (not "any widget with a gameId key") so a
// non-sports widget that happens to have a `gameId` field for some
// other reason never gets wrapped by mistake.
// The list lives with the live-data reader so the editor's "CTS" claim and
// this wrap use one definition (lib/live-data/template-live-data.ts).
const GAME_STATE_WIDGET_TYPES = LIVE_GAME_STATE_WIDGET_TYPES;

export function WidgetPreview(props: {
  widgetType: string;
  config: any;
  width: number;   // percentage width of zone
  height: number;  // percentage height of zone
  live?: boolean;  // true on the player page — enables autoplay, iframes, etc.
  // Gallery-grid thumbnail flag. When true, EXTERNAL_HTML boards load with
  // `freeze=1` so their baked shim renders ONE auto-fit frame then kills all
  // timers/animations (near-zero CPU). NEVER set on the player, the builder,
  // or the full-screen preview modal — those render the board fully live.
  freeze?: boolean;
  // Optional inline-edit hook from the template builder (BuilderZone).
  // When provided, widgets that support drag-drop / inline upload can
  // call this to persist a config patch back up to the zone.
  onConfigChange?: (patch: Record<string, any>) => void;
  // Sports Wave S2 (2026-07-02) — set ONLY by the two components that
  // render a REAL screen (apps/web/src/app/player/page.tsx and
  // apps/web/src/components/player/TouchOverlay.tsx). Establishes
  // RenderSurfaceContext so sport widgets with no bound game render a
  // dignified empty/neutral state instead of fabricated sample data —
  // see GameStateContext.tsx's file-header comment for the full
  // rationale. Every other call site (builder canvas, gallery
  // thumbnail, preview modal, App Library config preview) omits this
  // and gets the 'builder' default, unchanged from before this prop
  // existed.
  renderSurface?: 'player';
}) {
  const { widgetType, config, renderSurface } = props;
  const cfg = withNestedFieldValues(widgetType, config || {});

  // Per-zone game binding (S2-2). A sports widget with an explicit
  // `config.gameId` and NO ambient <GameStateProvider> already wrapping
  // it (the normal /board /ribbon /scorebug case, where the WHOLE
  // template shares one ambient provider) gets its own provider for
  // that specific game — so an operator can drop a scoreboard element
  // onto an ordinary signage template (no ambient provider at all) and
  // point it at a specific game via the PropertiesPanel's "Bind to
  // game" picker, independent of whatever screen/playlist it ends up
  // scheduled to. An ambient provider (already the right game, or
  // deliberately wrapping the whole board) always wins over a stale
  // per-zone gameId.
  const gameId = typeof cfg.gameId === 'string' ? cfg.gameId.trim() : '';
  const hasAmbientProvider = useHasAmbientGameProvider();
  // A zone switched to a hand-typed board (`dataMode: 'manual'`, K-12 launch
  // audit F29) never reads a game, so a gameId left over from live mode must
  // not keep a 750 ms poll running on the player for data nobody renders.
  const wrapInGameProvider = !!gameId && !hasAmbientProvider && GAME_STATE_WIDGET_TYPES.has(widgetType) && cfg.dataMode !== 'manual';

  // Both wraps are independent and compose — a real player rendering a
  // gameId-bound zone gets BOTH: the RenderSurfaceContext (irrelevant
  // once the GameStateProvider below supplies a real ambient snapshot,
  // but still correct to set) AND the per-zone GameStateProvider. Order
  // doesn't matter since useGameState() always prefers a real ambient
  // snapshot over the RenderSurface-driven phantom.
  let node = <WidgetPreviewInner {...props} config={cfg} />;
  if (hasCurrentWeather(widgetType, cfg)) {
    node = <CurrentWeatherBoundary config={cfg} frozen={props.freeze}>{node}</CurrentWeatherBoundary>;
  }
  if (wrapInGameProvider) {
    node = <GameStateProvider gameId={gameId}>{node}</GameStateProvider>;
  }
  if (renderSurface) {
    node = <RenderSurfaceProvider surface={renderSurface}>{node}</RenderSurfaceProvider>;
  }
  // A translated element carries its language and writing direction
  // (lib/board-text-direction.ts). `display: contents` adds no box, so layout is
  // untouched; the widget inherits `dir` (Arabic lays out right to left) and `lang`.
  // Elements never translated have neither key and render exactly as before.
  const textDirection = readTextDirection(cfg);
  if (textDirection) {
    node = (
      <div data-text-direction="" dir={textDirection.dir} lang={textDirection.lang} style={{ display: 'contents' }}>
        {node}
      </div>
    );
  }
  return node;
}

/**
 * The variant catalog, behind its own chunk (P1-1, 2026-09-03).
 *
 * `variants-register` is boot-time registration for the BUILDER'S PICKER: it
 * pulls in the whole v2 widget pack and every variant tile. A live screen only
 * needs it when a zone's config actually names a `variant`, which most
 * templates never do — so it is no longer on any static path. `templates/page`
 * and `VariantPicker` still import it directly for the picker itself.
 *
 * Normalised to `{}` because this module exports nothing: it is imported for
 * its registration side effect, and `loadWidgetChunk` only needs a non-null
 * settled value to mean "armed".
 */
const loadVariantsRegistry: WidgetChunkLoader = () =>
  import('./variants-register').then(() => ({}));

/**
 * TEST SUPPORT — arm the variant registry up front.
 *
 * Same reason as `warmAllWidgetFamilies()` in widget-families.tsx: a suite
 * that renders a `config.variant` zone and asserts on its DOM in the same tick
 * would otherwise assert against an empty container, which is a false green
 * rather than a pass. Awaiting this makes `VariantDispatch` resolve on FIRST
 * render, exactly as it does on a warmed screen — the real code path, nothing
 * stubbed. Never call it from application code.
 */
export function warmVariantRegistry(): Promise<unknown> {
  return loadWidgetChunk(loadVariantsRegistry);
}

// ════════════════════════════════════════════════════════════════════════
// VARIANT SUBSTITUTION — when the picked style cannot be resolved
//
// `config.variant` is the operator's CHOICE, persisted on the TemplateZone.
// When the registry has no usable entry for it (id renamed, pack dropped, an
// import/sanitize round-trip ate it) the renderer still has to show
// SOMETHING — a blank wall screen is worse than a substitute, and the player
// rules say a degraded path degrades, it never blanks. But a substitute that
// LOOKS like a deliberate choice is a content-integrity bug: the operator
// picks widget A and the screen shows widget B, with nothing anywhere saying
// so. Three rules, all load-bearing:
//
//   1. LOG every substitution, naming the id that was lost and what rendered
//      instead. Deduped per (id, type) so a 40-zone 4K board logs once, not
//      once per zone per frame.
//   2. NEVER rewrite `config.variant` to the substitute's id. The saved id is
//      the only surviving record of what was asked for; overwrite it and the
//      evidence goes with it.
//   3. Tell the BUILDER, never the PLAYER. An author staring at a canvas must
//      not be told "this is the style you picked" — so the builder gets a
//      corner badge. A wall display has nobody to tell and nothing to click,
//      so it gets the substitute clean, exactly as before. Gallery thumbnails
//      (`freeze`) stay clean too — the grid is a picture, not an editor.
// ════════════════════════════════════════════════════════════════════════

/** (id ⇢ type) pairs already reported, so the log stays one line per fault. */
const reportedVariantSubstitutions = new Set<string>();

function reportVariantSubstitution(
  variantId: string | undefined,
  widgetType: string,
  reason: 'unknown-id' | 'no-renderer' | 'variant-lost' | 'no-variants-registered',
) {
  const key = `${reason}:${variantId ?? ''}:${widgetType}`;
  if (reportedVariantSubstitutions.has(key)) return;
  reportedVariantSubstitutions.add(key);
  if (reason === 'no-variants-registered') {
    // eslint-disable-next-line no-console
    console.error(
      `[widget-variant] a ${widgetType} zone resolved to NOTHING — that type ` +
      `has zero registered variants, so this zone renders blank on a screen ` +
      `and a "pick a style" prompt in the builder. Its pack never shipped, ` +
      `or the registration was dropped.`,
    );
    return;
  }
  const what = reason === 'variant-lost'
    ? `a ${widgetType} zone carries NO config.variant`
    : reason === 'no-renderer'
      ? `variant id "${variantId}" is registered but has no renderer`
      : `variant id "${variantId}" is not in the variant registry`;
  // eslint-disable-next-line no-console
  console.error(
    `[widget-variant] ${what} — this zone is rendering a SUBSTITUTE, not the ` +
    `style that was picked. The zone's saved config.variant is unchanged. ` +
    `Fix by restoring the registration or re-picking a style in the builder.`,
  );
}

/**
 * Builder-only marker over a zone rendering a substitute.
 *
 * Never reaches the player or a frozen gallery thumbnail (callers gate on
 * `live`/`freeze`), so the Taurus surface is untouched — but the badge still
 * uses two physical sides only, never four, because a 4-side inline style
 * object re-serializes to the `inset` shorthand (apps/web/CLAUDE.md rule #10).
 */
function SubstitutedVariantFrame({ title, children }: { title: string; children: ReactElement | null }) {
  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      {children}
      <div
        title={title}
        style={{
          ...editorChromeBadgeStyle('top-right', 2, 2),
          maxWidth: editorChromeShare(90), padding: '1px 5px', borderRadius: 3,
          background: '#b91c1c', color: '#fff',
          font: '600 9px/1.4 system-ui, sans-serif', letterSpacing: 0.2,
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          pointerEvents: 'none', zIndex: 9999,
        }}
      >
        Missing style
      </div>
    </div>
  );
}

/**
 * Renders the registered variant for `variantId`, or `fallback` when the
 * registry has no usable entry for it.
 *
 * Renders NOTHING until the registry chunk is armed. That wait is deliberate:
 * falling through to the type dispatch early would paint the WRONG widget for
 * a frame and then swap it — a visible flicker of un-themed content on a wall
 * screen. A blank zone for one chunk fetch is the honest state.
 */
function VariantDispatch({ variantId, widgetType, cfg, compact, live, freeze, onConfigChange, fallback }: {
  variantId: string;
  widgetType: string;
  cfg: any;
  compact: boolean;
  live?: boolean;
  freeze?: boolean;
  onConfigChange?: (patch: Record<string, any>) => void;
  fallback: ReactElement | null;
}) {
  const armed = useWidgetChunk(loadVariantsRegistry);
  if (!armed) return null;
  const v = getVariant(variantId);
  // 2026-05-10 — `previewOnly` variants use their `render` ONLY for
  // the picker tile thumbnail; the canvas renders via the normal
  // WidgetRenderer switch dispatch below so the operator's actual
  // config (urls, assetUrl, transition, intervalSec) applies. Without
  // this gate, the basic content variants (image-basic, image-
  // carousel-basic, video-basic, video-carousel-basic, webpage-basic)
  // froze the canvas at their thumbnail tile no matter what asset
  // the operator picked.
  if (v && v.render && !v.previewOnly) {
    const Render = v.render;
    // Pass the merged config + onConfigChange so the variant renderer
    // sees both the operator's edits AND can write back via inline
    // edit (EditableText, double-click on data-field nodes). Without
    // onConfigChange threaded through, EditableText's `canEdit` flag
    // goes false and click-to-edit silently no-ops — the partner
    // reported "inline editing doesnt work at all" and this was the
    // root cause for every variant-rendered widget (which is most of
    // the canvas, since dragging a variant tile sets cfg.variant).
    //
    // 2026-05-02 — also forward `live`. The v2 widget pack gates
    // expensive work (weather fetches, animations beyond keyframes,
    // confetti spawn) on `live` — without this passthrough, every
    // v2 widget rendered as if in thumbnail mode, even when the
    // player was actually running. Backwards-compatible for
    // existing variants that ignore the prop.
    return <Render config={cfg} compact={compact} live={live} onConfigChange={onConfigChange} />;
  }
  // A `previewOnly` variant falling through is the DOCUMENTED, correct path
  // (see the gate above) — the type dispatch is its real canvas renderer, not
  // a substitute. Everything else that lands here is a broken reference: the
  // id resolved to nothing, or to an entry whose renderer went missing.
  if (v && v.previewOnly) return fallback;
  reportVariantSubstitution(variantId, widgetType, v ? 'no-renderer' : 'unknown-id');
  if (live || freeze) return fallback;
  return (
    <SubstitutedVariantFrame
      title={
        `This zone's saved style "${variantId}" ${v ? 'has no renderer' : 'is not in the variant registry'}. ` +
        `You are looking at the default ${widgetType} widget, not that style. ` +
        `Pick a style to replace it — the saved id has not been changed.`
      }
    >
      {fallback}
    </SubstitutedVariantFrame>
  );
}

function WidgetPreviewInner(props: {
  widgetType: string;
  config: any;
  width: number;
  height: number;
  live?: boolean;
  freeze?: boolean;
  onConfigChange?: (patch: Record<string, any>) => void;
}) {
  const cfg = props.config || {};
  const compact = props.height < 20 || props.width < 25;
  const fallback = <WidgetTypeDispatch {...props} />;

  // Variant-registry dispatch — partner reported: drag the Dark Pill
  // clock variant onto the canvas, get the default ClockWidget
  // rendering instead. Root cause: variant tiles set
  // `cfg.variant = 'clock-dark-pill'` on the zone, but the per-widget
  // dispatch below only checks `config.theme` not `config.variant`.
  // The variant's `render` component (e.g. ClockDarkPill) is what
  // the picker thumbnail uses; render it here too if a variant is
  // selected so the canvas matches the thumbnail exactly.
  if (!cfg.variant) return fallback;
  return (
    <VariantDispatch
      variantId={cfg.variant}
      widgetType={props.widgetType}
      cfg={cfg}
      compact={compact}
      live={props.live}
      freeze={props.freeze}
      onConfigChange={props.onConfigChange}
      fallback={fallback}
    />
  );
}

function WidgetTypeDispatch({ widgetType, config, width, height, live, freeze, onConfigChange }: {
  widgetType: string;
  config: any;
  width: number;
  height: number;
  live?: boolean;
  freeze?: boolean;
  onConfigChange?: (patch: Record<string, any>) => void;
}) {
  const cfg = config || {};
  const compact = height < 20 || width < 25;

  switch (widgetType) {
    // Phase D2.8 + D2.9 — TOUCH_POINT is the canonical interactive-
    // zone widget. The variant in config picks the visual:
    //   - 'hotspot' (or unset) → invisible (BuilderZone draws a
    //     dashed editor-time overlay, runtime is transparent)
    //   - 'arrow-right'/'arrow-left'/'arrow-up'/'arrow-down' → visible
    //     directional button, ideal for "Next" / "Back" navigation
    //   - 'circle' → filled circle ("press here" indicator)
    //   - 'square' → rounded-square button with optional label
    //   - 'tap-prompt' → "Tap to continue" button with hand icon
    // Tap detection is identical across variants — every TOUCH_POINT
    // zone is captured by the zone's onClick handler in the player.
    case 'TOUCH_POINT':  return <TouchPointWidget config={cfg} />;
    case 'CLOCK':        return <ClockWidget config={cfg} compact={compact} />;
    case 'WEATHER':      return <WeatherWidget config={cfg} compact={compact} />;
    case 'COUNTDOWN':    return <CountdownWidget config={cfg} compact={compact} onConfigChange={onConfigChange} />;
    case 'TEXT':         return <TextWidget config={cfg} onConfigChange={onConfigChange} />;
    case 'RICH_TEXT':    return <TextWidget config={cfg} onConfigChange={onConfigChange} />;
    case 'ANNOUNCEMENT': return <AnnouncementWidget config={cfg} compact={compact} onConfigChange={onConfigChange} />;
    case 'TICKER':       return <TickerWidget config={cfg} />;
    case 'BELL_SCHEDULE': return <BellScheduleWidget config={cfg} compact={compact} />;
    case 'LUNCH_MENU':   return <LunchMenuWidget config={cfg} compact={compact} />;
    case 'CALENDAR':     return <CalendarWidget config={cfg} compact={compact} />;
    case 'STAFF_SPOTLIGHT': return <StaffSpotlightWidget config={cfg} compact={compact} onConfigChange={onConfigChange} />;
    case 'IMAGE':        return <ImageWidget config={cfg} />;
    case 'IMAGE_CAROUSEL': return <ImageCarouselWidget config={cfg} />;
    case 'VIDEO':        return <VideoWidget config={cfg} live={live} />;
    // 2026-05-09 — multi-video rotator. Operator-asked parity with
    // IMAGE_CAROUSEL. Reads cfg.assetUrls + intervalMs identical to
    // the photo carousel; transition ON the timer, NOT on video-end,
    // so users get predictable timing the same as every other CMS.
    case 'VIDEO_CAROUSEL': return <VideoCarouselWidget config={cfg} live={live} />;
    // 2026-05-03 — Sprint 8c streaming integrations. Widget wraps
    // HLS / DASH / iframe playback + scheduled ad overlay. Channel
    // metadata + signed playback URL are pre-resolved by the API
    // (apps/api/src/streaming/) so this renderer just plays.
    case 'STREAMING':    return <StreamingWidget config={cfg} live={live} />;
    // 2026-05-25 monetize-audit — House ads (operator's own creatives).
    // Different from STREAMING ad overlay: this is a STANDALONE widget
    // the operator drops on a template — the streaming-widget ads
    // overlay an existing video; this one IS the content.
    case 'HOUSE_AD_BANNER': return <HouseAdsBannerWidget config={cfg} live={live} />;
    // 2026-05-25 music-overhaul — venue background music. SomaFM (free,
    // public), NPR local-station finder, NTS (free, public), Apple /
    // Spotify for Business (placeholder until OAuth lands), generic
    // Icecast / Shoutcast / M3U8 stream.
    case 'MUSIC_PLAYER':    return <MusicPlayerWidget config={cfg} live={live} />;
    case 'LOGO':         return <LogoWidget config={cfg} />;
    case 'WEBPAGE': {
      const page = <WebpageWidget config={cfg} live={live} />;
      const deck = live ? slidesDeckUrl(cfg.url) : null;
      return deck ? <GoogleSlidesDeck key={deck} url={deck} refreshMs={Number(cfg.refreshIntervalMs) || 0} still={page} /> : page;
    }
    // 2026-09-28 — Website Tabs: N pasted sites behind a finger-sized tab
    // bar, locked to those sites. Native WebView on our app, sandboxed
    // iframes elsewhere; the builder gets a preview card, never a frame.
    case 'WEBSITE_TABS': return <WebsiteTabsWidget config={cfg} live={live} />;
    // 2026-05-16 — EXTERNAL_HTML: a self-contained HTML template
    // (3840×2160 signage / HS-district pack) served from our own
    // /public/templates/ tree. ONE widget type backs ALL ~78 of
    // those templates — each preset just points cfg.url at a
    // different file. The iframe is sandboxed, so a malformed
    // template can only break its own frame, never the dashboard
    // (this is the exact crash class that took the template
    // dashboard down before — a preset whose widgetType had no
    // renderer / a component that threw at import time).
    case 'EXTERNAL_HTML': return <ExternalHtmlWidget config={cfg} freeze={freeze} />;
    case 'RSS_FEED':     return <RSSWidget config={cfg} compact={compact} />;
    case 'SOCIAL_FEED':  return <SocialFeedWidget config={cfg} live={live} />;
    case 'PLAYLIST':     return <PlaylistWidget config={cfg} />;
    // Sprint 11h — drag-drop decorations (confetti, ribbon, balloons,
    // clouds, sparkles, ticker, neon-buzz, pulse-glow). Pure
    // CSS keyframes, no data sources, auto-scales to any zone size.
    case 'DECORATION':   return <DecorationWidget config={cfg} />;
    // Wave B / editor-crush B2/B5 (2026-07-02) — static design elements.
    // SHAPE = rect/pill/circle/triangle/star/line/arrow via config.shape;
    // ICON = lucide icon by config.icon name. Both plain SVG → crisp at
    // LED scale + Taurus-Chromium-83-safe. No data sources.
    case 'SHAPE':        return <ShapeWidget config={cfg} />;
    case 'ICON':         return <IconWidget config={cfg} />;
    // Holiday lobby pack — 6 holidays × 3 grade levels = 18 templates,
    // imported from the design HTML zip. Each is a full-canvas themed
    // scene (Halloween haunted lobby, Christmas North Pole, etc).
    case 'HOLIDAY':      return <HolidayWidget config={cfg} />;
    // Generic category widgets (theme-agnostic).
    case 'QUOTE':        return <QuoteWidget config={cfg} onConfigChange={onConfigChange} />;
    case 'STATS':        return <StatsWidget config={cfg} />;
    case 'MENU_ITEM':    return <MenuItemWidget config={cfg} onConfigChange={onConfigChange} />;
    case 'SCOREBOARD':   return <ScoreboardWidget config={cfg} onConfigChange={onConfigChange} />;
    // ── Sprint 13 sport-bound primitives (live game state) ──
    case 'SCORE_HOME':    return <ScoreHomeWidget config={cfg} />;
    case 'SCORE_AWAY':    return <ScoreAwayWidget config={cfg} />;
    case 'GAME_CLOCK':    return <GameClockWidget config={cfg} />;
    case 'GAME_SEGMENT':  return <GameSegmentWidget config={cfg} />;
    case 'GAME_STAT':     return <GameStatWidget config={cfg} />;
    case 'SWIM_LANE_GRID':    return <SwimLaneGridWidget config={cfg} />;
    case 'DIVE_LEADERBOARD':  return <DiveLeaderboardWidget config={cfg} />;
    case 'SWIM_RELAY_EXCHANGE': return <SwimRelayExchangeWidget config={cfg} />;
    case 'SWIM_SPLITS_PANEL':   return <SwimSplitsPanelWidget config={cfg} />;
    case 'SWIM_RECORD_LINE':    return <SwimRecordLineWidget config={cfg} />;
    case 'DIVE_JUDGES_PANEL':   return <DiveJudgesPanelWidget config={cfg} />;
    case 'STADIUM_MEET_BOARD':  return <StadiumMeetBoardWidget config={cfg} />;
    case 'SCHEDULE_GRID': return <ScheduleGridWidget config={cfg} />;
    case 'ATTENDANCE':   return <AttendanceWidget config={cfg} />;
    case 'BIRTHDAYS':    return cfg.theme === 'rainbow-animated' ? <RainbowAnimatedBirthdays config={cfg} /> : <BirthdaysWidget config={cfg} />;
    case 'HONOR_ROLL':   return <HonorRollWidget config={cfg} />;
    // ── Touch / Interactive (Sprint 4) ──────────────────────────
    case 'TOUCH_BUTTON':     return <TouchButtonWidget config={cfg} />;
    case 'TOUCH_MENU':       return <TouchMenuWidget config={cfg} />;
    case 'ROOM_FINDER':      return <RoomFinderWidget config={cfg} />;
    case 'ON_SCREEN_KEYBOARD': return <OnScreenKeyboardWidget config={cfg} />;
    case 'WAYFINDING_MAP':   return <WayfindingMapWidget config={cfg} />;
    case 'QUICK_POLL':       return <QuickPollWidget config={cfg} />;
    // ── Animated full-screen scenes (one widget = whole template) ──
    case 'ANIMATED_WELCOME':              return <AnimatedWelcomeWidget config={cfg} live={live} />;
    case 'ANIMATED_WELCOME_PORTRAIT':     return <AnimatedWelcomePortraitWidget config={cfg} live={live} />;
    case 'ANIMATED_WELCOME_MS':           return <AnimatedWelcomeMiddleWidget config={cfg} live={live} />;
    case 'ANIMATED_WELCOME_HS':           return <AnimatedWelcomeHighWidget config={cfg} live={live} />;
    case 'ANIMATED_WELCOME_HS_PORTRAIT':  return <AnimatedWelcomeHighPortraitWidget config={cfg} live={live} />;
    case 'ANIMATED_WELCOME_MS_PORTRAIT':  return <AnimatedWelcomeMiddlePortraitWidget config={cfg} live={live} />;
    // Claude-designed HS pack:
    case 'HS_VARSITY':                    return <HsVarsityWidget config={cfg} live={live} />;
    case 'HS_VARSITY_PORTRAIT':           return <HsVarsityPortraitWidget config={cfg} live={live} />;
    case 'HS_BROADCAST':                  return <HsBroadcastWidget config={cfg} live={live} />;
    case 'HS_BROADCAST_PORTRAIT':         return <HsBroadcastPortraitWidget config={cfg} live={live} />;
    case 'HS_YEARBOOK':                   return <HsYearbookWidget config={cfg} live={live} />;
    case 'HS_YEARBOOK_PORTRAIT':          return <HsYearbookPortraitWidget config={cfg} live={live} />;
    case 'HS_TERMINAL':                   return <HsTerminalWidget config={cfg} live={live} />;
    case 'HS_TERMINAL_PORTRAIT':          return <HsTerminalPortraitWidget config={cfg} live={live} />;
    case 'HS_TRANSIT':                    return <HsTransitWidget config={cfg} live={live} />;
    case 'HS_TRANSIT_PORTRAIT':           return <HsTransitPortraitWidget config={cfg} live={live} />;
    case 'HS_GALLERY':                    return <HsGalleryWidget config={cfg} live={live} />;
    case 'HS_GALLERY_PORTRAIT':           return <HsGalleryPortraitWidget config={cfg} live={live} />;
    case 'HS_BLUEPRINT':                  return <HsBlueprintWidget config={cfg} live={live} />;
    case 'HS_BLUEPRINT_PORTRAIT':         return <HsBlueprintPortraitWidget config={cfg} live={live} />;
    case 'HS_ZINE':                       return <HsZineWidget config={cfg} live={live} />;
    case 'HS_ZINE_PORTRAIT':              return <HsZinePortraitWidget config={cfg} live={live} />;
    // MS pack:
    case 'MS_ARCADE':                     return <MsArcadeWidget config={cfg} live={live} />;
    case 'MS_ATLAS':                      return <MsAtlasWidget config={cfg} live={live} />;
    case 'MS_FIELDNOTES':                 return <MsFieldnotesWidget config={cfg} live={live} />;
    case 'MS_GREENHOUSE':                 return <MsGreenhouseWidget config={cfg} live={live} />;
    case 'MS_HOMEROOM':                   return <MsHomeroomWidget config={cfg} live={live} />;
    case 'MS_PAPER':                      return <MsPaperWidget config={cfg} live={live} />;
    case 'MS_PLAYLIST':                   return <MsPlaylistWidget config={cfg} live={live} />;
    case 'MS_STUDIO':                     return <MsStudioWidget config={cfg} live={live} />;
    // ── MS pack — portrait variants (2160×3840) ──
    case 'MS_ARCADE_PORTRAIT':            return <MsArcadePortraitWidget config={cfg} live={live} />;
    case 'MS_ATLAS_PORTRAIT':             return <MsAtlasPortraitWidget config={cfg} live={live} />;
    case 'MS_FIELDNOTES_PORTRAIT':        return <MsFieldnotesPortraitWidget config={cfg} live={live} />;
    case 'MS_GREENHOUSE_PORTRAIT':        return <MsGreenhousePortraitWidget config={cfg} live={live} />;
    case 'MS_HOMEROOM_PORTRAIT':          return <MsHomeroomPortraitWidget config={cfg} live={live} />;
    case 'MS_PAPER_PORTRAIT':             return <MsPaperPortraitWidget config={cfg} live={live} />;
    case 'MS_PLAYLIST_PORTRAIT':          return <MsPlaylistPortraitWidget config={cfg} live={live} />;
    case 'MS_STUDIO_PORTRAIT':            return <MsStudioPortraitWidget config={cfg} live={live} />;
    case 'ANIMATED_CAFETERIA':            return <AnimatedCafeteriaElementaryWidget config={cfg} live={live} />;
    case 'ANIMATED_CAFETERIA_PORTRAIT':   return <AnimatedCafeteriaElementaryPortraitWidget config={cfg} live={live} />;
    case 'ANIMATED_CAFETERIA_MS':         return <AnimatedCafeteriaMiddleWidget config={cfg} live={live} />;
    case 'ANIMATED_CAFETERIA_MS_PORTRAIT': return <AnimatedCafeteriaMiddlePortraitWidget config={cfg} live={live} />;
    case 'ANIMATED_CAFETERIA_HS':         return <AnimatedCafeteriaHighWidget config={cfg} live={live} />;
    case 'ANIMATED_CAFETERIA_HS_PORTRAIT': return <AnimatedCafeteriaHighPortraitWidget config={cfg} live={live} />;
    case 'ANIMATED_CAFETERIA_CHALKBOARD': return <AnimatedCafeteriaChalkboardWidget config={cfg} live={live} />;
    case 'ANIMATED_CAFETERIA_CHALKBOARD_PORTRAIT': return <AnimatedCafeteriaChalkboardPortraitWidget config={cfg} live={live} />;
    case 'ANIMATED_CAFETERIA_FOODTRUCK':  return <AnimatedCafeteriaFoodtruckWidget config={cfg} live={live} />;
    case 'ANIMATED_CAFETERIA_FOODTRUCK_PORTRAIT': return <AnimatedCafeteriaFoodtruckPortraitWidget config={cfg} live={live} />;
    case 'ANIMATED_BUS_BOARD':            return <AnimatedBusBoardWidget config={cfg} live={live} />;
    case 'ANIMATED_BUS_BOARD_PORTRAIT':   return <AnimatedBusBoardPortraitWidget config={cfg} live={live} />;
    case 'ANIMATED_MAIN_ENTRANCE':        return <AnimatedMainEntranceWidget config={cfg} live={live} />;
    case 'ANIMATED_MAIN_ENTRANCE_PORTRAIT': return <AnimatedMainEntrancePortraitWidget config={cfg} live={live} />;
    case 'ANIMATED_HALLWAY_SCHEDULE':     return <AnimatedHallwayScheduleWidget config={cfg} live={live} />;
    case 'ANIMATED_HALLWAY_SCHEDULE_PORTRAIT': return <AnimatedHallwaySchedulePortraitWidget config={cfg} live={live} />;
    case 'ANIMATED_BELL_SCHEDULE':        return <AnimatedBellScheduleWidget config={cfg} live={live} />;
    case 'ANIMATED_BELL_SCHEDULE_PORTRAIT': return <AnimatedBellSchedulePortraitWidget config={cfg} live={live} />;
    case 'ANIMATED_MORNING_NEWS':         return <AnimatedMorningNewsWidget config={cfg} live={live} />;
    case 'ANIMATED_MORNING_NEWS_PORTRAIT': return <AnimatedMorningNewsPortraitWidget config={cfg} live={live} />;
    case 'ANIMATED_ACHIEVEMENT_SHOWCASE': return <AnimatedAchievementShowcaseWidget config={cfg} live={live} />;
    case 'ANIMATED_ACHIEVEMENT_SHOWCASE_PORTRAIT': return <AnimatedAchievementShowcasePortraitWidget config={cfg} live={live} />;
    case 'SCRAPBOOK_HALLWAY':             return <ScrapbookHallwayWidget config={cfg} live={live} />;
    case 'SCRAPBOOK_HALLWAY_PORTRAIT':    return <ScrapbookHallwayPortraitWidget config={cfg} live={live} />;
    case 'SCRAPBOOK_CAFETERIA':           return <ScrapbookCafeteriaWidget config={cfg} live={live} />;
    case 'SCRAPBOOK_CAFETERIA_PORTRAIT':  return <ScrapbookCafeteriaPortraitWidget config={cfg} live={live} />;
    case 'STORYBOOK_HALLWAY':             return <StorybookHallwayWidget config={cfg} live={live} />;
    case 'STORYBOOK_HALLWAY_PORTRAIT':    return <StorybookHallwayPortraitWidget config={cfg} live={live} />;
    case 'STORYBOOK_CAFETERIA':           return <StorybookCafeteriaWidget config={cfg} live={live} />;
    case 'STORYBOOK_CAFETERIA_PORTRAIT':  return <StorybookCafeteriaPortraitWidget config={cfg} live={live} />;
    case 'BULLETIN_HALLWAY':              return <BulletinHallwayWidget config={cfg} live={live} />;
    case 'BULLETIN_HALLWAY_PORTRAIT':     return <BulletinHallwayPortraitWidget config={cfg} live={live} />;
    case 'BULLETIN_CAFETERIA':            return <BulletinCafeteriaWidget config={cfg} live={live} />;
    case 'BULLETIN_CAFETERIA_PORTRAIT':   return <BulletinCafeteriaPortraitWidget config={cfg} live={live} />;
    case 'ANIMATED_BACKGROUND':           return <AnimatedBackgroundWidget config={cfg} />;
    // ── Fitness vertical widgets ──
    case 'FITNESS_MUSIC_PLAYER':          return <FitnessMusicPlayerWidget config={cfg} live={live} />;
    case 'FITNESS_LIVE_TV':               return <FitnessLiveTVWidget config={cfg} live={live} />;
    case 'FITNESS_AD_BANNER':             return <FitnessAdBannerWidget config={cfg} live={live} />;
    case 'FITNESS_CLASS_SCHEDULE':        return <FitnessClassScheduleWidget config={cfg} live={live} />;
    case 'FITNESS_TRAINING_VIDEO':        return <FitnessTrainingVideoWidget config={cfg} live={live} />;
    case 'FITNESS_WORKOUT_TIMER':         return <FitnessWorkoutTimerWidget config={cfg} live={live} />;
    case 'FITNESS_MOTIVATIONAL_QUOTE':    return <FitnessMotivationalQuoteWidget config={cfg} live={live} />;
    case 'FITNESS_APP_LIBRARY':           return <FitnessAppLibraryWidget config={cfg} live={live} />;
    case 'FITNESS_STICK_LAUNCHER':        return <FitnessStickLauncherWidget config={cfg} live={live} />;
    // 4K themed fitness scenes — full-canvas widgets that ship as single
    // dropping presets (analogous to the K-12 MS_* and HS_* themed scenes).
    // Editable hotspots via THEMED_WIDGET_FIELDS / DEFAULTS export.
    case 'FITNESS_STADIUM':               return <FitnessStadiumWidget config={cfg} />;
    case 'FITNESS_IRON':                  return <FitnessIronWidget config={cfg} />;
    case 'FITNESS_MARQUEE':               return <FitnessMarqueeWidget config={cfg} />;
    case 'FITNESS_CHANNEL_GUIDE':         return <FitnessChannelGuideWidget config={cfg} />;
    case 'FITNESS_DISCOTHEQUE':           return <FitnessDiscothequeWidget config={cfg} />;
    case 'FITNESS_LOCKER':                return <FitnessLockerWidget config={cfg} />;
    case 'FITNESS_SPLASH':                return <FitnessSplashWidget config={cfg} />;
    case 'FITNESS_TELEMETRY':             return <FitnessTelemetryWidget config={cfg} />;
    case 'FITNESS_CRAG':                  return <FitnessCragWidget config={cfg} />;
    case 'FITNESS_CORNERMAN':             return <FitnessCornermanWidget config={cfg} />;
    case 'FITNESS_RECESS':                return <FitnessRecessWidget config={cfg} />;
    case 'FITNESS_REFORMER':              return <FitnessReformerWidget config={cfg} />;
    case 'FITNESS_TRAILHEAD':             return <FitnessTrailheadWidget config={cfg} />;
    case 'FITNESS_VAULT':                 return <FitnessVaultWidget config={cfg} />;
    case 'FITNESS_LOBBY':                 return <FitnessLobbyWidget config={cfg} />;
    // ── Restaurant / QSR vertical widgets ──
    case 'RESTAURANT_MENU_BOARD':         return <MenuBoardWidget config={cfg} live={live} />;
    case 'RESTAURANT_COMBO_CAROUSEL':     return <ComboCarouselWidget config={cfg} live={live} />;
    case 'RESTAURANT_WAIT_TIME':          return <WaitTimeWidget config={cfg} live={live} />;
    case 'RESTAURANT_LOYALTY_TICKER':     return <LoyaltyTickerWidget config={cfg} live={live} />;
    case 'RESTAURANT_SPECIALS_CALLOUT':   return <SpecialsCalloutWidget config={cfg} live={live} />;
    case 'RESTAURANT_ALLERGY_LEGEND':     return <AllergyLegendWidget config={cfg} live={live} />;
    // ── BAR / nightlife vertical widgets ──
    case 'BAR_TAP_LIST':                  return <TapListWidget config={cfg} live={live} />;
    case 'BAR_COCKTAIL_MENU':             return <CocktailMenuWidget config={cfg} live={live} />;
    case 'BAR_HAPPY_HOUR_COUNTDOWN':      return <HappyHourCountdownWidget config={cfg} live={live} />;
    case 'BAR_GAME_DAY_SCHEDULE':         return <GameDayScheduleWidget config={cfg} live={live} />;
    case 'BAR_EVENT_TONIGHT':             return <EventTonightWidget config={cfg} live={live} />;
    case 'BAR_TRIVIA_SCOREBOARD':         return <TriviaScoreboardWidget config={cfg} live={live} />;
    // 2026-05-03 — RETAIL widget dispatch (parallel agent shipped the
    // widgets but ran out of tokens before wiring them here, so the 7
    // retail templates were rendering as the EMPTY placeholder. Adding
    // the cases finishes the wire-up so retail tenants actually see
    // their templates render.
    case 'RETAIL_PRODUCT_GRID':           return <RetailProductGridWidget config={cfg} live={live} />;
    case 'RETAIL_PRICE_CALLOUT':          return <RetailPriceCalloutWidget config={cfg} live={live} />;
    case 'RETAIL_SALE_COUNTDOWN':         return <RetailSaleCountdownWidget config={cfg} live={live} />;
    case 'RETAIL_WAYFINDING_MAP':         return <RetailWayfindingMapWidget config={cfg} live={live} />;
    case 'RETAIL_LOYALTY_QR':             return <RetailLoyaltyQRWidget config={cfg} live={live} />;
    // 2026-09-11 — a REAL scannable code, for every vertical. RETAIL_LOYALTY_QR
    // above draws a decorative SVG pattern that only becomes scannable if the
    // operator pastes an externally-generated image; these two generate the
    // code on the device from the bundled `qrcode` lib, so they work offline.
    case 'QR_CODE':                       return <QrCodeWidgetMeasured config={cfg} />;
    case 'WIFI_GUEST_ACCESS':             return <QrCodeWidgetMeasured config={{ ...cfg, mode: 'wifi' }} />;
    // 2026-09-12 — the venue's REAL Google rating + reviews, replacing the
    // `comingSoon` Apps tile that built an empty SOCIAL_FEED. No `sample` prop
    // is passed here on purpose: only the catalogue tile below supplies one,
    // so a canvas or player zone can never render invented reviews.
    case 'GOOGLE_REVIEWS':                return <GoogleReviewsWidgetMeasured config={cfg} />;
    case 'RETAIL_LOOKBOOK_CAROUSEL':      return <RetailLookbookCarouselWidget config={cfg} live={live} />;
    case 'RETAIL_STOREFRONT_HOURS':       return <RetailStorefrontHoursWidget config={cfg} live={live} />;
    // v2 canonical-only types (CORPORATE / HEALTHCARE / WORSHIP /
    // HOSPITALITY / RETAIL / CHART / CELEBRATION / BACKGROUND /
    // LIVE_DATA) — these have no single hard-coded renderer; every
    // tile in their pack registers under the canonical type and is
    // selected via `cfg.variant`, dispatched at the top of this
    // function. Reaching the switch means the variant was LOST
    // (config sanitized, variant id renamed, or an AI/import pipeline
    // emitted a bare canonical type with no variant — see the
    // re-sanitize round-trip class of bugs).
    //
    // 2026-06-27 — the old behavior here was a dead-end dark "Pick a
    // style" box. On the live PLAYER (`live`) there is no picker, so a
    // CORPORATE/HEALTHCARE/WORSHIP/HOSPITALITY zone whose variant was
    // lost rendered a slab of slate that an operator can never fix from
    // the display. Per-vertical beta finding: these read as costumes.
    // Fix: resolve the FIRST registered variant for this type from the
    // registry and render its real Component with merged defaults — so a
    // lost-variant zone shows real, branded content instead of a
    // placeholder. The "needs a style" hint is kept ONLY for the
    // builder (no `live`) and ONLY when the type genuinely has zero
    // registered variants (a never-shipped pack), so the operator still
    // gets a signal rather than a silent blank.
    case 'CELEBRATION':
    case 'HEALTHCARE':
    case 'CORPORATE':
    case 'HOSPITALITY':
    case 'WORSHIP':
    case 'CHART':
    case 'RETAIL':
    case 'BACKGROUND':
    case 'LIVE_DATA': {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { listVariants } = require('./variants') as typeof import('./variants');
      // Prefer a non-previewOnly variant (real canvas renderer); fall
      // back to the first registered variant for the type.
      const candidates = listVariants({ widgetType });
      const sub = candidates.find(v => !v.previewOnly && v.render) || candidates[0];
      if (sub && sub.render && !sub.previewOnly) {
        const Render = sub.render;
        // Merge the variant's seed defaults UNDER the operator's existing
        // config so any edits already made (e.g. a renamed sermon title)
        // survive.
        //
        // 2026-09-11 — the `variant: sub.id` stamp that used to ride on this
        // object is GONE. It claimed to make "the next render take the fast
        // top-of-function path", which it never did: `merged` is a local, the
        // zone's saved config is untouched, and WidgetPreviewInner re-reads
        // props.config every render, so the stamp only ever reached the
        // substitute's own props. All it actually achieved was handing that
        // substitute a config asserting the operator had picked it — and one
        // refactor that writes a whole config back (instead of a patch, which
        // is what onConfigChange takes today) would have laundered a variant
        // id nobody chose straight into the database. `config.variant` now
        // always reads back exactly what was persisted.
        const merged = { ...(sub.defaultConfig || {}), ...cfg };
        // A RESOLVED `previewOnly` variant reaching here is the documented
        // fallthrough (VariantDispatch sends it on purpose — this branch is
        // its canvas renderer), not a substitution. Zero such variants exist
        // under a canonical-only type today; the check keeps the log from
        // crying wolf the day one is registered.
        const chosen = cfg.variant ? getVariant(cfg.variant) : undefined;
        if (!chosen?.previewOnly) {
          reportVariantSubstitution(cfg.variant, widgetType, cfg.variant ? 'unknown-id' : 'variant-lost');
        }
        const rendered = <Render config={merged} compact={compact} live={live} onConfigChange={onConfigChange} />;
        // `cfg.variant` set ⇒ VariantDispatch is the caller and already owns
        // the badge for this zone; don't stack a second one.
        if (live || freeze || cfg.variant) return rendered;
        return (
          <SubstitutedVariantFrame
            title={
              `This ${widgetType} zone has no style saved on it, so it is showing ` +
              `"${sub.name}" as a stand-in. Pick a style to make it stick.`
            }
          >
            {rendered}
          </SubstitutedVariantFrame>
        );
      }
      // Last resort — only the builder ever sees this; the player never
      // shows a "pick a style" prompt (there's nothing to click on a
      // display). On the player, an unresolvable canonical type renders
      // nothing rather than a confusing slab.
      //
      // 2026-09-11 — that blank IS the honest render (this type has zero
      // registered variants, so there is no widget to substitute), but it
      // used to be silent, which is how a zone can be dark on a wall for
      // days with nothing anywhere naming it. Log it: the pixels are
      // unchanged, the diagnosis is no longer missing.
      reportVariantSubstitution(cfg.variant, widgetType, 'no-variants-registered');
      if (live) return null;
      return (
        <div style={{ position: 'relative', width: '100%', height: '100%', background: '#0f172a' }}>
          <div data-editor-chrome="pick-style" style={{
            ...editorChromeLayerStyle(), display: 'flex',
            alignItems: 'center', justifyContent: 'center',
            color: '#94a3b8', fontSize: 13,
            fontFamily: 'system-ui, sans-serif', textAlign: 'center', padding: 16,
          }}>
            Pick a {String(widgetType).toLowerCase().replace(/_/g, ' ')} style
          </div>
        </div>
      );
    }
    default:             return null;
  }
}

// ═══════════════════════════════════════════════════════
// CLOCK — Real-time with timezone support
// ═══════════════════════════════════════════════════════

function ClockWidget({ config, compact }: { config: any; compact: boolean }) {
  if (config.theme === 'principals-office') return <PrincipalsOfficeClock config={config} compact={compact} />;
  if (config.theme === 'office-dashboard') return <OfficeDashboardClock config={config} compact={compact} />;
  if (config.theme === 'back-to-school') return <BackToSchoolClock config={config} />;
  if (config.theme === 'bus-loop') return <BusLoopClock config={config} />;
  if (config.theme === 'diner-chalkboard') return <DinerChalkboardClock config={config} />;
  if (config.theme === 'rainbow-animated') return <RainbowAnimatedClock config={config} />;
  if (config.theme === 'rainbow-ribbon') return <RainbowRibbonClock config={config} compact={compact} />;
  if (config.theme === 'field-day') return <FieldDayClock config={config} compact={compact} />;
  if (config.theme === 'bulletin-board') return <BulletinBoardClock config={config} compact={compact} />;
  if (config.theme === 'storybook') return <StorybookClock config={config} compact={compact} />;
  if (config.theme === 'scrapbook') return <ScrapbookClock config={config} compact={compact} />;
  if (config.theme === 'track-day') return <TrackDayClock config={config} compact={compact} />;
  if (config.theme === 'scorebug') return <ScorebugClock config={config} compact={compact} />;
  if (config.theme === 'jumbotron-pro') return <JumbotronProClock config={config} compact={compact} />;
  if (config.theme === 'locker-hallway') return <LockerHallwayClock config={config} compact={compact} />;
  if (config.theme === 'spirit-rally') return <SpiritRallyClock config={config} compact={compact} />;
  if (config.theme === 'stem-lab') return <StemLabClock config={config} compact={compact} />;
  if (config.theme === 'morning-news') return <MorningNewsClock config={config} compact={compact} />;
  if (config.theme === 'art-studio') return <ArtStudioClock config={config} compact={compact} />;
  if (config.theme === 'varsity-athletic') return <VarsityAthleticClock config={config} compact={compact} />;
  if (config.theme === 'senior-countdown') return <SeniorCountdownClock config={config} compact={compact} />;
  if (config.theme === 'news-studio-pro') return <NewsStudioProClock config={config} compact={compact} />;
  if (config.theme === 'campus-quad') return <CampusQuadClock config={config} compact={compact} />;
  if (config.theme === 'achievement-hall') return <AchievementHallClock config={config} compact={compact} />;
  if (config.theme === 'final-chance') return <FinalChanceClock config={config} />;
  if (config.theme === 'library-quiet') return <LibraryQuietClock config={config} />;
  if (config.theme === 'middle-school-hall') return <MSHallClock config={config} />;
  if (config.theme === 'sunshine-academy') return <SunshineAcademyClock config={config} compact={compact} />;
  // Theme router — render a themed variant if requested
  if (config.theme === 'sunny-meadow') return <SunnyMeadowClock config={config} compact={compact} />;

  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const tz = config.timezone || undefined; // e.g. "America/Chicago"
  const is24 = config.format === '24h';

  // Use Intl to get timezone-aware values
  const fmt = (opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-US', { ...opts, timeZone: tz }).format(now);

  const rawHour = parseInt(fmt({ hour: 'numeric', hour12: false }), 10);
  const ampm = rawHour >= 12 ? 'PM' : 'AM';
  const hours = is24 ? rawHour : (rawHour % 12 || 12);
  const mins = fmt({ minute: '2-digit' }).padStart(2, '0');
  const secs = fmt({ second: '2-digit' }).padStart(2, '0');
  // Date format honors the panel `dateFormat` select (long / short /
  // weekday / numeric / iso). 'long' stays the legacy default so
  // existing templates render exactly as before.
  const dateFormat = config.dateFormat || 'long';
  const dateStr = (() => {
    switch (dateFormat) {
      case 'short':
        return fmt({ weekday: 'short', month: 'short', day: 'numeric' });
      case 'weekday':
        return fmt({ weekday: 'long' });
      case 'numeric':
        return fmt({ month: 'numeric', day: 'numeric', year: 'numeric' });
      case 'iso':
        // YYYY-MM-DD — strip separators from numeric and pad.
        return (() => {
          const y = fmt({ year: 'numeric' });
          const m = fmt({ month: '2-digit' });
          const d = fmt({ day: '2-digit' });
          return `${y}-${m}-${d}`;
        })();
      case 'long':
      default:
        return fmt({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    }
  })();

  const color = config.color || '#1e293b';
  const bg = config.bgColor || 'transparent';

  // Show timezone abbreviation if explicitly set. A zone the PLAYER filled in
  // as the screen's default (2026-10-24, `_timeZoneDefaulted` — see
  // app/player/screenTimeZone.ts) is applied to the time but not labelled, so
  // a clock that never showed "PDT" before keeps its look.
  const tzLabel = tz && config._timeZoneDefaulted !== true ? fmt({ timeZoneName: 'short' }).split(', ').pop() : null;

  return (
    <div className="absolute top-0 right-0 bottom-0 left-0 flex flex-col items-center justify-center overflow-hidden" style={{ backgroundColor: bg }}>
      <div className="flex items-baseline gap-[0.1em] tabular-nums" style={{ color }}>
        <span style={{ fontSize: compact ? '1.8em' : '3.5em', fontWeight: 800, letterSpacing: '-0.02em', lineHeight: 1 }}>
          {hours}:{mins}
        </span>
        <span style={{ fontSize: compact ? '0.7em' : '1.2em', fontWeight: 600, opacity: 0.4 }}>{secs}</span>
        {!is24 && <span style={{ fontSize: compact ? '0.6em' : '1em', fontWeight: 700, opacity: 0.5, marginLeft: '0.15em' }}>{ampm}</span>}
      </div>
      {!compact && (
        <div style={{ fontSize: '0.65em', fontWeight: 500, opacity: 0.45, marginTop: '0.3em', color, letterSpacing: '0.05em' }}>
          {dateStr}
        </div>
      )}
      {tzLabel && !compact && (
        <div style={{ fontSize: '0.45em', fontWeight: 600, opacity: 0.35, marginTop: '0.15em', color, letterSpacing: '0.08em', textTransform: 'uppercase' as const }}>
          {tzLabel}
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════
// WEATHER — current-hour forecast via MET Norway (free, no key)
// ═══════════════════════════════════════════════════════

// WMO weather code → description + icon + gradient
// Shared weather helpers now live in ./weather-api so that a theme can
// use them WITHOUT importing this file — see that module's header for why
// that cycle had to go. Re-exported here because they were exported from
// this module before and other code still imports them from it.
import { getWMO, fetchWeather, WEATHER_CACHE_MS as CACHE_MS } from './weather-api';
import { useLiveWeather } from './use-live-weather';
import { SampleStamp } from './v2/_shared/live-data-truth';
import { readTextDirection } from '@/lib/board-text-direction';
import { editorChromeBadgeStyle, editorChromeLayerStyle, editorChromeShare } from './editor-chrome';
import { resolveImageAlt } from './image-alt';
export { getWMO, fetchWeather } from './weather-api';

function WeatherWidget({ config, compact }: { config: any; compact: boolean }) {
  if (config.theme === 'gym-pe') return <GymPEWeather config={config} compact={compact} />;
  if (config.theme === 'back-to-school') return <BackToSchoolWeather config={config} />;
  if (config.theme === 'bus-loop') return <BusLoopWeather config={config} />;
  if (config.theme === 'diner-chalkboard') return <DinerChalkboardWeather config={config} />;
  if (config.theme === 'rainbow-animated') return <RainbowAnimatedWeather config={config} />;
  if (config.theme === 'rainbow-ribbon') return <RainbowRibbonWeather config={config} compact={compact} />;
  if (config.theme === 'field-day') return <FieldDayWeather config={config} compact={compact} />;
  if (config.theme === 'bulletin-board') return <BulletinBoardWeather config={config} compact={compact} />;
  if (config.theme === 'storybook') return <StorybookWeather config={config} compact={compact} />;
  if (config.theme === 'scrapbook') return <ScrapbookWeather config={config} compact={compact} />;
  if (config.theme === 'track-day') return <TrackDayWeather config={config} compact={compact} />;
  if (config.theme === 'scorebug') return <ScorebugWeather config={config} compact={compact} />;
  if (config.theme === 'jumbotron-pro') return <JumbotronProWeather config={config} compact={compact} />;
  if (config.theme === 'locker-hallway') return <LockerHallwayWeather config={config} compact={compact} />;
  if (config.theme === 'spirit-rally') return <SpiritRallyWeather config={config} compact={compact} />;
  if (config.theme === 'stem-lab') return <StemLabWeather config={config} compact={compact} />;
  if (config.theme === 'morning-news') return <MorningNewsWeather config={config} compact={compact} />;
  if (config.theme === 'art-studio') return <ArtStudioWeather config={config} compact={compact} />;
  if (config.theme === 'varsity-athletic') return <VarsityAthleticWeather config={config} compact={compact} />;
  if (config.theme === 'senior-countdown') return <SeniorCountdownWeather config={config} compact={compact} />;
  if (config.theme === 'news-studio-pro') return <NewsStudioProWeather config={config} compact={compact} />;
  if (config.theme === 'campus-quad') return <CampusQuadWeather config={config} compact={compact} />;
  if (config.theme === 'achievement-hall') return <AchievementHallWeather config={config} compact={compact} />;
  if (config.theme === 'final-chance') return <FinalChanceWeather config={config} />;
  if (config.theme === 'middle-school-hall') return <MSHallWeather config={config} />;
  if (config.theme === 'sunshine-academy') return <SunshineAcademyWeather config={config} compact={compact} />;
  // Theme router — render a themed variant if requested
  if (config.theme === 'sunny-meadow') return <SunnyMeadowWeather config={config} compact={compact} />;

  const location = config.location || config.zipCode || '';
  const units = String(config.units || 'imperial').toLowerCase();
  const isCelsius = units === 'metric' || units === 'celsius' || units === 'c';
  const unit = isCelsius ? '°C' : '°F';
  const [weather, setWeather] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchWeather(location, isCelsius).then(data => {
      if (!cancelled) { setWeather(data); setLoading(false); }
    });
    // Refresh every 15 minutes
    const t = setInterval(() => {
      fetchWeather(location, isCelsius).then(data => {
        if (!cancelled) setWeather(data);
      });
    }, CACHE_MS);
    return () => { cancelled = true; clearInterval(t); };
  }, [location, isCelsius]);

  const wmo = getWMO(weather?.weatherCode ?? 0);
  const WeatherIcon = wmo.icon;
  const gradient = weather ? wmo.gradient : 'linear-gradient(135deg, #3b82f6, #1d4ed8, #6366f1)';

  // Loading / error state
  if (loading || !weather) {
    return (
      <div className="absolute top-0 right-0 bottom-0 left-0 flex items-center justify-center overflow-hidden" style={{ background: gradient }}>
        <div className="absolute -top-6 -right-6 w-24 h-24 bg-white/10 rounded-full" />
        <div className="flex flex-col items-center gap-1">
          <Cloud style={{ width: '2em', height: '2em', color: 'rgba(255,255,255,0.4)', animation: 'pulse 2s ease-in-out infinite' }} />
          <span style={{ fontSize: '0.5em', color: 'rgba(255,255,255,0.6)', fontWeight: 600 }}>
            {!location ? 'Set a weather location' : loading ? 'Loading weather...' : 'Weather temporarily unavailable'}
          </span>
        </div>
        <style>{sceneCss(`@keyframes pulse { 0%,100% { opacity:0.4 } 50% { opacity:1 } }`)}</style>
      </div>
    );
  }

  return (
    <div className="absolute top-0 right-0 bottom-0 left-0 flex overflow-hidden" style={{ background: gradient }}>
      {/* Decorative circles */}
      <div className="absolute -top-6 -right-6 w-24 h-24 bg-white/10 rounded-full" />
      <div className="absolute bottom-4 -left-4 w-16 h-16 bg-white/5 rounded-full" />

      <div className="relative flex-1 flex flex-col justify-center px-[8%] py-[5%]">
        <div className="flex items-center gap-[4%]">
          <div className="shrink-0">
            <WeatherIcon style={{
              width: compact ? '1.5em' : '2.8em', height: compact ? '1.5em' : '2.8em',
              color: wmo.iconColor, filter: `drop-shadow(0 0 8px ${wmo.glow})`,
            }} />
          </div>
          <div>
            <div className="flex items-start">
              <span style={{ fontSize: compact ? '2em' : '3.2em', fontWeight: 800, color: 'white', lineHeight: 1 }}>{weather.temp}</span>
              <span style={{ fontSize: compact ? '0.7em' : '1em', fontWeight: 600, color: 'rgba(255,255,255,0.7)', marginTop: '0.2em' }}>{unit}</span>
            </div>
            {!compact && (
              <div style={{ fontSize: '0.6em', color: 'rgba(255,255,255,0.7)', fontWeight: 500, marginTop: '0.1em' }}>{wmo.label}</div>
            )}
          </div>
        </div>
        {!compact && (
          <>
            <div className="flex items-center gap-[6%] mt-[5%]">
              <div className="flex items-center gap-[2%]">
                <MapPin style={{ width: '0.6em', height: '0.6em', color: 'rgba(255,255,255,0.5)' }} />
                <span data-field="location" style={{ fontSize: '0.55em', color: 'rgba(255,255,255,0.7)', fontWeight: 500 }}>{weather.locationName}</span>
              </div>
              <span style={{ fontSize: '0.5em', color: 'rgba(255,255,255,0.5)' }}>24h H:{weather.high ?? '—'}° L:{weather.low ?? '—'}°</span>
            </div>
            <div className="flex items-center gap-[8%] mt-[3%]">
              <div className="flex items-center gap-[2%]">
                <Droplets style={{ width: '0.45em', height: '0.45em', color: 'rgba(255,255,255,0.4)' }} />
                <span style={{ fontSize: '0.42em', color: 'rgba(255,255,255,0.5)', fontWeight: 500 }}>{weather.humidity ?? '—'}%</span>
              </div>
              <div className="flex items-center gap-[2%]">
                <Wind style={{ width: '0.45em', height: '0.45em', color: 'rgba(255,255,255,0.4)' }} />
                <span style={{ fontSize: '0.42em', color: 'rgba(255,255,255,0.5)', fontWeight: 500 }}>{weather.wind ?? '—'} mph</span>
              </div>
              <div className="flex items-center gap-[2%]">
                <Thermometer style={{ width: '0.45em', height: '0.45em', color: 'rgba(255,255,255,0.4)' }} />
                <span style={{ fontSize: '0.42em', color: 'rgba(255,255,255,0.5)', fontWeight: 500 }}>Feels {weather.feelsLike ?? '—'}°</span>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════
// COUNTDOWN — Animated flip-style countdown
// ═══════════════════════════════════════════════════════

function CountdownWidget({ config, compact, onConfigChange }: { config: any; compact: boolean; onConfigChange?: (patch: Record<string, any>) => void }) {
  if (config.theme === 'back-to-school') return <BackToSchoolCountdown config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'diner-chalkboard') return <DinerChalkboardCountdown config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'rainbow-animated') return <RainbowAnimatedCountdown config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'rainbow-ribbon') return <RainbowRibbonCountdown config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'field-day') return <FieldDayCountdown config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'bulletin-board') return <BulletinBoardCountdown config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'storybook') return <StorybookCountdown config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'scrapbook') return <ScrapbookCountdown config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'track-day') return <TrackDayCountdown config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'scorebug') return <ScorebugCountdown config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'jumbotron-pro') return <JumbotronProCountdown config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'locker-hallway') return <LockerHallwayCountdown config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'spirit-rally') return <SpiritRallyCountdown config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'stem-lab') return <StemLabCountdown config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'morning-news') return <MorningNewsCountdown config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'art-studio') return <ArtStudioCountdown config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'varsity-athletic') return <VarsityAthleticCountdown config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'senior-countdown') return <SeniorCountdownCountdown config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'news-studio-pro') return <NewsStudioProCountdown config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'campus-quad') return <CampusQuadCountdown config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'achievement-hall') return <AchievementHallCountdown config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'final-chance') return <FinalChanceCountdown config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'high-school-athletics') return <AthleticsCountdown config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'middle-school-hall') return <MSHallCountdown config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'music-arts') return <MusicArtsCountdown config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'stem-science') return <StemScienceCountdown config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'sunshine-academy') return <SunshineAcademyCountdown config={config} compact={compact} onConfigChange={onConfigChange} />;
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // Recurring or single-date target — resolved by countdown-utils
  const resolved = resolveCountdownTarget(config, now);
  const target = resolved?.target ?? new Date(Date.now() + 30 * 86400000);
  const diff = Math.max(0, target.getTime() - now.getTime());
  const days = Math.floor(diff / 86400000);
  const hours = Math.floor((diff % 86400000) / 3600000);
  const mins = Math.floor((diff % 3600000) / 60000);
  const secs = Math.floor((diff % 60000) / 1000);
  const label = config.label || resolved?.label || 'Days Remaining';
  const eyebrow = (config.eyebrow as string | undefined) || '';

  // 2026-05-04 — operator: "fix every countdown widget to work as
  // expected ... can change background color, or font, or size, or
  // anything." Pre-fix the legacy countdown hard-coded its bg + digit
  // colors + label color, so all editor styling fields (cfg.color /
  // cfg.bgColor / cfg.fontFamily / cfg.fontSize) were dead-end fields.
  // Now: each one threads through the right place in the render so
  // the operator sees an immediate visible change.
  const accentColor = config.color || '#475569';
  const digitBg = config.bgColor && config.bgColor !== '' ? null : 'linear-gradient(180deg, #1e293b 0%, #0f172a 100%)';
  const digitTextColor = config.color || 'white';
  const fontFamily = config.fontFamily || undefined;
  const fontSizeOverride = typeof config.fontSize === 'number' ? `${config.fontSize}px` : undefined;
  const containerBg = config.bgColor || 'linear-gradient(135deg, #f8fafc, #e2e8f0)';

  const digitBox = (val: number, lbl: string) => (
    <div className="flex flex-col items-center">
      <div style={{
        // Operator's bgColor pick wins on the digit boxes too — when
        // they pick a brand color the dark default is replaced by a
        // semi-transparent version of their pick so the white digits
        // stay readable. When no override, keep the legacy dark slab.
        background: config.bgColor ? `${config.bgColor}` : digitBg!,
        borderRadius: compact ? 4 : 8,
        padding: compact ? '0.2em 0.4em' : '0.3em 0.6em',
        minWidth: compact ? '1.8em' : '2.5em',
        textAlign: 'center' as const,
        boxShadow: '0 4px 12px rgba(0,0,0,0.3), inset 0 1px 0 rgba(255,255,255,0.1)',
      }}>
        <span style={{
          fontSize: fontSizeOverride ?? (compact ? '1.2em' : '2.2em'),
          fontWeight: 800,
          color: digitTextColor,
          lineHeight: 1,
          fontVariantNumeric: 'tabular-nums',
          fontFamily,
        }}>
          {val.toString().padStart(2, '0')}
        </span>
      </div>
      <span style={{
        fontSize: compact ? '0.35em' : '0.5em',
        fontWeight: 600,
        color: accentColor,
        marginTop: '0.3em',
        textTransform: 'uppercase' as const,
        letterSpacing: '0.08em',
        fontFamily,
      }}>
        {lbl}
      </span>
    </div>
  );

  return (
    <div className="absolute top-0 right-0 bottom-0 left-0 flex flex-col items-center justify-center overflow-hidden" style={{
      background: containerBg,
      fontFamily,
    }}>
      {!compact && eyebrow && (
        <div style={{
          fontSize: '0.45em', fontWeight: 700, color: accentColor, opacity: 0.8,
          marginBottom: '0.3em', textTransform: 'uppercase' as const, letterSpacing: '0.2em',
          fontFamily,
        }}>
          {eyebrow}
        </div>
      )}
      {!compact && (
        <div data-field="label" style={{
          fontSize: '0.6em', fontWeight: 700, color: accentColor,
          marginBottom: '0.6em', textTransform: 'uppercase' as const, letterSpacing: '0.1em',
          whiteSpace: 'pre-wrap' as const,
          fontFamily,
        }}>
          {label}
        </div>
      )}
      <div className="flex items-center" style={{ gap: compact ? '0.3em' : '0.5em' }}>
        {digitBox(days, 'Days')}
        <span style={{ fontSize: compact ? '1em' : '1.8em', fontWeight: 800, color: '#cbd5e1', lineHeight: 1 }}>:</span>
        {digitBox(hours, 'Hrs')}
        <span style={{ fontSize: compact ? '1em' : '1.8em', fontWeight: 800, color: '#cbd5e1', lineHeight: 1 }}>:</span>
        {digitBox(mins, 'Min')}
        {!compact && (
          <>
            <span style={{ fontSize: '1.8em', fontWeight: 800, color: '#cbd5e1', lineHeight: 1 }}>:</span>
            {digitBox(secs, 'Sec')}
          </>
        )}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════
// TEXT — Renders actual styled text
// ═══════════════════════════════════════════════════════

export function TextWidget({ config, onConfigChange }: { config: any; onConfigChange?: (patch: Record<string, any>) => void }) {
  // NOTE: every themed renderer must receive onConfigChange so its
  // EditableText (or data-field) inline-edit hook can write back to
  // config. Earlier this prop was dropped for ~7 themes — partner saw
  // "inline editing doesnt work at all" on chalkboard text. The
  // EditableText `canEdit` gate is `!!configKey && !!onConfigChange`
  // so without it the click handler silently no-op'd.
  if (config.theme === 'gym-pe') return <GymPEText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'principals-office') return <PrincipalsOfficeText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'office-dashboard') return <OfficeDashboardText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'back-to-school') return <BackToSchoolText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'bus-loop') return <BusLoopText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'diner-chalkboard') return <DinerChalkboardText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'rainbow-animated') return <RainbowAnimatedTitle config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'rainbow-ribbon') return <RainbowRibbonText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'field-day') return <FieldDayText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'bulletin-board') return <BulletinBoardText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'storybook') return <StorybookText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'scrapbook') return <ScrapbookText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'track-day') return <TrackDayText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'scorebug') return <ScorebugText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'jumbotron-pro') return <JumbotronProText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'locker-hallway') return <LockerHallwayText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'spirit-rally') return <SpiritRallyText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'stem-lab') return <StemLabText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'morning-news') return <MorningNewsText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'art-studio') return <ArtStudioText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'varsity-athletic') return <VarsityAthleticText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'senior-countdown') return <SeniorCountdownText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'news-studio-pro') return <NewsStudioProText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'campus-quad') return <CampusQuadText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'achievement-hall') return <AchievementHallText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'final-chance') return <FinalChanceText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'high-school-athletics') return <AthleticsText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'middle-school-hall') return <MSHallText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'sunshine-academy') return <SunshineAcademyText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'library-quiet') return config.html ? <LibraryQuietRichText config={config} /> : <LibraryQuietText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'music-arts') return config.html ? <MusicArtsRichText config={config} /> : <MusicArtsText config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'stem-science') return config.html ? <StemScienceRichText config={config} /> : <StemScienceText config={config} onConfigChange={onConfigChange} />;
  // Wave 2 (2026-06-26) — signage-design ENGINE absolute-px path. The art-
  // director engine sizes text in real px (signage scale), not the legacy
  // /16-em fallback. When sizeMode is 'absolute', honor the px verbatim.
  if (config.sizeMode === 'absolute') return <SignageText config={config} />;
  // Owner-reported bug (2026-12-12): a Text widget the operator deliberately
  // emptied came back as "Your text here" in the editor, in Preview and on
  // screens. An explicitly saved string — even '' — is now drawn as saved.
  // Only a content that was NEVER set (no `content` key: older presets and
  // zones) keeps the old sample wording, so no other template changes. A new
  // widget is seeded with its own wording (useBuilderStore seedDefault).
  const explicitlyBlank = typeof config.content === 'string' && config.content === '';
  const content = typeof config.content === 'string' ? config.content : (config.content || 'Your text here');
  // The faint "type here" hint is editor chrome: only when the builder hands
  // us onConfigChange (never in Preview, a thumbnail or on a screen).
  const showEditorHint = explicitlyBlank && !!onConfigChange;
  const fontSize = config.fontSize || 24;
  const fontFamily = config.fontFamily;
  // Owner-reported bug (2026-12-12): one effective alignment for every key
  // the two alignment controls ever wrote (text-alignment.ts).
  const alignment = textWidgetAlignment(config);
  const color = config.color || '#1e293b';
  const bgColor = config.bgColor || 'transparent';
  // Inline format toggles — match Canva's universal toolbar.
  // Each is opt-in (false = use default rendering).
  const bold = config.bold === true;
  const italic = config.italic === true;
  const underline = config.underline === true;
  const strikethrough = config.strikethrough === true;
  const decorations: string[] = [];
  if (underline) decorations.push('underline');
  if (strikethrough) decorations.push('line-through');
  // Line-height multiplier. Canva's range is 0.5-2.5x; we accept the
  // same and clamp here. Default 1.4 preserves the prior look so
  // existing templates render identically until an operator slides it.
  const rawLh = typeof config.lineHeight === 'number' ? config.lineHeight : 1.4;
  const lineHeight = Math.max(0.5, Math.min(2.5, rawLh));

  return (
    <div
      className="absolute top-0 right-0 bottom-0 left-0 flex items-center justify-center p-[5%] overflow-hidden"
      // `borderRadius` — the Brand tab's "Call to action" pill (2026-10-12).
      style={{ backgroundColor: bgColor, borderRadius: typeof config.borderRadius === 'number' ? `${config.borderRadius}px` : config.borderRadius || undefined }}
    >
      <p
        data-field="content"
        style={{
          fontSize: `${Math.min(fontSize / 16, 3)}em`,
          fontFamily: fontFamily || undefined,
          // Default weight is 600 (semibold) for display readability
          // on a wall screen. Bold toggle bumps to 800. No-bold-set
          // keeps the legacy 600 so existing templates don't shift.
          fontWeight: bold ? 800 : 600,
          fontStyle: italic ? 'italic' : 'normal',
          textDecoration: decorations.length ? decorations.join(' ') : 'none',
          color,
          textAlign: alignment as any,
          lineHeight,
          width: '100%',
          wordWrap: 'break-word' as const,
          // Preserve newlines from inline editing — partner reported
          // "i put text below and it kept it on the same line." A bare
          // <p> collapses whitespace by default; pre-wrap keeps the \n
          // characters that the inline-edit handler commits when the
          // user presses Enter.
          whiteSpace: 'pre-wrap' as const,
        }}
        {...(showEditorHint ? { className: 'vos-blank-text-hint' } : {})}
      >
        {content}
      </p>
      {showEditorHint && <BlankTextEditorHint />}
    </div>
  );
}

/**
 * Editor-only hint for an explicitly blank Text widget: a faint, italic "type
 * here" drawn with ::before on the EMPTY paragraph, so it is not text content
 * (inline editing starts from '' and the saved value stays ''), and it
 * vanishes the moment the operator types. Rendered only when TextWidget has
 * onConfigChange, i.e. inside the builder — which always has the intl
 * provider — never in Preview or on a player.
 */
function BlankTextEditorHint() {
  const t = useTranslations('builderPanel');
  const hint = JSON.stringify(t('blankTextHint'));
  return (
    <style>{sceneCss(`.vos-blank-text-hint:empty::before{content:${hint};opacity:0.4;font-style:italic;pointer-events:none}`)}</style>
  );
}

// ═══════════════════════════════════════════════════════
// SIGNAGE TEXT — the @cms/signage-design ENGINE render path (Wave 2)
// ═══════════════════════════════════════════════════════
// The art-director engine emits ABSOLUTE px font sizes (signage scale, derived
// from canvas + viewing distance), a single accent, scrim-aware shadows, and a
// few layout modes (button / card / row). This renderer treats the px as the
// INTENDED size but guarantees the text always FITS its zone via a measure +
// transform:scale safety net — so a long headline, an un-loaded font, or an odd
// canvas can never overflow / overlap a neighbour. (2026-06-27: the live
// "Dodgers vs Giants" board wrapped to 3 lines and clipped to just "vs" because
// Oswald wasn't loaded → a wide serif fallback overflowed the size that fits in
// condensed Oswald.)
//
// The engine picks real typefaces (Oswald / Poppins / Montserrat / Playfair /
// …). They MUST be loaded or the browser substitutes a wide serif and the
// engine's careful sizing breaks — `useSignageFonts` injects the whole engine
// font set once.
//
// TAURUS (apps/web/CLAUDE.md rule #10): positioning is LONGHAND top/right/bottom/left,
// never `inset`; spacing uses per-child margin, never flex `gap`. ResizeObserver
// (Chrome 64+) and FontFaceSet.ready (Chrome 35+) are Chromium-83-safe.

// The full engine typeface set — a mirror of the @cms/signage-design themes.ts
// font pairings. Loaded ONCE, globally, the first time a signage board renders.
const SIGNAGE_FONTS_HREF =
  'https://fonts.googleapis.com/css2?' +
  [
    'family=Inter:wght@400;500;600;700;800;900',
    'family=Oswald:wght@400;500;600;700',
    'family=Poppins:wght@400;500;600;700;800',
    'family=Montserrat:wght@400;500;600;700;800;900',
    'family=Cormorant+Garamond:wght@400;500;600;700',
    'family=Barlow:wght@400;500;600;700;800',
    'family=Playfair+Display:wght@400;500;600;700;800;900',
    'family=Sora:wght@400;500;600;700;800',
    'family=Space+Grotesk:wght@400;500;600;700',
    // 2026-06-28 taste tier — characterful display + non-Inter body faces the
    // re-paired curated themes now use. A family the renderer does NOT load
    // silently falls back to system-ui (the exact 50px-floor bug), so every
    // theme font added in themes.ts MUST be loaded here with the weights it uses.
    'family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600;9..144,700', // minimal-luxury / forest display
    'family=Anton', // neon-sports display (single 400 weight, reads ultra-bold)
    'family=Archivo:wght@400;500;600;700;800;900', // qsr / sky-civic display
    'family=Fredoka:wght@400;500;600;700', // warm-school display
    'family=Source+Serif+4:opsz,wght@8..60,400;8..60,500;8..60,600;8..60,700', // worship body
    'family=Nunito+Sans:opsz,wght@6..12,400;6..12,500;6..12,600;6..12,700', // warm-school / forest body
    'family=Mulish:wght@400;500;600;700;800', // calm-clinic display
    'family=Barlow+Condensed:wght@400;500;600;700', // fresh-fitness display
  ].join('&') +
  '&display=swap';

// CJK + Arabic webfonts — loaded ONCE alongside the Latin set so translated
// boards (AI translate / multilingual signage) render in a KNOWN typeface with
// known metrics instead of whatever the OS substitutes. That matters because
// FitScaler measures the rendered text and scales to fit: an OS fallback (often
// a wide serif) measures DIFFERENTLY than the design font, so the careful
// signage sizing breaks and a Chinese/Arabic headline either overflowed or sat
// tiny. Noto's per-script families have metrics consistent across every OS, so
// the measure is stable. Separate <link> + id from the Latin set: the CJK fonts
// are large, but display:swap means text shows immediately and FitScaler
// re-measures on FontFaceSet.ready. Appended once, never removed (Taurus-safe;
// same React-19 contract as the Latin set — we only detach nodes React owns).
const SIGNAGE_CJK_FONTS_HREF =
  'https://fonts.googleapis.com/css2?' +
  [
    'family=Noto+Sans+SC:wght@400;500;700;900', // Simplified Chinese
    'family=Noto+Sans+TC:wght@400;500;700;900', // Traditional Chinese
    'family=Noto+Sans+JP:wght@400;500;700;900', // Japanese
    'family=Noto+Sans+KR:wght@400;500;700;900', // Korean
    'family=Noto+Naskh+Arabic:wght@400;500;700', // Arabic (RTL)
    'family=Noto+Sans+Hebrew:wght@400;500;700;900', // Hebrew (RTL)
  ].join('&') +
  '&display=swap';

// The fallback chain we append to the engine fontFamily for CJK/Arabic copy so
// the right Noto family resolves the glyphs (the Latin design font has no CJK /
// Arabic glyphs, so without this the browser silently picks an OS font). Order
// is broad-coverage first; the browser uses the first family that has the glyph.
const CJK_ARABIC_FALLBACK_STACK =
  "'Noto Sans SC','Noto Sans TC','Noto Sans JP','Noto Sans KR','Noto Naskh Arabic','Noto Sans Hebrew',sans-serif";

// Unicode ranges. RTL = Arabic (0600–06FF, 0750–077F, 08A0–08FF, FB50–FDFF,
// FE70–FEFF) + Hebrew (0590–05FF, FB1D–FB4F). CJK covers Han / Hiragana /
// Katakana / Hangul / fullwidth + CJK punctuation.
const RTL_RANGE = /[֐-׿؀-ۿݐ-ݿࢠ-ࣿיִ-ﭏﭐ-﷿ﹰ-﻿]/;
const CJK_RANGE =
  /[぀-ヿ㄀-ㄯ㐀-䶿一-鿿豈-﫿가-힯＀-￯]/;

/** True when the string contains any Arabic/Hebrew (right-to-left) characters. */
function isRtlText(s: any): boolean {
  return typeof s === 'string' && RTL_RANGE.test(s);
}

/** True when the string contains any CJK or RTL glyphs that need a Noto fallback. */
function needsIntlFont(s: any): boolean {
  return typeof s === 'string' && (CJK_RANGE.test(s) || RTL_RANGE.test(s));
}

/**
 * Append the CJK/Arabic Noto fallback chain to a fontFamily ONLY when the copy
 * actually contains non-Latin glyphs — so a pure-Latin board keeps its exact
 * design font with no behavior change, and a translated board gets a stable,
 * measurable typeface for the glyphs the design font can't render.
 */
function withIntlFont(fontFamily: string | undefined, content: any): string | undefined {
  if (!needsIntlFont(content)) return fontFamily;
  return fontFamily ? `${fontFamily}, ${CJK_ARABIC_FALLBACK_STACK}` : CJK_ARABIC_FALLBACK_STACK;
}

let signageFontsInjected = false;
let signageCjkFontsInjected = false;
let signageEntranceKfInjected = false;

// ENTRANCE MOTION (2026-06-28 taste tier) — the @keyframes the art-director's
// per-zone `entrance` descriptor plays. Mirrors ENTRANCE_KEYFRAMES_CSS in
// @cms/signage-design (kept inline here so the renderer is self-contained and
// has no engine import at render time). Taurus-safe: transform + opacity ONLY,
// CSS keyframes (NOT the Web Animations API). The `@media (prefers-reduced-
// motion)` block disables every reveal/drift for motion-sensitive viewers.
const SIGNAGE_ENTRANCE_KEYFRAMES = `
@keyframes sigd-rise-fade { from { opacity: 0; transform: translateY(18px); } to { opacity: 1; transform: translateY(0); } }
@keyframes sigd-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes sigd-pop { from { opacity: 0; transform: scale(0.94); } to { opacity: 1; transform: scale(1); } }
@keyframes sigd-float { 0% { transform: translateY(0); } 50% { transform: translateY(-1.4%); } 100% { transform: translateY(0); } }
@keyframes sigd-kenburns { from { transform: scale(1.0); } to { transform: scale(1.06); } }
@media (prefers-reduced-motion: reduce) {
  .sigd-anim { animation: none !important; opacity: 1 !important; transform: none !important; }
}
`.trim();

/** Map an entrance kind → the keyframe animation name (undefined = no reveal). */
function sigdEntranceAnim(kind: any): string | undefined {
  switch (kind) {
    case 'rise-fade':
      return 'sigd-rise-fade';
    case 'fade':
      return 'sigd-fade';
    case 'pop':
      return 'sigd-pop';
    default:
      return undefined;
  }
}

/**
 * Build the inline `animation` shorthand(s) for a zone's entrance descriptor.
 * Returns undefined when there's nothing to animate, so a board with no
 * `entrance` (or `kind:'none'`) renders dead-static exactly as before.
 *
 * The reveal runs ONCE (forwards fill so it settles at identity — never shifts
 * layout, never re-triggers FitScaler). An optional slow ambient drift runs
 * after, infinitely, ONLY where the engine set it (background Ken-Burns / hero
 * float) so a watched screen is never fully dead.
 */
function sigdAnimation(entrance: any): string | undefined {
  if (!entrance || typeof entrance !== 'object') return undefined;
  const anim = sigdEntranceAnim(entrance.kind);
  const parts: string[] = [];
  if (anim) {
    const dur = Number.isFinite(entrance.durationMs) ? entrance.durationMs : 400;
    const delay = Number.isFinite(entrance.delayMs) ? entrance.delayMs : 0;
    const ease = typeof entrance.easing === 'string' ? entrance.easing : 'ease-out';
    parts.push(`${anim} ${dur}ms ${ease} ${delay}ms both`);
  }
  if (entrance.ambient === 'float') {
    parts.push('sigd-float 7s ease-in-out 1200ms infinite');
  } else if (entrance.ambient === 'kenburns') {
    parts.push('sigd-kenburns 18s ease-out 600ms infinite alternate');
  }
  return parts.length ? parts.join(', ') : undefined;
}

/**
 * Wrap children in a zone-entrance animation layer. Fills its parent zone via
 * longhand top/right/bottom/left (Taurus rule #10 — never `inset`) so it doesn't
 * affect the FitScaler box inside it. `will-change` is set only while animating.
 */
function EntranceWrap({ entrance, children }: { entrance: any; children: React.ReactNode }) {
  const animation = sigdAnimation(entrance);
  if (!animation) return <>{children}</>;
  return (
    <div
      className="sigd-anim absolute top-0 right-0 bottom-0 left-0"
      style={{ animation, willChange: 'transform, opacity' }}
    >
      {children}
    </div>
  );
}

/**
 * Inject the engine font set once into <head>. We append our OWN <link> and
 * never remove it — safe under React 19 / App Router (apps/web/CLAUDE.md rule 6 only
 * forbids detaching nodes React itself rendered). The CJK/Arabic set is a
 * SEPARATE link injected the same way so multilingual boards have real fonts.
 */
function useSignageFonts() {
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (!signageFontsInjected && !document.getElementById('signage-engine-fonts')) {
      const link = document.createElement('link');
      link.id = 'signage-engine-fonts';
      link.rel = 'stylesheet';
      link.href = SIGNAGE_FONTS_HREF;
      document.head.appendChild(link);
    }
    signageFontsInjected = true;
    if (!signageCjkFontsInjected && !document.getElementById('signage-cjk-fonts')) {
      const cjk = document.createElement('link');
      cjk.id = 'signage-cjk-fonts';
      cjk.rel = 'stylesheet';
      cjk.href = SIGNAGE_CJK_FONTS_HREF;
      document.head.appendChild(cjk);
    }
    signageCjkFontsInjected = true;
    // Entrance-motion keyframes — injected once as our OWN <style> (never
    // removed; React-19-safe, same contract as the font links).
    if (!signageEntranceKfInjected && !document.getElementById('signage-entrance-kf')) {
      const style = document.createElement('style');
      style.id = 'signage-entrance-kf';
      style.textContent = SIGNAGE_ENTRANCE_KEYFRAMES;
      document.head.appendChild(style);
    }
    signageEntranceKfInjected = true;
  }, []);
}

/**
 * Fills its zone and scales its children DOWN (never up) so they always fit —
 * the universal auto-fit guarantee. Measures the content's natural size against
 * the available (padding-aware) box and applies transform:scale; re-measures on
 * resize and once webfonts finish loading. Scale 1 (no shrink) is the common
 * case once the right font is loaded, so a correctly-sized board renders at its
 * full intended size.
 */
function FitScaler({
  justify,
  items,
  origin,
  outerStyle,
  innerStyle,
  dataField,
  children,
  deps,
}: {
  justify: React.CSSProperties['justifyContent'];
  items: React.CSSProperties['alignItems'];
  origin: string;
  outerStyle?: React.CSSProperties;
  innerStyle?: React.CSSProperties;
  dataField?: string;
  children: React.ReactNode;
  deps: any[];
}) {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    let raf = 0;
    const measure = () => {
      const cs = typeof getComputedStyle === 'function' ? getComputedStyle(outer) : null;
      const padX = cs ? (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) : 0;
      const padY = cs ? (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) : 0;
      const availW = outer.clientWidth - padX;
      const availH = outer.clientHeight - padY;
      const naturalW = inner.scrollWidth;
      const naturalH = inner.scrollHeight;
      if (availW <= 0 || availH <= 0 || !naturalW || !naturalH) return;
      const next = Math.min(1, availW / naturalW, availH / naturalH);
      setScale((prev) => (Math.abs(prev - next) > 0.004 ? Math.max(0.05, next) : prev));
    };
    measure();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(measure);
      });
      ro.observe(outer);
    }
    const fonts: any = typeof document !== 'undefined' ? (document as any).fonts : null;
    if (fonts?.ready?.then) {
      fonts.ready
        .then(() => {
          raf = requestAnimationFrame(measure);
        })
        .catch(() => {});
    }
    return () => {
      if (ro) ro.disconnect();
      cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return (
    <div
      ref={outerRef}
      className="absolute top-0 right-0 bottom-0 left-0 flex overflow-hidden"
      style={{ justifyContent: justify, alignItems: items, ...outerStyle }}
      data-field={dataField}
    >
      <div
        ref={innerRef}
        style={{
          transform: scale < 1 ? `scale(${scale})` : undefined,
          transformOrigin: origin,
          willChange: scale < 1 ? 'transform' : undefined,
          ...innerStyle,
        }}
      >
        {children}
      </div>
    </div>
  );
}

function SignageText({ config }: { config: any }) {
  useSignageFonts();

  const content = config.content ?? '';
  const fontSize = typeof config.fontSize === 'number' ? config.fontSize : 64;
  // CJK / Arabic / Hebrew copy (e.g. AI-translated boards) gets the Noto
  // fallback chain appended so the glyphs resolve in a KNOWN, measurable font
  // instead of an OS substitute — that keeps FitScaler's measure-and-scale
  // sizing accurate. Pure-Latin copy is unchanged (returns the design font).
  const fontFamily = withIntlFont(config.fontFamily || undefined, content);
  const fontWeight = typeof config.fontWeight === 'number' ? config.fontWeight : 700;
  const color = config.color || '#ffffff';
  const align = (config.alignment || 'left') as 'left' | 'center' | 'right';
  const lineHeight = typeof config.lineHeight === 'number' ? config.lineHeight : 1.2;
  const letterSpacing = config.letterSpacing || undefined;
  const textTransform = config.textTransform || undefined;
  const textShadow = config.textShadow || undefined;
  // 2026-06-28 taste tier — premium type micro-details forwarded from the
  // art-director config: balanced wrapping on display, kerning/ligatures, and
  // tabular figures on the focal stat (a '111' renders even, not lopsided).
  const textWrapBalance = config.textWrapBalance === true;
  const fontFeatureSettings = config.fontFeatureSettings || undefined;
  const fontVariantNumeric = config.fontVariantNumeric || undefined;
  // The per-zone entrance descriptor (staggered reveal + optional ambient drift).
  const entrance = config.entrance;

  // Right-to-left scripts (Arabic / Hebrew) must lay out RTL or the text reads
  // backwards and the alignment is wrong. Detect from the actual copy (so a
  // translated board flips automatically with no config flag) and:
  //   • set dir='rtl' + direction:'rtl' on the text element
  //   • use direction-relative 'start'/'end' for textAlign so a default 'left'
  //     (= start) lands on the RIGHT edge, the natural Arabic/Hebrew reading
  //     start. FitScaler's flex justify + scale origin flip to match.
  const rtl = isRtlText(content);
  const dirAttr = rtl ? 'rtl' : undefined;
  // Map the operator's logical alignment to a physical edge given direction.
  // LTR: left→left, right→right. RTL: left(start)→right, right(end)→left.
  const physicalAlign: 'left' | 'center' | 'right' =
    align === 'center' ? 'center' : rtl ? (align === 'right' ? 'left' : 'right') : align;
  const cssTextAlign: React.CSSProperties['textAlign'] =
    align === 'center' ? 'center' : align === 'right' ? 'end' : 'start';

  const baseTextStyle: React.CSSProperties = {
    fontSize: `${fontSize}px`,
    fontFamily,
    fontWeight,
    color,
    textAlign: cssTextAlign,
    direction: rtl ? 'rtl' : undefined,
    lineHeight,
    letterSpacing,
    textTransform: textTransform as any,
    textShadow,
    fontFeatureSettings,
    fontVariantNumeric,
    // text-wrap:balance distributes a 2-line headline evenly (a designed look).
    // Unknown to Chromium 83 → harmlessly ignored there (degrades to normal wrap).
    textWrap: textWrapBalance ? ('balance' as any) : undefined,
    whiteSpace: 'pre-wrap',
    wordWrap: 'break-word',
    margin: 0,
  };

  const justify =
    physicalAlign === 'center' ? 'center' : physicalAlign === 'right' ? 'flex-end' : 'flex-start';
  const scaleOrigin =
    physicalAlign === 'center' ? 'center center' : physicalAlign === 'right' ? 'right center' : 'left center';

  // Long single words must wrap at boundaries / hyphenate rather than split
  // mid-letter ("Homecomin·g"). Applied to the card title + the plain headline.
  const wordWrapStyle: React.CSSProperties = {
    wordBreak: 'normal',
    overflowWrap: 'break-word',
    hyphens: 'auto',
  };

  // One consistent soft elevation for the card + CTA pill — premium depth,
  // never a flat slab. Plain text gets NO shadow.
  const softElevation = '0 12px 40px rgba(0,0,0,0.28)';

  // CTA — a centered, filled accent pill. The pill scales to fit its zone so a
  // long label never overflows its rect (QA finding #3).
  if (config.paddingMode === 'button') {
    return (
      <EntranceWrap entrance={entrance}>
      <FitScaler
        justify={justify}
        items="center"
        origin={scaleOrigin}
        dataField="content"
        deps={[content, fontSize, fontFamily, fontWeight, align, config.bgColor]}
      >
        <span
          dir={dirAttr}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            whiteSpace: 'nowrap',
            direction: rtl ? 'rtl' : undefined,
            backgroundColor: config.bgColor,
            color,
            fontSize: `${fontSize}px`,
            fontFamily,
            fontWeight,
            lineHeight,
            letterSpacing,
            textTransform: textTransform as any,
            padding: '0.3em 1.3em',
            borderRadius:
              typeof config.borderRadius === 'number' ? `${config.borderRadius}px` : config.borderRadius,
            boxShadow: softElevation,
          }}
        >
          {content}
        </span>
      </FitScaler>
      </EntranceWrap>
    );
  }

  // Three-up-grid card — a PREMIUM surface tile: a top-lit surface gradient
  // (config.cardBg) + an accent hairline border + a thin accent top-bar, with a
  // bold title + muted detail. The tile fills the zone; only the text inside
  // scales to fit. Falls back to the solid bgColor for legacy configs.
  // (2026-06-27 richness pass: the antidote to "flat rounded rect + shadow".)
  if (config.cardLayout) {
    const cardRadius =
      typeof config.borderRadius === 'number' ? `${config.borderRadius}px` : config.borderRadius;
    return (
      <EntranceWrap entrance={entrance}>
      <div
        className="absolute top-0 right-0 bottom-0 left-0 overflow-hidden"
        style={{
          background: config.cardBg || config.bgColor,
          border: config.cardBorder || undefined,
          borderRadius: cardRadius,
          boxShadow: softElevation,
        }}
      >
        {/* Thin accent bar across the card top — the per-card "designed" cue.
            CSS background only; longhand positioning (Taurus rule #10). */}
        {config.cardAccentBar ? (
          <div
            className="absolute top-0 right-0 left-0"
            style={{ height: '5px', background: config.cardAccentBar, pointerEvents: 'none' }}
          />
        ) : null}
        <FitScaler
          justify="center"
          items="stretch"
          origin="center center"
          dataField="content"
          outerStyle={{ padding: '5%' }}
          innerStyle={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', width: '100%' }}
          deps={[content, config.detail, fontSize, fontFamily, fontWeight, align]}
        >
          <div dir={dirAttr} style={{ ...baseTextStyle, ...wordWrapStyle, fontWeight: 800 }}>{content}</div>
          {config.detail ? (
            <div
              dir={isRtlText(config.detail) ? 'rtl' : undefined}
              style={{
                ...baseTextStyle,
                fontFamily: withIntlFont(config.fontFamily || undefined, config.detail),
                direction: isRtlText(config.detail) ? 'rtl' : baseTextStyle.direction,
                fontWeight: 500,
                fontSize: `${Math.round(fontSize * 0.62)}px`,
                opacity: 0.78,
                marginTop: '0.4em',
              }}
            >
              {config.detail}
            </div>
          ) : null}
        </FitScaler>
      </div>
      </EntranceWrap>
    );
  }

  // Menu-list row — label (left, flex:1) + optional detail under it + a
  // right-aligned bold value column. Per-child margin for spacing (no gap).
  // Scales to fit so a long item name + price never overflows the row.
  if (config.rowLayout) {
    // RTL menu rows: the label reads from the right (the row's direction:rtl
    // flips the flex order automatically, so the label sits right + the value
    // left). Use direction-relative 'start'/'end' so it reads correctly either
    // way; the inner padding flips to the LEADING edge so the value never kisses
    // the zone edge regardless of direction.
    const valueIntlFont = withIntlFont(config.fontFamily || undefined, config.valueText);
    return (
      <EntranceWrap entrance={entrance}>
      <FitScaler
        justify={rtl ? 'flex-end' : 'flex-start'}
        items="center"
        origin={rtl ? 'right center' : 'left center'}
        dataField="content"
        outerStyle={rtl ? { paddingLeft: '0.6em' } : { paddingRight: '0.6em' }}
        innerStyle={{ display: 'flex', flexDirection: 'row', alignItems: 'center', width: '100%', direction: rtl ? 'rtl' : undefined }}
        deps={[content, config.detail, config.valueText, fontSize, fontFamily, fontWeight, rtl]}
      >
        <div style={{ flex: 1, minWidth: 0 }}>
          {/* nowrap so FitScaler shrinks a long name to ONE line instead of
              breaking it mid-word ("Espr esso") — critical in a narrow 2-column
              menu where the label column is ~half the canvas. */}
          <div dir={dirAttr} style={{ ...baseTextStyle, textAlign: 'start', whiteSpace: 'nowrap' }}>{content}</div>
          {config.detail ? (
            <div
              dir={isRtlText(config.detail) ? 'rtl' : dirAttr}
              style={{
                ...baseTextStyle,
                fontFamily: withIntlFont(config.fontFamily || undefined, config.detail),
                textAlign: 'start',
                fontWeight: 500,
                fontSize: `${Math.round(fontSize * 0.6)}px`,
                opacity: 0.72,
                marginTop: '0.2em',
              }}
            >
              {config.detail}
            </div>
          ) : null}
        </div>
        {config.valueText ? (
          <div
            dir={isRtlText(config.valueText) ? 'rtl' : dirAttr}
            style={{
              ...baseTextStyle,
              fontFamily: valueIntlFont,
              textAlign: 'end',
              fontWeight: 800,
              // The price column pops in the secondary accent (designed-menu cue)
              // when the engine supplies one; falls back to the row's ink color.
              color: config.valueColor || color,
              // Tabular figures so a column of $5 / $12 / $8.50 aligns cleanly.
              fontVariantNumeric: config.valueTabular ? 'tabular-nums' : fontVariantNumeric,
              marginLeft: '0.6em',
              flexShrink: 0,
            }}
          >
            {config.valueText}
          </div>
        ) : null}
      </FitScaler>
      </EntranceWrap>
    );
  }

  // KICKER-AS-BADGE (2026-06-28 taste tier): when config.kickerBadge is set, the
  // eyebrow renders inside an enclosed chip — a filled accent2 pill (high-energy
  // themes) or an outlined capsule (minimal/light). The most universal "this was
  // designed" micro-signal. Taurus-safe: inline-flex + solid bg/border, no
  // backdrop-filter, longhand positioning via FitScaler.
  if (config.kickerBadge && typeof config.kickerBadge === 'object') {
    const b = config.kickerBadge;
    const padRadius = typeof b.radiusPx === 'number' ? `${b.radiusPx}px` : '999px';
    return (
      <EntranceWrap entrance={entrance}>
      <FitScaler
        justify={justify}
        items="center"
        origin={scaleOrigin}
        dataField="content"
        deps={[content, fontSize, fontFamily, fontWeight, align, rtl]}
      >
        <span
          dir={dirAttr}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            whiteSpace: 'nowrap',
            direction: rtl ? 'rtl' : undefined,
            fontSize: `${fontSize}px`,
            fontFamily,
            fontWeight,
            lineHeight: 1,
            letterSpacing,
            textTransform: textTransform as any,
            color: b.color || color,
            background: b.variant === 'filled' ? b.background : 'transparent',
            border: b.border || undefined,
            padding: '0.32em 0.85em',
            borderRadius: padRadius,
          }}
        >
          {content}
        </span>
      </FitScaler>
      </EntranceWrap>
    );
  }

  // Plain absolute-px text (kicker / headline / body / stat / label). Scales to
  // fit its zone — the safety net for the catastrophic-overflow case.
  //
  // ACCENT DIVIDER (kicker): when config.accentDivider is set, draw a short
  // tapered accent rule under the eyebrow so the copy is anchored, not floating
  // (a $$$-design cue from the 2026-06-27 richness pass). The rule width is a
  // fraction of the zone, aligned to the text's alignment. CSS background only;
  // longhand positioning — Taurus-safe (rule #10).
  if (config.accentDivider) {
    const ruleH =
      typeof config.accentDividerThicknessPx === 'number' ? config.accentDividerThicknessPx : 4;
    // Anchor the rule under the PHYSICAL text edge (direction-aware) so it sits
    // under the eyebrow's start, not floating to the wrong side in RTL.
    const ruleAlign =
      physicalAlign === 'center' ? 'center' : physicalAlign === 'right' ? 'flex-end' : 'flex-start';
    // When the eyebrow's solid end sits on the physical right, run the gradient
    // right→left so the solid end is under the text edge; flip for that case.
    const ruleBg =
      physicalAlign === 'right' && typeof config.accentDivider === 'string'
        ? String(config.accentDivider).replace('90deg', '270deg')
        : config.accentDivider;
    return (
      <EntranceWrap entrance={entrance}>
      <FitScaler
        justify={justify}
        items="center"
        origin={scaleOrigin}
        dataField="content"
        innerStyle={{ width: '100%', display: 'flex', flexDirection: 'column', alignItems: ruleAlign }}
        deps={[content, fontSize, fontFamily, fontWeight, align, lineHeight, rtl]}
      >
        <p dir={dirAttr} style={{ ...baseTextStyle, ...wordWrapStyle, width: '100%' }}>{content}</p>
        <div
          style={{
            height: `${ruleH}px`,
            width: '2.2em',
            background: ruleBg,
            borderRadius: `${ruleH}px`,
            marginTop: '0.45em',
            flexShrink: 0,
          }}
        />
      </FitScaler>
      </EntranceWrap>
    );
  }

  return (
    <EntranceWrap entrance={entrance}>
    <FitScaler
      justify={justify}
      items="center"
      origin={scaleOrigin}
      dataField="content"
      innerStyle={{ width: '100%' }}
      deps={[content, fontSize, fontFamily, fontWeight, align, lineHeight, rtl]}
    >
      <p dir={dirAttr} style={{ ...baseTextStyle, ...wordWrapStyle, width: '100%' }}>{content}</p>
    </FitScaler>
    </EntranceWrap>
  );
}

// ═══════════════════════════════════════════════════════
// ANNOUNCEMENT — Priority-styled announcement
// ═══════════════════════════════════════════════════════

function AnnouncementWidget({ config, compact, onConfigChange }: { config: any; compact: boolean; onConfigChange?: (patch: Record<string, any>) => void }) {
  if (config.theme === 'gym-pe') return <GymPEAnnouncement config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'principals-office') return <PrincipalsOfficeAnnouncement config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'office-dashboard') return <OfficeDashboardAnnouncement config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'back-to-school') return <BackToSchoolAnnouncement config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'bus-loop') return <BusLoopAnnouncement config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'diner-chalkboard') return <DinerChalkboardAnnouncement config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'rainbow-animated') return <RainbowAnimatedAnnouncement config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'rainbow-ribbon') return <RainbowRibbonAnnouncement config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'field-day') return <FieldDayAnnouncement config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'bulletin-board') return <BulletinBoardAnnouncement config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'storybook') return <StorybookAnnouncement config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'scrapbook') return <ScrapbookAnnouncement config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'track-day') return <TrackDayAnnouncement config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'scorebug') return <ScorebugAnnouncement config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'jumbotron-pro') return <JumbotronProAnnouncement config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'locker-hallway') return <LockerHallwayAnnouncement config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'spirit-rally') return <SpiritRallyAnnouncement config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'stem-lab') return <StemLabAnnouncement config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'morning-news') return <MorningNewsAnnouncement config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'art-studio') return <ArtStudioAnnouncement config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'varsity-athletic') return <VarsityAthleticAnnouncement config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'senior-countdown') return <SeniorCountdownAnnouncement config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'news-studio-pro') return <NewsStudioProAnnouncement config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'campus-quad') return <CampusQuadAnnouncement config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'achievement-hall') return <AchievementHallAnnouncement config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'final-chance') return <FinalChanceAnnouncement config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'high-school-athletics') return <AthleticsAnnouncement config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'middle-school-hall') return <MSHallAnnouncement config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'sunshine-academy') return <SunshineAcademyAnnouncement config={config} compact={compact} onConfigChange={onConfigChange} />;
  // 2026-05-04 — operator: "wtf are all these fields that i can type
  // text in but do nothing." Pre-fix the legacy "Default / Base"
  // theme rendered ONLY message + priority badge. title, label, icon,
  // cta were exposed in the editor but ignored on render. Fixed
  // below: every field the editor surfaces now affects this fallback
  // render. cfg.color / cfg.bgColor / cfg.fontFamily are ALSO
  // honored for the Apply-brand-across-template flow.
  const message = config.message || config.body || '';
  const title = config.title || '';
  const priority = config.priority || 'normal';
  const badgeLabel = (config.badgeLabel || config.label || priority) as string;
  const icon = config.icon || '';
  const cta = config.cta || '';

  const themes: Record<string, { bg: string; accent: string; iconColor: string; text: string; badge: string }> = {
    low:    { bg: 'linear-gradient(135deg, #f0f9ff, #e0f2fe)', accent: '#0ea5e9', iconColor: '#0284c7', text: '#0c4a6e', badge: '#bae6fd' },
    normal: { bg: 'linear-gradient(135deg, #f0fdf4, #dcfce7)', accent: '#22c55e', iconColor: '#16a34a', text: '#14532d', badge: '#bbf7d0' },
    high:   { bg: 'linear-gradient(135deg, #fffbeb, #fef3c7)', accent: '#f59e0b', iconColor: '#d97706', text: '#78350f', badge: '#fde68a' },
    urgent: { bg: 'linear-gradient(135deg, #fef2f2, #fecaca)', accent: '#ef4444', iconColor: '#dc2626', text: '#7f1d1d', badge: '#fca5a5' },
  };
  const t = themes[priority] || themes.normal;
  const accentColor = config.color || t.accent;
  const textColor = config.color || t.text;
  const fontFamily = config.fontFamily || undefined;

  return (
    <div className="absolute top-0 right-0 bottom-0 left-0 flex overflow-hidden" style={{
      background: config.bgColor || t.bg,
      fontFamily,
    }}>
      {/* Accent bar */}
      <div style={{ width: '3%', minWidth: 3, background: accentColor, flexShrink: 0 }} />
      <div className="flex-1 flex flex-col justify-center px-[5%] py-[4%]">
        <div className="flex items-center gap-[3%] mb-[3%]">
          {icon ? (
            <span style={{ fontSize: compact ? '0.8em' : '1.1em', lineHeight: 1 }}>{icon}</span>
          ) : (
            <Megaphone style={{ width: compact ? '0.8em' : '1.1em', height: compact ? '0.8em' : '1.1em', color: accentColor }} />
          )}
          <span style={{
            fontSize: compact ? '0.4em' : '0.55em', fontWeight: 800,
            textTransform: 'uppercase' as const, letterSpacing: '0.1em',
            color: accentColor, background: t.badge, padding: '0.15em 0.5em', borderRadius: 99,
          }}>
            {badgeLabel}
          </span>
        </div>
        {title && (
          <h2
            data-field="title"
            style={{
              margin: 0, fontSize: compact ? '0.85em' : '1.4em',
              fontWeight: 800, color: textColor, lineHeight: 1.15,
              letterSpacing: '-0.01em', marginBottom: '0.3em',
            }}
          >
            {title}
          </h2>
        )}
        {message && (
          <p
            data-field="message"
            style={{
              fontSize: compact ? '0.65em' : '1em',
              fontWeight: 600, color: textColor, lineHeight: 1.5,
              display: '-webkit-box', WebkitLineClamp: compact ? 2 : 4, WebkitBoxOrient: 'vertical' as any, overflow: 'hidden',
              whiteSpace: 'pre-wrap' as const,
              margin: 0,
            }}
          >
            {message}
          </p>
        )}
        {cta && (
          <div style={{
            marginTop: '0.7em', fontSize: compact ? '0.55em' : '0.85em',
            fontWeight: 700, color: accentColor, letterSpacing: '0.02em',
            display: 'inline-flex', alignItems: 'center', gap: 6, width: 'fit-content',
          }}>
            <span style={{ display: 'inline-block', transform: 'translateY(-1px)' }}>→</span>
            <span>{cta}</span>
          </div>
        )}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════
// TICKER — Animated scrolling marquee
// ═══════════════════════════════════════════════════════

function TickerWidget({ config }: { config: any }) {
  // Phase 3 field-mapping — "Custom data" feed. When the template's
  // Driven-by picker set this ticker live (config.customSync), pull rows
  // from the operator's REST/CSV feed via the SSRF-gated proxy and scroll
  // the chosen column as the ticker items. Called unconditionally (Rules
  // of Hooks) — it no-ops + returns null when customSync is off, so themed
  // tickers below are unaffected. The live override only applies to the
  // default (unthemed) ticker; themed tickers stay on their static copy
  // (documented limitation — they bake their own layout).
  const customRows = useCustomData(
    !!config.customSync,
    typeof config.customUrl === 'string' ? config.customUrl : '',
    config.customFormat === 'csv' ? 'csv' : 'json',
  );

  if (config.theme === 'gym-pe') return <GymPETicker config={config} />;
  if (config.theme === 'principals-office') return <PrincipalsOfficeTicker config={config} />;
  if (config.theme === 'office-dashboard') return <OfficeDashboardTicker config={config} />;
  if (config.theme === 'back-to-school') return <BackToSchoolTicker config={config} />;
  if (config.theme === 'bus-loop') return <BusLoopTicker config={config} />;
  if (config.theme === 'diner-chalkboard') return <DinerChalkboardTicker config={config} />;
  if (config.theme === 'rainbow-animated') return <RainbowAnimatedTicker config={config} />;
  if (config.theme === 'rainbow-ribbon') return <RainbowRibbonTicker config={config} />;
  if (config.theme === 'field-day') return <FieldDayTicker config={config} />;
  if (config.theme === 'bulletin-board') return <BulletinBoardTicker config={config} />;
  if (config.theme === 'storybook') return <StorybookTicker config={config} />;
  if (config.theme === 'scrapbook') return <ScrapbookTicker config={config} />;
  if (config.theme === 'track-day') return <TrackDayTicker config={config} />;
  if (config.theme === 'scorebug') return <ScorebugTicker config={config} />;
  if (config.theme === 'jumbotron-pro') return <JumbotronProTicker config={config} />;
  if (config.theme === 'locker-hallway') return <LockerHallwayTicker config={config} />;
  if (config.theme === 'spirit-rally') return <SpiritRallyTicker config={config} />;
  if (config.theme === 'stem-lab') return <StemLabTicker config={config} />;
  if (config.theme === 'morning-news') return <MorningNewsTicker config={config} />;
  if (config.theme === 'art-studio') return <ArtStudioTicker config={config} />;
  if (config.theme === 'varsity-athletic') return <VarsityAthleticTicker config={config} />;
  if (config.theme === 'senior-countdown') return <SeniorCountdownTicker config={config} />;
  if (config.theme === 'news-studio-pro') return <NewsStudioProTicker config={config} />;
  if (config.theme === 'campus-quad') return <CampusQuadTicker config={config} />;
  if (config.theme === 'achievement-hall') return <AchievementHallTicker config={config} />;
  if (config.theme === 'final-chance') return <FinalChanceTicker config={config} />;
  if (config.theme === 'high-school-athletics') return <AthleticsTicker config={config} />;
  if (config.theme === 'library-quiet') return <LibraryQuietTicker config={config} />;
  if (config.theme === 'middle-school-hall') return <MSHallTicker config={config} />;
  if (config.theme === 'music-arts') return <MusicArtsTicker config={config} />;
  if (config.theme === 'stem-science') return <StemScienceTicker config={config} />;
  if (config.theme === 'sunshine-academy') return <SunshineAcademyTicker config={config} />;
  // Phase 3 — when a live custom feed is present, scroll the chosen column
  // (config.customColumn) from each row as the ticker items. Falls back to
  // the first text-ish column when none is chosen, then to the static
  // messages if the feed is empty / hasn't loaded / errored (useCustomData
  // returns null before the first good fetch, so the ticker never blanks).
  const liveMessages = (() => {
    if (!config.customSync || !customRows || customRows.length === 0) return null;
    const col = typeof config.customColumn === 'string' && config.customColumn
      ? config.customColumn
      : pickDefaultColumn(customRows[0]);
    if (!col) return null;
    const out = customRows
      .map((r) => (r && typeof r[col] === 'string' ? r[col].trim() : ''))
      .filter(Boolean);
    return out.length > 0 ? out : null;
  })();
  const messages = liveMessages ?? normalizeTickerMessages(config);
  const speed = config.speed === 'slow' ? 40 : config.speed === 'fast' ? 15 : 25;
  // 2026-05-03 — operator: "the ticker when I increase the font size it
  // adds some crazy scrolling text icon." The default TICKER_SEPARATOR is
  // a centered bullet (•) which becomes visually loud at large font
  // sizes. Respect the optional cfg.separator override (added in commit
  // a8f1607's editor mirror) so the operator can swap to a space, dash,
  // or empty string. Empty string → no separator at all between loops,
  // which keeps the ticker clean at huge font sizes for single messages.
  const sepRaw = typeof config.separator === 'string' ? config.separator : null;
  const sep = sepRaw === null
    ? TICKER_SEPARATOR                                    // unset → keep legacy •
    : sepRaw === ''
      ? '   '                                             // explicit empty → minimal gap
      : `     ${sepRaw}     `;                            // padded with spaces
  // Phase 3 — a live custom feed always wins over a static config.text
  // (otherwise an old single-string ticker value would mask the feed).
  const text = liveMessages
    ? liveMessages.join(sep)
    : (typeof config.text === 'string' && config.text.trim()
        ? config.text.trim()
        : messages.join(sep));
  const animation = config.scrollEnabled === false ? 'none' : `ticker-scroll ${speed}s linear infinite`;

  return (
    <div className="absolute top-0 right-0 bottom-0 left-0 flex items-center overflow-hidden" style={{ background: 'linear-gradient(90deg, #1e293b, #334155)' }}>
      <div data-inline-edit-pause style={{
        display: 'flex', whiteSpace: 'nowrap' as const,
        animation,
      }}>
        <span data-field="text" style={{ fontSize: '0.85em', fontWeight: 600, color: '#fbbf24', paddingLeft: '100%' }}>
          {text}
        </span>
        <span aria-hidden="true" style={{ fontSize: '0.85em', fontWeight: 600, color: '#fbbf24' }}>
          {sep}{text}
        </span>
      </div>
      <style>{sceneCss(`@keyframes ticker-scroll { 0% { transform: translateX(0); } 100% { transform: translateX(-50%); } }`)}</style>
    </div>
  );
}

// ═══════════════════════════════════════════════════════
// BELL SCHEDULE — Beautiful schedule display
// ═══════════════════════════════════════════════════════

function BellScheduleWidget({ config, compact }: { config: any; compact: boolean }) {
  if (config.theme === 'gym-pe') return <GymPEBellSchedule config={config} compact={compact} />;
  if (config.theme === 'middle-school-hall') return <MSHallBellSchedule config={config} />;
  // The board below owns a hook. It lives in its own component so the two
  // theme routers above stay unconditional early returns — a hook placed
  // after them would change count when an operator switches theme in the
  // builder, which is a crash, not a style bug.
  return <BellScheduleBoard config={config} compact={compact} />;
}

/**
 * W02 (2026-09-12) — the "NOW" badge used to be pure arithmetic on the hour:
 *
 *   i === min(floor((currentHour - 8) / 1), periods.length - 1)
 *     && currentHour >= 8 && currentHour < 15
 *
 * It never read the operator's period times at all. A school whose first
 * bell is 07:15 had NOW parked on the wrong row from the first bell to the
 * last; a school with a 30-minute lunch gap had NOW claiming class was in
 * session through lunch; and because the only gate was "hour is 8–14", a
 * Saturday hallway screen told an empty building that Period 3 was running.
 *
 * Now the badge comes from the CONFIGURED start/end times against a real
 * clock, and when no configured window contains the clock there is no
 * current period — no badge, rather than an invented one. See
 * `@/lib/time-truth` for the window rules and why weekends are excluded.
 */
function BellScheduleBoard({ config, compact }: { config: any; compact: boolean }) {
  const title = config.title || 'Bell Schedule';
  const periods = normalizeBellSchedule(config.schedule);
  // 30s: the badge must move within half a minute of the bell. `new Date()`
  // read inline would freeze at boot on a wall panel that never re-renders.
  const now = useNowTick(30_000);
  const { minutes, weekday } = readClock(now, config.timezone);
  const activeIdx = config.showCurrent === false || !SCHOOL_DAYS.includes(weekday)
    ? -1
    : activeWindowIndex(periods, minutes);

  return (
    <div className="absolute top-0 right-0 bottom-0 left-0 flex flex-col overflow-hidden" style={{ background: 'linear-gradient(180deg, #eef2ff, #e0e7ff)' }}>
      <div style={{
        background: 'linear-gradient(135deg, #4f46e5, #6366f1)',
        padding: compact ? '3% 5%' : '4% 6%',
        display: 'flex', alignItems: 'center', gap: '3%',
      }}>
        <Bell style={{ width: compact ? '0.6em' : '0.8em', height: compact ? '0.6em' : '0.8em', color: 'white' }} />
        <span data-field="title" style={{ fontSize: compact ? '0.5em' : '0.7em', fontWeight: 700, color: 'white', letterSpacing: '0.05em' }}>{title}</span>
      </div>
      <div className="flex-1 overflow-y-auto" style={{ padding: '3% 5%' }}>
        {periods.map((period, i) => {
          const isActive = i === activeIdx;
          return (
            <div key={i} style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
              padding: compact ? '2% 3%' : '3% 4%',
              borderRadius: 6,
              marginBottom: '1%',
              background: isActive ? 'rgba(99,102,241,0.1)' : 'transparent',
              borderLeft: isActive ? '3px solid #6366f1' : '3px solid transparent',
            }}>
              <span style={{
                fontSize: compact ? '0.4em' : '0.58em',
                fontWeight: isActive ? 700 : 500,
                color: isActive ? '#4338ca' : '#475569',
              }}>
                <span data-field={`schedule.${i}.label`}>{period.label}</span>
                {(period.start || period.end) && (
                  <>
                    <span>: </span>
                    <span data-field={`schedule.${i}.start`}>{formatTime12(period.start)}</span>
                    {period.end && (
                      <>
                        <span> - </span>
                        <span data-field={`schedule.${i}.end`}>{formatTime12(period.end)}</span>
                      </>
                    )}
                  </>
                )}
              </span>
              {isActive && <span style={{ fontSize: '0.35em', fontWeight: 700, color: '#6366f1', background: '#e0e7ff', padding: '0.1em 0.4em', borderRadius: 99 }}>NOW</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════
// LUNCH MENU — Styled cafeteria menu
// ═══════════════════════════════════════════════════════

/** Parse a #rgb / #rrggbb hex into [r,g,b], or null for anything else
 *  (rgb()/named/gradient strings) so callers can fall back gracefully.
 *  Taurus-safe: pure JS, emits plain rgba()/hex the Chromium-83 parser accepts. */
function parseHex(c?: string): [number, number, number] | null {
  if (typeof c !== 'string') return null;
  let h = c.trim();
  if (h[0] !== '#') return null;
  h = h.slice(1);
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  if (h.length !== 6 || /[^0-9a-fA-F]/.test(h)) return null;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
/** Relative luminance (0 dark … 1 light). Returns 1 (assume light) when unparseable. */
function hexLuminance(c?: string): number {
  const rgb = parseHex(c);
  if (!rgb) return 1;
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const isDarkColor = (c?: string) => hexLuminance(c) < 0.5;
/** Lighten/darken a hex by `amt` (-1…1). Non-hex input is returned unchanged. */
function shadeHex(c: string, amt: number): string {
  const rgb = parseHex(c);
  if (!rgb) return c;
  const adj = rgb.map((v) => {
    const next = amt >= 0 ? v + (255 - v) * amt : v * (1 + amt);
    return Math.max(0, Math.min(255, Math.round(next)));
  });
  return `#${adj.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
/** hex → rgba() string with the given alpha; passthrough for non-hex. */
function hexToRgba(c: string, alpha: number): string {
  const rgb = parseHex(c);
  if (!rgb) return c;
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

function LunchMenuWidget({ config, compact }: { config: any; compact: boolean }) {
  if (config.theme === 'diner-chalkboard') return <DinerChalkboardLunchMenu config={config} />;
  if (config.theme === 'library-quiet') return <LibraryQuietLunch config={config} />;
  // Split for the same reason as BellScheduleBoard: the board below owns a
  // hook, and a hook after these theme routers would change count when an
  // operator switches theme in the builder.
  return <LunchMenuBoard config={config} compact={compact} />;
}

/**
 * W02 (2026-09-12) — `today` was `new Date()` read inline at render, so the
 * highlighted row froze on whatever weekday the cafeteria screen booted. It
 * stayed on Monday's line through Tuesday's lunch, next to Tuesday's food.
 * It now ticks, and honours a configured zone like every other clock here.
 */
function LunchMenuBoard({ config, compact }: { config: any; compact: boolean }) {
  const title = config.title || 'Lunch Menu';
  const lines = normalizeMenuLines(config.menu);
  // A day-level read: a 60s tick lands the midnight flip within the minute.
  const nowTick = useNowTick(60_000);
  const today = formatInZone(nowTick, { weekday: 'long' }, config.timezone);

  // THEME-AWARE (2026-06-28): when the board passes brand/theme colors
  // (AI-generated signage boards via the art-director, or an operator who set
  // the color fields), the menu paints itself to MATCH the board instead of
  // forcing the K-12 cafeteria green. The green look stays the default ONLY
  // when no theme colors are passed — back-compat for existing school presets.
  const accent = config.accentColor || config.accent;
  const surface = config.bgColor || config.surface;
  const themed = !!(accent || surface);

  const fontFamily = config.fontFamily || undefined;
  // Surface the menu paints on. Default → the school green wash.
  const bodyBg = surface
    ? `linear-gradient(180deg, ${surface}, ${shadeHex(surface, isDarkColor(surface) ? 0.06 : -0.04)})`
    : 'linear-gradient(180deg, #f0fdf4, #dcfce7)';
  const dark = themed ? isDarkColor(surface || '#ffffff') : false;
  // Header band uses the board accent (with a tasteful 2-tone gradient), else green.
  const headerAccent = accent || '#16a34a';
  const headerBg = themed
    ? `linear-gradient(135deg, ${headerAccent}, ${shadeHex(headerAccent, 0.18)})`
    : 'linear-gradient(135deg, #16a34a, #22c55e)';
  // Title/icon sit ON the accent band → use the engine's onAccent (≥4.5:1), else white.
  const onAccentColor = themed ? (config.onAccentColor || '#ffffff') : 'white';
  // Row text — contrast-safe against the menu body. `color` is engine ink (≥7:1
  // on surface); muted is engine-tuned but we floor it for legibility on dark.
  const dayColor = themed ? (config.color || (dark ? '#ffffff' : '#0f172a')) : '#475569';
  const itemColor = themed
    ? (config.mutedColor || (dark ? 'rgba(255,255,255,0.82)' : 'rgba(15,23,42,0.66)'))
    : '#64748b';
  const todayBg = themed ? hexToRgba(headerAccent, dark ? 0.22 : 0.12) : 'rgba(34,197,94,0.1)';
  const todayBorder = themed ? headerAccent : '#22c55e';
  // "Today" gets a hair more emphasis without risking contrast: keep ink/day color.
  const todayDayColor = themed ? dayColor : '#15803d';

  return (
    <div className="absolute top-0 right-0 bottom-0 left-0 flex flex-col overflow-hidden" style={{ background: bodyBg, fontFamily }}>
      <div style={{
        background: headerBg,
        padding: compact ? '3% 5%' : '4% 6%',
        display: 'flex', alignItems: 'center',
      }}>
        <UtensilsCrossed style={{ width: compact ? '0.6em' : '0.8em', height: compact ? '0.6em' : '0.8em', color: onAccentColor, marginRight: '3%' }} />
        <span data-field="title" style={{ fontSize: compact ? '0.5em' : '0.7em', fontWeight: 700, color: onAccentColor }}>{title}</span>
      </div>
      <div className="flex-1 overflow-y-auto" style={{ padding: '3% 5%' }}>
        {lines.map((line: string, i: number) => {
          const isToday = line.toLowerCase().startsWith(today.toLowerCase());
          const [day, ...rest] = line.split(':');
          return (
            <div key={i} style={{
              padding: compact ? '2% 3%' : '3% 4%',
              borderRadius: 6, marginBottom: '1%',
              background: isToday ? todayBg : 'transparent',
              borderLeft: isToday ? `3px solid ${todayBorder}` : '3px solid transparent',
            }}>
              {/* §19 (2026-09-11) — these were `data-field={`menu.${i}.day`}` /
                  `menu.${i}.items`, and they DESTROYED the operator's menu.
                  `config.menu` is a NEWLINE-DELIMITED STRING (see
                  normalizeMenuLines), not an array of day objects. BuilderZone's
                  setByPath sees the `0` segment, runs
                  `Array.isArray(existing) ? [...existing] : []` — discarding the
                  string outright — and commits `{ menu: [{ day: 'Monday' }] }`.
                  normalizeMenuLines then sees a non-string and falls back to
                  DEFAULT_MENU_LINES, so editing ONE day silently replaced the
                  whole week with hardcoded sample food. A jump to the real
                  `menu` textarea cannot do that. */}
              <div data-field-jump="menu" style={{ fontSize: compact ? '0.4em' : '0.55em', fontWeight: 700, color: isToday ? todayDayColor : dayColor }}>{day}</div>
              {rest.length > 0 && <div data-field-jump="menu" style={{ fontSize: compact ? '0.35em' : '0.48em', color: itemColor, marginTop: '0.1em' }}>{rest.join(':').trim()}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════
// CALENDAR — Events display
// ═══════════════════════════════════════════════════════

const CalendarWidget = withCalendarFeed(CalendarLayoutWidget);

function CalendarLayoutWidget({ config, compact }: { config: any; compact: boolean }) {
  if (config.theme === 'office-dashboard') return <OfficeDashboardCalendar config={config} compact={compact} />;
  if (config.theme === 'back-to-school') return <BackToSchoolCalendar config={config} />;
  if (config.theme === 'bus-loop') return <BusLoopCalendar config={config} />;
  if (config.theme === 'diner-chalkboard') return <DinerChalkboardCalendar config={config} />;
  if (config.theme === 'rainbow-ribbon') return <RainbowRibbonCalendar config={config} compact={compact} />;
  if (config.theme === 'field-day') return <FieldDayCalendar config={config} compact={compact} />;
  if (config.theme === 'bulletin-board') return <BulletinBoardCalendar config={config} compact={compact} />;
  if (config.theme === 'storybook') return <StorybookCalendar config={config} compact={compact} />;
  if (config.theme === 'scrapbook') return <ScrapbookCalendar config={config} compact={compact} />;
  if (config.theme === 'track-day') return <TrackDayCalendar config={config} compact={compact} />;
  if (config.theme === 'scorebug') return <ScorebugCalendar config={config} compact={compact} />;
  if (config.theme === 'jumbotron-pro') return <JumbotronProCalendar config={config} compact={compact} />;
  if (config.theme === 'locker-hallway') return <LockerHallwayCalendar config={config} compact={compact} />;
  if (config.theme === 'spirit-rally') return <SpiritRallyCalendar config={config} compact={compact} />;
  if (config.theme === 'stem-lab') return <StemLabCalendar config={config} compact={compact} />;
  if (config.theme === 'morning-news') return <MorningNewsCalendar config={config} compact={compact} />;
  if (config.theme === 'art-studio') return <ArtStudioCalendar config={config} compact={compact} />;
  if (config.theme === 'varsity-athletic') return <VarsityAthleticCalendar config={config} compact={compact} />;
  if (config.theme === 'senior-countdown') return <SeniorCountdownCalendar config={config} compact={compact} />;
  if (config.theme === 'news-studio-pro') return <NewsStudioProCalendar config={config} compact={compact} />;
  if (config.theme === 'campus-quad') return <CampusQuadCalendar config={config} compact={compact} />;
  if (config.theme === 'achievement-hall') return <AchievementHallCalendar config={config} compact={compact} />;
  if (config.theme === 'final-chance') return <FinalChanceCalendar config={config} />;
  if (config.theme === 'sunshine-academy') return <SunshineAcademyCalendar config={config} compact={compact} />;
  const title = config.title || 'Upcoming Events';
  const parsedMaxEvents = Number(config.maxEvents || 5);
  const maxEvents = Number.isFinite(parsedMaxEvents) && parsedMaxEvents > 0 ? parsedMaxEvents : 5;
  const feedUrl = (config.feedUrl || '').trim();
  const live = useLiveIcsFeed(feedUrl);
  const events = feedUrl
    ? mergeCalendarEvents(config.events, live.events, maxEvents)
    : normalizeCalendarEvents(config.events, maxEvents);
  // "Connecting…" only when a feed is configured, nothing manual is filling
  // the gap, and the first live load hasn't landed yet — never shown once
  // any events (manual or live) are actually on screen.
  const connecting = !!feedUrl && live.events === null && !(Array.isArray(config.events) && config.events.length);

  return (
    <div className="absolute top-0 right-0 bottom-0 left-0 flex flex-col overflow-hidden" style={{ background: 'linear-gradient(180deg, #eff6ff, #dbeafe)' }}>
      <div style={{
        background: 'linear-gradient(135deg, #2563eb, #3b82f6)',
        padding: compact ? '3% 5%' : '4% 6%',
        display: 'flex', alignItems: 'center', gap: '3%',
      }}>
        <CalendarDays style={{ width: compact ? '0.6em' : '0.8em', height: compact ? '0.6em' : '0.8em', color: 'white' }} />
        <span data-field="title" style={{ fontSize: compact ? '0.5em' : '0.7em', fontWeight: 700, color: 'white' }}>{title}</span>
      </div>
      {connecting && (
        <div style={{ padding: '2% 4% 0', fontSize: compact ? '0.28em' : '0.34em', color: '#5b8def', fontWeight: 600, textTransform: 'uppercase' as const, letterSpacing: '0.05em' }}>
          {live.error ? "Couldn't load this calendar yet — showing sample events." : 'Connecting…'}
        </div>
      )}
      <div className="flex-1 overflow-y-auto" style={{ padding: '3% 4%' }}>
        {events.map((ev, i) => (
          <div key={i} className="flex items-center" style={{ padding: compact ? '2% 2%' : '3% 3%', gap: '4%', borderBottom: i < events.length - 1 ? '1px solid #e2e8f0' : 'none' }}>
            <div style={{ width: compact ? 4 : 6, height: compact ? 4 : 6, borderRadius: 99, background: ev.color, flexShrink: 0 }} />
            <div className="min-w-0 flex-1">
              <div data-field={`events.${i}.title`} style={{ fontSize: compact ? '0.4em' : '0.58em', fontWeight: 600, color: '#1e293b', whiteSpace: 'nowrap' as const, overflow: 'hidden', textOverflow: 'ellipsis' }}>{ev.title}</div>
              <div data-field={`events.${i}.date`} style={{ fontSize: compact ? '0.3em' : '0.45em', color: '#94a3b8', fontWeight: 500 }}>{ev.date}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════
// STAFF SPOTLIGHT
// ═══════════════════════════════════════════════════════

function StaffSpotlightWidget({ config, compact, onConfigChange }: { config: any; compact: boolean; onConfigChange?: (patch: Record<string, any>) => void }) {
  if (config.theme === 'office-dashboard') return <OfficeDashboardStaff config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'back-to-school') return <BackToSchoolStaff config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'diner-chalkboard') return <DinerChalkboardStaff config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'rainbow-animated') return <RainbowAnimatedStaff config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'rainbow-ribbon') return <RainbowRibbonStaffSpotlight config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'field-day') return <FieldDayStaffSpotlight config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'bulletin-board') return <BulletinBoardStaffSpotlight config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'storybook') return <StorybookStaffSpotlight config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'scrapbook') return <ScrapbookStaffSpotlight config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'track-day') return <TrackDayStaffSpotlight config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'scorebug') return <ScorebugStaffSpotlight config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'jumbotron-pro') return <JumbotronProStaffSpotlight config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'locker-hallway') return <LockerHallwayStaffSpotlight config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'spirit-rally') return <SpiritRallyStaffSpotlight config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'stem-lab') return <StemLabStaffSpotlight config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'morning-news') return <MorningNewsStaffSpotlight config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'art-studio') return <ArtStudioStaffSpotlight config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'varsity-athletic') return <VarsityAthleticStaffSpotlight config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'senior-countdown') return <SeniorCountdownStaffSpotlight config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'news-studio-pro') return <NewsStudioProStaffSpotlight config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'campus-quad') return <CampusQuadStaffSpotlight config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'achievement-hall') return <AchievementHallStaffSpotlight config={config} compact={compact} onConfigChange={onConfigChange} />;
  if (config.theme === 'final-chance') return <FinalChanceStaff config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'middle-school-hall') return <MSHallStaff config={config} onConfigChange={onConfigChange} />;
  if (config.theme === 'music-arts') return <MusicArtsSpotlight config={config} />;
  if (config.theme === 'sunshine-academy') return <SunshineAcademyStaffSpotlight config={config} compact={compact} />;
  // Theme router — render a themed variant if requested
  if (config.theme === 'sunny-meadow') return <SunnyMeadowStaffSpotlight config={config} compact={compact} />;

  const name = config.staffName || 'Mrs. Johnson';
  const role = config.role || 'Teacher of the Month';
  const bio = config.bio || 'Inspiring students every day with creativity and passion for learning.';

  return (
    <div className="absolute top-0 right-0 bottom-0 left-0 flex flex-col items-center justify-center overflow-hidden" style={{ background: 'linear-gradient(135deg, #fdf4ff, #fae8ff, #f5f3ff)' }}>
      <div style={{
        width: compact ? '2em' : '3.5em', height: compact ? '2em' : '3.5em',
        borderRadius: 999, background: 'linear-gradient(135deg, #a855f7, #6366f1)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        boxShadow: '0 4px 20px rgba(168,85,247,0.3)',
        marginBottom: '0.4em',
      }}>
        {config.photoUrl ? (
          <img src={resolveUrl(config.photoUrl)} alt={name ? `Photo of ${name}` : 'Staff member photo'} style={{ width: '100%', height: '100%', borderRadius: 999, objectFit: 'cover' }} />
        ) : (
          <Users style={{ width: '50%', height: '50%', color: 'white' }} />
        )}
      </div>
      <div data-field="staffName" style={{ fontSize: compact ? '0.6em' : '0.9em', fontWeight: 800, color: '#581c87', textAlign: 'center' as const, whiteSpace: 'pre-wrap' as const }}>{name}</div>
      <div data-field="role" style={{ fontSize: compact ? '0.35em' : '0.5em', fontWeight: 600, color: '#a855f7', marginTop: '0.1em', textTransform: 'uppercase' as const, letterSpacing: '0.08em', whiteSpace: 'pre-wrap' as const }}>{role}</div>
      {!compact && (
        <p data-field="bio" style={{ fontSize: '0.5em', color: '#6b7280', textAlign: 'center' as const, maxWidth: '80%', marginTop: '0.4em', lineHeight: 1.5, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical' as any, overflow: 'hidden', whiteSpace: 'pre-wrap' as const }}>
          {bio}
        </p>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════
// MEDIA WIDGETS — Image, Video, Carousel, Logo
// ═══════════════════════════════════════════════════════

function ImageWidget({ config }: { config: any }) {
  if (config.theme === 'principals-office') return <PrincipalsOfficeLogo config={config} />;
  if (config.theme === 'office-dashboard') return <OfficeDashboardLogo config={config} />;
  if (config.theme === 'back-to-school') return <BackToSchoolLogo config={config} />;
  if (config.theme === 'diner-chalkboard') return <DinerChalkboardLogo config={config} />;
  if (config.theme === 'rainbow-animated') return <RainbowAnimatedLogo config={config} />;
  if (config.theme === 'rainbow-ribbon') return <RainbowRibbonLogo config={config} />;
  if (config.theme === 'field-day') return <FieldDayLogo config={config} />;
  if (config.theme === 'bulletin-board') return <BulletinBoardLogo config={config} />;
  if (config.theme === 'storybook') return <StorybookLogo config={config} />;
  if (config.theme === 'scrapbook') return <ScrapbookLogo config={config} />;
  if (config.theme === 'track-day') return <TrackDayLogo config={config} />;
  if (config.theme === 'scorebug') return <ScorebugLogo config={config} />;
  if (config.theme === 'jumbotron-pro') return <JumbotronProLogo config={config} />;
  if (config.theme === 'track-day') return <TrackDayLogo config={config} />;
  if (config.theme === 'scorebug') return <ScorebugLogo config={config} />;
  if (config.theme === 'jumbotron-pro') return <JumbotronProLogo config={config} />;
  if (config.theme === 'locker-hallway') return <LockerHallwayLogo config={config} />;
  if (config.theme === 'spirit-rally') return <SpiritRallyLogo config={config} />;
  if (config.theme === 'stem-lab') return <StemLabLogo config={config} />;
  if (config.theme === 'morning-news') return <MorningNewsLogo config={config} />;
  if (config.theme === 'art-studio') return <ArtStudioLogo config={config} />;
  if (config.theme === 'varsity-athletic') return <VarsityAthleticLogo config={config} />;
  if (config.theme === 'senior-countdown') return <SeniorCountdownLogo config={config} />;
  if (config.theme === 'news-studio-pro') return <NewsStudioProLogo config={config} />;
  if (config.theme === 'campus-quad') return <CampusQuadLogo config={config} />;
  if (config.theme === 'achievement-hall') return <AchievementHallLogo config={config} />;
  if (config.theme === 'locker-hallway') return <LockerHallwayLogo config={config} />;
  if (config.theme === 'spirit-rally') return <SpiritRallyLogo config={config} />;
  if (config.theme === 'stem-lab') return <StemLabLogo config={config} />;
  if (config.theme === 'morning-news') return <MorningNewsLogo config={config} />;
  if (config.theme === 'art-studio') return <ArtStudioLogo config={config} />;
  if (config.theme === 'varsity-athletic') return <VarsityAthleticLogo config={config} />;
  if (config.theme === 'senior-countdown') return <SeniorCountdownLogo config={config} />;
  if (config.theme === 'news-studio-pro') return <NewsStudioProLogo config={config} />;
  if (config.theme === 'campus-quad') return <CampusQuadLogo config={config} />;
  if (config.theme === 'achievement-hall') return <AchievementHallLogo config={config} />;
  if (config.theme === 'final-chance') return <FinalChanceLogo config={config} />;
  if (config.theme === 'high-school-athletics') return <AthleticsLogo config={config} />;
  if (config.theme === 'middle-school-hall') return <MSHallLogo config={config} />;
  if (config.theme === 'library-quiet') return <LibraryQuietImage config={config} />;
  if (config.assetUrl) {
    // `fit` is the canonical key set by the new top contextual toolbar
    // (cover/contain). Legacy templates use `fitMode` — fall through.
    const fit = (config.fit || config.fitMode || 'contain') as 'cover' | 'contain';
    const opacity = typeof config.opacity === 'number' ? Math.max(0, Math.min(1, config.opacity)) : 1;
    const radius = typeof config.borderRadius === 'number' ? Math.max(0, config.borderRadius) : 0;
    // ENTRANCE (2026-06-28): a slow Ken-Burns on the full-bleed background photo
    // when the engine set ambient:'kenburns' (high-motion themes), so a watched
    // board's hero image is never frozen. Transform-only; the `overflow-hidden`
    // parent crops the slight scale. Respects prefers-reduced-motion via .sigd-anim.
    const imgAnim =
      config.entrance?.ambient === 'kenburns'
        ? 'sigd-kenburns 18s ease-out 600ms infinite alternate'
        : undefined;
    // IMAGERY wave (2026-06-28) — the engine's art-direction overlay for a real
    // STOCK/AI photo: a brand-toward-theme GRADE (a tinted duotone + vignette,
    // mix-blend so it grades not repaints) UNDER a DIRECTIONAL contrast SCRIM
    // (dense where the headline lands, transparent across the subject). When a
    // treatment is present its scrim REPLACES the flat contrast scrim (it's the
    // legibility guard now). Taurus-safe: gradient `background` + mix-blend-mode
    // + opacity only — NO inset (longhand sides), NO backdrop-filter, NO gap.
    const treatment = config.imageTreatment && typeof config.imageTreatment === 'object'
      ? config.imageTreatment
      : null;
    const gradeBlend = treatment?.gradeBlend === 'multiply' ? 'multiply' : 'soft-light';
    // The themed gradient sits UNDER the photo so a transparent/letterboxed image
    // or a load failure still shows a designed surface, never bare slate.
    const underGradient: string | undefined = typeof config.bgGradient === 'string' ? config.bgGradient : undefined;
    return (
      <div
        className="absolute top-0 right-0 bottom-0 left-0 overflow-hidden"
        style={{ borderRadius: radius || undefined, background: underGradient }}
      >
        <img
          src={resolveUrl(config.assetUrl)}
          // B23 (owner-reported 2026-12-12): the author's description, or ""
          // when decorative / nothing authored — never the file name.
          alt={resolveImageAlt(config)}
          // A failed load must paint nothing: with a description the browser
          // would draw a broken-image icon plus the alt text on the glass.
          // Hidden, the alt stays for assistive tech; a later load (a new
          // URL) shows it again. Set on the element: no hook below the
          // early returns above; `visibility` is not in the style prop.
          onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }}
          onLoad={(e) => { e.currentTarget.style.visibility = ''; }}
          className={imgAnim ? 'w-full h-full sigd-anim' : 'w-full h-full'}
          style={{ objectFit: fit, opacity, animation: imgAnim, willChange: imgAnim ? 'transform' : undefined }}
        />
        {/* IMAGERY wave — brand GRADE layer (between the photo and the scrim). */}
        {treatment?.grade ? (
          <div
            className="absolute top-0 right-0 bottom-0 left-0"
            style={{ background: treatment.grade, mixBlendMode: gradeBlend as any, pointerEvents: 'none' }}
          />
        ) : null}
        {/* Contrast SCRIM — the directional treatment scrim when present, else the
            engine's flat contrast-guard scrim. CSS gradient only; no inset. */}
        {treatment?.scrim || config.scrimCss ? (
          <div
            className="absolute top-0 right-0 bottom-0 left-0"
            style={{ background: treatment?.scrim || config.scrimCss, pointerEvents: 'none' }}
          />
        ) : null}
      </div>
    );
  }
  // Wave 2 (2026-06-26) — engine background slot with NO photo yet (image-gen
  // is a later wave): paint the theme gradient (+ optional scrim) full-bleed
  // instead of the "Add Image" placeholder, so a generated board looks designed.
  if (config.bgGradient) {
    const radius = typeof config.borderRadius === 'number' ? Math.max(0, config.borderRadius) : 0;
    return (
      <div
        className="absolute top-0 right-0 bottom-0 left-0 overflow-hidden"
        style={{ background: config.bgGradient, borderRadius: radius || undefined }}
      >
        {config.scrimCss ? (
          <div
            className="absolute top-0 right-0 bottom-0 left-0"
            style={{ background: config.scrimCss, pointerEvents: 'none' }}
          />
        ) : null}
      </div>
    );
  }
  return (
    <div className="absolute top-0 right-0 bottom-0 left-0" style={{ background: 'linear-gradient(135deg, #f0f9ff, #e0f2fe)' }}>
      <div data-editor-chrome="empty-state" className="flex flex-col items-center justify-center" style={editorChromeLayerStyle()}>
      <ImageIcon style={{ width: '2em', height: '2em', color: '#93c5fd', opacity: 0.5 }} />
      <span style={{ fontSize: '0.5em', color: '#93c5fd', fontWeight: 600, marginTop: '0.3em' }}>Add Image</span>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// CarouselSlide — shared transition wrapper for IMAGE_CAROUSEL and
// VIDEO_CAROUSEL. The parent re-mounts this with `key={idx}` on every
// rotation; the chosen CSS animation runs once on mount, settling at
// `transform: none / opacity: 1`.
//
// 2026-05-09 — operator: "i should be able to control the transitions
// for everything". Five transitions:
//   - fade        opacity 0 → 1
//   - slide-left  enters from right, slides left into view
//   - slide-right enters from left,  slides right into view
//   - slide-up    enters from bottom,  slides up into view
//   - zoom        scales 0.92 → 1 with a fade
//   - cut         no animation (immediate swap)
// All animations run for 600ms — long enough to feel intentional,
// short enough not to overlap with a 5-second photo cadence.
// ─────────────────────────────────────────────────────────────────────
type TransitionKind = 'fade' | 'slide-left' | 'slide-right' | 'slide-up' | 'zoom' | 'cut';

function transitionStyle(kind: TransitionKind): React.CSSProperties {
  if (kind === 'cut') return {};
  // animationName matches keyframes injected via the global <style>
  // in the same component so we don't depend on a CSS module setup.
  return {
    animationName: `cms-carousel-${kind}`,
    animationDuration: '600ms',
    animationTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
    animationFillMode: 'both',
  };
}

function CarouselSlide({
  mediaKind,
  url,
  fitMode,
  transition,
  videoProps,
}: {
  mediaKind: 'image' | 'video';
  url: string;
  fitMode: string;
  transition: TransitionKind;
  videoProps?: React.VideoHTMLAttributes<HTMLVideoElement> & { ref?: React.Ref<HTMLVideoElement> };
}) {
  return (
    <>
      {/* Inject keyframes once per slide mount. CSS-in-JS via inline
          <style> is fine here — the browser de-duplicates by content.
          We keep the keyframes in the renderer so a CMS deploy never
          ships HTML carousels with broken transitions if a Tailwind
          config drift drops the custom keyframes. */}
      <style>{sceneCss(`
        @keyframes cms-carousel-fade {
          from { opacity: 0; }
          to   { opacity: 1; }
        }
        @keyframes cms-carousel-slide-left {
          from { transform: translateX(100%); opacity: 0; }
          to   { transform: translateX(0);    opacity: 1; }
        }
        @keyframes cms-carousel-slide-right {
          from { transform: translateX(-100%); opacity: 0; }
          to   { transform: translateX(0);     opacity: 1; }
        }
        @keyframes cms-carousel-slide-up {
          from { transform: translateY(100%); opacity: 0; }
          to   { transform: translateY(0);    opacity: 1; }
        }
        @keyframes cms-carousel-zoom {
          from { transform: scale(0.92); opacity: 0; }
          to   { transform: scale(1);    opacity: 1; }
        }
      `)}</style>
      <div className="absolute top-0 right-0 bottom-0 left-0" style={transitionStyle(transition)}>
        {mediaKind === 'image' ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt="" className="w-full h-full" style={{ objectFit: fitMode as any }} />
        ) : (
          <video src={url} className="w-full h-full" style={{ objectFit: fitMode as any }} {...videoProps} />
        )}
      </div>
    </>
  );
}

function ImageCarouselWidget({ config }: { config: any }) {
  if (config.theme === 'back-to-school') return <BackToSchoolImageCarousel config={config} />;
  if (config.theme === 'diner-chalkboard') return <DinerChalkboardImageCarousel config={config} />;
  if (config.theme === 'rainbow-ribbon') return <RainbowRibbonImageCarousel config={config} />;
  if (config.theme === 'field-day') return <FieldDayImageCarousel config={config} />;
  if (config.theme === 'bulletin-board') return <BulletinBoardImageCarousel config={config} />;
  if (config.theme === 'storybook') return <StorybookImageCarousel config={config} />;
  if (config.theme === 'scrapbook') return <ScrapbookImageCarousel config={config} />;
  if (config.theme === 'track-day') return <TrackDayImageCarousel config={config} />;
  if (config.theme === 'scorebug') return <ScorebugImageCarousel config={config} />;
  if (config.theme === 'jumbotron-pro') return <JumbotronProImageCarousel config={config} />;
  if (config.theme === 'locker-hallway') return <LockerHallwayImageCarousel config={config} />;
  if (config.theme === 'spirit-rally') return <SpiritRallyImageCarousel config={config} />;
  if (config.theme === 'stem-lab') return <StemLabImageCarousel config={config} />;
  if (config.theme === 'morning-news') return <MorningNewsImageCarousel config={config} />;
  if (config.theme === 'art-studio') return <ArtStudioImageCarousel config={config} />;
  if (config.theme === 'varsity-athletic') return <VarsityAthleticImageCarousel config={config} />;
  if (config.theme === 'senior-countdown') return <SeniorCountdownImageCarousel config={config} />;
  if (config.theme === 'news-studio-pro') return <NewsStudioProImageCarousel config={config} />;
  if (config.theme === 'campus-quad') return <CampusQuadImageCarousel config={config} />;
  if (config.theme === 'achievement-hall') return <AchievementHallImageCarousel config={config} />;
  if (config.theme === 'final-chance') return <FinalChanceImageCarousel config={config} />;
  if (config.theme === 'middle-school-hall') return <MSHallImageCarousel config={config} />;
  if (config.theme === 'stem-science') return <StemScienceImageCarousel config={config} />;
  if (config.theme === 'sunshine-academy') return <SunshineAcademyImageCarousel config={config} />;
  // 2026-05-09 — accept seconds (`intervalSec`) AND legacy ms shapes
  // so configs created before today still rotate at their old cadence.
  // The new PropertiesPanel writes intervalSec + intervalMs + rotateMs
  // simultaneously; old configs only have ms.
  const urls = (config.urls || config.assetUrls || []) as string[];
  const interval = config.intervalSec
    ? config.intervalSec * 1000
    : (config.intervalMs || config.rotateMs || 5000);
  if (urls.length > 0) {
    return <NativeImageCarousel config={{
      urls: urls.map((url) => resolveUrl(url)), intervalMs: interval,
      transition: config.transition || 'fade', fitMode: resolveCarouselFit(config),
      objectPosition: config.objectPosition, alt: config.alt,
      paused: config.paused, showIndicators: config.showIndicators,
    }} />;
  }

  return (
    <div className="absolute top-0 right-0 bottom-0 left-0" style={{ background: 'linear-gradient(135deg, #f0f9ff, #e0f2fe)' }}>
      <div data-editor-chrome="empty-state" className="flex flex-col items-center justify-center" style={editorChromeLayerStyle()}>
      <ImageIcon style={{ width: '2em', height: '2em', color: '#93c5fd', opacity: 0.5 }} />
      <span style={{ fontSize: '0.5em', color: '#93c5fd', fontWeight: 600, marginTop: '0.3em' }}>Add Photos</span>
      </div>
    </div>
  );
}

function VideoWidget({ config, live }: { config: any; live?: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const shouldAutoplay = live && (config.autoplay !== false);  // default true in live mode
  const shouldLoop = config.loop !== false;                     // default true
  const shouldMute = config.muted !== false;                    // default true (required for autoplay)

  // Force autoplay when in live mode — browsers require muted for autoplay
  useEffect(() => {
    if (shouldAutoplay && videoRef.current) {
      videoRef.current.play().catch(() => {
        // Autoplay blocked — try muted
        if (videoRef.current) {
          videoRef.current.muted = true;
          videoRef.current.play().catch(() => {});
        }
      });
    }
  }, [shouldAutoplay, config.assetUrl]);

  if (config.assetUrl) {
    // 2026-05-26 — operator: "the custom template i added has a video
    // widget and a video added to the widget but it doesnt preview in
    // the playlist or in the custom template editor when i add the
    // video, both should show previews of what i added."
    //
    // In non-live mode (template editor + scaled thumbnails in the
    // playlist + template gallery cards), the video has no autoplay
    // and would otherwise render as a solid black box. Appending
    // `#t=0.5` to the URL makes the browser paint the frame at 0.5s
    // without playing — works in Chrome, Safari, Firefox. Live mode
    // keeps the raw URL so the player's autoplay loops cleanly from
    // 0:00. JS seek added as a fallback for browsers that strip the
    // fragment.
    const baseUrl = resolveUrl(config.assetUrl);
    const src = !live && baseUrl && !baseUrl.includes('#t=')
      ? `${baseUrl}#t=0.5`
      : baseUrl;
    const vRadius = typeof config.borderRadius === 'number' && config.borderRadius > 0 ? config.borderRadius : undefined;
    const vOpacity = typeof config.opacity === 'number' ? Math.max(0, Math.min(1, config.opacity)) : 1;
    return (
      <div className="absolute top-0 right-0 bottom-0 left-0 overflow-hidden bg-black" style={{ borderRadius: vRadius }}>
        <video
          ref={videoRef}
          src={src}
          className="w-full h-full"
          // Default to fill-the-zone (operator: "drop a video in and it
          // should go full screen"). 'contain' (letterbox) is opt-in via
          // the Fit control. A full-canvas VIDEO widget now fills the
          // screen edge-to-edge regardless of the clip's aspect.
          // fit/opacity/borderRadius come from the bottom-toolbar media
          // controls (same keys the IMAGE widget honors).
          style={{ objectFit: config.fit || config.fitMode || 'cover', opacity: vOpacity }}
          autoPlay={shouldAutoplay}
          muted={shouldMute}
          loop={shouldLoop}
          // Bump preload to 'auto' in non-live too so the first frame
          // actually paints; the difference is negligible (a few KB)
          // for the editor preview but huge for visible-vs-black.
          preload={live ? 'auto' : 'auto'}
          playsInline
          onLoadedMetadata={(e) => {
            if (!live) {
              try { (e.currentTarget as HTMLVideoElement).currentTime = 0.5; } catch { /* ignore */ }
            }
          }}
        />
        {/* Play button overlay — only show in editor preview, not on live player */}
        {!live && (
          <div data-editor-chrome="video-play" className="flex items-center justify-center" style={editorChromeLayerStyle()}>
            <div style={{
              width: '2.5em', height: '2.5em', borderRadius: 999,
              background: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(4px)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <Play style={{ width: '1em', height: '1em', color: 'white', marginLeft: '0.1em' }} />
            </div>
          </div>
        )}
        {/* Name badge — only in editor */}
        {!live && config.assetName && (
          <div data-editor-chrome="asset-name" style={{ ...editorChromeLayerStyle(), pointerEvents: 'none' }}>
            <div className="absolute bottom-[5%] left-[5%] right-[5%]">
              <div style={{
                background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)',
                borderRadius: 6, padding: '0.2em 0.4em',
                fontSize: '0.4em', color: 'rgba(255,255,255,0.8)', fontWeight: 500,
                whiteSpace: 'nowrap' as const, overflow: 'hidden', textOverflow: 'ellipsis',
              }}>
                {config.assetName}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="absolute top-0 right-0 bottom-0 left-0" style={{ background: 'linear-gradient(135deg, #faf5ff, #f3e8ff)' }}>
      <div data-editor-chrome="empty-state" className="flex flex-col items-center justify-center" style={editorChromeLayerStyle()}>
      <div style={{ width: '2.5em', height: '2.5em', borderRadius: 999, background: 'linear-gradient(135deg, #8b5cf6, #a78bfa)', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 4px 15px rgba(139,92,246,0.3)' }}>
        <Play style={{ width: '1em', height: '1em', color: 'white', marginLeft: '0.15em' }} />
      </div>
      <span style={{ fontSize: '0.5em', color: '#a78bfa', fontWeight: 600, marginTop: '0.3em' }}>Add Video</span>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// VideoCarouselWidget — multi-video rotator.
//
// 2026-05-09 — operator: "rotate should only be for pictures not
// videos ... those should auto rotate". Removed the fixed-interval
// timer. The carousel now advances when each clip's `onEnded` fires
// — every video plays in full, then the next plays. The video
// element's `loop` attribute is forced FALSE in multi-clip mode (a
// looping video never ends → the carousel would freeze on slide 1).
//
// Transitions: configurable via `config.transition` (fade /
// slide-left / slide-right / slide-up / cut). Implemented in
// CarouselSlide so IMAGE_CAROUSEL and VIDEO_CAROUSEL share the
// animation code path.
//
// Autoplay/mute: muted is required for browser autoplay policies;
// `live` mode opts in to autoplay.
// ─────────────────────────────────────────────────────────────────────
function VideoCarouselWidget({ config, live }: { config: any; live?: boolean }) {
  const urls: string[] = config.assetUrls || config.urls || [];
  const shouldAutoplay = live && (config.autoplay !== false);
  const shouldMute = config.muted !== false;
  // Default 'cover' (owner 2026-10-12): a video stretched over the canvas must fill it, not letterbox with black bars. An explicit Fit choice still wins.
  const fitMode: 'contain' | 'cover' | 'fill' = config.fitMode || 'fill'; // owner 2026-10-12: fill the box like a playlist fills a screen — no bars, never crop a logo
  const transition: TransitionKind = config.transition || 'fade';

  const [idx, setIdx] = useState(0);
  const videoRef = useRef<HTMLVideoElement>(null);

  // Reset to first clip if the URL list shortens such that the
  // current idx no longer exists.
  useEffect(() => {
    if (idx >= urls.length && urls.length > 0) setIdx(0);
  }, [urls.length, idx]);

  // When the active clip changes, force a fresh play attempt. Browsers
  // require muted for autoplay; we already default to muted=true.
  useEffect(() => {
    if (!shouldAutoplay) return;
    const v = videoRef.current;
    if (!v) return;
    v.play().catch(() => {
      v.muted = true;
      v.play().catch(() => {});
    });
  }, [idx, shouldAutoplay]);

  // Editor-preview safety net: when not in `live` mode autoplay is
  // OFF, so onEnded never fires and a multi-clip carousel would
  // appear frozen. Use a slow fallback timer so editors at least
  // see the rotation behavior. 8s is the historical default.
  useEffect(() => {
    if (live) return;
    if (urls.length < 2) return;
    const t = setInterval(() => setIdx((i) => (i + 1) % urls.length), 8000);
    return () => clearInterval(t);
  }, [live, urls.length]);

  if (urls.length === 0) {
    return (
      <div className="absolute top-0 right-0 bottom-0 left-0" style={{ background: 'linear-gradient(135deg, #faf5ff, #f3e8ff)' }}>
        <div data-editor-chrome="empty-state" className="flex flex-col items-center justify-center" style={editorChromeLayerStyle()}>
        <div style={{ width: '2.5em', height: '2.5em', borderRadius: 999, background: 'linear-gradient(135deg, #8b5cf6, #a78bfa)', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 4px 15px rgba(139,92,246,0.3)' }}>
          <Play style={{ width: '1em', height: '1em', color: 'white', marginLeft: '0.15em' }} />
        </div>
        <span style={{ fontSize: '0.5em', color: '#a78bfa', fontWeight: 600, marginTop: '0.3em' }}>Add Videos</span>
        </div>
      </div>
    );
  }

  const handleEnded = () => {
    // Single clip + ended → restart it. Multi-clip → next.
    if (urls.length === 1) {
      const v = videoRef.current;
      if (v) { try { v.currentTime = 0; v.play().catch(() => {}); } catch { /* noop */ } }
      return;
    }
    setIdx((i) => (i + 1) % urls.length);
  };

  return (
    <div className="absolute top-0 right-0 bottom-0 left-0 overflow-hidden bg-black">
      <CarouselSlide
        // `key` forces React to UNMOUNT the old element on rotate so
        // the transition animation re-runs and stale frames don't
        // linger. Index keyed (not URL) so duplicate URLs in the
        // playlist still trigger a remount.
        key={idx}
        mediaKind="video"
        // In the editor (not live) the clip is paused with preload=metadata,
        // which Safari paints as a black box. A `#t=0.1` media fragment makes
        // every engine paint that frame, so the editor shows the real video
        // (2026-10-12). Live playback keeps the plain URL.
        url={(() => {
          const u = resolveUrl(urls[idx]);
          return !live && typeof u === 'string' && u && !u.includes('#') ? `${u}#t=0.1` : u;
        })()}
        fitMode={fitMode}
        transition={transition}
        videoProps={{
          ref: videoRef as any,
          autoPlay: shouldAutoplay,
          muted: shouldMute,
          // FORCE loop=false in multi-clip mode so onEnded fires.
          // Single-clip carousels can loop in-place via handleEnded.
          loop: false,
          preload: live ? 'auto' : 'metadata',
          playsInline: true,
          onEnded: handleEnded,
        }}
      />
      {/* Pip indicator (matches IMAGE_CAROUSEL pattern) */}
      {urls.length > 1 && (
        <div className="absolute bottom-[5%] left-1/2 -translate-x-1/2 flex gap-1">
          {urls.map((_, i) => (
            <div
              key={i}
              style={{
                width: 6, height: 6, borderRadius: 99,
                background: i === idx ? 'white' : 'rgba(255,255,255,0.4)',
                transition: 'background 0.3s',
              }}
            />
          ))}
        </div>
      )}
      {/* Name badge — editor preview only */}
      {!live && config.assetName && (
        <div data-editor-chrome="asset-name" style={{ ...editorChromeLayerStyle(), pointerEvents: 'none' }}>
          <div className="absolute bottom-[5%] left-[5%] right-[5%]">
            <div style={{
              background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)',
              borderRadius: 6, padding: '0.2em 0.4em',
              fontSize: '0.4em', color: 'rgba(255,255,255,0.8)', fontWeight: 500,
              whiteSpace: 'nowrap' as const, overflow: 'hidden', textOverflow: 'ellipsis',
            }}>
              {config.assetName} ({idx + 1}/{urls.length})
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function LogoWidget({ config }: { config: any }) {
  // Theme dispatch FIRST — each theme's Logo renderer already handles
  // `config.assetUrl` override (falls back to a themed illustration).
  // Without this, tenant logos without an uploaded asset would fall
  // through to the generic shield placeholder even when the zone is
  // meant to look like a mascot/rosette. That's the "Add Logo" box
  // users kept reporting — it was overriding themed logos.
  if (config.theme === 'principals-office') return <PrincipalsOfficeLogo config={config} />;
  if (config.theme === 'office-dashboard') return <OfficeDashboardLogo config={config} />;
  if (config.theme === 'back-to-school') return <BackToSchoolLogo config={config} />;
  if (config.theme === 'diner-chalkboard') return <DinerChalkboardLogo config={config} />;
  if (config.theme === 'rainbow-animated') return <RainbowAnimatedLogo config={config} />;
  if (config.theme === 'rainbow-ribbon') return <RainbowRibbonLogo config={config} />;
  if (config.theme === 'field-day') return <FieldDayLogo config={config} />;
  if (config.theme === 'bulletin-board') return <BulletinBoardLogo config={config} />;
  if (config.theme === 'storybook') return <StorybookLogo config={config} />;
  if (config.theme === 'scrapbook') return <ScrapbookLogo config={config} />;
  if (config.theme === 'track-day') return <TrackDayLogo config={config} />;
  if (config.theme === 'scorebug') return <ScorebugLogo config={config} />;
  if (config.theme === 'jumbotron-pro') return <JumbotronProLogo config={config} />;
  if (config.theme === 'locker-hallway') return <LockerHallwayLogo config={config} />;
  if (config.theme === 'spirit-rally') return <SpiritRallyLogo config={config} />;
  if (config.theme === 'stem-lab') return <StemLabLogo config={config} />;
  if (config.theme === 'morning-news') return <MorningNewsLogo config={config} />;
  if (config.theme === 'art-studio') return <ArtStudioLogo config={config} />;
  if (config.theme === 'varsity-athletic') return <VarsityAthleticLogo config={config} />;
  if (config.theme === 'senior-countdown') return <SeniorCountdownLogo config={config} />;
  if (config.theme === 'news-studio-pro') return <NewsStudioProLogo config={config} />;
  if (config.theme === 'campus-quad') return <CampusQuadLogo config={config} />;
  if (config.theme === 'achievement-hall') return <AchievementHallLogo config={config} />;
  if (config.theme === 'final-chance') return <FinalChanceLogo config={config} />;
  if (config.theme === 'high-school-athletics') return <AthleticsLogo config={config} />;
  if (config.theme === 'middle-school-hall') return <MSHallLogo config={config} />;
  if (config.assetUrl) {
    return (
      <div className="absolute top-0 right-0 bottom-0 left-0 flex items-center justify-center p-[8%]">
        <img src={resolveUrl(config.assetUrl)} alt="Logo" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
      </div>
    );
  }
  return (
    <div className="absolute top-0 right-0 bottom-0 left-0" style={{ background: 'linear-gradient(135deg, #eef2ff, #e0e7ff)' }}>
      <div data-editor-chrome="empty-state" className="flex flex-col items-center justify-center" style={editorChromeLayerStyle()}>
      <Shield style={{ width: '2em', height: '2em', color: '#818cf8', opacity: 0.5 }} />
      <span style={{ fontSize: '0.5em', color: '#818cf8', fontWeight: 600, marginTop: '0.3em' }}>Add Logo</span>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════
// TOUCH WIDGETS — Phase D2.9 + D2.10
// ═══════════════════════════════════════════════════════
//
// One widget type (TOUCH_POINT), many visual variants. Tap detection
// is identical across variants — the zone's onClick handler in the
// player runtime is what fires the configured Tap Action. The
// variant only controls what the visitor SEES (an arrow, a button,
// a hamburger, nothing).
//
// Every variant uses brand-primary CSS vars so tenant theming
// flows through automatically. `em`-based sizing (relative to the
// zone's container font-size) keeps the icon/label proportional
// when the operator resizes the hotspot.
//
// Renderer contract:
//   - Hotspot variants ('hotspot') return null — the zone div is
//     itself the tap target; we don't paint anything visible.
//   - Visual variants return a fully styled button + label using
//     inline styles (Tailwind utility classes would be cleaner but
//     we already mix both throughout WidgetRenderer; inline keeps
//     this contained).
//
// Sizing inside each variant uses % of the zone or em so the
// affordance scales with how the operator drags the zone.

/**
 * ── PICKER THUMBNAIL (2026-09-12) ──────────────────────────────────────
 * Every touch point defaults to `bgColor: 'transparent'` — correct on a board,
 * where the operator drops it ON TOP of their own content and the zone
 * rectangle must not show. In the 185x116 picker tile that leaves a small glyph
 * floating on the panel's own pale ground: the tile measurer put the painted
 * fraction at 1-4% of the box across the family, and at literally 0% for
 * `hotspot`, which renders null by design. Twenty-five near-identical blank
 * rectangles is not a choice.
 *
 * So the THUMBNAIL — and only the thumbnail — supplies the dark screen a touch
 * point is meant to sit on, plus the tap ring that makes it read as a TARGET
 * rather than an icon. `_thumb` is set by VariantPicker; nothing here can reach
 * a zone or a player.
 */
function TouchThumbGround({ children }: { children: React.ReactNode }) {
  return (
    <div className="absolute top-0 right-0 bottom-0 left-0 overflow-hidden" style={{ background: 'linear-gradient(150deg,#1e293b,#0f172a)' }}>
      <div
        style={{
          position: 'absolute', top: '50%', left: '50%', width: '58%', height: '58%',
          marginTop: '-29%', marginLeft: '-29%', borderRadius: 999,
          border: '2px solid rgba(148,163,184,0.45)',
        }}
        aria-hidden
      />
      {children}
    </div>
  );
}

export function TouchPointWidget({ config }: { config: any }) {
  if (config?._thumb !== true) return <TouchPointBody config={config} />;
  let v = String(config?.variant || 'hotspot').toLowerCase();
  if (v.startsWith('touch-')) v = v.slice('touch-'.length);
  return (
    <TouchThumbGround>
      {v === 'hotspot' || v === '' ? (
        // Depict the invisible thing: a dashed tap region over the screen.
        <div
          style={{
            position: 'absolute', top: '18%', left: '14%', width: '72%', height: '64%',
            border: '2px dashed rgba(125,211,252,0.85)', borderRadius: 10,
            background: 'rgba(56,189,248,0.12)',
          }}
          aria-hidden
        />
      ) : (
        <TouchPointBody config={config} />
      )}
    </TouchThumbGround>
  );
}

function TouchPointBody({ config }: { config: any }) {
  // Normalize the variant — VariantPicker drops use `touch-${id}` to
  // namespace the registered id; the legacy WidgetPalette path used
  // the bare string. Either way TouchPointWidget switches on the
  // unprefixed form.
  let variant = String(config?.variant || 'hotspot').toLowerCase();
  if (variant.startsWith('touch-')) variant = variant.slice('touch-'.length);

  // ── Operator-controlled customization (Phase D2.12) ──
  // Three knobs read from defaultConfig with sensible brand-color
  // fallbacks. All three round-trip through the Properties panel
  // editor — see ContentFields case 'TOUCH_POINT' below.
  //   bgColor — button fill / disc background
  //              'transparent' → GHOST MODE: no disc, no shadow,
  //                              icon-only render. Operator: "i see
  //                              no way to go back to transparency"
  //                              — Properties picker's Clear button
  //                              sends 'transparent' here.
  //   color   — icon + text color
  //              'transparent' → inherit brand default (an invisible
  //                              icon is useless; we treat the clear
  //                              gesture as a reset signal).
  //   label   — text overlaid on labeled variants (tap-prompt /
  //             square / back / next / print)
  const rawBgColor: string = String(config?.bgColor || '');
  const rawColor: string = String(config?.color || '');
  const ghostMode = rawBgColor === 'transparent';
  const bgColor: string = ghostMode
    ? 'transparent'
    : (rawBgColor || 'var(--brand-primary, #7c3aed)');
  const color: string = (rawColor && rawColor !== 'transparent')
    ? rawColor
    : 'var(--brand-primary-ink, #ffffff)';
  // In ghost mode the icon needs a default color too — the brand-ink
  // is usually white which would be invisible without a disc behind
  // it. Fall back to the brand primary so the icon stays visible
  // against any scene background.
  const ghostIconColor: string = (rawColor && rawColor !== 'transparent')
    ? rawColor
    : 'var(--brand-primary, #7c3aed)';
  const label: string | undefined = typeof config?.label === 'string' ? config.label : undefined;

  // Hotspot variant — runtime invisible; BuilderZone draws the editor
  // overlay so the operator can still see + position it. The picker tile is
  // handled by TouchPointWidget below, which has to show SOMETHING.
  if (variant === 'hotspot' || variant === '') return null;

  // ─────────────────────────────────────────────────────
  // Container-query sizing (Phase D2.12 — replaces em).
  //
  // Operator: "these icons arent edituable... they dont get any
  // larger." The previous `em`-based sizing was relative to the
  // parent's font-size, which never changed when the operator
  // resized the zone. cqmin = 1% of the SMALLER container-query
  // dimension, so an icon at `40cqmin` is always 40% of the zone's
  // smaller side — drag the zone bigger, the icon scales with it.
  //
  // Wrapper sets `container-type: size` so cqw/cqh/cqmin units
  // inside it resolve to THIS container, not the page viewport.
  // ─────────────────────────────────────────────────────
  const containerStyle: React.CSSProperties = {
    width: '100%',
    height: '100%',
    containerType: 'size',
    containerName: 'tp',
    overflow: 'hidden',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  };

  // Pill / chip shared base — for variants that flow horizontally
  // with optional text (tap-prompt, back, next, square, print, search).
  // Ghost mode drops the background + shadow so the label/icon
  // floats inline with no disc behind it.
  const pillStyle: React.CSSProperties = {
    width: '100%',
    height: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '4cqmin',
    background: ghostMode ? 'transparent' : bgColor,
    color: ghostMode ? ghostIconColor : color,
    border: 'none',
    boxShadow: ghostMode ? 'none' : '0 1cqmin 3cqmin rgba(0,0,0,0.18)',
    fontWeight: 800,
    fontSize: '14cqmin',
    letterSpacing: '0.01em',
    overflow: 'hidden',
    padding: '4cqmin 6cqmin',
  };

  // Round-disc shared base — for icon-only variants (home, close,
  // menu, help, phone, email, share, heart, star, volume, info,
  // arrows, circle, play).
  //
  // 2026-05-12 follow-up — operator: "still making the square
  // background colored. i changed both to a color and got this"
  // (screenshot shows the full rectangular zone filled, not an
  // inscribed circle). Root cause: the previous `aspectRatio +
  // width: auto + height: 100%` combo didn't reliably produce a
  // square inside a flex container — width 'auto' often
  // collapsed to "stretch" depending on the flex axis behavior,
  // and the disc ended up taking the rectangular zone size,
  // border-radius 999px clamping to a pill rather than a circle.
  //
  // Fix: explicit equal-side sizing via `min(100cqw, 100cqh)` —
  // the smaller of the container-query width / height. Inscribed
  // square in any aspect, regardless of flex behavior. With
  // border-radius: 50% (half the disc's smaller side) it
  // renders as a true circle every time.
  //
  // Ghost mode: drop background/shadow/sizing so the icon fills
  // the zone freely (no inscribed-circle clipping). The operator
  // gets a pure-icon affordance — useful when they have a
  // colored scene background and want the icon to BE the visual,
  // not a button on top of one.
  const discSize = 'min(100cqw, 100cqh)';
  const discStyle = (overrides: Partial<React.CSSProperties> = {}): React.CSSProperties => ({
    width: ghostMode ? '100%' : discSize,
    height: ghostMode ? '100%' : discSize,
    borderRadius: ghostMode ? 0 : '50%',
    background: ghostMode ? 'transparent' : bgColor,
    color: ghostMode ? ghostIconColor : color,
    boxShadow: ghostMode ? 'none' : '0 1cqmin 3cqmin rgba(0,0,0,0.18)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    ...overrides,
  });

  // Icon sizing — cqmin so it scales with the smaller zone dimension.
  // Bigger zone = bigger icon, automatically.
  const iconLg: React.CSSProperties = { width: '40cqmin', height: '40cqmin', flexShrink: 0 };
  const iconMd: React.CSSProperties = { width: '12cqmin', height: '12cqmin', flexShrink: 0 };

  // Helper for variants that ship their own themed default colors
  // (close=slate, help=amber, play=white-on-brand, heart=pink,
  // star=amber, info=blue). Three modes per variant:
  //   1. Operator hasn't set color → use the variant's themed default
  //   2. Operator set a real color → use the operator's value
  //   3. Operator cleared bgColor to 'transparent' → GHOST MODE:
  //      no disc fill, no shadow; icon color falls back to the
  //      variant's THEMED bg color (NOT brand-ink) so the icon
  //      keeps its visual identity (heart stays pink, star stays
  //      amber, etc.) when there's no disc behind it.
  const themedDisc = (
    themedBg: string,
    themedFg: string,
    shadowRGBA?: string,
  ): Partial<React.CSSProperties> => {
    if (ghostMode) {
      return {
        background: 'transparent',
        color: (rawColor && rawColor !== 'transparent') ? rawColor : themedBg,
        boxShadow: 'none',
      };
    }
    return {
      background: rawBgColor || themedBg,
      color: (rawColor && rawColor !== 'transparent') ? rawColor : themedFg,
      ...(shadowRGBA ? { boxShadow: `0 2cqmin 6cqmin ${shadowRGBA}` } : {}),
    };
  };

  switch (variant) {
    case 'tap-prompt':
      return (
        <div style={containerStyle}>
          <div style={{ ...pillStyle, borderRadius: '999px' }}>
            <MousePointerClick style={iconMd} aria-hidden />
            <span style={{ whiteSpace: 'nowrap' }}>{label || 'Tap to continue'}</span>
          </div>
        </div>
      );

    case 'circle':
      return (
        <div style={containerStyle}>
          <div style={discStyle()}>
            <Hand style={{ width: '45%', height: '45%' }} aria-hidden />
          </div>
        </div>
      );

    case 'square':
      return (
        <div style={containerStyle}>
          <div style={{ ...pillStyle, borderRadius: '8cqmin' }}>
            {label ? <span style={{ whiteSpace: 'nowrap' }}>{label}</span> : <Hand style={iconMd} aria-hidden />}
          </div>
        </div>
      );

    case 'arrow-right':
      return (
        <div style={containerStyle}>
          <div style={discStyle()}>
            <ArrowRight style={{ width: '55%', height: '55%' }} aria-hidden />
          </div>
        </div>
      );
    case 'arrow-left':
      return (
        <div style={containerStyle}>
          <div style={discStyle()}>
            <ArrowLeft style={{ width: '55%', height: '55%' }} aria-hidden />
          </div>
        </div>
      );
    case 'arrow-up':
      return (
        <div style={containerStyle}>
          <div style={discStyle()}>
            <ArrowUp style={{ width: '55%', height: '55%' }} aria-hidden />
          </div>
        </div>
      );
    case 'arrow-down':
      return (
        <div style={containerStyle}>
          <div style={discStyle()}>
            <ArrowDown style={{ width: '55%', height: '55%' }} aria-hidden />
          </div>
        </div>
      );

    // ── Kiosk nav vocabulary ──
    case 'home':
      return (
        <div style={containerStyle}>
          <div style={discStyle()}>
            <Home style={{ width: '45%', height: '45%' }} aria-hidden />
          </div>
        </div>
      );
    case 'back':
      return (
        <div style={containerStyle}>
          <div style={{ ...pillStyle, borderRadius: '999px', justifyContent: 'flex-start' }}>
            <ArrowLeft style={iconMd} aria-hidden />
            <span style={{ whiteSpace: 'nowrap' }}>{label || 'Back'}</span>
          </div>
        </div>
      );
    case 'next':
      return (
        <div style={containerStyle}>
          <div style={{ ...pillStyle, borderRadius: '999px', justifyContent: 'flex-end' }}>
            <span style={{ whiteSpace: 'nowrap' }}>{label || 'Next'}</span>
            <ArrowRight style={iconMd} aria-hidden />
          </div>
        </div>
      );
    case 'close':
      // High-contrast slate fallback for close — operator can override
      // via Properties; clearing bgColor returns to ghost mode.
      return (
        <div style={containerStyle}>
          <div style={discStyle(themedDisc('rgba(15, 23, 42, 0.78)', '#ffffff'))}>
            <X style={{ width: '45%', height: '45%' }} aria-hidden />
          </div>
        </div>
      );
    case 'menu':
      return (
        <div style={containerStyle}>
          <div style={discStyle({ borderRadius: '12cqmin' })}>
            <Menu style={{ width: '45%', height: '45%' }} aria-hidden />
          </div>
        </div>
      );
    case 'help':
      // Amber default for "help" — universal advisory color.
      return (
        <div style={containerStyle}>
          <div style={discStyle(themedDisc('var(--brand-accent, #f59e0b)', 'var(--brand-accent-ink, #ffffff)'))}>
            <HelpCircle style={{ width: '55%', height: '55%' }} aria-hidden />
          </div>
        </div>
      );
    case 'play':
      // White-on-brand for play CTAs — sits on top of a video tile.
      return (
        <div style={containerStyle}>
          <div style={discStyle(themedDisc('rgba(255,255,255,0.92)', 'var(--brand-primary, #7c3aed)', 'rgba(0,0,0,0.35)'))}>
            <Play style={{ width: '45%', height: '45%', marginLeft: '6%' }} fill="currentColor" aria-hidden />
          </div>
        </div>
      );

    // ── Communication ──
    case 'qr':
      return <QrCodeVariant config={config} bgColor={bgColor} color={color} />;
    case 'info':
      return (
        <div style={containerStyle}>
          <div style={discStyle(themedDisc('var(--brand-accent, #3b82f6)', 'var(--brand-accent-ink, #ffffff)'))}>
            <Info style={{ width: '55%', height: '55%' }} aria-hidden />
          </div>
        </div>
      );
    case 'phone':
      return (
        <div style={containerStyle}>
          <div style={discStyle()}>
            <Phone style={{ width: '45%', height: '45%' }} aria-hidden />
          </div>
        </div>
      );
    case 'email':
      return (
        <div style={containerStyle}>
          <div style={discStyle()}>
            <Mail style={{ width: '45%', height: '45%' }} aria-hidden />
          </div>
        </div>
      );
    case 'share':
      return (
        <div style={containerStyle}>
          <div style={discStyle()}>
            <Share2 style={{ width: '45%', height: '45%' }} aria-hidden />
          </div>
        </div>
      );

    // ── Engagement ──
    case 'heart':
      return (
        <div style={containerStyle}>
          <div style={discStyle(themedDisc('#ec4899', '#ffffff', 'rgba(236, 72, 153, 0.35)'))}>
            <Heart style={{ width: '50%', height: '50%' }} fill="currentColor" aria-hidden />
          </div>
        </div>
      );
    case 'star':
      return (
        <div style={containerStyle}>
          <div style={discStyle(themedDisc('#f59e0b', '#ffffff', 'rgba(245, 158, 11, 0.35)'))}>
            <Star style={{ width: '55%', height: '55%' }} fill="currentColor" aria-hidden />
          </div>
        </div>
      );

    // ── Utility ──
    case 'search':
      return (
        <div style={containerStyle}>
          <div style={{ ...pillStyle, borderRadius: '999px' }}>
            <Search style={iconMd} aria-hidden />
          </div>
        </div>
      );
    case 'volume':
      return (
        <div style={containerStyle}>
          <div style={discStyle()}>
            <Volume2 style={{ width: '50%', height: '50%' }} aria-hidden />
          </div>
        </div>
      );
    case 'print':
      return (
        <div style={containerStyle}>
          <div style={{ ...pillStyle, borderRadius: '8cqmin' }}>
            <Printer style={iconMd} aria-hidden />
            <span style={{ whiteSpace: 'nowrap' }}>{label || 'Print'}</span>
          </div>
        </div>
      );

    default:
      // Unknown variant → invisible. Keeps forward-compat with
      // future variants the player doesn't know yet.
      return null;
  }
}

// ── Real QR code rendering (Phase D2.12) ──
// Operator: "i dont see how you tie that QR code into an actual
// working one." The placeholder was a lucide QrCode icon + URL text;
// scanning it did nothing because it wasn't an actual QR code.
//
// Fix: generate a real QR via the bundled `qrcode` library on a hidden
// canvas, convert to a data URL, render as an <img>. Re-renders only
// when qrText changes (memoized in useEffect dep). White card around
// the QR + the URL preview below so visitors know what they're
// scanning.
function QrCodeVariant({ config, bgColor, color }: { config: any; bgColor: string; color: string }) {
  const qrText: string = typeof config?.qrText === 'string' && config.qrText.trim()
    ? config.qrText.trim()
    : '';
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    if (!qrText) { setDataUrl(''); return; }
    let cancelled = false;
    // Dynamic import keeps the qrcode lib out of the initial bundle —
    // most templates don't have QR widgets. ~15KB saved on first paint.
    import('qrcode').then((QR) => {
      QR.toDataURL(qrText, { width: 512, margin: 1, errorCorrectionLevel: 'M' })
        .then((url: string) => { if (!cancelled) setDataUrl(url); })
        .catch(() => { if (!cancelled) setDataUrl(''); });
    }).catch(() => { /* qrcode unavailable; show fallback */ });
    return () => { cancelled = true; };
  }, [qrText]);

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        containerType: 'size',
        containerName: 'tp',
        overflow: 'hidden',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '4cqmin',
      }}
    >
      <div
        style={{
          aspectRatio: '1 / 1',
          maxWidth: '100%',
          maxHeight: '100%',
          background: color === 'var(--brand-primary-ink, #ffffff)' || /^#?[fF]{3,6}$/.test(color || '') ? '#ffffff' : bgColor,
          // The frame fills the zone; inner QR + caption split it.
          borderRadius: '4cqmin',
          boxShadow: '0 2cqmin 6cqmin rgba(0,0,0,0.18)',
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          padding: '6cqmin',
          gap: '4cqmin',
          border: '0.5cqmin solid #e2e8f0',
          overflow: 'hidden',
        }}
      >
        {dataUrl ? (
          <img
            src={dataUrl}
            alt={`QR code linking to ${qrText}`}
            style={{ width: '80%', height: 'auto', imageRendering: 'pixelated', flexShrink: 0 }}
          />
        ) : (
          <QrCode style={{ width: '60%', height: '60%', color: '#0f172a' }} aria-hidden />
        )}
        <span style={{
          fontSize: '6cqmin',
          fontWeight: 700,
          color: '#475569',
          whiteSpace: 'nowrap',
          textOverflow: 'ellipsis',
          overflow: 'hidden',
          maxWidth: '100%',
          textAlign: 'center',
        }}>
          {qrText ? (qrText.length > 32 ? qrText.slice(0, 30) + '…' : qrText) : 'Set URL in Properties'}
        </span>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════
// WEB / CONTENT WIDGETS
// ═══════════════════════════════════════════════════════

/**
 * EXTERNAL_HTML — renders a self-contained HTML signage template
 * (the industry signage pack + HS district pack) in a sandboxed
 * iframe. The HTML files live under apps/web/public/templates/ and
 * are served same-path; each is a complete 3840×2160 document that
 * scales itself to the iframe via its own inline auto-fit JS.
 *
 * `sandbox="allow-scripts"` (NO allow-same-origin): the template's
 * own JS runs (needed for auto-fit + ticker scroll), but the frame
 * gets a null origin and cannot touch the parent document, cookies,
 * or storage. A broken template — parse error, runaway JS, bad CSS —
 * is fully contained to its own frame. That containment is the
 * whole point: it makes adding 78 templates a zero-risk operation
 * for the dashboard.
 */
function ExternalHtmlWidget({ config, freeze }: { config: any; freeze?: boolean }) {
  const url = typeof config?.url === 'string' ? config.url.trim() : '';
  // AI DESIGNER (2026-06-28): a board can carry its HTML INLINE (config.html)
  // instead of a hosted url — used by AI-authored full-HTML boards (per-tenant
  // runtime content that can't be a build-time public file). Rendered via the
  // SAME null-origin sandboxed iframe, just through `srcdoc`. Inline HTML also
  // rides in the template payload, so the player service-worker caches it for
  // free (no external fetch). The url path is unchanged when no html is present.
  const inlineHtml = typeof config?.html === 'string' ? config.html.trim() : '';

  // Passthrough payload — base64url-encoded JSON on URL params:
  //   ?brand=…       CSS custom-property overrides (colors, fonts)
  //   ?text=…        per-data-field text overrides
  //   ?textStyles=…  per-data-field inline-style overrides
  //   ?img=…         per-image-slot URL overrides (G3) — keyed by the
  //                  template's data-img / data-slot, applied as
  //                  background-image / src on the matching element.
  //   ?video=…       per-video-slot URL overrides — keyed by data-videoslot
  //                  and applied to the matching <video> / <source> element.
  // The V2 shim (apps/web/scripts/inject-shim-v2.cjs) reads them all
  // and applies them at first paint. Only non-empty keys are sent so a
  // template's own defaults show through for anything the operator
  // hasn't customized.
  //
  // textStyles is the canonical source for per-field inline-style
  // overrides; cfg._styles is the source the editor's bottom-bar
  // writes to (shared with HS widgets). Send EITHER, picking the
  // canonical one first and falling back to _styles so the bottom-bar
  // experience works without operator-facing schema churn.
  //
  // 2026-09-12 (M0-3) — TRANSLATE before sending. The builder's text bar
  // writes BOOLEANS (`{bold:true, italic:true, underline:true,
  // strikethrough:true}`); every board shim — the baked one, the 30
  // hand-crafted menu shims, the kiosk `_edit-shim.js`, the AI designer
  // shim — reads CSS props only. Forwarding the map verbatim is why
  // pressing Bold lit the button and changed nothing on all 250 packaged
  // boards, in the builder AND on the player (both render through THIS
  // component). `toCssTextStyleMap` is the one contract BuilderZone and
  // the player's rule builders also derive from.
  const srcWithOverrides = useMemo(() => {
    if (!url) return '';
    const styles = toCssTextStyleMap(config?.textStyles ?? config?._styles);
    const params: Array<[string, unknown]> = [
      ['brand', config?.brand],
      // A `{{pos.item:…}}` binding token is never text — the board shows its
      // own copy until the live value arrives (postResolvedBindings below).
      ['text', stripBindingTokens(config?.textOverrides)],
      ['textStyles', styles],
      ['img', config?.imageOverrides],
      ['video', config?.videoOverrides],
      ['mediaStyles', config?.mediaStyles],
      // ?actions=… per-[data-action] button → platform touch-action map
      // ({ key: { type, target } }). The kiosk shim reads it and, on a
      // visitor tap, posts educms-action to the parent; the PLAYER runs it
      // through dispatchTouchAction (the builder preview just ignores it).
      ['actions', config?.actionOverrides],
      // ?repeat={"event":4} — how many rows a repeating list shows. The
      // shim grows/shrinks the real DOM and redistributes the space.
      ['repeat', config?.repeatCounts],
    ];
    const segments: string[] = [];
    for (const [name, raw] of params) {
      if (!raw || typeof raw !== 'object') continue;
      // Drop empty / blank values so the template defaults show through.
      const clean: Record<string, unknown> = {};
      for (const k of Object.keys(raw)) {
        // Directory documents can contain hundreds of rows and inline media.
        // Send them through the frame bridge, never an oversized iframe URL.
        if (name === 'text' && (k === 'directory.payload' || k === 'cre.payload')) continue;
        const v = (raw as Record<string, unknown>)[k];
        if (v == null) continue;
        // An EMPTY string is meaningful for `text`: the operator deleted
        // the copy and wants the element blank. Dropping it here would
        // resurrect the board's own default — the same defect the panel
        // had, just one layer down. Empty stays empty for text; for the
        // other maps (brand colors, image URLs) blank still means unset.
        if (typeof v === 'string' && !v.trim() && name !== 'text') continue;
        if (typeof v === 'object' && Object.keys(v as object).length === 0) continue;
        clean[k] = v;
      }
      if (Object.keys(clean).length === 0) continue;
      try {
        const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(clean))))
          .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        segments.push(`${name}=${b64}`);
      } catch {
        /* ignore — fall through with whatever segments did encode */
      }
    }
    let result = url;
    if (segments.length > 0) {
      const joiner = url.includes('?') ? '&' : '?';
      result = `${url}${joiner}${segments.join('&')}`;
    }
    // Gallery-grid freeze: the baked shim (EDUCMS-SHIM-V6 / EDUCMS-CLICK-V2 /
    // EDUCMS-FREEZE-V1 / kiosk _edit-shim.js) renders one auto-fit frame then
    // kills all timers + animations. Only the gallery grid passes freeze; the
    // preview modal, builder, and player render fully live.
    if (freeze) {
      result += `${result.includes('?') ? '&' : '?'}freeze=1`;
    }
    return result;
  // Media changes go through postMediaOverrides below. Keeping the iframe
  // URL stable preserves a kiosk's current screen while replacing/rotating.
  // A different board or non-media config still encodes the current maps.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, config?.brand, config?.textOverrides, config?.textStyles, config?._styles, config?.actionOverrides, config?.repeatCounts, freeze]);

  // ── Explicit POS bindings (2026-09-23, POS-A) ───────────────────
  // A board can be told WHICH POS item a row or a field shows (see
  // lib/menu/resolve-menu-bindings.ts): row slots `{ 'item.N': id }` (a kept
  // POS-bound AI board, the Super Taco walls) and single fields
  // `{ key: { externalId, field } }` (+ legacy `{{pos.item:…}}` tokens) from
  // the builder's bind control. Before this nothing read either.
  //
  // WHO RESOLVES WHAT. An inline (AI) board's runtime cannot read a menu, so
  // everything bound on it is resolved HERE. A packaged board with its own menu
  // runtime reads its row slots itself (the Super Taco `menu.bindings`
  // contract — resolving them here too would overwrite its own formatting,
  // e.g. a combo's "#1" prefix), so only single-field bindings are resolved
  // here for it.
  const menuBindings = useMemo(
    () => parseMenuBindings(config?.posItemBindings, config?.textOverrides),
    [config?.posItemBindings, config?.textOverrides],
  );
  const resolvableBindings = useMemo<MenuBindings>(
    () => (inlineHtml ? menuBindings : { slots: {}, fields: menuBindings.fields }),
    [inlineHtml, menuBindings],
  );
  const hasResolvableBindings = countMenuBindings(resolvableBindings) > 0;
  const boundFieldKeys = useMemo(() => Object.keys(menuBindings.fields).sort().join(','), [menuBindings]);

  // ── Live menu feed (CTS-style) ──────────────────────────────────
  // QSR / restaurant / bar menu boards feed live the same way the sports
  // board does: the parent polls THIS screen's resolved menu (per-location
  // prices + sold-out applied server-side) and postMessages it into the
  // (sandboxed, null-origin) iframe, where the board's own applyMenu()
  // overlays live prices onto matching items by name — live wins where the
  // POS knows the item, the operator's static text shows otherwise (the
  // same freshness-overlay the CTS scoreboard uses).
  //
  // 2026-09-23 — the feed runs for exactly the boards that can USE it: a
  // packaged board with its own menu runtime (boardHasMenuRuntime — not the
  // sixteen `redesign-*` boards, which have none), or any board with an
  // explicit binding. A "Driven by POS" flag alone no longer starts a 30-s
  // poll that nothing on the board reads; and a frozen gallery thumbnail
  // never polls (a grid of menu boards was one poller per card).
  // The editor's POS claim reads the same function (template-live-data.ts).
  const menuDriven = !freeze && packagedBoardReadsMenu(config);
  const isSuperTacoWall = ['25-super-taco-', '26-super-taco-', '27-super-taco-'].some((part) => url.includes(part));
  // A category narrows what a board's own runtime name-matches; explicit
  // bindings resolve against the WHOLE menu (a bound item in another section
  // is not "missing"), so with bindings the feed is fetched unfiltered and the
  // category applied here, to the copy the board's runtime receives.
  const posCategory = typeof config?.posCategory === 'string' && config.posCategory.trim() ? config.posCategory.trim() : undefined;
  // includeUnavailable: the fixed-slot HTML boards grey out 86'd items
  // (the shim's applyMenu styles them) rather than dropping them.
  const liveMenu = usePosMenuItems(menuDriven, hasResolvableBindings ? undefined : posCategory, { includeUnavailable: true, connectionId: typeof config?.posConnectionId === 'string' ? config.posConnectionId : undefined, providerId: typeof config?.posProvider === 'string' ? config.posProvider : isSuperTacoWall ? 'toast' : undefined });
  const menuConfigured = menuSourceConfigured(liveMenu);
  const boardMenu = useMemo(
    () => (Array.isArray(liveMenu) && hasResolvableBindings && posCategory
      ? liveMenu.filter((it) => it.category === posCategory)
      : liveMenu),
    [liveMenu, hasResolvableBindings, posCategory],
  );
  // On-glass words ("Sold out") follow the BOARD's language: an AI board
  // declares it in <html lang>; the packaged boards are English.
  const glassLabels = useMemo(() => glassLabelsFor(inlineHtml ? boardLangOf(inlineHtml) : 'en'), [inlineHtml]);
  const resolvedBindings = useMemo(
    () => resolveMenuBindings({ bindings: resolvableBindings, items: liveMenu, configured: menuConfigured, labels: glassLabels }),
    [resolvableBindings, liveMenu, menuConfigured, glassLabels],
  );
  // ── Gym media state ─────────────────────────────────────────────
  // Same shape as the live menu feed below: the parent resolves the
  // board's bound sources and postMessages ONE snapshot into the
  // (sandboxed, null-origin) iframe, where _media-runtime.js paints the
  // status labels. The board itself never talks to a provider and never
  // decides what it may claim — it renders what this says.
  //
  // Auto-on for the gym media board URLs; every other board pays nothing.
  const isGymMediaBoard = /\/templates\/fitness\/gym-media-/.test(url);
  const gymMedia = useGymMedia(
    isGymMediaBoard,
    config?.mediaSource,
    typeof config?.timeZone === 'string' ? config.timeZone : undefined,
  );

  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const postGymMedia = useCallback(() => {
    const win = frameRef.current?.contentWindow;
    if (!win || !gymMedia) return;
    try {
      win.postMessage({ type: 'educms-overrides', media: gymMedia }, '*');
    } catch { /* detached / cross-origin frame — ignore */ }
  }, [gymMedia]);
  useEffect(() => {
    postGymMedia();
    const el = frameRef.current;
    if (!el) return;
    // The board also announces `educms-media-ready`, because the snapshot
    // can resolve before the frame finishes loading (and vice versa).
    const onReady = (e: MessageEvent) => {
      // H-9 (2026-10-11): only THIS board's frame may ask for the snapshot.
      if (e?.source !== el.contentWindow) return;
      if (e?.data && (e.data as { type?: string }).type === 'educms-media-ready') postGymMedia();
    };
    el.addEventListener('load', postGymMedia);
    window.addEventListener('message', onReady);
    return () => {
      el.removeEventListener('load', postGymMedia);
      window.removeEventListener('message', onReady);
    };
  }, [postGymMedia]);

  // ── The resolved bindings message (2026-09-23, POS-A) ───────────
  // THE ORDERING CONTRACT: this message is always the LAST one a board
  // receives in any burst — after the menu (so an explicit binding beats the
  // board's own name guess: a packaged board's applyMenu runs only on a
  // message that carries `menu`, so a later text-only message is final), and
  // after the operator's own overrides (so a stale typed value can never cover
  // a live price). Both posting paths below end with it, and on a frame load
  // the overrides listener is registered first, so the order holds there too.
  //
  //   inline (AI) board → `pos`: the full desired state for its VOS-LIVE-MENU
  //     runtime (designer-safe-srcdoc.ts), which also greys sold-out rows and
  //     re-fits the text; anything it painted before and that is not listed
  //     goes back to the board's own words.
  //   packaged board    → `text`: field key → text, applied by its own shim.
  //
  // THE SENDER CONTRACT (2026-09-23). An AI board's runtimes (EDUCMS-SHIM-V7,
  // VOS-LIVE-MENU) drop every message whose `source` is not their
  // `window.parent`, so a sibling frame on the same screen cannot spoof them.
  // Every post in this component comes from the window that renders the
  // iframe, i.e. its parent — keep it that way: a post relayed through any
  // other window is silently ignored by the board.
  const postResolvedBindings = useCallback((win: Window, resolved: ResolvedMenuBindings) => {
    try {
      if (inlineHtml) {
        win.postMessage({ type: 'educms-overrides', pos: designerPosPayload(resolved) }, '*');
        return;
      }
      const text = resolvedBindingText(resolved);
      if (Object.keys(text).length) win.postMessage({ type: 'educms-overrides', text }, '*');
    } catch { /* detached / cross-origin frame — ignore */ }
  }, [inlineHtml]);
  // The overrides path reads the latest resolution through a ref so that a
  // 30-s menu poll does not re-post every operator override too.
  const resolvedBindingsRef = useRef<ResolvedMenuBindings>(resolvedBindings);
  useEffect(() => { resolvedBindingsRef.current = resolvedBindings; }, [resolvedBindings]);

  // AI DESIGNER overrides (Phase 4): a srcdoc board has NO URL, so brand / text /
  // textStyles / image overrides reach the baked EDUCMS-SHIM-V6 via postMessage
  // (educms-overrides) — the SAME message the static boards' URL-param path and
  // the live-menu feed already use. Only fires for inline (srcdoc) boards; the
  // url path keeps its URL-param passthrough. Re-posts on frame load + on change.
  // Declared BEFORE the menu effect on purpose: its 'load' listener must be
  // registered first, so on a frame load the menu + bindings arrive after it.
  const postDesignerOverrides = useCallback(() => {
    if (!inlineHtml && !config?.directoryDocument && !config?.touchDocument) return;
    const win = frameRef.current?.contentWindow;
    if (!win) return;
    // Same translation as the URL path — see the comment there (M0-3).
    const styles = toCssTextStyleMap(config?.textStyles ?? config?._styles);
    const payload: Record<string, unknown> = { type: 'educms-overrides' };
    if (config?.brand) payload.brand = config.brand;
    // Never a `{{pos.item:…}}` token — see the URL path.
    const text = stripBindingTokens(config?.textOverrides);
    if (config?.directoryDocument) payload.text = { ...(text || {}), 'directory.payload': JSON.stringify(config.directoryDocument) };
    else if (config?.touchDocument) payload.text = { ...(text || {}), 'cre.payload': JSON.stringify(config.touchDocument) };
    else if (text) payload.text = text;
    if (styles) payload.textStyles = styles;
    if (config?.imageOverrides) payload.img = config.imageOverrides;
    if (config?.videoOverrides) payload.video = config.videoOverrides;
    if (config?.mediaStyles) payload.mediaStyles = config.mediaStyles;
    if (config?.actionOverrides) payload.actions = config.actionOverrides;
    if (config?.repeatCounts) payload.repeat = config.repeatCounts;
    try { win.postMessage(payload, '*'); } catch { /* detached / cross-origin — ignore */ }
    postResolvedBindings(win, resolvedBindingsRef.current);
  }, [inlineHtml, config?.directoryDocument, config?.touchDocument, config?.brand, config?.textOverrides, config?.textStyles, config?._styles, config?.imageOverrides, config?.videoOverrides, config?.mediaStyles, config?.actionOverrides, config?.repeatCounts, postResolvedBindings]);
  useEffect(() => {
    postDesignerOverrides();
    const el = frameRef.current;
    if (!el) return;
    el.addEventListener('load', postDesignerOverrides);
    return () => { el.removeEventListener('load', postDesignerOverrides); };
  }, [postDesignerOverrides]);

  const hadMediaOverrides = useRef(false);
  const postMediaOverrides = useCallback(() => {
    const hasMedia = [config?.imageOverrides, config?.videoOverrides, config?.mediaStyles].some(map => map && Object.keys(map).length > 0);
    if (!hasMedia && !hadMediaOverrides.current) return;
    hadMediaOverrides.current = hasMedia;
    frameRef.current?.contentWindow?.postMessage({ type: 'educms-overrides', img: config?.imageOverrides || {}, video: config?.videoOverrides || {}, mediaStyles: config?.mediaStyles || {} }, '*');
  }, [config?.imageOverrides, config?.videoOverrides, config?.mediaStyles]);
  useEffect(() => {
    postMediaOverrides();
    const frame = frameRef.current;
    const ready = (event: MessageEvent) => {
      if (event.source === frame?.contentWindow && event.data?.type === 'educms-ready') postMediaOverrides();
    };
    frame?.addEventListener('load', postMediaOverrides);
    window.addEventListener('message', ready);
    return () => { frame?.removeEventListener('load', postMediaOverrides); window.removeEventListener('message', ready); };
  }, [postMediaOverrides]);

  const postMenu = useCallback(() => {
    const win = frameRef.current?.contentWindow;
    if (!win) return;
    // 2026-09-11 — an EMPTY array is posted, a NULL is not. `liveMenu` is null
    // only when the POS could not be reached or is not configured; then the
    // board keeps whatever it has, which is the right failure behaviour (what
    // left the menu is handled below, by use-board-text-restore.ts). But an
    // empty ARRAY is the POS answering "this category has nothing in it", and
    // the old `length === 0` guard swallowed it — so a sold-out or emptied
    // category left the board's baked-in items, and their prices, on the glass.
    //
    // An inline (AI) board has no menu runtime to hand the raw menu to — its
    // rows arrive already resolved, in the bindings message.
    if (!inlineHtml && Array.isArray(boardMenu)) {
      try {
        win.postMessage({ type: 'educms-overrides', menu: { items: boardMenu, configured: menuConfigured, bindings: menuBindings.slots } }, '*');
      } catch { /* detached / cross-origin frame — ignore */ }
    }
    postResolvedBindings(win, resolvedBindings);
  }, [inlineHtml, boardMenu, menuConfigured, menuBindings.slots, postResolvedBindings, resolvedBindings]);
  // Re-post whenever the live menu (each 30s poll) or the bindings change, and
  // bind a 'load' listener on the frame so the first paint (and any remount
  // from a config edit) gets them too. Listener is attached imperatively (not a
  // JSX onLoad) so the iframe stays a plain non-interactive element.
  useEffect(() => {
    postMenu();
    const el = frameRef.current;
    if (!el) return;
    // A packaged board says it is ready before its pictures have loaded: sending
    // the menu then, too, keeps its typed prices off the glass on a reload.
    const onReady = (e: MessageEvent) => {
      if (!inlineHtml && e.source === el.contentWindow && (e.data as { type?: string } | null)?.type === 'educms-ready') postMenu();
    };
    el.addEventListener('load', postMenu);
    window.addEventListener('message', onReady);
    return () => {
      el.removeEventListener('load', postMenu);
      window.removeEventListener('message', onReady);
    };
  }, [postMenu, inlineHtml]);

  // What this answer writes on a packaged board, so that a value whose item has
  // left the menu gives way to the board's own text (use-board-text-restore.ts).
  // The board matches rows by name; bound fields go by their key. A Super Taco
  // wall draws its whole menu afresh from every answer, an empty one included,
  // so only the loss of its source matters. An AI board restores itself from
  // the bindings message.
  const writtenOnBoard = useMemo<ReadonlySet<string> | null>(() => {
    if (inlineHtml || !Array.isArray(boardMenu)) return null;
    const names = isSuperTacoWall ? ['menu'] : boardMenu.map((it) => `name:${normalizeMenuName(it.name)}`);
    return new Set([...names, ...Object.keys(resolvedBindingText(resolvedBindings)).map((k) => `field:${k}`)]);
  }, [inlineHtml, boardMenu, isSuperTacoWall, resolvedBindings]);
  useBoardTextRestore(frameRef, writtenOnBoard);

  // W0-02 (2026-07-13) — register this board frame's window + its
  // OPERATOR-SAVED action map with the parent-side registry. The player's
  // `educms-action` handler executes ONLY actions resolved by key from this
  // registry, bound to a registered contentWindow — a message from any
  // other window (or carrying its own action object) is rejected. Covers
  // both the srcdoc (AI Designer) and url (kiosk/static board) iframes;
  // re-registers on every frame load and when the operator rewires actions.
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const reg = () => registerKioskFrame(el.contentWindow, (config?.actionOverrides as Record<string, unknown>) ?? {});
    reg();
    el.addEventListener('load', reg);
    return () => {
      el.removeEventListener('load', reg);
      unregisterKioskFrame(el.contentWindow);
    };
  }, [config?.actionOverrides, inlineHtml]);

  // W0-02 — every srcdoc render passes through the containment wrapper:
  // model-authored scripts stripped (only the baked EDUCMS/VOS runtimes
  // survive, nonce-stamped), on*/javascript:/meta-refresh/nested-frame
  // vectors removed, strict CSP injected (no fetch/XHR/forms; scripts by
  // nonce only), and the trusted VOS-STAGE-SCALE runtime replaces the
  // model's stripped self-scaler.
  const safeInlineHtml = useMemo(
    () => (inlineHtml ? buildSafeDesignerSrcdoc(inlineHtml) : inlineHtml),
    [inlineHtml],
  );

  // AI DESIGNER — inline HTML board. Same null-origin sandbox as the url path;
  // rendered via `srcdoc`. `key` on a cheap length+head hash so an edit reloads
  // the frame. Overrides (brand/text/img) apply via postMessage to the baked
  // EDUCMS-SHIM-V6 (see postDesignerOverrides above) — the srcdoc equivalent of
  // the url path's URL-param passthrough.
  if (inlineHtml) {
    return (
      <iframe
        key={`srcdoc:${inlineHtml.length}:${inlineHtml.slice(0, 64)}`}
        ref={frameRef}
        srcDoc={safeInlineHtml}
        title="AI-designed signage board"
        loading="lazy"
        sandbox="allow-scripts"
        style={{ width: '100%', height: '100%', border: 0, display: 'block' }}
      />
    );
  }

  if (!url) {
    return (
      <div
        style={{
          width: '100%', height: '100%', display: 'flex',
          alignItems: 'center', justifyContent: 'center',
          background: '#0f172a', color: '#94a3b8',
          fontSize: 13, fontFamily: 'system-ui, sans-serif',
        }}
      >
        No template URL
      </div>
    );
  }
  return (
    <iframe
      // key on the full overrides URL so any edit reloads the frame — and on
      // the set of bound fields: a packaged board has no runtime to hand an
      // unbound field its own words back (an AI board's VOS-LIVE-MENU does), so
      // binding or unbinding a field reloads the board clean.
      key={`${srcWithOverrides}|${boundFieldKeys}`}
      ref={frameRef}
      src={srcWithOverrides}
      title="Signage template"
      loading="lazy"
      sandbox="allow-scripts"
      style={{ width: '100%', height: '100%', border: 0, display: 'block' }}
    />
  );
}

function WebpageWidget({ config, live }: { config: any; live?: boolean }) {
  // Auto-prefix bare domains with https://
  const rawUrl = config.url || '';
  // VenueOS Sports — direct mode. A same-origin page (the live
  // scoreboard at /board/<id>) must load straight in the iframe: the
  // proxy is an SSRF-guarded server-side renderer for EXTERNAL sites
  // and would serve a dead static snapshot, not a live scoreboard.
  //
  // SECURITY: `direct` is honored ONLY for our own root-relative
  // sports surfaces — /board/, /ribbon/, /scorebug/ (all built by the
  // server's scoreboard manifest). The flag lives in zone config,
  // which a template author can hand-edit (JSON editor) — so we must
  // NOT trust it to load an arbitrary URL unproxied + unsandboxed. An
  // external URL with direct:true just falls through to the proxy.
  const directMode =
    config.direct === true &&
    typeof rawUrl === 'string' &&
    (rawUrl.startsWith('/board/') ||
      rawUrl.startsWith('/ribbon/') ||
      rawUrl.startsWith('/scorebug/')) &&
    !rawUrl.includes('..');
  const url = rawUrl && !directMode && !rawUrl.startsWith('http://') && !rawUrl.startsWith('https://') && !rawUrl.startsWith('//')
    ? `https://${rawUrl}`
    : rawUrl;
  const refreshInterval = config.refreshIntervalMs || 0;
  const iframeRef = useRef<HTMLIFrameElement>(null);

  // In live mode, route through our API proxy to bypass X-Frame-Options / CSP
  // so any website can be embedded in digital signage screens.
  //
  // v1.0.16: pass interactive=true by default. Operator (2026-04-27 on
  // e-arc.com): "the URL now loads everything correctly but the top
  // area is a 5 card carousel of content and ours only shows the first
  // card and never advances." Cause: legacy strip-scripts mode froze
  // the carousel's setInterval rotator. Interactive mode lets the
  // page's own JS run inside the iframe, so rotators / accordions /
  // touch interactions all work. Operators using URL widgets are
  // typically setting up touchscreens; default to interactive.
  //
  // Allow opt-out via config.staticMode for the rare case (e.g. the
  // upstream site has runtime errors that break under iframe).
  const interactiveMode = config.staticMode !== true;

  // ─── SEC-006 (2026-09-04): CAPABILITY FOR THE STATIC (SSR) PATH ────────
  // Static mode is the ONLY mode that reaches the server's Chromium renderer
  // (interactive mode skips it by design — the page's own JS runs in the
  // frame instead). That renderer is no longer reachable anonymously, so a
  // static-mode frame asks the authenticated mint endpoint for a short-lived,
  // URL-bound capability and carries it in the query string.
  //
  // `cap` is NOT a credential — it authorises exactly one already-chosen URL
  // to be rendered. The device token stays out of this URL for the reason the
  // sandbox comment below spells out: the frame carries hostile third-party
  // HTML.
  //
  // Failure is silent and harmless: `''` means the proxy takes its long-
  // standing `safeFetch` strip-scripts path, the same fallback it uses when
  // Chromium crashes. Nothing here can blank a screen.
  const [renderCap, setRenderCap] = useState('');
  useEffect(() => {
    if (!live || !url || interactiveMode) {
      setRenderCap('');
      return;
    }
    let cancelled = false;
    const acquire = () => {
      renderCapabilityParam(url)
        .then((param) => { if (!cancelled) setRenderCap(param); })
        .catch(() => { /* un-capped URL still loads — see above */ });
    };
    acquire();
    // The lease module renews 30 minutes ahead of a 6-hour capability, so this
    // poll changes the value roughly four times a day; every other tick is a
    // no-op returning the identical string, which React does not re-render on.
    // A kiosk that has been up for weeks therefore keeps its SSR path instead
    // of silently degrading at the first expiry.
    const t = setInterval(acquire, 15 * 60_000);
    return () => { cancelled = true; clearInterval(t); };
  }, [live, url, interactiveMode]);

  const proxyUrl = useMemo(() => {
    if (!live || !url) return '';
    const interactiveQs = interactiveMode ? '&interactive=true' : '';
    return `${API_BASE}/api/v1/proxy/web?url=${encodeURIComponent(url)}&v=3${interactiveQs}${renderCap}`;
  }, [live, url, interactiveMode, renderCap]);

  // Auto-refresh the iframe at the configured interval
  useEffect(() => {
    if (!live || !proxyUrl || !refreshInterval || refreshInterval < 5000) return;
    const t = setInterval(() => {
      if (iframeRef.current) {
        iframeRef.current.src = proxyUrl;
      }
    }, refreshInterval);
    return () => clearInterval(t);
  }, [live, proxyUrl, refreshInterval]);

  // Live mode — render an actual iframe routed through proxy.
  //
  // ─── SANDBOXED SINCE 2026-08-02 (security wave, INJ-001a) ────────────
  // This frame carries arbitrary third-party HTML+JS (operator pastes any
  // URL; the proxy relays whatever the upstream serves). It used to run
  // UNSANDBOXED and SAME-ORIGIN with the app, so anything executing in the
  // proxied page could read `parent.document`, the device token in
  // localStorage, and drive the player. `sandbox` without
  // `allow-same-origin` makes it a null origin: no parent DOM, no our-origin
  // storage/cookies, and no top-level navigation (a frame-bust to a fake
  // "lockdown lifted" page is the alert-suppression attack that mattered).
  //
  // Note on the second token: `allow-popups-to-escape-sandbox` is INERT
  // without `allow-popups`, which we do not grant — signage has no use for a
  // popup. It is listed only to pin the intent if popups are ever enabled.
  //
  // Contrast with StreamingWidget / FitnessLiveTVWidget, which DO carry
  // `allow-same-origin`: their `src` is always a foreign host, so the token
  // restores the frame's own foreign origin. Here the src is OUR origin
  // (/api/v1/proxy/web), so the same token would hand a hostile upstream page
  // our DOM and our localStorage. That asymmetry is the entire fix.
  //
  // The old objection to sandboxing ("null-origin would CORS-break every XHR
  // the upstream site makes back to its own API") does not apply: those XHRs
  // are rewritten by the proxy's interactive shim to come back through
  // /api/v1/proxy/web, which answers `Access-Control-Allow-Origin: *` — a
  // wildcard matches an `Origin: null` request. The proxy also injects an
  // in-memory localStorage/sessionStorage shim so a site that touches storage
  // at import time doesn't throw SecurityError and blank the screen.
  //
  // Remote-control spatial navigation is UNAFFECTED: its shim is now baked
  // into the proxied document server-side and driven over a hardened
  // postMessage channel (see attachSpatialNavBridge below).
  //
  // `allow` widened to include clipboard-write + accelerometer +
  // gyroscope so touch-driven sites that read device orientation /
  // copy URLs work without surfacing a permission prompt to the
  // operator (signage doesn't have a way to grant it).
  // Direct mode — render the same-origin URL straight in the iframe,
  // no proxy. Used by the VenueOS Sports scoreboard push: /board/<id>
  // is our own live, client-side page and must run unproxied. Same
  // origin means no SSRF surface and no X-Frame-Options concern.
  // Long-hand insets (not the `inset` shorthand) for Chromium-83 LED
  // controllers — see apps/web/CLAUDE.md rule #10.
  if (directMode && rawUrl) {
    return (
      <div style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, overflow: 'hidden' }}>
        <iframe
          ref={iframeRef}
          src={rawUrl}
          style={{ width: '100%', height: '100%', border: 0 }}
          allow="autoplay; encrypted-media; fullscreen"
          loading="eager"
          title="Scoreboard"
        />
      </div>
    );
  }

  if (live && proxyUrl) {
    return (
      <div className="absolute top-0 right-0 bottom-0 left-0 overflow-hidden">
        <iframe
          ref={iframeRef}
          src={proxyUrl}
          className="w-full h-full border-0"
          style={{ overflow: config.scrollEnabled ? 'auto' : 'hidden' }}
          // NO allow-same-origin — that is the whole point. See the block
          // comment above before adding any token to this list.
          sandbox="allow-scripts allow-popups-to-escape-sandbox"
          allow="autoplay; encrypted-media; clipboard-write; accelerometer; gyroscope; fullscreen"
          loading="eager"
          title="Web content"
          // 2026-05-11 — operator: "i tried to use the remote control
          // with the player so I could browse through the Internet or
          // through the web URL I pushed, but the remote does not
          // move it through the different areas of the web page like
          // it does with the GoodView app. I thought we added that in
          // one of these builds already."
          //
          // The Android-side shim (apps/player/.../SpatialNavigation.kt)
          // was added 2026-05-07 but ONLY covers the fullscreen "URL
          // overlay" path on the native player. WEBPAGE widgets render
          // through this iframe instead — never touched by the native
          // shim.
          //
          // 2026-08-02: the shim is no longer eval'd into the frame from
          // here (that required same-origin, which was the vulnerability).
          // The proxy bakes it into the document; this handler just ARMS it
          // over the hardened postMessage channel.
          onLoad={(e) => {
            // Lazy import keeps the bridge out of the SSR bundle.
            const frame = e.currentTarget as HTMLIFrameElement;
            // 2026-06-08 (round 2) — gate the ENTIRE spatial-nav injection
            // to real full-screen DISPLAY SURFACES (kiosk player + sport
            // boards). This shim is ONLY for kiosk REMOTE-CONTROL arrow-key
            // navigation. It was being injected into every WEBPAGE iframe —
            // including dashboard live previews + template thumbnails (`live`
            // is true there too). The shim does NOT just focus once: it
            // auto-focuses an element inside the iframe on init AND re-focuses
            // it via a MutationObserver every time the iframe content mutates
            // (live clocks / animations tick constantly). On the dashboard
            // that CONTINUOUSLY pulls keyboard focus INTO the preview iframe,
            // so the operator's next click on a sidebar link first had to
            // return focus to the document — Safari/Chrome treat that as a
            // "re-activate the page" click and swallow it, so every nav button
            // needed TWO clicks and the tenant switcher went dead. (Beta
            // operator; reproduced in a private tab with a brand-new non-admin
            // user — not cache/session/role.) Gating only the final focus()
            // call (my first attempt) was not enough — the shim's own init +
            // MutationObserver focus stayed. Never ARM the shim at all on
            // dashboard routes. (2026-08-02: the server-injected shim now
            // also installs INERT until armed, so this gate is
            // belt-and-suspenders rather than the only defence.)
            const path = typeof window !== 'undefined' ? window.location.pathname : '';
            const onDisplaySurface = /^\/(player|board|overlay|ribbon|scorebug|panic)(\/|$)/.test(path);
            if (!onDisplaySurface) return;
            import('./webpage-spatial-nav').then(({ attachSpatialNavBridge }) => {
              // Arms the in-frame shim over the hardened postMessage channel,
              // starts forwarding remote/arrow keys, and hands focus to the
              // frame so its own in-frame keydown handler gets the fast path.
              attachSpatialNavBridge(frame);
            }).catch(() => { /* never block the iframe on the bridge */ });
          }}
        />
      </div>
    );
  }

  // Editor preview — show browser mockup
  return (
    <div className="absolute top-0 right-0 bottom-0 left-0 flex flex-col overflow-hidden" style={{ background: '#f8fafc' }}>
      {/* Browser chrome */}
      <div style={{ background: '#f1f5f9', padding: '2% 3%', display: 'flex', alignItems: 'center', gap: '2%', borderBottom: '1px solid #e2e8f0' }}>
        <div className="flex gap-[2px]">
          <div style={{ width: 5, height: 5, borderRadius: 99, background: '#fca5a5' }} />
          <div style={{ width: 5, height: 5, borderRadius: 99, background: '#fcd34d' }} />
          <div style={{ width: 5, height: 5, borderRadius: 99, background: '#86efac' }} />
        </div>
        <div style={{ flex: 1, background: 'white', borderRadius: 4, padding: '1% 3%', fontSize: '0.35em', color: '#94a3b8', overflow: 'hidden', whiteSpace: 'nowrap' as const, textOverflow: 'ellipsis' }}>
          {url || 'https://...'}
        </div>

      </div>
      <div className="flex-1 flex items-center justify-center">
        <div className="text-center">
          <Globe style={{ width: '1.5em', height: '1.5em', color: '#10b981', opacity: 0.4, margin: '0 auto' }} />
          <div style={{ fontSize: '0.45em', color: '#94a3b8', marginTop: '0.3em' }}>{url ? 'Web content will load here' : 'Set URL in properties'}</div>
        </div>
      </div>
    </div>
  );
}

// Launch Sprint FEEDS domain (2026-07-01) — sample-only fallback headlines.
// Rendered ONLY when config.feedUrl is unset (builder default preview) OR
// the live feed hasn't loaded yet on its FIRST attempt. Clearly labeled
// "Sample headlines" in that state so an operator never mistakes fiction
// for a working feed (the honesty gap this module was built to close —
// see apps/api/src/feeds/feeds.controller.ts + app-registry.ts's news-rss
// comment).
const RSS_SAMPLE_ITEMS: FeedItem[] = [
  { title: 'School District Announces New STEM Program', link: '', publishedAt: null, source: 'Sample' },
  { title: 'Local Students Win State Science Competition', link: '', publishedAt: null, source: 'Sample' },
  { title: 'Spring Sports Season Registration Opens', link: '', publishedAt: null, source: 'Sample' },
  { title: 'Board Meeting Highlights: Budget Approved', link: '', publishedAt: null, source: 'Sample' },
  { title: 'Community Service Day This Saturday', link: '', publishedAt: null, source: 'Sample' },
];

/** "2h ago" / "3d ago" style relative label for a feed item's timestamp. */
function relativeTimeLabel(iso: string | null): string {
  if (!iso) return '';
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return '';
  const diffMs = Date.now() - then;
  if (diffMs < 0) return 'upcoming';
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

/**
 * QR_CODE / WIFI_GUEST_ACCESS size every element off the measured box rather
 * than container-query units (Chromium-83 on the Taurus has no container
 * queries), so they need the same height injector the v2 pack uses.
 */
const QrCodeWidgetMeasured = withMeasuredHeight(QrCodeWidget);

/**
 * Picker TILES. The tile renders the real widget with a seeded example so the
 * thumbnail shows a genuine scannable code rather than an illustration of one —
 * the operator sees exactly what lands on the board. The canvas itself goes
 * through the type dispatch above (these variants are `previewOnly`).
 */
export function QrCodeWidgetTile({ config }: { config?: QrCodeConfig }) {
  const c = config || {};
  const seeded = buildQrPayload(c) ? c : { ...c, mode: 'url' as const, value: 'venue-os.app', title: 'Scan me' };
  return <QrCodeWidgetMeasured config={seeded} />;
}

export function WifiGuestWidgetTile({ config }: { config?: QrCodeConfig }) {
  const c = { ...(config || {}), mode: 'wifi' as const };
  const seeded = buildQrPayload(c) ? c : { ...c, ssid: 'Guest WiFi', password: 'welcome123', title: 'Guest Wi-Fi' };
  return <QrCodeWidgetMeasured config={seeded} />;
}

/** Same height-injector treatment for GOOGLE_REVIEWS — every size in that
 *  widget is a px number computed from the measured box, never a cq unit. */
const GoogleReviewsWidgetMeasured = withMeasuredHeight(GoogleReviewsWidget);

/**
 * Catalogue data for the GOOGLE_REVIEWS picker tile.
 *
 * This is NOT a config fallback and can never reach a board: it is handed to
 * the widget through the `sample` PROP, which only `GoogleReviewsWidgetTile`
 * below ever passes — the type dispatch above deliberately does not. A zone
 * with no business picked renders `WidgetEmptyState`, never this.
 *
 * It exists because a picker thumbnail has to show the OUTPUT — a star
 * rating, a review card, the Google attribution — rather than an illustration
 * of one or the widget's own name. Same reasoning as `QrCodeWidgetTile`
 * rendering a genuinely scannable code.
 */
const GOOGLE_REVIEWS_TILE_SAMPLE = {
  enabled: true,
  place: { name: 'Your business', rating: 4.8, count: 214, mapsUri: null },
  reviews: [
    {
      author: 'A Google reviewer',
      authorUri: null,
      photoUri: null,
      rating: 5,
      text: 'This is where a real review from your Google Business Profile appears once you pick your business.',
      publishedAt: null,
      relative: 'a week ago',
      reviewUri: null,
    },
  ],
  fetchedAt: null,
};

export function GoogleReviewsWidgetTile({ config }: { config?: GoogleReviewsConfig }) {
  return <GoogleReviewsWidgetMeasured config={config || {}} sample={GOOGLE_REVIEWS_TILE_SAMPLE} />;
}

export function RSSWidget({ config, compact }: { config: any; compact: boolean }) {
  const maxItems = config.maxItems || 5;
  const feedUrl = (config.feedUrl || config.url || '').trim();
  const live = useLiveRssFeed(feedUrl, maxItems);
  const realScreen = useRenderSurface() === 'player';

  // Sample data shows ONLY when there's no feed configured, or the feed is
  // configured but hasn't produced a first successful load yet (honest
  // "connecting…" state, never silently substituted once real data exists —
  // stale-while-error in the hook means `live.items` stays populated with
  // the LAST GOOD fetch through any later transient failure).
  //
  // …and ONLY in the builder (lane B4, 2026-09-27). "Board Meeting
  // Highlights: Budget Approved" used to sit on a school's real screen under
  // a small "Sample headlines" label until a feed was set or loaded. A real
  // screen now shows the feed's own headlines, "Connecting…" while the first
  // load is out, or that the feed could not load — never a made-up headline.
  const usingSample = !feedUrl || live.items === null;
  const items: FeedItem[] = usingSample ? (realScreen ? [] : RSS_SAMPLE_ITEMS.slice(0, maxItems)) : live.items!;
  const headerTitle = !usingSample && live.title ? live.title : 'News Feed';

  return (
    <div className="absolute top-0 right-0 bottom-0 left-0 flex flex-col overflow-hidden" style={{ background: 'linear-gradient(180deg, #fff7ed, #ffedd5)' }}>
      <div style={{
        background: 'linear-gradient(135deg, #ea580c, #f97316)',
        padding: compact ? '3% 5%' : '4% 6%',
        display: 'flex', alignItems: 'center', gap: '3%',
      }}>
        <Rss style={{ width: compact ? '0.6em' : '0.8em', height: compact ? '0.6em' : '0.8em', color: 'white' }} />
        <span data-field="title" style={{ fontSize: compact ? '0.5em' : '0.7em', fontWeight: 700, color: 'white' }}>{headerTitle}</span>
      </div>
      {feedUrl && live.error && usingSample && (
        <div style={{ padding: '2% 4%', fontSize: compact ? '0.28em' : '0.36em', color: '#c2410c', background: '#fff1e6' }}>
          {realScreen ? <>Couldn&apos;t load this feed yet.</> : <>Couldn&apos;t load this feed yet — showing sample headlines.</>}
        </div>
      )}
      {usingSample && (!realScreen || (!!feedUrl && !live.error)) && (
        <div style={{ padding: '2% 4% 0', fontSize: compact ? '0.28em' : '0.34em', color: '#c2833f', fontWeight: 600, textTransform: 'uppercase' as const, letterSpacing: '0.05em' }}>
          {feedUrl ? 'Connecting…' : 'Sample headlines'}
        </div>
      )}
      <div className="flex-1 overflow-y-auto" style={{ padding: '3% 4%' }}>
        {items.map((item, i) => (
          <div key={i} style={{ padding: compact ? '2% 2%' : '3% 2%', borderBottom: i < items.length - 1 ? '1px solid #fed7aa' : 'none' }}>
            <div style={{ fontSize: compact ? '0.4em' : '0.55em', fontWeight: 600, color: '#1e293b', lineHeight: 1.4 }}>{item.title}</div>
            <div style={{ fontSize: compact ? '0.3em' : '0.4em', color: '#94a3b8', marginTop: '0.15em' }}>{relativeTimeLabel(item.publishedAt) || (usingSample ? '' : item.source)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * SOCIAL_FEED — a REAL feed since 2026-09-12.
 *
 * History worth keeping, because it is the reason the widget is shaped the
 * way it is. The 2026-08-03 integration census (finding C-1) found this
 * widget printing "Connected" whenever `embedUrl` was truthy while NOTHING in
 * the app had ever fetched a social post — proven two ways: no
 * `useLiveSocial|socialFeed|fetchSocial` anywhere in apps/web, and no
 * `instagram|facebook|walls.io|embedsocial` call in apps/api. An operator
 * pasted a profile URL, read the word "Connected", and shipped a board that
 * would never show a post. It was then honestly downgraded to "Coming soon".
 *
 * What changed is the SOURCE, not the copy discipline: there is now a real
 * connector (apps/api/src/integrations/social/) that holds an OAuth
 * credential per tenant and syncs posts into a cache the screens read. The
 * renderer lives in its own file — SocialFeedWidget.tsx — and it keeps the
 * same rule that produced the "Coming soon" text: it never invents a post.
 *
 * Re-exported here so `variants-register.ts` can reach the picker tile
 * through its existing `loadRendererWidgets` proxy (that file is `.ts`, so it
 * cannot hold JSX and resolves tiles by export name off this module).
 */
export { SocialFeedTile };

export function PlaylistWidget({ config }: { config: any }) {
  return (
    <div className="absolute top-0 right-0 bottom-0 left-0" style={{ background: 'linear-gradient(135deg, #f5f3ff, #ede9fe)' }}>
      <div data-editor-chrome="empty-state" className="flex flex-col items-center justify-center" style={editorChromeLayerStyle()}>
      <Play style={{ width: '2em', height: '2em', color: '#8b5cf6', opacity: 0.5 }} />
      <span style={{ fontSize: '0.5em', color: '#8b5cf6', fontWeight: 600, marginTop: '0.3em' }}>
        {config.playlistId ? 'Playlist Assigned' : 'Assign Playlist'}
      </span>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
//      SUNNY MEADOW THEME — playful, illustrated variant for K-5 schools
// ═══════════════════════════════════════════════════════════════════════════

const SUNNY = {
  text: '#3A2E2A', textSoft: '#6B5853', textMuted: '#9B8680',
  skyTop: '#BFE4FF', skyMid: '#FFF1B8', skyLow: '#FFD8A8',
  sunCore: '#FFB84D', sunGlow: '#FFD166', sunRing: '#FFE9A8',
  cloudFill: '#FFFFFF', cloudShadow: '#E8F4FF',
  grassDark: '#4A9D5C', grassMid: '#5BB36C', grassLight: '#86E09B',
  rose: '#FF8FAB', coral: '#FF6B6B', teal: '#4ECDC4', buttercup: '#FFD166',
  polaroid: '#FFFCF4', tape: 'rgba(255,220,120,0.55)',
};

const SUNNY_FONT_DISPLAY = "var(--font-fredoka), ui-rounded, 'Arial Rounded MT Bold', 'SF Pro Rounded', system-ui, sans-serif";
const SUNNY_FONT_HAND    = "var(--font-caveat), 'Segoe Script', 'Comic Sans MS', cursive";

const SUNNY_KEYFRAMES = `
  @keyframes sunny-rays-spin   { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
  @keyframes sunny-cloud-drift { 0% { transform: translateX(-4%); } 50% { transform: translateX(4%); } 100% { transform: translateX(-4%); } }
  @keyframes sunny-bob         { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-6%); } }
  @keyframes sunny-wiggle      { 0%,100% { transform: rotate(-1.5deg); } 50% { transform: rotate(1.5deg); } }
  @keyframes sunny-twinkle     { 0%,100% { opacity: 0.35; transform: scale(0.9); } 50% { opacity: 1; transform: scale(1.1); } }
  @keyframes sunny-rain        { 0% { transform: translateY(-4px); opacity: 0; } 50% { opacity: 1; } 100% { transform: translateY(14px); opacity: 0; } }
  @keyframes sunny-snow        { 0% { transform: translateY(-4px); opacity: 0; } 50% { opacity: 1; } 100% { transform: translateY(16px); opacity: 0; } }
`;

// ─── Illustrated SVG atoms ───────────────────────────────────────────────

function SunnySunIcon({ size = 120, animate = true }: { size?: number; animate?: boolean }) {
  const rays = Array.from({ length: 12 }, (_, i) => i);
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" aria-hidden>
      <defs>
        <radialGradient id="sunny-sun-core" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFF2C2" />
          <stop offset="55%" stopColor={SUNNY.sunGlow} />
          <stop offset="100%" stopColor={SUNNY.sunCore} />
        </radialGradient>
        <radialGradient id="sunny-sun-halo" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={SUNNY.sunGlow} stopOpacity="0.45" />
          <stop offset="100%" stopColor={SUNNY.sunGlow} stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="60" cy="60" r="58" fill="url(#sunny-sun-halo)" />
      <g style={animate ? { transformOrigin: '60px 60px', animation: 'sunny-rays-spin 60s linear infinite' } : undefined}>
        {rays.map(i => (
          <rect key={i} x={58} y={6} width={4} height={14} rx={2}
            fill={SUNNY.sunGlow} transform={`rotate(${i * 30} 60 60)`} opacity={0.9} />
        ))}
      </g>
      <circle cx="60" cy="60" r="30" fill="url(#sunny-sun-core)" />
      <g fill={SUNNY.text} opacity={0.85}>
        <ellipse cx="51" cy="57" rx="2.1" ry="2.8" />
        <ellipse cx="69" cy="57" rx="2.1" ry="2.8" />
        <path d="M51 66 Q60 74 69 66" stroke={SUNNY.text} strokeWidth="2.2" strokeLinecap="round" fill="none" />
        <circle cx="47" cy="65" r="2.4" fill={SUNNY.rose} opacity="0.55" />
        <circle cx="73" cy="65" r="2.4" fill={SUNNY.rose} opacity="0.55" />
      </g>
    </svg>
  );
}

function SunnyCloud({ width = 140, style, opacity = 0.95 }: { width?: number; style?: React.CSSProperties; opacity?: number }) {
  return (
    <svg width={width} height={width * 0.6} viewBox="0 0 140 84" style={style} aria-hidden>
      <defs>
        <linearGradient id={`cloud-grad-${width}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor={SUNNY.cloudShadow} />
        </linearGradient>
      </defs>
      <g opacity={opacity}>
        <ellipse cx="34" cy="55" rx="30" ry="24" fill={`url(#cloud-grad-${width})`} />
        <ellipse cx="70" cy="42" rx="36" ry="30" fill={`url(#cloud-grad-${width})`} />
        <ellipse cx="108" cy="52" rx="28" ry="22" fill={`url(#cloud-grad-${width})`} />
        <ellipse cx="70" cy="62" rx="54" ry="18" fill={`url(#cloud-grad-${width})`} />
      </g>
    </svg>
  );
}

function SunnyRainCloud({ size = 120 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" aria-hidden>
      <g>
        <ellipse cx="30" cy="55" rx="22" ry="18" fill="#E0EEFA" />
        <ellipse cx="60" cy="44" rx="30" ry="24" fill="#F2F8FD" />
        <ellipse cx="90" cy="52" rx="22" ry="18" fill="#E0EEFA" />
      </g>
      <g fill="#6EC1E4">
        <path d="M40 80 Q36 88 40 92 Q44 88 40 80" style={{ animation: 'sunny-rain 1.4s ease-in 0s infinite' }} />
        <path d="M60 84 Q56 92 60 96 Q64 92 60 84" style={{ animation: 'sunny-rain 1.4s ease-in 0.3s infinite' }} />
        <path d="M80 80 Q76 88 80 92 Q84 88 80 80" style={{ animation: 'sunny-rain 1.4s ease-in 0.6s infinite' }} />
      </g>
    </svg>
  );
}

function SunnySnowCloud({ size = 120 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" aria-hidden>
      <g>
        <ellipse cx="30" cy="55" rx="22" ry="18" fill="#F0F6FF" />
        <ellipse cx="60" cy="44" rx="30" ry="24" fill="#FFFFFF" />
        <ellipse cx="90" cy="52" rx="22" ry="18" fill="#F0F6FF" />
      </g>
      <g fill="#D4E4FF">
        <circle cx="40" cy="85" r="3" style={{ animation: 'sunny-snow 2s ease-in-out 0s infinite' }} />
        <circle cx="60" cy="90" r="3" style={{ animation: 'sunny-snow 2s ease-in-out 0.5s infinite' }} />
        <circle cx="80" cy="85" r="3" style={{ animation: 'sunny-snow 2s ease-in-out 1s infinite' }} />
      </g>
    </svg>
  );
}

function SunnyLightningCloud({ size = 120 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" aria-hidden>
      <g>
        <ellipse cx="30" cy="52" rx="22" ry="18" fill="#A8B5C9" />
        <ellipse cx="60" cy="41" rx="30" ry="24" fill="#C3CEE0" />
        <ellipse cx="90" cy="49" rx="22" ry="18" fill="#A8B5C9" />
      </g>
      <path d="M58 62 L46 86 L58 86 L52 108 L74 78 L62 78 L68 62 Z"
        fill={SUNNY.buttercup} stroke="#F59E0B" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

function SunnyStar({ size = 22, color = SUNNY.sunGlow, style }: { size?: number; color?: string; style?: React.CSSProperties }) {
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" style={style} aria-hidden>
      <path d="M11 1.5 L13.5 8 L20.5 8.6 L15.2 13.2 L17 20 L11 16.2 L5 20 L6.8 13.2 L1.5 8.6 L8.5 8 Z"
        fill={color} stroke="#FFFFFF" strokeWidth="0.8" strokeLinejoin="round" />
    </svg>
  );
}
// ─── end Sunny Meadow atoms ──────────────────────────────────────────────

// ─── SunnyMeadowClock ────────────────────────────────────────────────────
function SunnyMeadowClock({ config, compact }: { config: any; compact: boolean }) {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const tz = config.timezone || undefined;
  const is24 = config.format === '24h';
  const fmt = (opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-US', { ...opts, timeZone: tz }).format(now);

  const rawHour = parseInt(fmt({ hour: 'numeric', hour12: false }), 10);
  const ampm = rawHour >= 12 ? 'PM' : 'AM';
  const hours = is24 ? rawHour : (rawHour % 12 || 12);
  const mins = fmt({ minute: '2-digit' }).padStart(2, '0');
  const weekday = fmt({ weekday: 'long' });
  const dateLong = fmt({ month: 'long', day: 'numeric' });

  // Friendly weekday greeting
  const greetings: Record<string, string> = {
    Monday: 'Happy Monday!', Tuesday: 'Terrific Tuesday!', Wednesday: 'Wonderful Wednesday!',
    Thursday: 'Thankful Thursday!', Friday: 'Fantastic Friday!', Saturday: 'Super Saturday!', Sunday: 'Sunny Sunday!',
  };
  const greeting = greetings[weekday] || weekday;

  return (
    <div className="absolute top-0 right-0 bottom-0 left-0 overflow-hidden" style={{
      background: 'linear-gradient(180deg, #DBF0FF 0%, #FFF1B8 65%, #FFD8A8 100%)',
      fontFamily: SUNNY_FONT_DISPLAY,
    }}>
      <style>{sceneCss(SUNNY_KEYFRAMES)}</style>

      {/* Drifting cloud top-left */}
      <div style={{ position: 'absolute', top: '8%', left: '-6%', animation: 'sunny-cloud-drift 22s ease-in-out infinite', opacity: 0.85 }}>
        <SunnyCloud width={compact ? 90 : 160} />
      </div>

      {/* Sun top-right (behind clock) */}
      <div style={{ position: 'absolute', top: '-8%', right: '-4%', animation: 'sunny-bob 6s ease-in-out infinite' }}>
        <SunnySunIcon size={compact ? 110 : 200} />
      </div>

      {/* Twinkling stars */}
      <SunnyStar size={compact ? 14 : 22} color={SUNNY.rose} style={{ position: 'absolute', top: '18%', left: '22%', animation: 'sunny-twinkle 2.4s ease-in-out infinite' }} />
      <SunnyStar size={compact ? 12 : 18} color={SUNNY.teal} style={{ position: 'absolute', bottom: '28%', right: '18%', animation: 'sunny-twinkle 3.1s ease-in-out 0.6s infinite' }} />
      <SunnyStar size={compact ? 10 : 16} color={SUNNY.coral} style={{ position: 'absolute', top: '38%', right: '36%', animation: 'sunny-twinkle 2.8s ease-in-out 1.2s infinite' }} />

      {/* Content — centered */}
      <div className="relative z-10 h-full flex flex-col items-center justify-center" style={{ padding: '6%' }}>
        {/* Weekday pill — handwritten */}
        {!compact && (
          <div style={{
            display: 'inline-flex', alignItems: 'center', gap: '0.35em',
            background: SUNNY.polaroid, color: SUNNY.text,
            padding: '0.25em 0.9em', borderRadius: 999,
            fontFamily: SUNNY_FONT_HAND, fontWeight: 700,
            fontSize: '0.7em',
            transform: 'rotate(-2deg)',
            boxShadow: '0 4px 12px rgba(58,46,42,0.12)',
            border: `2px solid ${SUNNY.buttercup}`,
          }}>
            <SunnyStar size={14} color={SUNNY.buttercup} />
            <span>{greeting}</span>
          </div>
        )}

        {/* Big digits with blinking colon */}
        <div className="tabular-nums" style={{
          fontFamily: SUNNY_FONT_DISPLAY,
          fontSize: compact ? '2em' : '4.4em',
          fontWeight: 700,
          color: SUNNY.text,
          lineHeight: 1,
          letterSpacing: '-0.01em',
          marginTop: compact ? '0.2em' : '0.4em',
          textShadow: '0 3px 0 rgba(255,255,255,0.6), 0 6px 18px rgba(58,46,42,0.15)',
          display: 'flex', alignItems: 'baseline', gap: '0.02em',
        }}>
          <span>{hours}</span>
          <span style={{ animation: 'sunny-twinkle 1s steps(2, start) infinite', color: SUNNY.coral }}>:</span>
          <span>{mins}</span>
          {!is24 && (
            <span style={{ fontSize: '0.35em', fontWeight: 600, color: SUNNY.textSoft, marginLeft: '0.3em', alignSelf: 'center' }}>{ampm}</span>
          )}
        </div>

        {/* Date line */}
        {!compact && (
          <div style={{
            fontFamily: SUNNY_FONT_HAND,
            fontSize: '0.9em',
            color: SUNNY.textSoft,
            marginTop: '0.1em',
            letterSpacing: '0.01em',
          }}>
            {weekday}, {dateLong}
          </div>
        )}
      </div>

      {/* Meadow hills at bottom */}
      <svg viewBox="0 0 400 80" preserveAspectRatio="none" style={{ position: 'absolute', bottom: 0, left: 0, width: '100%', height: '22%', display: 'block' }} aria-hidden>
        <path d="M0 40 Q80 10 160 30 T320 25 T400 35 L400 80 L0 80 Z" fill={SUNNY.grassLight} opacity="0.9" />
        <path d="M0 55 Q80 30 160 45 T320 40 T400 50 L400 80 L0 80 Z" fill={SUNNY.grassMid} />
        <path d="M0 68 Q80 55 160 62 T320 60 T400 65 L400 80 L0 80 Z" fill={SUNNY.grassDark} />
      </svg>
    </div>
  );
}
// ─── end SunnyMeadowClock ────────────────────────────────────────────────

// ─── SunnyMeadowWeather ──────────────────────────────────────────────────

// WMO code → illustration bucket + friendly label + sky gradient
function getSunnyWeatherBucket(code: number) {
  if (code === 0 || code === 1) return {
    bucket: 'clear', label: 'Sunny & Bright',
    sky: 'linear-gradient(180deg, #BFE4FF 0%, #FFF1B8 60%, #FFD8A8 100%)',
  };
  if (code === 2) return {
    bucket: 'partly', label: 'Partly Cloudy',
    sky: 'linear-gradient(180deg, #CCE7FF 0%, #FFF4D6 70%, #FFE4BC 100%)',
  };
  if (code === 3 || code === 45 || code === 48) return {
    bucket: 'cloudy', label: 'Cloudy Skies',
    sky: 'linear-gradient(180deg, #D8E6F2 0%, #E8EEF5 70%, #DFE6EE 100%)',
  };
  if (code >= 51 && code <= 67) return {
    bucket: 'rain', label: 'Rainy Day',
    sky: 'linear-gradient(180deg, #B9C9DA 0%, #D3DEE9 70%, #C8D4DF 100%)',
  };
  if (code >= 71 && code <= 77) return {
    bucket: 'snow', label: 'Snowy Day',
    sky: 'linear-gradient(180deg, #E6EEFA 0%, #F4F8FE 70%, #E8EFF8 100%)',
  };
  if (code === 95 || code === 96 || code === 99) return {
    bucket: 'storm', label: 'Stormy',
    sky: 'linear-gradient(180deg, #8A98AB 0%, #B1BCCE 70%, #A2AEC0 100%)',
  };
  if (code >= 80 && code <= 86) return {
    bucket: 'rain', label: 'Rain Showers',
    sky: 'linear-gradient(180deg, #B9C9DA 0%, #D3DEE9 70%, #C8D4DF 100%)',
  };
  return {
    bucket: 'clear', label: 'Fair Weather',
    sky: 'linear-gradient(180deg, #BFE4FF 0%, #FFF1B8 60%, #FFD8A8 100%)',
  };
}

function SunnyMeadowWeather({ config, compact }: { config: any; compact: boolean }) {
  // The shared live-weather hook: one request per place and units, a
  // 15-minute refresh, °C/°F from the zone's setting, and a dash — never a
  // place nobody set — when there is no reading.
  const live = useLiveWeather(config);
  const unit = live.unit;
  // Condition art states a condition, so it is drawn only for a real one.
  const sky = live.available && live.condition !== '';
  const bucketInfo = getSunnyWeatherBucket(live.code ?? 0);
  const withUnit = (v: number | string) => (typeof v === 'number' ? `${v}${unit}` : v);

  const renderIllustration = (size: number) => {
    switch (bucketInfo.bucket) {
      case 'partly':
        return (
          <div style={{ position: 'relative', width: size, height: size }}>
            <SunnySunIcon size={size * 0.85} />
            <div style={{ position: 'absolute', right: -size * 0.1, bottom: 0 }}>
              <SunnyCloud width={size * 0.7} />
            </div>
          </div>
        );
      case 'cloudy':
        return (
          <div style={{ width: size, height: size, position: 'relative' }}>
            <div style={{ position: 'absolute', top: size * 0.15, left: 0, animation: 'sunny-cloud-drift 18s ease-in-out infinite' }}>
              <SunnyCloud width={size * 0.95} opacity={1} />
            </div>
            <div style={{ position: 'absolute', top: size * 0.45, left: size * 0.15, animation: 'sunny-cloud-drift 24s ease-in-out -4s infinite reverse' }}>
              <SunnyCloud width={size * 0.7} opacity={0.8} />
            </div>
          </div>
        );
      case 'rain': return <SunnyRainCloud size={size} />;
      case 'snow': return <SunnySnowCloud size={size} />;
      case 'storm': return <SunnyLightningCloud size={size} />;
      case 'clear':
      default:
        return <div style={{ animation: 'sunny-bob 5s ease-in-out infinite' }}><SunnySunIcon size={size} /></div>;
    }
  };

  if (!sky) {
    // No reading, or one with no condition: the meadow and the number (or a
    // dash). No sun, no "fair weather", no place.
    return (
      <div className="absolute top-0 right-0 bottom-0 left-0 overflow-hidden flex items-center justify-center" style={{ background: bucketInfo.sky, fontFamily: SUNNY_FONT_DISPLAY }}>
        <style>{sceneCss(SUNNY_KEYFRAMES)}</style>
        <div style={{ color: SUNNY.text, fontSize: compact ? '2.4em' : '4.2em', fontWeight: 700, opacity: live.available ? 1 : 0.55 }}>
          {withUnit(live.temp)}
        </div>
      </div>
    );
  }

  return (
    <div className="absolute top-0 right-0 bottom-0 left-0 overflow-hidden" style={{ background: bucketInfo.sky, fontFamily: SUNNY_FONT_DISPLAY }}>
      <style>{sceneCss(SUNNY_KEYFRAMES)}</style>

      {/* Twinkling stars on clear */}
      {live.sample && <SampleStamp />}
      {bucketInfo.bucket === 'clear' && (
        <>
          <SunnyStar size={16} color={SUNNY.rose} style={{ position: 'absolute', top: '14%', left: '10%', animation: 'sunny-twinkle 2.4s ease-in-out infinite' }} />
          <SunnyStar size={14} color={SUNNY.teal} style={{ position: 'absolute', top: '62%', right: '12%', animation: 'sunny-twinkle 3.1s ease-in-out 0.6s infinite' }} />
        </>
      )}

      <div className="relative z-10 h-full flex items-center" style={{ padding: '6% 7%', gap: '5%' }}>
        {/* Illustration */}
        <div style={{ flexShrink: 0 }}>
          {renderIllustration(compact ? 90 : 170)}
        </div>

        {/* Temp + labels */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.15em' }}>
            <span style={{
              fontSize: compact ? '2.4em' : '4.2em', fontWeight: 700, color: SUNNY.text,
              lineHeight: 0.9, letterSpacing: '-0.02em',
              textShadow: '0 3px 0 rgba(255,255,255,0.5)',
            }}>
              {live.temp}
            </span>
            <span style={{ fontSize: compact ? '0.9em' : '1.4em', fontWeight: 600, color: SUNNY.textSoft, marginTop: '0.15em' }}>{unit}</span>
          </div>

          {!compact && (
            <div style={{
              fontFamily: SUNNY_FONT_HAND,
              fontSize: '0.95em', fontWeight: 700, color: SUNNY.text,
              marginTop: '0.1em', letterSpacing: '0.01em',
            }}>
              {String(config.condition || config.staticDesc || '').trim() || bucketInfo.label}
            </div>
          )}

          {!compact && (
            <div style={{ display: 'flex', gap: '0.5em', marginTop: '0.5em', flexWrap: 'wrap' }}>
              {live.locationName && (
              <span style={{
                display: 'inline-flex', alignItems: 'center', gap: '0.3em',
                background: SUNNY.polaroid, color: SUNNY.text,
                padding: '0.25em 0.7em', borderRadius: 999,
                fontSize: '0.5em', fontWeight: 700,
                boxShadow: '0 3px 8px rgba(58,46,42,0.08)',
                border: `2px solid ${SUNNY.buttercup}`,
              }}>
                <MapPin style={{ width: '1em', height: '1em', color: SUNNY.coral }} />
                {live.locationName}
              </span>
              )}
              <span style={{
                display: 'inline-flex', alignItems: 'center', gap: '0.2em',
                background: '#FFE4EC', color: SUNNY.text,
                padding: '0.25em 0.7em', borderRadius: 999,
                fontSize: '0.5em', fontWeight: 700,
              }}>
                ↑ {withUnit(live.high)}
              </span>
              <span style={{
                display: 'inline-flex', alignItems: 'center', gap: '0.2em',
                background: '#DCF1FB', color: SUNNY.text,
                padding: '0.25em 0.7em', borderRadius: 999,
                fontSize: '0.5em', fontWeight: 700,
              }}>
                ↓ {withUnit(live.low)}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Meadow hills */}
      <svg viewBox="0 0 400 80" preserveAspectRatio="none" style={{ position: 'absolute', bottom: 0, left: 0, width: '100%', height: '18%', display: 'block' }} aria-hidden>
        <path d="M0 50 Q100 25 200 40 T400 40 L400 80 L0 80 Z" fill={SUNNY.grassMid} opacity="0.9" />
        <path d="M0 65 Q100 52 200 60 T400 58 L400 80 L0 80 Z" fill={SUNNY.grassDark} />
      </svg>
    </div>
  );
}
// ─── end SunnyMeadowWeather ──────────────────────────────────────────────

// ─── SunnyMeadowStaffSpotlight ───────────────────────────────────────────

function SunnyMeadowFallbackAvatar({ size = 200 }: { size?: number }) {
  // A friendly illustrated scene used when no photoUrl is provided
  return (
    <svg width={size} height={size} viewBox="0 0 200 200" aria-hidden>
      <defs>
        <linearGradient id="fallback-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={SUNNY.skyTop} />
          <stop offset="100%" stopColor={SUNNY.skyMid} />
        </linearGradient>
        <radialGradient id="fallback-sun" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFF2C2" />
          <stop offset="100%" stopColor={SUNNY.sunCore} />
        </radialGradient>
      </defs>
      <rect width="200" height="200" fill="url(#fallback-sky)" />
      <circle cx="148" cy="48" r="28" fill="url(#fallback-sun)" />
      {/* Hills */}
      <path d="M0 140 Q50 110 100 130 T200 125 L200 200 L0 200 Z" fill={SUNNY.grassLight} />
      <path d="M0 160 Q50 140 100 150 T200 148 L200 200 L0 200 Z" fill={SUNNY.grassMid} />
      <path d="M0 175 Q50 165 100 170 T200 168 L200 200 L0 200 Z" fill={SUNNY.grassDark} />
      {/* Simple character silhouette */}
      <circle cx="100" cy="118" r="24" fill="#FFDAB8" stroke={SUNNY.text} strokeWidth="2" />
      <path d="M76 160 Q100 138 124 160 L124 180 L76 180 Z" fill={SUNNY.coral} stroke={SUNNY.text} strokeWidth="2" />
      {/* Face */}
      <circle cx="92" cy="115" r="2" fill={SUNNY.text} />
      <circle cx="108" cy="115" r="2" fill={SUNNY.text} />
      <path d="M92 124 Q100 130 108 124" stroke={SUNNY.text} strokeWidth="2" fill="none" strokeLinecap="round" />
      <circle cx="86" cy="122" r="2.4" fill={SUNNY.rose} opacity="0.6" />
      <circle cx="114" cy="122" r="2.4" fill={SUNNY.rose} opacity="0.6" />
    </svg>
  );
}

function SunnyMeadowStaffSpotlight({ config, compact }: { config: any; compact: boolean }) {
  const name = config.staffName || 'Mrs. Johnson';
  const role = config.role || 'Teacher of the Week';
  const bio = config.bio || 'Inspiring young minds with curiosity and kindness every day.';

  return (
    <div className="absolute top-0 right-0 bottom-0 left-0 overflow-hidden" style={{
      background: 'linear-gradient(180deg, #FFF6D4 0%, #FFE6A7 60%, #FFD08A 100%)',
      fontFamily: SUNNY_FONT_DISPLAY,
    }}>
      <style>{sceneCss(SUNNY_KEYFRAMES)}</style>

      {/* Doodle stars at corners */}
      <SunnyStar size={compact ? 14 : 22} color={SUNNY.rose}      style={{ position: 'absolute', top: '8%',  left: '6%',  animation: 'sunny-twinkle 2.4s ease-in-out infinite' }} />
      <SunnyStar size={compact ? 12 : 20} color={SUNNY.buttercup} style={{ position: 'absolute', top: '16%', right: '10%', animation: 'sunny-twinkle 3.1s ease-in-out 0.5s infinite' }} />
      <SunnyStar size={compact ? 10 : 16} color={SUNNY.teal}      style={{ position: 'absolute', bottom: '18%', left: '9%', animation: 'sunny-twinkle 2.7s ease-in-out 1.1s infinite' }} />
      <SunnyStar size={compact ? 12 : 18} color={SUNNY.coral}     style={{ position: 'absolute', bottom: '12%', right: '8%', animation: 'sunny-twinkle 2.9s ease-in-out 0.9s infinite' }} />

      <div className="relative z-10 h-full flex flex-col items-center justify-start" style={{ padding: compact ? '4%' : '5%' }}>
        {/* Ribbon banner */}
        <div style={{
          position: 'relative',
          background: 'linear-gradient(90deg, #FF8FAB 0%, #FF6B6B 100%)',
          color: '#FFFFFF',
          padding: compact ? '0.25em 0.9em' : '0.4em 1.4em',
          borderRadius: 8,
          fontFamily: SUNNY_FONT_HAND,
          fontSize: compact ? '0.55em' : '0.8em',
          fontWeight: 700,
          letterSpacing: '0.02em',
          boxShadow: '0 6px 18px rgba(255,107,107,0.35)',
          transform: 'rotate(-1.5deg)',
          whiteSpace: 'nowrap' as const,
        }}>
          <span style={{ marginRight: '0.3em' }}>✨</span>
          {role}
          <span style={{ marginLeft: '0.3em' }}>✨</span>
        </div>

        {/* Polaroid frame */}
        <div style={{
          marginTop: compact ? '0.5em' : '0.8em',
          background: SUNNY.polaroid,
          padding: compact ? '0.4em 0.4em 0.8em' : '0.55em 0.55em 1.2em',
          borderRadius: 6,
          boxShadow: '0 12px 30px rgba(58,46,42,0.18), 0 4px 8px rgba(58,46,42,0.1)',
          transform: 'rotate(-2.5deg)',
          animation: 'sunny-wiggle 8s ease-in-out infinite',
          position: 'relative',
          maxWidth: compact ? '55%' : '52%',
        }}>
          {/* Tape accents */}
          <div style={{
            position: 'absolute', top: '-4%', left: '18%',
            width: '26%', height: '12%',
            background: SUNNY.tape,
            borderRadius: 2,
            transform: 'rotate(-8deg)',
            boxShadow: '0 1px 2px rgba(0,0,0,0.06)',
          }} />
          <div style={{
            position: 'absolute', top: '-4%', right: '16%',
            width: '22%', height: '11%',
            background: SUNNY.tape,
            borderRadius: 2,
            transform: 'rotate(6deg)',
            boxShadow: '0 1px 2px rgba(0,0,0,0.06)',
          }} />

          {/* Photo area */}
          <div style={{
            aspectRatio: '1 / 1',
            background: '#F0E6D8',
            borderRadius: 4,
            overflow: 'hidden',
            width: '100%',
            position: 'relative',
          }}>
            {config.photoUrl ? (
              <img src={resolveUrl(config.photoUrl)} alt={name}
                style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              <div style={{ width: '100%', height: '100%' }}>
                <SunnyMeadowFallbackAvatar size={compact ? 120 : 240} />
                <style>{sceneCss(`
                  div > svg { width: 100% !important; height: 100% !important; }
                `)}</style>
              </div>
            )}
          </div>

          {/* Handwritten name under photo */}
          <div style={{
            fontFamily: SUNNY_FONT_HAND,
            fontSize: compact ? '0.7em' : '1.1em',
            fontWeight: 700,
            color: SUNNY.text,
            textAlign: 'center' as const,
            marginTop: compact ? '0.3em' : '0.4em',
            letterSpacing: '0.01em',
          }}>
            {name}
          </div>
        </div>

        {/* Bio */}
        {!compact && bio && (
          <p style={{
            marginTop: '0.7em',
            fontFamily: SUNNY_FONT_DISPLAY,
            fontSize: '0.52em',
            fontWeight: 500,
            color: SUNNY.textSoft,
            textAlign: 'center' as const,
            maxWidth: '80%',
            lineHeight: 1.5,
            display: '-webkit-box',
            WebkitLineClamp: 2,
            WebkitBoxOrient: 'vertical' as any,
            overflow: 'hidden',
          }}>
            {bio}
          </p>
        )}
      </div>
    </div>
  );
}
// ─── end SunnyMeadowStaffSpotlight ───────────────────────────────────────

// ═══════════════════════════════════════════════════════════════════════
// SPRINT 4 — Touch / Interactive widgets
// WCAG min hit target 44×44px. Pressed-state = scale 0.96. 4px focus ring.
// No hover-only affordances. Percentage coords for layout.
// ═══════════════════════════════════════════════════════════════════════

export interface TouchAction {
  type: 'navigate' | 'show' | 'url' | 'goto-scene';
  target: string;
}

// Fire a touch action. On the player this dispatches a CustomEvent that the
// player runtime listens for; anywhere else we log + no-op (widgets render the
// same in the builder preview). Navigate/show are scene-level.
//
// 'url' (2026-09-28): this used to `window.open(target, '_blank')`, which on a
// kiosk ESCAPES the locked screen — a Touch Menu link handed the visitor the
// device's browser, with no way back to the template. It now publishes
// `edu:touch-url`; the PLAYER (app/player/page.tsx) turns that into its
// in-place overlay (the native URL overlay on our app, the framed overlay
// with a Close bar elsewhere) through the same dispatcher every other touch
// action uses. The builder preview has no listener, so a click there does
// nothing — it never should have opened the operator's browser either.
export function fireTouchAction(action: TouchAction | null | undefined) {
  if (!action || !action.type) return;
  try {
    if (action.type === 'url') {
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && action.target) {
        window.dispatchEvent(new CustomEvent('edu:touch-url', { detail: { url: action.target } }));
      }
      return;
    }
    // 2026-12-02 — "Go to page" from inside a widget (a Button list row).
    // `edu:touch-scene-change` is the event the player already listens for
    // when a zone's own goto-scene action fires; nothing leaves the screen.
    if (action.type === 'goto-scene' && action.target && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('edu:touch-scene-change', { detail: { sceneId: action.target, transition: 'cut' } }));
    }
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('edu:touch-action', { detail: action }));
    }
  } catch {
    /* swallow — widgets must never throw */
  }
}

// TouchPressable, TOUCH_MIN_PX and OnScreenKeyboard live in ./OnScreenKeyboard (2026-12-11)
// so touch widgets outside this file (the Directory search) can open the same keyboard
// without a static edge from the variant catalog back into this renderer.

// Resolve a lucide icon by config name (optional). Defaults: null.
function touchIcon(name?: string) {
  if (!name) return null;
  const key = name.toLowerCase();
  const map: Record<string, React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>> = {
    'arrow-right': ArrowRight,
    'chevron-right': ChevronRight,
    'bell': Bell,
    'globe': Globe,
    'map-pin': MapPin,
    'star': Star,
    'heart': Heart,
    'shield': Shield,
    'clock': Clock,
    'eye': Eye,
    'play': Play,
    'image': ImageIcon,
    'sparkles': Sparkles,
  };
  const C = map[key];
  if (!C) return null;
  return <C className="w-6 h-6" aria-hidden />;
}

// ─── TOUCH_BUTTON ────────────────────────────────────────────────────────
// Sizes here are screen pixels. The builder canvas lays a widget body out in
// screen pixels and shrinks it as a whole (template-builder/canvas-scale.ts),
// so nothing in this file knows about the canvas. Plain px / rem / clamp only:
// this ships to Chromium-83 LED controllers (no container units), and the
// spacing is margins, not flex `gap`, which Chromium 83 ignores.
export function TouchButtonWidget({ config }: { config: any }) {
  const label: string = config.label ?? 'Tap';
  const action: TouchAction | undefined = config.action;
  const icon = touchIcon(config.icon);
  // `buttonColor`, not `bgColor`: the universal zone background override
  // paints `bgColor` on the whole zone box, which drew a square behind the
  // rounded button. `bgColor` is still read for a button saved before this.
  const bg = config.buttonColor || config.bgColor || '#4f46e5';
  const color = config.color || '#ffffff';
  const radius = typeof config.radius === 'number' ? config.radius : 18;

  return (
    <div
      className="absolute top-0 right-0 bottom-0 left-0 flex items-center justify-center"
      style={{ padding: 8 }}
    >
      <TouchPressable
        ariaLabel={label}
        testId="touch-button"
        onActivate={() => fireTouchAction(action)}
        className="w-full h-full flex items-center justify-center font-bold shadow-lg active:shadow-md"
        style={{
          background: bg,
          color,
          borderRadius: radius,
          fontSize: 'clamp(1rem, 3vw, 2rem)',
        }}
      >
        {icon}
        <span data-field="label" className="truncate" style={{ whiteSpace: 'pre-wrap' as const, marginLeft: icon ? '0.75rem' : undefined }}>{label}</span>
      </TouchPressable>
    </div>
  );
}

// ─── TOUCH_MENU ──────────────────────────────────────────────────────────
export function TouchMenuWidget({ config }: { config: any }) {
  const orientation: 'vertical' | 'horizontal' = config.orientation === 'horizontal' ? 'horizontal' : 'vertical';
  const buttons: Array<{ label: string; icon?: string; action?: TouchAction; goToPage?: string; bgColor?: string; color?: string; labelOnly?: boolean }> =
    Array.isArray(config.buttons) ? config.buttons : [];
  const gap = config.gap ?? 12;

  return (
    <div
      className="absolute top-0 right-0 bottom-0 left-0 flex"
      style={{
        flexDirection: orientation === 'horizontal' ? 'row' : 'column',
        padding: 12,
      }}
      data-testid="touch-menu"
      data-orientation={orientation}
    >
      {buttons.length === 0 && (
        <div className="w-full h-full flex items-center justify-center text-slate-400 text-sm">
          No menu items configured
        </div>
      )}
      {buttons.map((b, i) => {
        const icon = touchIcon(b.icon);
        // "Opens page" (2026-12-02): the row's own page link. An older row
        // that carries a full `action` keeps it.
        const action: TouchAction | undefined = b.action ?? (b.goToPage ? { type: 'goto-scene', target: b.goToPage } : undefined);
        // "Just a label" (2026-12-12, owner-reported bug): a row that opens
        // nothing and that the operator marked as a label is drawn as plain
        // text in its place and colours — not a button, not focusable, no
        // press feedback, no raised shadow. A row with a page or any other
        // action stays a button even if marked: a link always wins.
        if (b.labelOnly === true && !action?.type) {
          return (
            <div
              key={i}
              data-touch-menu-label="true"
              className="flex-1 flex items-center justify-center font-bold select-none"
              style={{
                ...(i > 0 ? (orientation === 'horizontal' ? { marginLeft: gap } : { marginTop: gap }) : {}),
                background: b.bgColor || '#1e293b',
                color: b.color || '#ffffff',
                borderRadius: 14,
                fontSize: 'clamp(0.9rem, 2.2vw, 1.6rem)',
                padding: '0.75rem 1rem',
              }}
            >
              {icon}
              <span className="truncate" style={icon ? { marginLeft: '0.5rem' } : undefined}>{b.label}</span>
            </div>
          );
        }
        return (
          <TouchPressable
            key={i}
            ariaLabel={b.label}
            testId={`touch-menu-item-${i}`}
            onActivate={() => fireTouchAction(action)}
            className="flex-1 flex items-center justify-center font-bold shadow-md"
            style={{
              // The space between rows (a margin: Chromium 83 has no flex gap).
              ...(i > 0 ? (orientation === 'horizontal' ? { marginLeft: gap } : { marginTop: gap }) : {}),
              background: b.bgColor || '#1e293b',
              color: b.color || '#ffffff',
              borderRadius: 14,
              fontSize: 'clamp(0.9rem, 2.2vw, 1.6rem)',
              padding: '0.75rem 1rem',
            }}
          >
            {icon}
            <span className="truncate" style={icon ? { marginLeft: '0.5rem' } : undefined}>{b.label}</span>
          </TouchPressable>
        );
      })}
    </div>
  );
}

// ─── ON_SCREEN_KEYBOARD ──────────────────────────────────────────────────

export function OnScreenKeyboardWidget({ config }: { config: any }) {
  const [value, setValue] = useState('');
  const mode: 'qwerty' | 'numeric' = config.mode === 'numeric' ? 'numeric' : 'qwerty';
  return (
    <div className="absolute top-0 right-0 bottom-0 left-0 flex flex-col p-3 bg-slate-50 gap-3">
      <div
        className="w-full rounded-lg bg-white border-2 border-slate-300 px-4 py-3 text-lg font-mono min-h-[44px] shadow-inner"
        data-testid="keyboard-display"
      >
        {value || <span className="text-slate-400">{config.placeholder ?? 'Type here…'}</span>}
      </div>
      <div className="flex-1 flex items-center justify-center">
        <OnScreenKeyboard value={value} onChange={setValue} mode={mode} />
      </div>
    </div>
  );
}

// ─── ROOM_FINDER ─────────────────────────────────────────────────────────
export function RoomFinderWidget({ config }: { config: any }) {
  const rooms: Array<{ name: string; location?: string; mapZoneId?: string }> =
    Array.isArray(config.rooms) ? config.rooms : [];
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<number | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rooms;
    return rooms.filter(r =>
      r.name.toLowerCase().includes(q) ||
      (r.location || '').toLowerCase().includes(q),
    );
  }, [rooms, query]);

  return (
    <div className="absolute top-0 right-0 bottom-0 left-0 flex flex-col bg-white p-4 gap-3" data-testid="room-finder">
      <div className="flex items-center gap-2">
        <MapPin className="w-5 h-5 text-indigo-600" aria-hidden />
        <h3 data-field="title" className="text-lg font-bold text-slate-800" style={{ whiteSpace: 'pre-wrap' as const }}>{config.title ?? 'Find a room'}</h3>
      </div>
      <div
        className="w-full rounded-lg bg-slate-50 border-2 border-slate-200 px-4 py-3 text-base font-mono min-h-[44px]"
        data-testid="room-finder-query"
      >
        {query || <span className="text-slate-400">Search by room or teacher…</span>}
      </div>
      <div className="flex-1 overflow-hidden flex gap-3">
        <div className="flex-1 overflow-auto border border-slate-200 rounded-lg">
          {filtered.length === 0 && (
            <p className="p-4 text-sm text-slate-400">No matches.</p>
          )}
          {filtered.map((r, i) => (
            <TouchPressable
              key={i}
              ariaLabel={`Select ${r.name}`}
              testId={`room-${i}`}
              onActivate={() => {
                setSelected(i);
                if (r.mapZoneId) {
                  fireTouchAction({ type: 'show', target: r.mapZoneId });
                }
              }}
              className={`w-full text-left px-4 py-3 border-b border-slate-100 flex justify-between items-center ${selected === i ? 'bg-indigo-50' : 'bg-white'}`}
              style={{ minHeight: TOUCH_MIN_PX, borderRadius: 0 }}
            >
              <span className="font-semibold text-slate-800">{r.name}</span>
              {r.location && <span className="text-sm text-slate-500">{r.location}</span>}
            </TouchPressable>
          ))}
        </div>
        <div className="flex-1 min-w-0">
          <OnScreenKeyboard value={query} onChange={setQuery} mode="qwerty" />
        </div>
      </div>
    </div>
  );
}

// ─── WAYFINDING_MAP ──────────────────────────────────────────────────────
export function WayfindingMapWidget({ config }: { config: any }) {
  const mapUrl: string = config.mapImageUrl || '';
  const hotspots: Array<{ x: number; y: number; label: string; roomId?: string }> =
    Array.isArray(config.hotspots) ? config.hotspots : [];
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [active, setActive] = useState<number | null>(null);

  // Simple drag-to-pan
  const dragRef = useRef<{ sx: number; sy: number; px: number; py: number } | null>(null);

  return (
    <div className="absolute top-0 right-0 bottom-0 left-0 overflow-hidden bg-slate-100" data-testid="wayfinding-map">
      <div
        className="relative w-full h-full touch-none"
        onPointerDown={(e) => {
          dragRef.current = { sx: e.clientX, sy: e.clientY, px: pan.x, py: pan.y };
          (e.target as Element).setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!dragRef.current) return;
          setPan({
            x: dragRef.current.px + (e.clientX - dragRef.current.sx),
            y: dragRef.current.py + (e.clientY - dragRef.current.sy),
          });
        }}
        onPointerUp={() => { dragRef.current = null; }}
        onPointerCancel={() => { dragRef.current = null; }}
      >
        <div
          className="absolute top-0 right-0 bottom-0 left-0"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0',
          }}
        >
          {mapUrl ? (
            <img
              src={resolveUrl(mapUrl)}
              alt={config.alt || 'Wayfinding map'}
              className="w-full h-full object-contain pointer-events-none select-none"
              draggable={false}
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-slate-400">
              No map configured
            </div>
          )}
          {hotspots.map((h, i) => (
            <button
              key={i}
              type="button"
              aria-label={h.label}
              onClick={(e) => {
                e.stopPropagation();
                setActive(i);
                if (h.roomId) fireTouchAction({ type: 'show', target: h.roomId });
              }}
              className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-red-500 border-4 border-white shadow-lg active:scale-90 transition-transform focus:outline-none focus-visible:ring-4 focus-visible:ring-indigo-400"
              style={{
                left: `${h.x}%`,
                top: `${h.y}%`,
                width: TOUCH_MIN_PX,
                height: TOUCH_MIN_PX,
              }}
              data-testid={`hotspot-${i}`}
            />
          ))}
        </div>
      </div>

      {/* Zoom controls */}
      <div className="absolute top-3 right-3 flex flex-col gap-2">
        <TouchPressable ariaLabel="Zoom in" onActivate={() => setZoom(z => Math.min(4, z + 0.25))}
          className="bg-white text-slate-800 font-bold shadow-md rounded-full" style={{ width: 44, height: 44 }}>
          +
        </TouchPressable>
        <TouchPressable ariaLabel="Zoom out" onActivate={() => setZoom(z => Math.max(0.5, z - 0.25))}
          className="bg-white text-slate-800 font-bold shadow-md rounded-full" style={{ width: 44, height: 44 }}>
          −
        </TouchPressable>
        <TouchPressable ariaLabel="Reset view" onActivate={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}
          className="bg-white text-slate-800 text-xs font-bold shadow-md rounded-full" style={{ width: 44, height: 44 }}>
          1:1
        </TouchPressable>
      </div>

      {active !== null && hotspots[active] && (
        <div className="absolute bottom-3 left-3 right-3 bg-white rounded-xl shadow-xl p-4 border border-slate-200">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MapPin className="w-5 h-5 text-red-500" aria-hidden />
              <span className="font-bold text-slate-800">{hotspots[active].label}</span>
            </div>
            <TouchPressable ariaLabel="Close" onActivate={() => setActive(null)}
              className="bg-slate-100 text-slate-600 rounded-full" style={{ width: 40, height: 40 }}>
              ×
            </TouchPressable>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── QUICK_POLL ──────────────────────────────────────────────────────────
// TODO(sprint-5): wire votes to backend. Currently local-only — page refresh
// resets counts. Add POST /polls/:id/vote + tenant-scoped aggregation.
export function QuickPollWidget({ config }: { config: any }) {
  const question: string = config.question ?? 'Quick poll';
  const initialOptions: Array<{ label: string; votes?: number }> =
    Array.isArray(config.options) ? config.options : [];
  const [options, setOptions] = useState(() => initialOptions.map(o => ({ label: o.label, votes: o.votes ?? 0 })));
  const [voted, setVoted] = useState(false);

  const total = options.reduce((s, o) => s + o.votes, 0) || 1;

  return (
    <div className="absolute top-0 right-0 bottom-0 left-0 flex flex-col bg-white p-5 gap-4" data-testid="quick-poll">
      <h3 data-field="question" className="text-xl font-bold text-slate-800" style={{ whiteSpace: 'pre-wrap' as const }}>{question}</h3>
      <div className="flex-1 flex flex-col gap-3 overflow-auto">
        {options.length === 0 && (
          <p className="text-sm text-slate-400">No options configured.</p>
        )}
        {options.map((o, i) => {
          const pct = Math.round((o.votes / total) * 100);
          return (
            <TouchPressable
              key={i}
              ariaLabel={`Vote for ${o.label}`}
              testId={`poll-option-${i}`}
              onActivate={() => {
                if (voted) return;
                setOptions(prev => prev.map((p, j) => j === i ? { ...p, votes: p.votes + 1 } : p));
                setVoted(true);
              }}
              className="w-full text-left bg-slate-50 border-2 border-slate-200 active:bg-indigo-50 active:border-indigo-300 relative overflow-hidden"
              style={{
                minHeight: 56,
                borderRadius: 14,
                padding: '0.75rem 1rem',
              }}
            >
              {voted && (
                <div
                  className="absolute top-0 bottom-0 left-0 bg-indigo-100"
                  style={{ width: `${pct}%` }}
                  aria-hidden
                />
              )}
              <div className="relative flex items-center justify-between">
                <span className="font-semibold text-slate-800">{o.label}</span>
                {voted && <span className="text-sm font-bold text-indigo-600">{pct}%</span>}
              </div>
            </TouchPressable>
          );
        })}
      </div>
      {voted && (
        <p className="text-xs text-slate-500 text-center">Thanks for voting! Results are local to this screen.</p>
      )}
    </div>
  );
}
// ─── end Sprint 4 touch widgets ──────────────────────────────────────────
