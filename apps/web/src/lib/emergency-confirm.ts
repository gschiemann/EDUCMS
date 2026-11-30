/**
 * The typed confirmation on the alert path (2026-11-27).
 *
 * Two fields ask an operator to type a word before anything is sent: the
 * trigger modal's confirm word (HOLD / SECURE / LOCKDOWN / EVACUATE / SHELTER
 * / MEDICAL, for a live alert and for a drill) and the all-clear's CLEAR.
 * Both compared the field's value to the word exactly. On a phone keyboard
 * that is not what "I typed the word" produces: accepting a QuickType
 * suggestion appends a space, so the field held "LOCKDOWN " and the send
 * button stayed disabled with the right word on screen; autocorrect could
 * also replace the word outright. A control that cannot send an alert, or
 * cannot end one, is an availability failure on this path.
 *
 * So, in one place for every such field:
 *
 *   1. `CONFIRM_INPUT_PROPS` turns the keyboard's rewriting off — no
 *      autocorrect, no suggestions from spell check, no autofill, capitals
 *      by default. `spellCheck={false}` is also what keeps the dashboard's
 *      focus-time spell-check default (`spellcheck-default.ts`) away from
 *      this field: it never touches a field that states its own choice.
 *   2. `typedConfirms` is the comparison a field uses: the field's value AS
 *      TYPED, upper-cased here, whitespace at its START and END ignored, and
 *      nothing else. The field never rewrites its own value (the capitals on
 *      screen are CSS): a page that replaces the text while a keyboard is
 *      still composing the word fights the keyboard, and the word can come
 *      out doubled. `confirmMatches` is the exact half of it.
 *   3. `isConfirmEnter` is the Enter that submits. The Enter that commits an
 *      IME composition (a Chinese, Japanese or Korean keyboard commits Latin
 *      letters with it) is not a submit and must never send or end an alert.
 *
 * What this deliberately does NOT do — the confirmation is a safeguard, and
 * it is exactly as strict about the WORD as it was: no partial word, no
 * near-miss, no whitespace inside the word, no other word, and no folding of
 * look-alike letters beyond what upper-casing itself does. `toUpperCase`
 * turns the dotless i (U+0131) into I and the long s (U+017F) into S, exactly
 * as the old `onChange` did; nothing else is folded. A full-width letter, the
 * dotted capital İ (U+0130) a Turkish layout produces for the i key, a
 * zero-width space or a soft hyphen is not the letter — a decision, recorded
 * in the handoff. An empty word never matches.
 */

/** Spread onto a typed-confirmation `<input>`. Attributes only — no handlers. */
export const CONFIRM_INPUT_PROPS = {
  autoCorrect: 'off',
  autoCapitalize: 'characters',
  autoComplete: 'off',
  spellCheck: false,
} as const;

/**
 * True when `typed`, with leading and trailing whitespace removed, is exactly
 * `word`. No case handling of its own.
 */
export function confirmMatches(typed: string | null | undefined, word: string | null | undefined): boolean {
  if (typeof typed !== 'string' || typeof word !== 'string' || word === '') return false;
  return typed.trim() === word;
}

/**
 * The one comparison behind a field's send button, its Enter key and its
 * handler's own guard: the field's value as typed, upper-cased, against the
 * (upper-case) word.
 */
export function typedConfirms(value: string | null | undefined, word: string | null | undefined): boolean {
  return typeof value === 'string' && confirmMatches(value.toUpperCase(), word);
}

/**
 * True for an Enter keydown that is a submit. False for the Enter that commits
 * an IME composition: `isComposing` while it is open, and keyCode 229 for
 * Safari, which sends that Enter after `compositionend` with `isComposing`
 * already false.
 */
export function isConfirmEnter(e: {
  key: string;
  keyCode?: number;
  isComposing?: boolean;
  nativeEvent?: { isComposing?: boolean };
}): boolean {
  if (e.key !== 'Enter') return false;
  if (e.isComposing === true || e.nativeEvent?.isComposing === true) return false;
  return e.keyCode !== 229;
}
