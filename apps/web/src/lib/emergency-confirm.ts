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
 *      by default (both fields upper-case what is typed anyway).
 *      `spellCheck={false}` is also what keeps the dashboard's focus-time
 *      spell-check default (`spellcheck-default.ts`) away from this field: it
 *      never touches a field that states its own choice.
 *   2. `confirmMatches` ignores whitespace at the START and END of what was
 *      typed, and nothing else.
 *
 * What this deliberately does NOT do — the confirmation is a safeguard, and
 * it is exactly as strict about the WORD as it was: no case folding of its
 * own (the fields upper-case on input, as before), no partial word, no
 * near-miss, no whitespace inside the word, no other word. An empty word
 * never matches.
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
 * `word`. The one comparison behind both the send button and the Enter key.
 */
export function confirmMatches(typed: string | null | undefined, word: string | null | undefined): boolean {
  if (typeof typed !== 'string' || typeof word !== 'string' || word === '') return false;
  return typed.trim() === word;
}
