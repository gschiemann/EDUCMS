/**
 * Ctrl/Cmd+B, I, U and Ctrl/Cmd+Shift+X for a selected text widget.
 *
 * Owner-reported bug (2026-12-12): the Shortcuts dialog and the bottom bar's
 * tooltips advertised these four shortcuts, but no handler existed — pressing
 * them with a text widget selected changed nothing and Save stayed disabled.
 * Each one now does exactly what its bottom-bar button does (`BuilderBottomBar`
 * in BuilderShell.tsx: `setCfg({ bold: cfg.bold !== true })` and friends) on
 * the selected text widget(s).
 */

export type TextFormatToggle = 'bold' | 'italic' | 'underline' | 'strikethrough';

/**
 * The widget types whose bottom bar shows the widget-level B / I / U / S
 * buttons (BuilderBottomBar's `isTextStyle || isSportEl`). Widgets that style
 * per field (`_styles[field]`) are not included: their buttons need an active
 * field, which a selection made from Layers does not have.
 */
const TEXT_FORMAT_WIDGETS = new Set([
  'TEXT', 'RICH_TEXT', 'TICKER',
  'SCOREBOARD', 'SCORE_HOME', 'SCORE_AWAY', 'GAME_CLOCK', 'GAME_SEGMENT', 'GAME_STAT',
]);

export function supportsTextFormatShortcut(widgetType: string | undefined | null): boolean {
  return !!widgetType && TEXT_FORMAT_WIDGETS.has(widgetType);
}

/** Which toggle a key press asks for, or null when it is not one of the four. */
export function textFormatShortcut(e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>): TextFormatToggle | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  const k = (e.key || '').toLowerCase();
  if (e.shiftKey) return k === 'x' || e.code === 'KeyX' ? 'strikethrough' : null;
  if (k === 'b') return 'bold';
  if (k === 'i') return 'italic';
  if (k === 'u') return 'underline';
  return null;
}

/**
 * The value every targeted widget gets. One widget: the button's own rule
 * (`cfg[prop] !== true`). Several: turn it on unless every one already has it
 * on — so a mixed selection ends up uniform after one press.
 */
export function nextToggleValue(configs: Array<Record<string, unknown> | undefined>, prop: TextFormatToggle): boolean {
  return !configs.every((c) => (c || {})[prop] === true);
}
