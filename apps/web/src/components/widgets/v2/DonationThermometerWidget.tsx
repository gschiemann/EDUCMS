"use client";
/**
 * Donation thermometer — a display widget: the operator types the goal, the
 * amount raised so far, the currency and the label in Properties, and the
 * screen shows the progress. Nothing is tapped and nothing is collected.
 *
 * The QR code is real (the `qrcode` lib, generated on the device, like
 * QrCodeWidget.tsx) and drawn only when a link is set. The old tile painted a
 * decorative checkerboard no phone could read.
 *
 * Ships to screens: no `inset` shorthand, no flex `gap`, no container units.
 */
import React, { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { resolveStyle, frameStyle } from './_shared/styleSystem';
import type { BaseCfg, WidgetProps } from './_shared/types';

function px(z: number, f: number): number { return Math.max(8, Math.round(z * f)); }

export interface DonationThermometerCfg extends BaseCfg {
  label?: string;
  title?: string;
  goal?: number;
  raised?: number;
  /** ISO 4217 code, e.g. USD, EUR, MXN, CNY. Default USD. */
  currency?: string;
  donors?: number;
  daysLeft?: number;
  qrLabel?: string;
  qrUrl?: string;
  source?: string;
}

export const DONATION_CURRENCIES = ['USD', 'CAD', 'MXN', 'EUR', 'GBP', 'AUD', 'CNY', 'HKD', 'TWD', 'JPY'] as const;

function num(v: unknown, fallback: number): number {
  const n = typeof v === 'string' ? Number(v.replace(/[^0-9.-]/g, '')) : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** Goal, amount raised and the filled share (0–1), safe for any saved value. */
export function thermometerNumbers(cfg: DonationThermometerCfg): { goal: number; raised: number; pct: number } {
  const goal = Math.max(0, num(cfg.goal, 50000));
  const raised = Math.max(0, num(cfg.raised, 32800));
  const pct = goal > 0 ? Math.min(1, raised / goal) : (raised > 0 ? 1 : 0);
  return { goal, raised, pct };
}

/** A whole-unit money amount in the screen's language; an unknown currency
 *  code falls back to the plain number followed by the code. */
export function formatMoney(amount: number, currency: string | undefined, locale: string): string {
  const code = (currency || 'USD').trim().toUpperCase();
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: code, maximumFractionDigits: 0, minimumFractionDigits: 0 }).format(amount);
  } catch {
    let n: string;
    try { n = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(amount); } catch { n = String(Math.round(amount)); }
    return code ? `${n} ${code}` : n;
  }
}

function useQrDataUrl(text: string): string {
  // The URL is kept with the text it was made from, so a changed or cleared
  // link never shows the previous code (and no state is set synchronously).
  const [made, setMade] = useState<{ text: string; url: string }>({ text: '', url: '' });
  useEffect(() => {
    if (!text) return;
    let alive = true;
    import('qrcode')
      .then((m) => (m.default || m).toDataURL(text, { errorCorrectionLevel: 'M', margin: 2, width: 512, color: { dark: '#000000', light: '#ffffff' } }))
      .then((u: string) => { if (alive) setMade({ text, url: u }); })
      .catch(() => { if (alive) setMade({ text, url: '' }); });
    return () => { alive = false; };
  }, [text]);
  return text && made.text === text ? made.url : '';
}

export function DonationThermometerWidget({ config, height = 480 }: WidgetProps<DonationThermometerCfg>) {
  const t = useTranslations('touchEngage');
  const locale = useLocale();
  const c = config ?? {};
  const r = resolveStyle({ bgColor: '#fdfaf3', textColor: '#dc2626', accentColor: '#dc2626', ...c.style });
  const { goal, raised, pct } = thermometerNumbers(c);
  const money = (n: number) => formatMoney(n, c.currency, locale);
  const qrUrl = (c.qrUrl || '').trim();
  const qr = useQrDataUrl(qrUrl);
  const qrLabel = (c.qrLabel || '').trim();
  const donors = c.donors == null || String(c.donors) === '' ? null : num(c.donors, 0);
  const daysLeft = c.daysLeft == null || String(c.daysLeft) === '' ? null : num(c.daysLeft, 0);
  const meta = [
    donors != null ? t('donationDonors', { count: donors }) : null,
    daysLeft != null ? t('donationDaysLeft', { count: daysLeft }) : null,
  ].filter(Boolean).join(' · ');

  return (
    <div style={frameStyle(r)}>
      <div style={{
        position: 'absolute', top: 0, right: 0, bottom: 0, left: 0,
        padding: '7.4%', display: 'flex', flexDirection: 'column',
      }}>
        <div>
          <div style={{ color: r.accent.primary || '#dc2626', fontWeight: 700, fontSize: px(height, 0.028), letterSpacing: '0.08em', textTransform: 'uppercase' }}>{(c.label || '').trim() || t('donationLabel')}</div>
          <div style={{ color: '#0b0c0e', fontWeight: 800, fontSize: px(height, 0.102), letterSpacing: '-0.02em' }}>{(c.title || '').trim() || t('donationTitle')}</div>
        </div>
        <div style={{ flex: 1, marginTop: px(height, 0.0278), display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ flex: 1, marginRight: qr ? px(height, 0.074) : 0 }}>
            <div style={{ display: 'flex', alignItems: 'baseline' }}>
              <div data-testid="donation-pct" style={{ color: r.accent.primary || '#dc2626', fontWeight: 800, fontSize: px(height, 0.185), letterSpacing: '-0.04em', lineHeight: 1, marginRight: px(height, 0.0185) }}>{Math.round(pct * 100)}%</div>
              <div style={{ color: '#74767d', fontWeight: 700, fontSize: px(height, 0.031) }}>{t('donationOfGoal')}</div>
            </div>
            <div data-testid="donation-raised" style={{ marginTop: px(height, 0.0167), color: '#0b0c0e', fontWeight: 800, fontSize: px(height, 0.059) }}>{money(raised)}</div>
            <div data-testid="donation-goal" style={{ color: '#74767d', fontWeight: 700, fontSize: px(height, 0.028) }}>{t('donationGoalLine', { goal: money(goal) })}</div>
            <div style={{ marginTop: px(height, 0.022), height: px(height, 0.03), background: '#efeeea', borderRadius: px(height, 0.0148), overflow: 'hidden' }}>
              <div style={{ width: `${pct * 100}%`, height: '100%', background: `linear-gradient(90deg, #ff6b7a, ${r.accent.primary || '#dc2626'})` }} />
            </div>
            {meta && <div style={{ color: '#74767d', fontSize: px(height, 0.022), fontWeight: 600, marginTop: px(height, 0.013) }}>{meta}</div>}
            {!qr && qrLabel && <div style={{ color: '#0b0c0e', fontSize: px(height, 0.026), fontWeight: 700, marginTop: px(height, 0.013) }}>{t('donationGiveAt', { where: qrLabel })}</div>}
          </div>
          {qr && (
            <div style={{
              background: '#fff', border: '1px solid #e7e6e1', borderRadius: px(height, 0.022),
              padding: px(height, 0.0278), display: 'flex', flexDirection: 'column', alignItems: 'center',
            }}>
              {/* A data: URL made on the device; next/image adds nothing here. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qr} alt="" style={{ width: px(height, 0.278), height: px(height, 0.278), marginBottom: px(height, 0.013) }} />
              <div style={{ color: '#0b0c0e', fontWeight: 700, fontSize: px(height, 0.022) }}>{qrLabel || qrUrl}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
