"use client";
/**
 * VenueOS · Touch & engagement widgets — photo booth, sign-in pad,
 * language picker, accessibility tray, NPS feedback, trivia, spin-to-win,
 * directory search, wayfinding floor map, donation thermometer.
 */
import React from 'react';
import { resolveStyle, frameStyle } from './_shared/styleSystem';
import type { BaseCfg, WidgetProps } from './_shared/types';

function px(z: number, f: number): number { return Math.max(8, Math.round(z * f)); }

/* ════════════════ PHOTO BOOTH ════════════════ */

export interface PhotoBoothCfg extends BaseCfg {
  frames?: string[];
  countdownSec?: number;
  deliveries?: string[];
  brandOverlay?: string | null;
}

function PhotoFrame({ label, active, height }: { label: string; active?: boolean; height: number }) {
  return (
    <div style={{
      background: active ? '#1f1742' : '#11161e',
      border: active ? `2px solid #7b5cff` : '1px solid #1c2230',
      borderRadius: px(height, 0.013),
      padding: `${px(height, 0.017)}px ${px(height, 0.013)}px`,
      textAlign: 'center', color: '#fff', fontWeight: 700, fontSize: px(height, 0.022),
    }}>
      <div style={{ height: px(height, 0.074), background: '#0006', borderRadius: px(height, 0.0074), marginBottom: px(height, 0.0093) }} />
      {label}
    </div>
  );
}

export function PhotoBoothWidget({ config, live = true, height = 480 }: WidgetProps<PhotoBoothCfg>) {
  const c = config ?? {};
  const r = resolveStyle({ bgColor: '#0b0c0e', textColor: '#fff', accentColor: '#7b5cff', ...c.style });
  const frames = c.frames ?? ['Polaroid', 'Strip', 'Grid 4', 'Single'];
  const countdownSec = c.countdownSec ?? 3;

  return (
    <div style={frameStyle(r)}>
      <div style={{
        position: 'absolute', top: 0, right: 0, bottom: 0, left: 0,
        padding: '7.4%', display: 'grid', gridTemplateColumns: '1.2fr 1fr', color: '#fff',
      }}>
        <div style={{
          background: '#11161e', border: '1px solid #1c2230', borderRadius: px(height, 0.022),
          position: 'relative', overflow: 'hidden', marginRight: '3%',
        }}>
          <div style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, background: 'linear-gradient(135deg,#3955d1,#7b5cff)', opacity: .6 }} />
          <div style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: px(height, 0.185) }}>📸</div>
          {/* Countdown ring */}
          <div style={{
            position: 'absolute', top: px(height, 0.028), right: px(height, 0.028),
            background: '#0006', padding: `${px(height, 0.013)}px ${px(height, 0.0185)}px`,
            borderRadius: px(height, 0.013), color: '#fff', fontFamily: 'JetBrains Mono', fontWeight: 700, fontSize: px(height, 0.03),
          }}>{String(countdownSec).padStart(2, '0')}</div>
          {/* Frame chrome */}
          <div style={{ position: 'absolute', left: px(height, 0.028), bottom: px(height, 0.028), color: '#fff', fontWeight: 700, fontSize: px(height, 0.022) }}>● LIVE PREVIEW · 4032×3024</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div>
            <div style={{ color: '#7b5cff', fontWeight: 700, fontSize: px(height, 0.026), letterSpacing: '0.08em' }}>STEP 2 OF 3</div>
            <div style={{ fontWeight: 800, fontSize: px(height, 0.089), lineHeight: 1.0, letterSpacing: '-0.02em' }}>Strike a pose!</div>
            <div style={{ color: '#cfd8e3', fontWeight: 600, fontSize: px(height, 0.028), marginTop: px(height, 0.013) }}>We&rsquo;ll take 4 photos in a row.</div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,1fr)', marginTop: px(height, 0.022) }}>
            {frames.slice(0, 4).map((f, i) => (
              <div key={i} style={{ marginRight: i % 2 === 0 ? px(height, 0.0148) : 0, marginBottom: px(height, 0.0148) }}>
                <PhotoFrame label={f} active={i === 0} height={height} />
              </div>
            ))}
          </div>
          <button style={{
            marginTop: 'auto', background: '#7b5cff', color: '#fff', border: 0, borderRadius: px(height, 0.0167),
            padding: px(height, 0.0278), fontWeight: 800, fontSize: px(height, 0.039), cursor: 'pointer',
          }}>
            START · tap to begin
          </button>
        </div>
      </div>
    </div>
  );
}

/* ════════════════ VISITOR SIGN-IN PAD ════════════════ */

export interface SignInPadCfg extends BaseCfg {
  fields?: string[];
  visitTypes?: string[];
  notifyVia?: string[];
  printBadge?: boolean;
  takePhoto?: boolean;
  nda?: boolean;
}

function SignInField({ label, value, height }: { label: string; value: string; height: number }) {
  return (
    <div style={{ marginBottom: px(height, 0.0185) }}>
      <div style={{ color: '#74767d', fontWeight: 700, fontSize: px(height, 0.02), letterSpacing: '0.06em' }}>{label.toUpperCase()}</div>
      <div style={{
        marginTop: px(height, 0.0074), background: '#fafaf7', border: '1px solid #e7e6e1',
        borderRadius: px(height, 0.013), padding: `${px(height, 0.022)}px ${px(height, 0.02)}px`,
        color: '#0b0c0e', fontWeight: 700, fontSize: px(height, 0.035),
      }}>{value}</div>
    </div>
  );
}

export function SignInPadWidget({ config, live = true, height = 480 }: WidgetProps<SignInPadCfg>) {
  const c = config ?? {};
  const r = resolveStyle({ bgColor: '#fdfaf3', textColor: '#0b0c0e', accentColor: '#3955d1', ...c.style });
  const visitTypes = c.visitTypes ?? ['Meeting', 'Interview', 'Delivery', 'Vendor', 'Tour', 'Other'];

  return (
    <div style={frameStyle(r)}>
      <div style={{
        position: 'absolute', top: 0, right: 0, bottom: 0, left: 0,
        padding: '7.4%', display: 'flex', flexDirection: 'column',
      }}>
        <div>
          <div style={{ color: '#3955d1', fontWeight: 700, fontSize: px(height, 0.028), letterSpacing: '0.08em' }}>STEP 1 · WHO ARE YOU?</div>
          <div style={{ color: '#0b0c0e', fontWeight: 800, fontSize: px(height, 0.102), letterSpacing: '-0.02em' }}>Welcome — sign in</div>
        </div>
        <div style={{ flex: 1, marginTop: px(height, 0.028), display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
          <div style={{
            background: '#fff', border: '1px solid #e7e6e1', borderRadius: px(height, 0.022),
            padding: px(height, 0.037), display: 'flex', flexDirection: 'column', marginRight: px(height, 0.037),
          }}>
            <SignInField label="Full name" value="Alex Morgan" height={height} />
            <SignInField label="Company" value="Acme Robotics" height={height} />
            <SignInField label="Meeting with" value="Dana Stevens" height={height} />
            <SignInField label="Email" value="alex@acme.io" height={height} />
          </div>
          <div style={{
            background: '#fff', border: '1px solid #e7e6e1', borderRadius: px(height, 0.022),
            padding: px(height, 0.037), display: 'flex', flexDirection: 'column',
          }}>
            <div style={{ color: '#74767d', fontWeight: 700, fontSize: px(height, 0.022), letterSpacing: '0.06em', marginBottom: px(height, 0.0185) }}>VISIT TYPE</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
              {visitTypes.map((t, i) => (
                <div key={t} style={{
                  background: t === 'Meeting' ? '#3955d1' : '#fafaf7',
                  color: t === 'Meeting' ? '#fff' : '#0b0c0e', border: '1px solid #e7e6e1',
                  padding: `${px(height, 0.022)}px ${px(height, 0.0167)}px`, borderRadius: px(height, 0.013),
                  fontWeight: 700, fontSize: px(height, 0.026), textAlign: 'center',
                  marginRight: i % 2 === 0 ? px(height, 0.013) : 0, marginBottom: px(height, 0.013),
                }}>{t}</div>
              ))}
            </div>
            <div style={{ marginTop: px(height, 0.013), color: '#74767d', fontWeight: 600, fontSize: px(height, 0.0204) }}>By signing in you accept the visitor agreement.</div>
            <button style={{
              marginTop: 'auto', background: '#0b0c0e', color: '#fff', border: 0, borderRadius: px(height, 0.0167),
              padding: px(height, 0.022), fontWeight: 800, fontSize: px(height, 0.033),
            }}>Sign in &amp; notify host →</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ════════════════ LANGUAGE PICKER · ACCESSIBILITY TRAY ════════════════
 * Working touch widgets since 2026-12-11, each in its own file; the names
 * below are what the registry has always imported. */
export { LanguagePickerTouchWidget as LanguagePickerWidget } from './LanguagePickerTouchWidget';
export type { LanguagePickerTouchCfg as LanguagePickerCfg } from './LanguagePickerTouchWidget';
export { AccessibilityTrayTouchWidget as AccessibilityTrayWidget } from './AccessibilityTrayTouchWidget';
export type { AccessibilityTrayTouchCfg as AccessibilityTrayCfg } from './AccessibilityTrayTouchWidget';

/* ════════════════ FEEDBACK SMILEYS · TRIVIA · SPIN-TO-WIN ════════════════
 * 2026-12-11 — these three are interactive now and each lives in its own file
 * (taps counted on the screen through touchTally.ts). Re-exported here so the
 * registry import is unchanged. */
export { NpsSmileyWidget, type NpsSmileyCfg } from './NpsSmileyWidget';
export { TriviaGameWidget, type TriviaGameCfg } from './TriviaGameWidget';
export { SpinToWinWidget, type SpinToWinCfg, type SpinPrize } from './SpinToWinWidget';

/* ════════════════ DIRECTORY SEARCH · FLOOR MAP ════════════════
 * Working touch widgets since 2026-12-11, each in its own file; the names
 * below are what the registry has always imported. */
export { DirectorySearchTouchWidget as DirectorySearchWidget } from './DirectorySearchTouchWidget';
export type { DirectorySearchTouchCfg as DirectorySearchCfg } from './DirectorySearchTouchWidget';
export { FloorMapTouchWidget as WayfindingFloorMapWidget } from './FloorMapTouchWidget';
export type { FloorMapTouchCfg as WayfindingFloorMapCfg } from './FloorMapTouchWidget';

/* ════════════════ DONATION THERMOMETER (universal) ════════════════
 * 2026-12-11 — a display widget with editable goal, amount, currency and
 * label; its own file. Re-exported so the registry import is unchanged. */
export { DonationThermometerWidget, type DonationThermometerCfg } from './DonationThermometerWidget';
