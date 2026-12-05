/**
 * PlatformAiKeyAlert — tells the owner when OUR AI key stops working (2026-12-05).
 *
 * When a vendor rejects our key or says it is out of credit (and failover found no other keyed
 * vendor), every organisation on our key — every trial and every AI-plan customer — sees "AI is
 * temporarily unavailable". Until now the only signal was one `PLATFORM AI KEY PROBLEM` log line.
 * This sends one platform alert email through PlatformAlertMailer (PLATFORM_ALERT_EMAILS, else the
 * SUPER_ADMINs) — owner-only, never a customer.
 *
 * Throttle: at most one email per vendor per hour, in memory (the API runs one replica; a restart
 * can send one more, which is the right direction for an outage alert). Fire-and-forget: the
 * request that hit the problem never waits on the mail, and nothing here throws.
 *
 * Kill switch: AI_PLATFORM_KEY_ALERT_DISABLED=1|true|yes — no email; the log line stays.
 */
import { Injectable, Logger, Optional } from '@nestjs/common';
import { PlatformAlertMailer } from '../email/platform-alert-mailer.service';

export const PLATFORM_AI_KEY_ALERT_WINDOW_MS = 60 * 60 * 1000;

export type PlatformAiKeyProblem = 'out-of-credit' | 'rejected';

export function platformAiKeyAlertDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return /^(1|true|yes)$/i.test((env.AI_PLATFORM_KEY_ALERT_DISABLED || '').trim());
}

@Injectable()
export class PlatformAiKeyAlert {
  private readonly logger = new Logger(PlatformAiKeyAlert.name);
  private readonly lastSentAt = new Map<string, number>();

  constructor(@Optional() private readonly mailer?: PlatformAlertMailer) {}

  /**
   * Record that our `provider` key failed. Returns true when an email was queued (for tests);
   * false when switched off, throttled, or there is no mailer.
   */
  report(provider: string, problem: PlatformAiKeyProblem, surface: string, now = Date.now()): boolean {
    if (!this.mailer || platformAiKeyAlertDisabled()) return false;
    const last = this.lastSentAt.get(provider);
    if (last !== undefined && now - last < PLATFORM_AI_KEY_ALERT_WINDOW_MS) return false;
    this.lastSentAt.set(provider, now);
    const what = problem === 'out-of-credit' ? 'is out of credit' : 'was rejected';
    const subject = `[VenueOS] Our ${provider} AI key ${what} - AI is down on our key`;
    const body = [
      `Our ${provider} AI key ${what} (seen on: ${surface}) at ${new Date(now).toISOString()}.`,
      '',
      'Every organisation using AI on our key (trials and the AI plan) is being told "AI is temporarily unavailable". Organisations with their own key are not affected.',
      '',
      `What to do: top up or replace the ${provider} key (Railway variables), then check /super/ai for which vendor keys are set.`,
      `This alert repeats at most once an hour per vendor while the problem lasts. Switch it off with AI_PLATFORM_KEY_ALERT_DISABLED=1.`,
    ].join('\n');
    void this.mailer.sendAlert(subject, body, 'ai-platform-key').catch((err: unknown) => {
      this.logger.warn(`[ai-platform-key] alert send failed: ${(err as Error)?.message ?? err}`);
    });
    return true;
  }
}
