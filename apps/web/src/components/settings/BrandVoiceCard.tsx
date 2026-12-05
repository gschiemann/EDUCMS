"use client";

/**
 * BrandVoiceCard — set the per-tenant AI BRAND VOICE (Slice 1b, 2026-06-16).
 * One or two sentences describing how this venue's copy should sound; it's
 * prepended to the system prompt of every AI copy surface (Generate /
 * Rewrite / Edit-with-words) on top of the per-vertical audience tone.
 *
 * Reads /branding/me (brandVoice) and writes the narrow POST /branding/me/voice
 * (doesn't touch palette/logo, unlike the heavy /me/manual adopt).
 *
 * 2026-12-04 — the first form moved onto the Settings kit (redesign R1 + R3),
 * and the pattern for the rest:
 *   - an `EditorSection`, not a card inside the page's card;
 *   - `Field` + `TextArea` for the label, help and error;
 *   - NO Save button of its own on a Settings page: `useSettingsSave` joins the
 *     page's Save / Discard bar, so an unsaved voice is covered by the
 *     leave-page prompt (it used to be lost without a word). The button is
 *     drawn only when the card is rendered outside the Settings shell.
 */

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiFetch } from '@/lib/api-client';
import { EditorSection } from '@/components/settings/shell/primitives';
import { Button, Field, TextArea } from '@/components/settings/shell/kit';
import { useSettingsSave } from '@/components/settings/shell/SettingsShellContext';

const MAX = 600;

export function BrandVoiceCard() {
  const t = useTranslations();
  /** What the server has. */
  const [stored, setStored] = useState('');
  const [voice, setVoice] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    apiFetch<{ brandVoice?: string | null } | null>('/branding/me')
      .then((b) => {
        if (!alive) return;
        const v = (b && b.brandVoice) || '';
        setStored(v);
        setVoice(v);
        setLoaded(true);
      })
      .catch(() => { if (alive) setLoaded(true); });
    return () => { alive = false; };
  }, []);

  const dirty = loaded && voice.trim() !== stored.trim();

  /** Rejects when the server refuses, so the page's Save bar can say so. */
  async function save() {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const next = voice.trim();
      await apiFetch('/branding/me/voice', { method: 'POST', body: JSON.stringify({ brandVoice: next }) });
      setStored(next);
      setVoice(next);
      setSaved(true);
    } catch (e) {
      setError((e as { message?: string })?.message || t('settings.aiVoice.saveFailed'));
      throw e;
    } finally {
      setSaving(false);
    }
  }

  const { managed } = useSettingsSave('brand-voice', {
    dirty,
    saving,
    onSave: save,
    onDiscard: () => { setVoice(stored); setError(null); setSaved(false); },
  });

  return (
    <EditorSection id="ai-brand-voice" title={t('settings.aiVoice.title')} description={t('settings.aiVoice.description')}>
      <Field
        label={t('settings.aiVoice.fieldLabel')}
        help={`${voice.length}/${MAX}`}
        error={error}
        className="max-w-[640px]"
      >
        {(control) => (
          <TextArea
            {...control}
            value={voice}
            onChange={(e) => { setVoice(e.target.value); setSaved(false); }}
            maxLength={MAX}
            rows={3}
            disabled={!loaded || saving}
            placeholder={t('settings.aiVoice.placeholder')}
            data-testid="brand-voice-input"
          />
        )}
      </Field>
      {saved && !dirty && (
        <p role="status" className="mt-2 text-[12px] leading-[17px] text-emerald-700" data-testid="brand-voice-saved">
          {t('settings.common.saved')}
        </p>
      )}
      {!managed && (
        <div className="mt-3">
          <Button variant="primary" onClick={() => { void save().catch(() => {}); }} disabled={!dirty} loading={saving}>
            {saving ? t('settings.common.saving') : t('settings.aiVoice.saveButton')}
          </Button>
        </div>
      )}
    </EditorSection>
  );
}
