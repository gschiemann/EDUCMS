---
title: Staff sync with Clever
category: Clever
updated: 2026-11-30
excerpt: Keep staff accounts in VenueOS in step with your district's Clever directory. What the sync does, what it does not do, and how to connect it.
---

# Staff sync with Clever

Clever is a common way US K-12 districts share directory data with education software. VenueOS can use a district's Clever connection to create and update **staff accounts**, so you don't have to invite every person by hand.

This connection is in early access and may not be switched on for your account. Contact support before planning around it. If pressing **Connect to Clever** reports that Clever is not configured, it is not switched on for your account yet.

## What the sync does

- **Staff accounts** — creates a VenueOS account for each staff member in your Clever district, with their email, name and a role mapped from their Clever role
- **Role updates** — when someone's role changes in Clever, their VenueOS role follows on the next sync
- **Leavers** — an account that came from Clever and is no longer in your Clever district is counted in the sync result as flagged. It is **not** turned off automatically: disable the person under **Settings → Team → People** (see [Inviting staff and assigning roles](/help/invite-users))

## What it does not do

- It does not import classrooms, sections, bell schedules or terms. Enter schedules in VenueOS as usual.
- It does not create locations from your Clever schools.
- It does not receive live change notifications from Clever. Changes arrive on the nightly sync, or when you press **Sync now**.
- It does not request student records. See our [FERPA statement](/ferpa) for details.

Clever staff sync is separate from how people sign in. Staff sign in with Google, Microsoft or your identity provider — see [Setting up single sign-on](/help/sso).

## Before your first sync

- **Set up single sign-on first.** An account the sync creates has no VenueOS password and cannot set one through password reset, so that person can sign in only through single sign-on.
- **Existing accounts are matched by email.** If someone already has a VenueOS account with the same email address as their Clever record, the sync links that account to Clever and sets its role from the table below — including the account of the person who connects Clever. Press **Preview changes** first to see how many accounts would be updated.

## Connecting your district

1. In the VenueOS dashboard, as a **Super Admin**, go to **Settings → Connections → Staff sync (Clever)**.
2. Click **Connect to Clever**.
3. A Clever-hosted consent screen opens. Log in as a Clever district admin and approve the access we request.
4. You are sent back to VenueOS. Open **Staff sync (Clever)** again, press **Preview changes** to see how many accounts would be added or updated and how many are no longer in Clever, then press **Sync now**.

## Ongoing sync

A sync runs once a night. You can also press **Sync now** on the same page after a big change in your directory, and **Preview changes** shows what a sync would do before you run it. The page shows when the last sync ran and what it changed.

## Mapping Clever roles to VenueOS roles

| Clever role | VenueOS role |
|---|---|
| District admin | Super Admin |
| School admin / Principal | Admin |
| Teacher, Staff | Editor |
| (anything else) | Viewer |

The sync sets each synced person's role from Clever every time it runs. If you change a synced person's role by hand in VenueOS, the next sync sets it back to the mapped role — change the role in Clever instead. Every role change the sync makes is recorded in your audit log.

## Disconnecting

Disconnect from **Settings → Connections → Staff sync (Clever) → Disconnect**. Existing accounts stay as they are; they just stop receiving updates. You can connect again later.

## Security + privacy

- We receive only the access you approve on the Clever consent screen
- Your Clever access token is encrypted by VenueOS (AES-256-GCM) before it is written to the database, and it is removed when you disconnect
- Synced staff records are stored as ordinary rows in our managed Postgres database and rely on that platform's disk-level encryption at rest, not on a separate application-layer cipher
- We do not pass Clever-sourced data on to third parties
- You can request a full data deletion by contacting privacy@venue-os.app — see our [privacy policy](/privacy)
