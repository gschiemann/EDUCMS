import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { VERTICAL_ROLE_LABELS } from '@cms/api-types';
// The sender-identity honesty gate now lives in ONE place (2026-08-03) so the
// two background alerting services that POST to Resend directly —
// StorageWatchdogService + EfficiencyAlertingService — apply the exact same
// SENT / SENT_UNVERIFIED rule this service does. See sender-identity.ts.
import {
  isDeliverableToArbitraryRecipients as senderIsDeliverable,
  resendAcceptedStatus,
  resolveEmailFrom,
  sharedSenderWarning,
} from './sender-identity';

/**
 * EmailService — stub queue.
 *
 * For now every outbound message is persisted to the `email_logs` table with
 * status = "QUEUED" so we can ship onboarding + password reset + invite flows
 * without a paid email provider. In production we'll swap this for SendGrid,
 * Resend, or AWS SES by implementing `#dispatch()` to call the provider SDK
 * and flipping status -> "SENT" (or "FAILED" with the error).
 *
 * === Production swap point ===
 * Replace the body of `#dispatch()` below. Keep the `email_logs` row as the
 * durable record. Everything that writes an email already goes through the
 * three public helpers (`sendWelcome`, `sendPasswordReset`, `sendUserInvite`),
 * so no call-sites need to change.
 */
/** Plain role name for mail ("Admin", "Editor") — never the raw enum. */
export function friendlyRoleLabel(role: string): string {
  return VERTICAL_ROLE_LABELS.CORPORATE[role] ?? role.toLowerCase().replace(/_/g, ' ');
}

/** What the durable `email_logs` row holds in place of a link's one-time token. */
export const REDACTED_TOKEN = '[redacted]';

/**
 * A one-time link as the durable `email_logs` row may hold it: the last path segment (the token)
 * replaced by `[redacted]`, and any query string, fragment or trailing slash dropped. A value with
 * no path separator is redacted whole — it is never stored as given.
 */
export function redactLinkToken(url: string): string {
  const bare = url.split(/[?#]/)[0].replace(/\/+$/, '');
  const cut = bare.lastIndexOf('/');
  return cut < 0 ? REDACTED_TOKEN : `${bare.slice(0, cut + 1)}${REDACTED_TOKEN}`;
}

/**
 * The dashboard pages whose last path segment is a one-time token: the starter-owner claim link,
 * the password reset link, the invitation link and the account set-up link.
 */
export const ONE_TIME_LINK_PATHS = ['claim-account', 'reset-password', 'accept-invite', 'setup-account'] as const;
const ONE_TIME_LINK_RE = new RegExp(`(/(?:${ONE_TIME_LINK_PATHS.join('|')})/)[A-Za-z0-9._~%+=-]+`, 'g');

/**
 * Text as the durable `email_logs` row may hold it when the sender has no stored copy of its own:
 * the token of every one-time link (ONE_TIME_LINK_PATHS) replaced by `[redacted]`, everything else
 * unchanged. #enqueue applies it to every body it stores as sent, so a caller-written body can
 * never put a usable link in the log, however the caller built it.
 */
export function redactOneTimeLinks(text: string): string {
  return text.replace(ONE_TIME_LINK_RE, `$1${REDACTED_TOKEN}`);
}

/** How one dispatch ended —`SENT_UNVERIFIED` is the shared-sender case (see #dispatch). */
export type EmailDispatchStatus = 'SENT' | 'SENT_UNVERIFIED' | 'FAILED';

/**
 * What the provider last reported for a message it had ACCEPTED (2026-11-18).
 *
 * `email_logs.status = SENT` only ever meant "handed to the provider". Two
 * invitations were recorded SENT, reached the recipients' own mail server and
 * were never seen, and the dashboard had said "Invitation sent" and nothing
 * else. This is the provider's last event for the message, in our words:
 *   delivered  - the recipient's mail server accepted it. NOT "it is in the
 *                inbox": a filter can still junk or quarantine it afterwards,
 *                and no sender can see that.
 *   bounced    - the recipient's server refused it, or the address is on the
 *                provider's suppression list.
 *   delayed    - a temporary failure; the provider is still trying.
 *   complained - delivered, then marked as spam by the recipient.
 *   failed     - the provider could not send it at all.
 *   sent       - accepted by the provider, nothing further reported yet.
 */
export type EmailDeliveryStatus = 'delivered' | 'bounced' | 'delayed' | 'complained' | 'failed' | 'sent';

/** Statuses that will not change again, so they are never asked for twice. */
const FINAL_DELIVERY: ReadonlySet<string> = new Set(['delivered', 'bounced', 'complained', 'failed']);

/** A status that can still move is re-read at most this often per message. */
export const DELIVERY_RECHECK_MS = 30_000;

/** One delivery lookup may hold a request this long, then gives up. */
export const DELIVERY_LOOKUP_TIMEOUT_MS = 4_000;

/** Resend's `last_event` (retrieve-email) in our words; null for a value we do not know. */
export function deliveryStatusFromEvent(lastEvent: unknown): EmailDeliveryStatus | null {
  switch (lastEvent) {
    case 'delivered':
    case 'opened':
    case 'clicked':
      return 'delivered';
    case 'bounced':
    case 'suppressed':
      return 'bounced';
    case 'delivery_delayed':
      return 'delayed';
    case 'complained':
      return 'complained';
    case 'failed':
    case 'canceled':
      return 'failed';
    case 'sent':
    case 'queued':
    case 'scheduled':
      return 'sent';
    default:
      return null;
  }
}

/** Text that lands inside the invitation's HTML part. Names are typed by people. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** A subject is one line: a name must not be able to add a header line or a control character. */
function oneLine(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** The invitation as HTML. No remote image, no tracking pixel, one link (shown twice). */
export function inviteHtml(p: { who: string; tenantName: string; role: string; url: string }): string {
  const e = escapeHtml;
  return [
    '<!doctype html>',
    '<html lang="en"><body style="margin:0;padding:24px;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1a1d21;">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">',
    '<table role="presentation" width="480" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:8px;padding:28px;text-align:left;">',
    `<tr><td style="font-size:18px;font-weight:bold;padding-bottom:12px;">You're invited to ${e(p.tenantName)}</td></tr>`,
    `<tr><td style="font-size:15px;line-height:22px;padding-bottom:20px;">${e(p.who)} invited you to join ${e(p.tenantName)} on VenueOS as ${e(p.role)}.</td></tr>`,
    `<tr><td style="padding-bottom:20px;"><a href="${e(p.url)}" style="display:inline-block;background:#1f6feb;color:#ffffff;text-decoration:none;font-size:15px;font-weight:bold;padding:12px 20px;border-radius:6px;">Accept invitation</a></td></tr>`,
    `<tr><td style="font-size:13px;line-height:19px;color:#555b63;padding-bottom:8px;">Or paste this link into your browser:<br><a href="${e(p.url)}" style="color:#1f6feb;word-break:break-all;">${e(p.url)}</a></td></tr>`,
    '<tr><td style="font-size:13px;line-height:19px;color:#555b63;">This invitation expires in 7 days. If you were not expecting it, you can ignore this email.</td></tr>',
    '</table></td></tr></table></body></html>',
  ].join('');
}

/**
 * How long a one-time link has left, in words ("in 7 days", "in 12 hours"),
 * or null when `expiresAt` cannot be read. Relative on purpose: the reader's
 * time zone is unknown, and the email's own Date header anchors it.
 */
export function expiresInWords(expiresAt: string, nowMs: number = Date.now()): string | null {
  const at = Date.parse(expiresAt);
  if (!Number.isFinite(at)) return null;
  const ms = at - nowMs;
  if (ms <= 0) return null;
  const hour = 3_600_000;
  const days = Math.round(ms / (24 * hour));
  if (days >= 2) return `in ${days} days`;
  const hours = Math.max(1, Math.round(ms / hour));
  return hours === 1 ? 'in 1 hour' : `in ${hours} hours`;
}

/** The owner's "set up your organization" message as HTML. Same frame as the invitation. */
export function starterOwnerHtml(p: { orgName: string; url: string; expiry: string; firstName?: string }): string {
  const e = escapeHtml;
  return [
    '<!doctype html>',
    '<html lang="en"><body style="margin:0;padding:24px;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1a1d21;">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">',
    '<table role="presentation" width="480" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:8px;padding:28px;text-align:left;">',
    `<tr><td style="font-size:18px;font-weight:bold;padding-bottom:12px;">Your ${e(p.orgName)} account is ready</td></tr>`,
    ...(p.firstName ? [`<tr><td style="font-size:15px;line-height:22px;padding-bottom:12px;">Hello ${e(p.firstName)},</td></tr>`] : []),
    `<tr><td style="font-size:15px;line-height:22px;padding-bottom:20px;">Your VenueOS account for ${e(p.orgName)} is ready for you. Set it up to start managing your screens: you'll choose your own email and password, then set up two-step sign-in.</td></tr>`,
    `<tr><td style="padding-bottom:20px;"><a href="${e(p.url)}" style="display:inline-block;background:#1f6feb;color:#ffffff;text-decoration:none;font-size:15px;font-weight:bold;padding:12px 20px;border-radius:6px;">Set up your account</a></td></tr>`,
    `<tr><td style="font-size:13px;line-height:19px;color:#555b63;padding-bottom:8px;">Or paste this link into your browser:<br><a href="${e(p.url)}" style="color:#1f6feb;word-break:break-all;">${e(p.url)}</a></td></tr>`,
    `<tr><td style="font-size:13px;line-height:19px;color:#555b63;padding-bottom:16px;">${e(p.expiry)} If you were not expecting this email, you can ignore it.</td></tr>`,
    '<tr><td style="font-size:13px;line-height:19px;color:#555b63;">&mdash; The VenueOS team</td></tr>',
    '</table></td></tr></table></body></html>',
  ].join('');
}

/** The provider's id for an accepted message (Resend answers `{ "id": "..." }`); null when it gave none. */
async function providerIdOf(resp: { json?: () => Promise<unknown> }): Promise<string | null> {
  try {
    const data = typeof resp.json === 'function' ? await resp.json() : null;
    const id = (data as { id?: unknown } | null)?.id;
    return typeof id === 'string' && id.length > 0 && id.length <= 100 ? id : null;
  } catch {
    return null;
  }
}

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  private get appUrl(): string {
    return process.env.APP_PUBLIC_URL || 'http://localhost:3000';
  }

  constructor(private readonly prisma: PrismaService) {}

  async sendWelcome(params: { to: string; districtName: string; tenantSlug: string }): Promise<void> {
    const subject = `Welcome to VenueOS, ${params.districtName}`;
    const loginUrl = `${this.appUrl}/login`;
    const body = [
      `Your VenueOS workspace for ${params.districtName} is ready.`,
      ``,
      `Sign in to get started: ${loginUrl}`,
      ``,
      `— The VenueOS team`,
    ].join('\n');

    await this.#enqueue({ to: params.to, subject, body, kind: 'WELCOME' });
  }

  async sendPasswordReset(params: { to: string; resetToken: string }): Promise<void> {
    const subject = 'Reset your VenueOS password';
    // The durable `email_logs` row records the link with the token replaced
    // by `[redacted]`: a database read must never hold a usable reset link.
    const lines = (token: string) => [
      `We received a request to reset your password.`,
      ``,
      `Click the link below within one hour to choose a new password:`,
      `${this.appUrl}/reset-password/${token}`,
      ``,
      `If you didn't request this, you can safely ignore this email.`,
      ``,
      `— The VenueOS team`,
    ];

    await this.#enqueue({
      to: params.to,
      subject,
      body: lines(encodeURIComponent(params.resetToken)).join('\n'),
      kind: 'PASSWORD_RESET',
      logBody: lines(REDACTED_TOKEN).join('\n'),
    });
  }

  async sendUserInvite(params: {
    to: string;
    inviterEmail: string;
    /** The inviter's own name, when their account has one. */
    inviterName?: string | null;
    tenantName: string;
    role: string;
    inviteToken: string;
  }): Promise<void> {
    const tenantName = oneLine(params.tenantName);
    // The body names the inviter by NAME when the account has one; the address
    // is the fallback, because "someone invited you" is not a mail to trust.
    const who = oneLine(params.inviterName || '') || params.inviterEmail;
    // 2026-11-18: the subject no longer carries the inviter's ADDRESS. A mail
    // from outside whose subject starts with an address inside the recipient's
    // own organisation is the shape impersonation filters look for; the first
    // two invitations sent to a corporate domain were accepted by its mail
    // server and never reached an inbox.
    const subject = `You're invited to ${tenantName} on VenueOS`;
    const role = friendlyRoleLabel(params.role);
    const url = (token: string) => `${this.appUrl}/accept-invite/${token}`;
    // Like the reset link: the durable row records the link with the token
    // replaced by `[redacted]`; the real message is what is dispatched.
    const lines = (token: string) => [
      `${who} invited you to join ${tenantName} on VenueOS as ${role}.`,
      ``,
      `Accept your invitation and choose a password:`,
      url(token),
      ``,
      `This invitation expires in 7 days.`,
      ``,
      `— The VenueOS team`,
    ];

    await this.#enqueue({
      to: params.to,
      subject,
      body: lines(encodeURIComponent(params.inviteToken)).join('\n'),
      // A text part AND an HTML part, like ordinary transactional mail. Only
      // the text (with the token redacted) is kept in `email_logs`.
      html: inviteHtml({ who, tenantName, role, url: url(encodeURIComponent(params.inviteToken)) }),
      kind: 'INVITE',
      logBody: lines(REDACTED_TOKEN).join('\n'),
    });
  }

  /**
   * The one-time "set up your organization" link the platform owner sends from the console to a
   * new customer's first owner. Like the reset and invitation links, the durable `email_logs` row
   * records the link with its token replaced by `[redacted]`; the real link is what is dispatched.
   * `claimUrl` is `<web origin>/claim-account/<token>` (customer-console.service.ts `claimUrlFor`):
   * everything after the last `/` is the token.
   */
  async sendStarterOwnerLink(params: {
    to: string;
    orgName: string;
    claimUrl: string;
    /** ISO time the link stops working. */
    expiresAt: string;
    /** The owner's first name, when one was typed for them. */
    firstName?: string | null;
  }): Promise<EmailDispatchStatus> {
    const firstName = oneLine(params.firstName ?? '');
    const orgName = oneLine(params.orgName);
    // A person reads this, so the expiry is in words, never a machine timestamp.
    const left = expiresInWords(params.expiresAt);
    const expiry = left
      ? `The link works until your account is set up, and expires ${left}.`
      : 'The link works until your account is set up.';
    const lines = (url: string) => [
      firstName ? `Hello ${firstName},` : `Hello,`,
      ``,
      `Your VenueOS account for ${orgName} is ready for you.`,
      ``,
      `Open this link to set it up. You'll choose your own email and password, then set up two-step sign-in:`,
      url,
      ``,
      `${expiry} If you were not expecting this email, you can ignore it.`,
      ``,
      `— The VenueOS team`,
    ];
    return this.#enqueue({
      to: params.to,
      subject: `Set up your ${orgName} account`,
      body: lines(params.claimUrl).join('\n'),
      // A text part AND an HTML part, like the team invitation. Only the text,
      // with the token redacted, is kept in `email_logs`.
      html: starterOwnerHtml({ orgName, url: params.claimUrl, expiry, firstName }),
      kind: 'CUSTOMER_OWNER_INVITE',
      logBody: lines(redactLinkToken(params.claimUrl)).join('\n'),
    });
  }

  /**
   * What the provider last reported for the newest invitation mailed to `to`
   * at or after `since` (2026-11-18).
   *
   * ON DEMAND ONLY: nothing calls this on a timer. It is asked when an
   * administrator opens the list of pending invitations, and it asks the
   * provider at most once per DELIVERY_RECHECK_MS per message, never again
   * once the status is final, and never for longer than
   * DELIVERY_LOOKUP_TIMEOUT_MS. A lookup that fails or times out returns what
   * the row already holds; it is never an error for the caller.
   * `refresh: false` never asks the provider and returns what is stored.
   *
   *   not_sent - the provider refused the message, or mail is not configured
   *   unknown  - no row, or the row predates `provider_id` (nothing to ask)
   */
  async inviteDelivery(params: { to: string; since: Date; refresh?: boolean }): Promise<{
    status: EmailDeliveryStatus | 'not_sent' | 'unknown';
    sentAt: Date | null;
    checkedAt: Date | null;
  }> {
    const row = await this.prisma.client.emailLog.findFirst({
      where: {
        toEmail: params.to,
        kind: 'INVITE',
        // The log row is written a moment AFTER the invite row it belongs to.
        createdAt: { gte: new Date(params.since.getTime() - 5_000) },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, status: true, sentAt: true, providerId: true, deliveryStatus: true, deliveryCheckedAt: true },
    });
    if (!row) return { status: 'unknown', sentAt: null, checkedAt: null };
    if (row.status === 'FAILED' || row.status === 'QUEUED') {
      return { status: 'not_sent', sentAt: null, checkedAt: null };
    }
    let status = row.deliveryStatus as EmailDeliveryStatus | null;
    let checkedAt = row.deliveryCheckedAt;
    const isFinal = !!status && FINAL_DELIVERY.has(status);
    const isStale = !checkedAt || Date.now() - checkedAt.getTime() >= DELIVERY_RECHECK_MS;
    if (params.refresh !== false && row.providerId && !isFinal && isStale) {
      const fresh = await this.#readDelivery(row.providerId);
      if (fresh) {
        status = fresh;
        checkedAt = new Date();
        try {
          await this.prisma.client.emailLog.update({
            where: { id: row.id },
            data: { deliveryStatus: fresh, deliveryCheckedAt: checkedAt },
          });
        } catch (err: any) {
          this.logger.warn(`[email] delivery status not saved. logId=${row.id} err=${err?.message ?? err}`);
        }
      }
    }
    return { status: status ?? 'unknown', sentAt: row.sentAt, checkedAt };
  }

  /**
   * Ask the provider for one message's last event. Reads `last_event` and
   * nothing else: the answer also carries the message body, which holds a
   * live one-time link, so it is neither logged nor kept.
   */
  async #readDelivery(providerId: string): Promise<EmailDeliveryStatus | null> {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) return null;
    try {
      const resp = await fetch(`https://api.resend.com/emails/${encodeURIComponent(providerId)}`, {
        method: 'GET',
        headers: { 'Authorization': `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(DELIVERY_LOOKUP_TIMEOUT_MS),
      });
      if (!resp.ok) return null;
      const data = (await resp.json()) as { last_event?: unknown } | null;
      return deliveryStatusFromEvent(data?.last_event);
    } catch {
      return null;
    }
  }

  /**
   * An administrator reset this account's two-factor sign-in
   * (`POST /users/:id/mfa/reset`, 2026-09-21).
   *
   * This mail is a SECURITY CONTROL, not a courtesy: the reset endpoint is the
   * one place a privileged insider can strip someone else's second factor, so
   * the account owner has to hear about it from a channel the actor does not
   * control. That is why it names WHO did it and WHEN, and why it ends with a
   * "if you did not expect this" line — an unexpected notice is the signal.
   *
   * Plain text, like every other message here. It deliberately carries NO
   * link: a mail that says "your second factor was removed" and then offers a
   * button is the exact shape of the phishing message this event would be
   * imitated by. The user signs in the way they already know how.
   */
  async sendMfaReset(params: {
    to: string;
    actorName: string;
    hadTotp: boolean;
    passkeysRemoved: number;
  }): Promise<void> {
    const subject = 'Your VenueOS two-factor sign-in was reset';
    const when = new Date().toISOString().slice(0, 10);
    const removed: string[] = [];
    if (params.hadTotp) removed.push('your authenticator app');
    if (params.passkeysRemoved === 1) removed.push('your passkey');
    else if (params.passkeysRemoved > 1) removed.push(`your ${params.passkeysRemoved} passkeys`);

    const body = [
      `Your two-factor sign-in was reset by ${params.actorName} on ${when}.`,
      ``,
      removed.length
        ? `This removed ${removed.join(' and ')} from your account.`
        : `Your account had no two-factor method set up.`,
      ``,
      `Sign in with your password and set it up again. Your password has not changed.`,
      ``,
      `If you did not expect this, contact your administrator.`,
      ``,
      `— The VenueOS team`,
    ].join('\n');

    await this.#enqueue({ to: params.to, subject, body, kind: 'MFA_RESET' });
  }

  /**
   * The emailed sign-in code — the second step when the account's passkey (or
   * authenticator app) is on another device (2026-10-05, `mfa-email-code.ts`).
   *
   * The code is in the SUBJECT on purpose: a phone shows it in the
   * notification, and Safari's one-time-code AutoFill reads it from Mail, so
   * on an iPhone the code usually arrives in the field with one tap.
   *
   * The durable `email_logs` row gets a REDACTED copy (the code replaced by
   * ••••••): a database read must never hold a live sign-in code. The real
   * message is what is dispatched. Returns the dispatch outcome so the caller
   * can say "we couldn't send it" instead of "check your inbox" when the
   * provider refused.
   */
  async sendSignInCode(params: { to: string; code: string }): Promise<EmailDispatchStatus> {
    const subject = `${params.code} is your VenueOS sign-in code`;
    const lines = (code: string) => [
      `Your VenueOS sign-in code is:`,
      ``,
      `    ${code}`,
      ``,
      `Enter it on the sign-in page within 10 minutes. It works once.`,
      ``,
      `You're getting this because someone entered your password and asked for a code. ` +
        `If that wasn't you, don't share this code with anyone. Change your password right away ` +
        `(on the VenueOS sign-in page, choose "Forgot password?") and tell your administrator.`,
      ``,
      `— The VenueOS team`,
    ];
    const redacted = '••••••';
    return this.#enqueue({
      to: params.to,
      subject,
      body: lines(params.code).join('\n'),
      kind: 'MFA_EMAIL_CODE',
      logSubject: `${redacted} is your VenueOS sign-in code`,
      logBody: lines(redacted).join('\n'),
    });
  }

  /**
   * The code that proves a person owns the address they typed during
   * first-login setup (2026-10-06). Like the sign-in code, the durable
   * `email_logs` row holds a REDACTED copy; the real message is what is sent.
   */
  async sendSetupEmailCode(params: { to: string; code: string }): Promise<EmailDispatchStatus> {
    const subject = `${params.code} is your VenueOS verification code`;
    const lines = (code: string) => [
      `Your VenueOS verification code is:`,
      ``,
      `    ${code}`,
      ``,
      `Enter it on the account setup page within 10 minutes to confirm this email address. It works once.`,
      ``,
      `You're getting this because this address was entered while setting up a VenueOS account. ` +
        `If that wasn't you, ignore this message — nothing changes unless the code is entered.`,
      ``,
      `— The VenueOS team`,
    ];
    const redacted = '••••••';
    return this.#enqueue({
      to: params.to,
      subject,
      body: lines(params.code).join('\n'),
      kind: 'SETUP_EMAIL_CODE',
      logSubject: `${redacted} is your VenueOS verification code`,
      logBody: lines(redacted).join('\n'),
    });
  }

  /**
   * The code that proves the NEW address when an administrator changes
   * someone's sign-in email (2026-10-10). Read out to the administrator by the
   * person who owns the inbox, so the copy says exactly that. Redacted in the
   * durable `email_logs` row, like every code.
   */
  async sendEmailChangeCode(params: { to: string; code: string; actorName: string }): Promise<EmailDispatchStatus> {
    const subject = `${params.code} is your VenueOS email confirmation code`;
    const lines = (code: string) => [
      `Your VenueOS email confirmation code is:`,
      ``,
      `    ${code}`,
      ``,
      `${params.actorName} is changing the sign-in email of a VenueOS account to this address. ` +
        `Give them this code to confirm it is yours. It works once and expires in 10 minutes.`,
      ``,
      `If you don't know about this, don't share the code — nothing changes unless it is entered.`,
      ``,
      `— The VenueOS team`,
    ];
    const redacted = '••••••';
    return this.#enqueue({
      to: params.to,
      subject,
      body: lines(params.code).join('\n'),
      kind: 'EMAIL_CHANGE_CODE',
      logSubject: `${redacted} is your VenueOS email confirmation code`,
      logBody: lines(redacted).join('\n'),
    });
  }

  /**
   * The security notice to the OLD address after an administrator changed an
   * account's sign-in email (2026-10-10). No link (the `sendMfaReset` rule — a
   * security notice with a button is the shape of the phishing mail that would
   * imitate it), and the new address is not named: the person it matters to
   * is the one who can no longer read mail sent to it.
   */
  async sendEmailChangedNotice(params: { to: string; actorName: string }): Promise<EmailDispatchStatus> {
    const when = new Date().toISOString().slice(0, 10);
    const subject = 'The sign-in email of your VenueOS account was changed';
    const body = [
      `${params.actorName} changed the sign-in email of your VenueOS account (${params.to}) on ${when}.`,
      ``,
      `From now on, sign-in codes and password resets go to the new address, and this address can no longer sign in.`,
      ``,
      `If you did not expect this, contact your administrator.`,
      ``,
      `— The VenueOS team`,
    ].join('\n');
    return this.#enqueue({ to: params.to, subject, body, kind: 'EMAIL_CHANGED' });
  }

  /**
   * "New sign-in to your VenueOS account on <device>" — sent after a sign-in
   * whose second step was an EMAILED code (2026-10-05). The owner's safeguard
   * for making that code available to every role: the account holder hears
   * about every such sign-in.
   *
   * No link, like `sendMfaReset`: a security notice that offers a button is
   * the shape of the phishing mail that would imitate it.
   */
  async sendNewSignInNotice(params: {
    to: string;
    device: string;
    at?: Date;
  }): Promise<EmailDispatchStatus> {
    const when = (params.at ?? new Date()).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
    const subject = `New sign-in to your VenueOS account on ${params.device}`;
    const body = [
      `Your VenueOS account (${params.to}) was just signed in on ${params.device}, ` +
        `using your password and a code we emailed to you.`,
      ``,
      `When: ${when}`,
      ``,
      `If this was you, there's nothing to do.`,
      ``,
      `If it wasn't you, change your password right away: on the VenueOS sign-in page, choose ` +
        `"Forgot password?". Then tell your administrator.`,
      ``,
      `— The VenueOS team`,
    ].join('\n');
    return this.#enqueue({ to: params.to, subject, body, kind: 'NEW_SIGN_IN' });
  }

  /**
   * `logSubject` / `logBody` (2026-10-05): what the durable `email_logs` row
   * records when it must differ from what is SENT — today only the sign-in
   * code, whose row carries a redacted copy. Absent = the row records the
   * message itself, exactly as before.
   *
   * Returns how the dispatch ended. Every existing caller ignores it (they
   * `await` a void), so the return is additive.
   */
  async #enqueue(params: {
    to: string;
    subject: string;
    body: string;
    /** Optional HTML part, sent beside the text. Never stored. */
    html?: string;
    kind: string;
    logSubject?: string;
    logBody?: string;
  }): Promise<EmailDispatchStatus> {
    // MED-7 audit fix: previously a failed EmailLog.create would either
    // 500 the calling request silently or be lost in the noise. Wrap each
    // step with explicit logging at appropriate severity so production
    // observability (Sentry / log shipper) sees the full picture:
    //   - persist failure → ERROR (we lost the durable record entirely)
    //   - dispatch failure → WARN with structured fields (will show in
    //     the email_logs FAILED row anyway, but log gives an alertable
    //     signal)
    let row;
    try {
      row = await this.prisma.client.emailLog.create({
        data: {
          toEmail: params.to,
          subject: params.logSubject ?? params.subject,
          // A sender's own stored copy wins; any other body is stored with one-time links redacted.
          body: params.logBody ?? redactOneTimeLinks(params.body),
          kind: params.kind,
          status: 'QUEUED',
        },
      });
    } catch (err: any) {
      this.logger.error(
        `EmailLog persist FAILED — durable record lost. kind=${params.kind} to=${params.to} err=${err?.message ?? err}`,
      );
      // Re-throw so the calling flow (onboarding signup / invite) can
      // surface the failure to the operator instead of silently
      // pretending the email was queued.
      throw err;
    }

    try {
      // #dispatch returns 'SENT' for a genuinely-deliverable send, or
      // 'SENT_UNVERIFIED' when we handed the message to Resend but we're on
      // the shared onboarding@resend.dev sender (only the Resend account
      // owner will actually receive it — see #dispatch). Recording the
      // distinction on the durable row keeps us from over-claiming a
      // confident "SENT" for arbitrary recipients.
      const sent = await this.#dispatch(params);
      // Nothing left the machine (no provider, not production): the row stays
      // QUEUED with no sent time. The caller still carries on as before.
      if (!sent) return 'SENT';
      await this.prisma.client.emailLog.update({
        where: { id: row.id },
        data: {
          status: sent.status,
          sentAt: new Date(),
          // The provider's id for the message, so its delivery can be read back.
          ...(sent.providerId ? { providerId: sent.providerId } : {}),
        },
      });
      return sent.status;
    } catch (err: any) {
      this.logger.warn(
        `Email dispatch FAILED — log row persisted, marking FAILED. ` +
        `kind=${params.kind} to=${params.to} logId=${row.id} err=${err?.message ?? err}`,
      );
      try {
        await this.prisma.client.emailLog.update({
          where: { id: row.id },
          data: { status: 'FAILED', error: String(err?.message ?? err) },
        });
      } catch (updateErr: any) {
        // Two-strike scenario: dispatch failed AND we couldn't update
        // the row to record the failure. Loud error so this gets noticed.
        this.logger.error(
          `EmailLog FAILED-status update ALSO failed. logId=${row.id} originalErr=${err?.message} updateErr=${updateErr?.message}`,
        );
      }
      return 'FAILED';
    }
  }

  /**
   * Review-workflow notifications. Sent alongside the in-app
   * Notification row from AssetsController when CONTRIBUTOR uploads go
   * to PENDING_APPROVAL status. Each admin gets one email.
   */
  async sendAssetPendingReview(params: {
    to: string;
    uploaderEmail: string;
    assetName: string;
    reviewLink: string;
  }): Promise<void> {
    const subject = `Review needed: "${params.assetName}"`;
    const body = [
      `${params.uploaderEmail} uploaded a new asset and it's waiting for your review before it can be scheduled.`,
      ``,
      `Asset: ${params.assetName}`,
      ``,
      `Open the review queue to approve or reject:`,
      params.reviewLink,
      ``,
      `— VenueOS`,
    ].join('\n');
    await this.#enqueue({ to: params.to, subject, body, kind: 'ASSET_PENDING_REVIEW' });
  }

  async sendAssetDecision(params: {
    to: string;
    decision: 'APPROVED' | 'REJECTED';
    assetName: string;
    reviewerEmail: string;
    reason?: string;
    assetsLink: string;
  }): Promise<void> {
    const subject = params.decision === 'APPROVED'
      ? `Approved: "${params.assetName}"`
      : `Rejected: "${params.assetName}"`;
    const body = params.decision === 'APPROVED'
      ? [
          `"${params.assetName}" was approved by ${params.reviewerEmail} and is now published.`,
          ``,
          `You can add it to playlists and schedule it on screens.`,
          ``,
          `Manage your assets:`,
          params.assetsLink,
          ``,
          `— VenueOS`,
        ].join('\n')
      : [
          `"${params.assetName}" was rejected by ${params.reviewerEmail}.`,
          params.reason ? `\nReason: ${params.reason}\n` : ``,
          `You can edit and re-upload, or open the assets page for details:`,
          params.assetsLink,
          ``,
          `— VenueOS`,
        ].join('\n');
    const kind = params.decision === 'APPROVED' ? 'ASSET_APPROVED' : 'ASSET_REJECTED';
    await this.#enqueue({ to: params.to, subject, body, kind });
  }

  // ─── Bug Reporter notifications ─────────────────────────────────
  //
  // 2026-05-27 — Operator: "you should send me an email with the bug
  // number and then send an email once we fix it". Three notification
  // points cover the lifecycle:
  //
  //   sendBugFiled       — "we got your report, here's the number"
  //   sendBugFixShipped  — "it's fixed", once the fix is LIVE
  //                        (scripts/auto-close-bug.ts checks that first)
  // (Proposing and approving a fix are internal steps; the customer is never mailed them.)
  //
  // All three are best-effort: the caller MUST swallow errors so an
  // email outage never blocks the bug pipeline. Calls into the same
  // #enqueue that writes to email_logs + dispatches via Resend when
  // configured, otherwise logs.
  //
  // Customer copy is plain: no internal links, no diffs/PRs/CI, no AI
  // wording. The ref is the first 8 chars of the bug UUID.

  async sendBugFiled(params: {
    to: string;
    bugId: string;
    description: string | null;
    pathname: string | null;
    tenantSlug: string | null;
  }): Promise<void> {
    const shortId = params.bugId.slice(0, 8);
    const subject = `Your VenueOS report (ref #${shortId}) — we received it`;
    const body = [
      `Thanks — we received your report (ref #${shortId}) and our team is on it.`,
      ``,
      params.description ? `What you wrote:` : '',
      params.description ? `> ${params.description}` : '',
      ``,
      `We'll email you again when it's fixed. No action is needed from you.`,
      ``,
      `Questions? Reply to this email or write to support@venue-os.app.`,
      ``,
      `— The VenueOS team`,
    ]
      .filter((l) => l !== '')
      .join('\n');
    await this.#enqueue({ to: params.to, subject, body, kind: 'BUG_FILED' });
  }

  async sendBugFiledOwnerAlert(params: {
    to: string;
    bugId: string;
    reporterEmail: string;
    reporterRole: string | null;
    description: string | null;
    pathname: string | null;
    tenantSlug: string | null;
    tenantVertical: string | null;
  }): Promise<void> {
    const shortId = params.bugId.slice(0, 8);
    const descPreview = params.description
      ? params.description.length > 80
        ? params.description.slice(0, 77) + '…'
        : params.description
      : '(no description)';
    const subject = `[New bug #${shortId}] ${params.tenantSlug ?? 'unknown'} — "${descPreview}"`;
    const reviewUrl = `${this.appUrl}/super/bugs/${params.bugId}`;
    const body = [
      `New bug just filed.`,
      ``,
      `Bug ID:   ${params.bugId}`,
      `Reporter: ${params.reporterEmail} (${params.reporterRole ?? '?'})`,
      params.tenantSlug
        ? `Tenant:   ${params.tenantSlug}${params.tenantVertical ? ` [${params.tenantVertical}]` : ''}`
        : '',
      params.pathname ? `Page:     ${params.pathname}` : '',
      ``,
      params.description ? `What they wrote:` : '',
      params.description ? `> ${params.description}` : '',
      ``,
      `Review the full capture bundle (screenshot, breadcrumbs, console`,
      `errors, audit log, infra state) and approve or reject the fix:`,
      reviewUrl,
      ``,
      `— VenueOS Bug Reporter`,
    ]
      .filter((l) => l !== '')
      .join('\n');
    await this.#enqueue({ to: params.to, subject, body, kind: 'BUG_FILED_OWNER' });
  }

  /**
   * SUPPORT ACCESS (2026-10-11) — VenueOS asked a customer for time-boxed
   * access. One mail per deciding admin of the organisation.
   */
  async sendSupportAccessRequested(params: {
    to: string;
    orgName: string;
    tenantSlug: string;
    requestedBy: string;
    reason: string;
    durationLabel: string;
    scoped: boolean;
  }): Promise<EmailDispatchStatus> {
    const subject = `VenueOS is asking for support access to ${params.orgName}`;
    const url = `${this.appUrl}/${encodeURIComponent(params.tenantSlug)}/settings/support-access`;
    const body = [
      `${params.requestedBy} at VenueOS is asking for access to ${params.orgName} for ${params.durationLabel}` +
        (params.scoped ? ` (specific locations only).` : `.`),
      ``,
      `Reason: ${params.reason}`,
      ``,
      `Nothing happens until you decide. VenueOS cannot open your organization's screens, content,`,
      `people, alerts, settings or logs without your approval. You can approve for a shorter time,`,
      `deny, and end the access at any moment.`,
      ``,
      `Approve or deny here: ${url}`,
      ``,
      `— The VenueOS team`,
    ].join('\n');
    return this.#enqueue({ to: params.to, subject, body, kind: 'SUPPORT_ACCESS_REQUESTED' });
  }

  /**
   * SUPPORT ACCESS (2026-10-11) — the break-glass path was used. Sent to
   * every deciding admin the moment it opens; the banner shows it too.
   */
  async sendSupportAccessBreakGlass(params: {
    to: string;
    orgName: string;
    tenantSlug: string;
    openedBy: string;
    reason: string;
    expiresAt: Date | string | null;
  }): Promise<EmailDispatchStatus> {
    const until = params.expiresAt
      ? new Date(params.expiresAt).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
      : 'one hour from now';
    const subject = `VenueOS opened emergency support access to ${params.orgName}`;
    const url = `${this.appUrl}/${encodeURIComponent(params.tenantSlug)}/settings/support-access`;
    const body = [
      `${params.openedBy} at VenueOS opened EMERGENCY support access to ${params.orgName}.`,
      ``,
      `Reason: ${params.reason}`,
      `Ends automatically: ${until} (at most one hour).`,
      ``,
      `This path exists for a genuine incident when nobody at your organization can answer.`,
      `Everything VenueOS does during it is written to your audit log under this access.`,
      `You can end it right now: ${url}`,
      ``,
      `— The VenueOS team`,
    ].join('\n');
    return this.#enqueue({ to: params.to, subject, body, kind: 'SUPPORT_ACCESS_BREAK_GLASS' });
  }

  async sendBugFixShipped(params: {
    to: string;
    bugId: string;
    description: string | null;
    prUrl?: string | null;
  }): Promise<void> {
    const shortId = params.bugId.slice(0, 8);
    const subject = `Your VenueOS report (ref #${shortId}) — it's fixed`;
    const body = [
      `Good news — the problem you reported (ref #${shortId}) is fixed.`,
      ``,
      params.description ? `What you reported:` : '',
      params.description ? `> ${params.description}` : '',
      ``,
      `Refresh the page and try again. If anything still looks wrong, reply to`,
      `this email or write to support@venue-os.app and we'll look right away.`,
      ``,
      `— The VenueOS team`,
    ]
      .filter((l) => l !== '')
      .join('\n');
    await this.#enqueue({ to: params.to, subject, body, kind: 'BUG_FIX_SHIPPED' });
  }

  /**
   * 2026-10-11 — a billing notice (trial reminders). The caller writes the
   * subject/body in the customer's language (billing/trial-emails.ts); this
   * keeps the durable email_logs row + Resend dispatch in one place. Returns
   * how the dispatch ended; throws only when the log row itself fails.
   */
  async sendBillingNotice(params: { to: string; subject: string; body: string; kind: string }): Promise<EmailDispatchStatus> {
    return this.#enqueue(params);
  }

  /**
   * 2026-10-23 — a customer alert email (screen offline / not showing content
   * / back, emergency record copy). The caller writes subject + body in the
   * recipient's language (notifications/customer-alerts/customer-alert-copy.ts);
   * this keeps the durable email_logs row + Resend dispatch in one place —
   * dev logs, production sends. Returns how the dispatch ended.
   */
  async sendCustomerAlert(params: { to: string; subject: string; body: string; kind: string }): Promise<EmailDispatchStatus> {
    return this.#enqueue(params);
  }

  /**
   * Dispatch an email via Resend. Swap-in target for the old stub.
   *
   * Config (all optional — unset = dev-mode logging only):
   *   RESEND_API_KEY    your re_... API key from https://resend.com
   *   EMAIL_FROM        "VenueOS <noreply@yourdomain.com>", defaults
   *                     to "VenueOS <onboarding@resend.dev>" which
   *                     works without domain verification but carries
   *                     the Resend branding and goes to spam on many
   *                     providers. Verify a custom sender domain in the
   *                     Resend dashboard for production.
   *   EMAIL_REPLY_TO    optional Reply-To, e.g. district IT help alias
   *
   * When RESEND_API_KEY is unset we log instead of calling the API —
   * preserves the zero-config dev experience while prod just works the
   * moment the env var lands on Railway.
   */
  /** True when RESEND_API_KEY is set (i.e. the dispatcher will actually
   *  POST to Resend, not just log). Used by callers that need to surface
   *  "email isn't configured" to the operator instead of silently
   *  pretending the message was queued — biggest example is the
   *  /password-reset/request flow which previously showed "check your
   *  inbox" even when no email was ever sent. */
  isConfigured(): boolean {
    return !!process.env.RESEND_API_KEY;
  }

  /**
   * True only when EMAIL_FROM is a real, domain-verified sender — i.e. Resend
   * will actually deliver to ARBITRARY recipients, not just the Resend account
   * owner.
   *
   * Even with RESEND_API_KEY set and a 200 back from the Resend API, mail sent
   * from the shared `onboarding@resend.dev` sender (our default when
   * EMAIL_FROM is unset) is delivered ONLY to the address that owns the Resend
   * account; every other recipient (other admins, operators, parents) is
   * silently dropped / spam-filtered. Callers and the integrations-health
   * probe use this to avoid claiming a confident "sent / check your inbox"
   * when we're on the default sender.
   *
   * This checks the sender IDENTITY only (independent of RESEND_API_KEY) so
   * "can this FROM reach anyone?" stays orthogonal to isConfigured() ("is a
   * key present?"). The health probe combines both.
   *   - unset            → false (falls back to the shared sender)
   *   - shared sender     → false (bare or "Name <onboarding@resend.dev>")
   *   - custom domain     → true
   */
  isDeliverableToArbitraryRecipients(): boolean {
    return senderIsDeliverable();
  }

  async #dispatch(
    params: { to: string; subject: string; body: string; html?: string; kind: string },
  ): Promise<{ status: 'SENT' | 'SENT_UNVERIFIED'; providerId: string | null } | null> {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) {
      // Production fail-closed (2026-05-23 launch audit P0): in prod a
      // missing RESEND_API_KEY means the user's password-reset / invite /
      // welcome email NEVER lands. Previously this path silently logged
      // and returned, and every UI surface above it told the user "check
      // your inbox." That's worse than a real error — the user thinks
      // their request worked and waits for an email that never comes.
      // We throw so the caller (#enqueue + onboarding.service) marks the
      // email_log row FAILED and surfaces a real error to the UI.
      //
      // Dev keeps the zero-config behavior: log + return null (nothing sent,
      // no error) so local development doesn't require a Resend key.
      const isProd = process.env.NODE_ENV === 'production';
      if (isProd) {
        const msg =
          'Outbound email is not configured (RESEND_API_KEY not set). ' +
          'Set the env var on Railway and redeploy to enable password resets / invites / welcome mail.';
        this.logger.error(`[email] ${msg}`);
        throw new Error(msg);
      }
      // Dev / unconfigured mode — the email_logs row is still the
      // durable record (#enqueue already wrote it), so recovery is just
      // "set the env var + replay QUEUED rows" if we ever need to.
      this.logger.log(`[email stub:${params.kind}] to=${params.to} subject="${params.subject}" — set RESEND_API_KEY to actually send`);
      return null;
    }

    const from = resolveEmailFrom();
    const replyTo = process.env.EMAIL_REPLY_TO || undefined;
    // Body is plain text today — Resend accepts `text` without `html`
    // and the few inline links still render as clickable in every major
    // client. When we ship templated transactional email we'll add
    // an HTML variant alongside.
    const payload: Record<string, any> = {
      from,
      to: [params.to],
      subject: params.subject,
      text: params.body,
    };
    if (params.html) payload.html = params.html;
    if (replyTo) payload.reply_to = replyTo;

    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (!resp.ok) {
      // Resend returns { name, message, statusCode } on failure. Surface
      // both so the #enqueue failure-branch has useful context for
      // ops / the FAILED email_logs row.
      const text = await resp.text().catch(() => '');
      throw new Error(`Resend ${resp.status}: ${text.slice(0, 500)}`);
    }

    // Resend accepted the message — but if we're on the shared
    // onboarding@resend.dev sender it will ONLY be delivered to the Resend
    // account owner; every other recipient is silently dropped. Don't let a
    // 200 masquerade as a confident "sent to anyone": warn loudly and report
    // SENT_UNVERIFIED so the durable row + logs tell the truth.
    const providerId = await providerIdOf(resp as { json?: () => Promise<unknown> });
    const status = resendAcceptedStatus();
    if (status === 'SENT_UNVERIFIED') {
      this.logger.warn(sharedSenderWarning({ kind: params.kind, to: params.to, from }));
    }
    return { status, providerId };
  }
}
