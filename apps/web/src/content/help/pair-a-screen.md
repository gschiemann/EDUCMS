---
title: How to pair a new screen
category: Screens
updated: 2026-12-25
excerpt: Turn a supported Android display, media player or LED controller, or a Chromebook or PC browser, into a VenueOS display in a few minutes.
---

# How to pair a new screen

VenueOS has no proprietary hardware to buy. It runs as an app on the Android display classes listed below, and in a desktop or ChromeOS browser on a best-effort basis.

## Supported devices

**Supported — Android displays running the VenueOS player app.** The player app is built for these display classes:

- Goodview commercial displays: G43, GUQ55, GUQ65 and M86 (Android 11), M43 (Android 13), and one Goodview LCD model on Android 9
- Goodview DH43 double-sided display (Rockchip rk3288, Android 7.1)
- MAXHUB L55VEC (Android 13)
- Specific Rockchip-based media players and all-in-one displays: the rk3288 models on Android 7.1 and one rk3328 media player on Android 11. Other Rockchip devices are not covered — ask us for the model list
- NovaStar Taurus LED controllers (Android 11)

**Best effort — desktop and ChromeOS browsers.** The player also runs as a web page, `https://venue-os.app/player`, in a current browser on:

- Chromebooks and Chromeboxes in kiosk mode
- Windows, macOS or Linux computers in full-screen browser mode, including a Raspberry Pi 4 or newer running Chromium in kiosk mode

A browser screen plays the same content and receives the same alerts while its page is open. The main limits are that VenueOS cannot wake it from standby, and that there is no player app on it for us to update remotely — keeping the browser open and up to date is up to you. Other features that depend on the player app are not available in a browser either.

**Anything else — ask us first.** If your display is not on these lists, contact support before you buy or mount it and we will tell you whether it can run the player.

## Pairing steps

The code is shown **on the screen**, and you enter it **in the dashboard**:

1. **Start the player on the display.** On an Android display or a VenueOS media player, install and open the player app (on the **Screens** page, **How to connect a screen** has a download link and QR code). On a Chromebook or PC, open `https://venue-os.app/player` in the browser. Either way the screen shows a 6-character pairing code.
2. **Pair it in the dashboard.** Go to **Screens** and click **Pair screen**, then type the code from the screen.
3. Give the screen a name (for example "Front Entrance TV") and, optionally, a screen group, then click **Pair Screen**.
4. The display changes from the pairing code to **Screen Paired Successfully** and waits for a schedule, and the dashboard shows it as **Online** within a few seconds.

## What gets sent back

When a screen comes online, it reports device metadata you can see in the dashboard:

- **Resolution** (e.g. 1920x1080)
- **OS / browser info** (helps with troubleshooting)
- **Last check-in time** — the player checks in regularly

A screen that stops checking in shows as **Offline** in the dashboard.

## Rotating displays (portrait mode)

Some displays are mounted in portrait orientation. **Auto** is the default and is right for almost every screen: the player works out which way the panel faces. If it doesn't, open the screen on the **Screens** page and, under **Which way it faces**, choose **Portrait**. Pick a portrait-first template to match.

## Kiosk mode tips

For Chromebooks and Chromeboxes, we recommend **Chrome OS managed kiosk mode** running the player web page, `https://venue-os.app/player`, as a kiosk web app — there is no separate Chrome app to install. Pair it once from the dashboard; the pairing survives restarts. See [the kiosk hardening guide](/help/kiosk-hardening) for full instructions.

## Network requirements for IT

A screen needs to reach **three separate hosts** over port 443. Allow all three, or the screen will look broken when it is really blocked:

| What it is | Host to allow | Used for |
|---|---|---|
| **Dashboard and player** | `venue-os.app` and `*.venue-os.app` (`https://`) | Loading the player, the pairing page and the Player app download |
| **VenueOS API** | `api-production-39a1.up.railway.app` (`https://` **and** `wss://`) | Pairing, schedules, content updates, the live connection that delivers emergency alerts |
| **Uploaded media** | `*.supabase.co` (`https://`) | Every image and video in your playlists |

Also allow `fonts.googleapis.com` and `fonts.gstatic.com` (`https://`). They are used for the fonts of some boards; a screen that cannot reach them shows a standard font.

Notes for IT:

- The API host is a different address from the dashboard. A filter that allows the dashboard but blocks the API leaves the screen on "Connecting…". Blocking `wss://` on it only slows alerts down (the screen falls back to polling), but it should be allowed.
- Your account's exact API address is also shown to administrators under **Settings → Support & API → API keys & webhooks → About this workspace → API address**.
- No inbound ports need opening; screens only make outbound connections.
- If you use content from other sources (RSS feeds, weather, web pages), allow those hosts too.
- The same list is in [the kiosk hardening guide](/help/kiosk-hardening).

## Troubleshooting

- **Code doesn't work**: Read the code that is on the screen right now and enter that one — the code can change when the player restarts or registers again.
- **Treat a visible code like a key**: a pairing code does not expire on a timer; it stays valid until the screen is paired. Pair a new screen soon after you switch it on, and do not leave an unpaired screen showing its code in a public place.
- **Screen shows "Unpaired" or sits on "Connecting…"**: a firewall or content filter is almost always blocking one of the hosts listed under **Network requirements for IT** above (the full list is in [Network and firewall requirements](/help/network-requirements)). Allowing only `venue-os.app` is not enough.
- **Screen is blank**: No schedule applies right now. Publish a playlist to the screen from the **Playlists** page, or check that playlist's days and times.
