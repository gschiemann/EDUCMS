/**
 * The AI provider catalog (GET /ai/key/catalog) in the reader's language.
 *
 * The API writes the provider descriptions and the model tiers as fixed
 * English (apps/api/src/ai/ai-providers.ts). A sentence is translated only
 * when it is exactly the one known here; anything else is shown as written.
 * `server-english-on-settings.test.tsx` reads the API source and fails when
 * the two drift apart.
 */
const DESCRIPTIONS: Record<string, string> = {
  anthropic: 'Recommended.',
  openai: 'Use if you already have an OpenAI account.',
  google: 'Cheapest. Generous free tier.',
};
const TIERS: Record<string, { word: string; tagline: string }> = {
  standard: { word: 'Standard', tagline: 'Best for everyday copy and announcements.' },
  balanced: { word: 'Balanced', tagline: 'Better for longer copy.' },
  premium: { word: 'Premium', tagline: 'Best for AI-generated template designs.' },
};

export function localizeAiProviders<
  M extends { label: string; tagline: string },
  P extends { id: string; description: string; models: M[] },
>(providers: P[], t: (key: string) => string): P[] {
  return providers.map((p) => ({
    ...p,
    description: p.description === DESCRIPTIONS[p.id] ? t(`settings.ai.catalog.description.${p.id}`) : p.description,
    models: p.models.map((m) => {
      let { label, tagline } = m;
      for (const [tier, en] of Object.entries(TIERS)) {
        if (label.startsWith(`${en.word} — `)) label = `${t(`settings.ai.catalog.tier.${tier}`)}${label.slice(en.word.length)}`;
        if (tagline === en.tagline) tagline = t(`settings.ai.catalog.tagline.${tier}`);
      }
      return { ...m, label, tagline };
    }),
  }));
}
