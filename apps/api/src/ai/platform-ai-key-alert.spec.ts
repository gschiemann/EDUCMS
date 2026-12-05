/**
 * PlatformAiKeyAlert (2026-12-05) — our own AI key failing emails the owner once per vendor per
 * hour through PlatformAlertMailer; the kill switch stops it; nothing throws.
 */
import { PlatformAiKeyAlert, PLATFORM_AI_KEY_ALERT_WINDOW_MS, platformAiKeyAlertDisabled } from './platform-ai-key-alert.service';

function mailer() {
  return { sendAlert: jest.fn(async () => undefined) };
}

describe('PlatformAiKeyAlert', () => {
  const saved = process.env.AI_PLATFORM_KEY_ALERT_DISABLED;
  afterEach(() => {
    if (saved === undefined) delete process.env.AI_PLATFORM_KEY_ALERT_DISABLED;
    else process.env.AI_PLATFORM_KEY_ALERT_DISABLED = saved;
  });

  it('emails the owner once per vendor per hour', () => {
    delete process.env.AI_PLATFORM_KEY_ALERT_DISABLED;
    const m = mailer();
    const alert = new PlatformAiKeyAlert(m as any);
    const t0 = Date.UTC(2026, 11, 5, 12);
    expect(alert.report('openai', 'out-of-credit', 'AI generation', t0)).toBe(true);
    expect(alert.report('openai', 'rejected', 'image alt text', t0 + 60_000)).toBe(false);
    expect(alert.report('anthropic', 'rejected', 'AI generation', t0 + 60_000)).toBe(true);
    expect(alert.report('openai', 'out-of-credit', 'AI generation', t0 + PLATFORM_AI_KEY_ALERT_WINDOW_MS)).toBe(true);
    expect(m.sendAlert).toHaveBeenCalledTimes(3);
    const [subject, body, kind] = (m.sendAlert.mock.calls[0] as unknown) as [string, string, string];
    expect(kind).toBe('ai-platform-key');
    expect(subject).toContain('openai');
    expect(subject).toContain('out of credit');
    expect(body).toContain('AI is temporarily unavailable');
    expect(body).toContain('AI_PLATFORM_KEY_ALERT_DISABLED');
  });

  it.each(['1', 'true', 'yes', 'TRUE'])('AI_PLATFORM_KEY_ALERT_DISABLED=%s sends nothing', (v) => {
    process.env.AI_PLATFORM_KEY_ALERT_DISABLED = v;
    const m = mailer();
    expect(new PlatformAiKeyAlert(m as any).report('openai', 'rejected', 'AI generation')).toBe(false);
    expect(m.sendAlert).not.toHaveBeenCalled();
  });

  it('any other value leaves it on', () => {
    expect(platformAiKeyAlertDisabled({ AI_PLATFORM_KEY_ALERT_DISABLED: '0' } as any)).toBe(false);
    expect(platformAiKeyAlertDisabled({} as any)).toBe(false);
  });

  it('no mailer, or a mailer that fails, never throws', async () => {
    delete process.env.AI_PLATFORM_KEY_ALERT_DISABLED;
    expect(new PlatformAiKeyAlert(undefined).report('openai', 'rejected', 'x')).toBe(false);
    const failing = { sendAlert: jest.fn(async () => { throw new Error('resend down'); }) };
    expect(() => new PlatformAiKeyAlert(failing as any).report('openai', 'rejected', 'x')).not.toThrow();
    await new Promise((r) => setImmediate(r));
  });
});
