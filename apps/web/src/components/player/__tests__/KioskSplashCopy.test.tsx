/**
 * The pairing splash's words come from the `playerSplash` catalog (en + es +
 * zh), not from English typed into the component: a Spanish- or
 * Chinese-language screen showed "To activate this screen", the orientation
 * buttons and the device chips in English.
 */
import { render, screen } from '@testing-library/react';
import { KioskSplash } from '../KioskSplash';
import en from '@/i18n/messages/en.json';
import es from '@/i18n/messages/es.json';
import zh from '@/i18n/messages/zh.json';

describe('KioskSplash — pairing copy', () => {
  it('draws the instructions, the code, the orientation picker and the chips from the catalog', () => {
    render(
      <KioskSplash
        mode="pairing"
        pairingCode="AB12CD"
        resolution="1920×1080"
        apkVersion="1.1.68"
        managerVersion=""
        onOrientationChange={() => {}}
        network={{ status: 'online', card: false, parkFocus: true }}
      />,
    );
    expect(screen.getByText('Digital Signage Player')).toBeInTheDocument();
    expect(screen.getByText('To activate this screen')).toBeInTheDocument();
    expect(screen.getByText(/Open your dashboard → Screens → Pair Screen, enter the code below/)).toBeInTheDocument();
    expect(screen.getByLabelText('Pairing code AB12CD')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Screen orientation' })).toBeInTheDocument();
    for (const name of ['Landscape', 'Portrait', 'Auto']) expect(screen.getByRole('button', { name })).toBeInTheDocument();
    expect(screen.getByText('Display')).toBeInTheDocument();
    expect(screen.getByText('missing')).toBeInTheDocument();
  });

  it('every splash key the component uses is translated in Spanish and Chinese, not copied from English', () => {
    const keys = ['brandSub', 'pairLabel', 'pairLine', 'orientationLabel', 'orientLandscape', 'orientPortrait', 'otaInProgress', 'ledSetupTitle'] as const;
    const pick = (cat: { playerSplash: Record<string, string> }) => keys.map((k) => cat.playerSplash[k]);
    const enV = pick(en as never);
    for (const cat of [es, zh]) {
      const v = pick(cat as never);
      v.forEach((s, i) => {
        expect(typeof s).toBe('string');
        expect(s).not.toBe(enV[i]);
      });
    }
    // The emphasis markers survive translation, so the strong words stay strong.
    for (const cat of [en, es, zh]) {
      expect(((cat as never as { playerSplash: Record<string, string> }).playerSplash.pairLine.match(/<b>/g) || []).length).toBe(2);
    }
  });
});
