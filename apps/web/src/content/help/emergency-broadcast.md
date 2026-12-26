---
title: Emergency broadcasts and staff SOS
category: Emergency System
updated: 2026-12-25
excerpt: Put an urgent message over whatever your screens are showing — text, or pictures, video and sound — and learn who can send and end it, what screens show and what the audit log records.
---

# Emergency broadcasts and staff SOS

An **emergency broadcast** puts an urgent message on top of whatever your screens are playing — "All staff report to the main office", "Early dismissal at 1:00 pm", "Parking lot B is closed". It is lighter than an alert such as Lockdown or Fire / Evacuate, which replaces everything on screen with that alert's content. For alerts, see the [emergency system overview](/help/emergency-system).

## Open the Broadcast page

Open **Broadcast** in the sidebar (on a phone, under **More**) — it is shown to everyone who can send. The page also lives at your workspace address followed by `/emergency/broadcast`: if your dashboard is at `venue-os.app/lincoln-high/dashboard`, open `venue-os.app/lincoln-high/emergency/broadcast` — and bookmark it. While an alert is active, the red banner on the dashboard also has an **Emergency Console** button that opens it.

## Send a text broadcast

1. Check **Send to**. It starts on **All screens**; press **Choose screens** to send to one group or to screens you pick (below).
2. Choose a **Severity**: **Information**, **Warning** (selected when the page opens) or **Critical** (what each looks like is below).
3. Type the **Message**, up to 2,000 characters. **Preview** shows how it will look.
4. For an Information or Warning text, adjust **Banner style** if you want to (below).
5. Set **Display duration** — how long screens show it (below). The default is 5 minutes.
6. Press and hold **Hold 3s to Broadcast** until it fills. Letting go early cancels it and nothing is sent. On a keyboard, hold Space or Enter.

**Broadcast dispatched.** confirms that it went out, and the message appears under **Active broadcasts**. If sending fails, a red message says so: nothing went out, so try again.

## Choose where it goes

**All screens** sends to every screen at the location you are working in — and, when you work at an organization with locations under it, to every screen at those locations too.

To send to fewer screens, press **Choose screens** next to **Send to**:

- **One group:** press the group.
- **One or several screens:** tick them, then press **Done**. Each screen shows whether it is online, and you can search the list.
- A group or a set of screens replaces the previous choice: you can't combine a group with extra screens. To go back, press the **×** next to **Send to**, or choose **All screens** in the list.
- Organization admins also see groups and screens at the locations under them.
- Choosing one side of a double-sided display sends to both sides.

## Banner style

**Banner style** appears for Information and Warning text messages. It does not apply to Critical or media alerts, which keep the standard full-screen look.

- **Banner colour:** pick a colour, or press **Standard** to go back to the severity's own color. The text color is chosen automatically, and the page warns you if the color is hard to read.
- **Banner text:** **Static** (centred, up to 2 lines, long messages shrink to fit) or **Scrolling** (one line that repeats until the broadcast ends).
- **Text size:** **Small**, **Medium** (the default) or **Large**.
- **Scroll speed:** **Slow**, **Normal** or **Fast**, shown when the text is scrolling.

## How long it shows

Under **Display duration**, type a number of minutes from 1 to 120, or press one of the buttons:

- **15 min**, **1 hour** or **4 hours**.
- **End of day** — until midnight on the clock of the device you are sending from.
- **Until I clear it (24 h max)** — it stays until you end it, and no longer than 24 hours.
- **Custom** — the number in the minutes box.

## Add pictures, video or sound

Tick **Add images, video or audio** to send a **media alert**:

1. Press **Add image**, **Add video** or **Add audio**.
2. Choose a file from your media library, or press **Upload new** to upload from your device. Upload progress and any errors appear in the picker. Videos finish converting before you can attach them.
3. Review the attached files and the display preview. You can include up to four images or videos and one audio track; remove an attachment with its **×** button.
4. Check **Send to**, choose a severity, set **Display duration** (the same choices as for text), type your message, then hold **Hold 3s to Broadcast**.

A media alert fills the whole screen for the duration you choose. Files use the same upload and storage checks as the media library.

## What screens show

| You sent | Screens show |
|---|---|
| **Information** text | A banner across the top with your message, yellow unless you picked another color. The current content scales to fit below the banner and keeps playing without restarting. |
| **Warning** text | The same banner, orange unless you picked another color. |
| **Critical** text | The whole screen turns red with a flashing border, the word **Broadcast** and your message. |
| A media alert | The whole screen, in the severity's color: **Emergency Alert**, your message, your pictures or videos (videos play muted, on a loop) and an audio player if you added sound. |
| A staff SOS | The whole screen: **Staff SOS**, the sender's email and the place they gave. |

The text shrinks to fit portrait, ribbon and small LED screens instead of being cut off. Connected screens receive the message over their live connection; a screen whose live connection is down picks it up on its next check, about every 10 seconds.

## Staff SOS and voice notes

A staff SOS is a full-screen call for help from a member of staff, and it can carry a recorded voice note. Sending one is turned off: the server refuses every request to send an SOS, and there is no button for it in the dashboard or on `/panic`. Screens still show an SOS that was sent before, and it appears under **Active broadcasts** until it ends. To raise the alarm from a phone, open `/panic`, sign in and hold the alert that fits; see the [emergency system overview](/help/emergency-system).

The **Voice on** / **Silent** switch at the top of `/panic` only makes your phone read alert status out loud. It doesn't record or send anything.

## How long a message stays, and ending it early

| Message | Stays on screen for |
|---|---|
| Text broadcast | The duration you chose: 1 minute to 24 hours (5 minutes if you don't change it) |
| Media alert | The same choices (1 minute to 24 hours; default 5 minutes) |
| Staff SOS | 30 minutes |

Screens take a message down on their own when its time runs out. To end one sooner, press **End broadcast** next to it under **Active broadcasts** — anyone who can send can clear. Clearing a broadcast you sent from an organization also clears it at every location under it. If the page then says the clear failed, the message may still be on screens — press **End broadcast** again.

A full alert (Lockdown, Evacuate and the rest) ends differently: type **CLEAR** and press **Terminate Emergency (All Clear)** on the dashboard, or use **Hold to send all-clear** on `/panic`.

## Always live — practice with a drill

The Broadcast page has no **LIVE | DRILL** switch: every broadcast is real, and screens never mark it as a drill, so don't use it for practice. To rehearse, start a drill from the **Emergency** button at the bottom of the left menu or from `/panic`: flip the switch to **DRILL** (it starts on **LIVE** every time it opens), and screens show your drill content. The standard message is marked "THIS IS A DRILL"; your own pictures and videos play as they are.

## Who can send

- **Super Admins** and **Admins** can send text broadcasts and media alerts.
- **Editors** can send them only when an administrator has turned on their **Emergency alerts** permission — see [delegating panic access](/help/panic-delegation). Without it, sending is refused.
- **Viewers** can see **Active broadcasts** but can't send.
- **End broadcast** on this page is shown to everyone who can send — the same rule the server applies.
- **API keys** can never send or clear a broadcast.

## What the audit log records

Every send and every clear adds an entry to the audit log, kept for the life of your account. Admins open it from **Settings → Emergency → See who did what**, can filter it and can export it as a CSV file. Entries can't be edited or deleted.

| Entry | What it records |
|---|---|
| `BROADCAST_TEXT` | Who sent it and when, where it went, the severity, the length of the message, the duration and how many locations it reached |
| `MEDIA_ALERT` | Who sent it and when, where it went, the severity, how many media files, whether it had sound and how many locations it reached |
| `SOS_TRIGGER` | Who sent it and when, the place they typed and whether a voice note was attached (entries from before sending an SOS was turned off) |
| `CLEAR_EMERGENCY_MESSAGE` | Who ended which message, and when |

The log keeps the length of a text broadcast, not its words. Alerts and drills have entries of their own: `TRIGGER_EMERGENCY`, `CLEAR_EMERGENCY`, `TRIGGER_EMERGENCY_DRILL` and `CLEAR_EMERGENCY_DRILL`.
