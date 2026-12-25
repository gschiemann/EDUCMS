/**
 * Text direction and language for a translated board element.
 *
 * "Translate board" stamps each element it translates with the target language
 * (`textLang`, a BCP 47 tag) and its writing direction (`textDir`). The widget
 * renderer wraps any element that carries either key in a box-less
 * (`display: contents`) element with `dir` and `lang`, so an Arabic board lays out
 * right to left, the browser picks the right fonts and shaping, and a screen
 * reader speaks it in the right language. Translating back to English stamps
 * `ltr` / `en`, so the element returns to left-to-right.
 *
 * Elements that never went through Translate carry neither key and render
 * exactly as before. This module runs on screens (Chromium 83 included), so it
 * stays plain.
 */

/** Right-to-left target languages (primary subtag). */
const RTL_LANGS = new Set(['ar', 'he', 'fa', 'ur']);

export function isRtlLang(code: string | null | undefined): boolean {
  const primary = String(code || '').trim().toLowerCase().split('-')[0];
  return RTL_LANGS.has(primary);
}

export type TextDir = 'rtl' | 'ltr';

/** The stamp Translate adds to each translated element's config. */
export function translationDirectionPatch(code: string): { textLang: string; textDir: TextDir } {
  return { textLang: code, textDir: isRtlLang(code) ? 'rtl' : 'ltr' };
}

/**
 * Read the stamp back from an element's config. Only the two known directions
 * are honoured and the language tag is length- and charset-checked, so a
 * hand-edited config cannot inject anything into the attributes.
 */
export function readTextDirection(cfg: any): { dir?: TextDir; lang?: string } | null {
  if (!cfg || typeof cfg !== 'object') return null;
  const dir: TextDir | undefined = cfg.textDir === 'rtl' || cfg.textDir === 'ltr' ? cfg.textDir : undefined;
  const rawLang = typeof cfg.textLang === 'string' ? cfg.textLang.trim() : '';
  const lang = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/.test(rawLang) ? rawLang : undefined;
  if (!dir && !lang) return null;
  return { dir, lang };
}
