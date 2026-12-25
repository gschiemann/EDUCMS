"use client";

/**
 * The Settings kit (redesign R1, 2026-12-04) — the controls every Settings
 * page is built from, so no page hand-rolls a button, a label or a switch.
 *
 *   Button      primary · secondary · danger
 *   Field       label, control, help, error — wired for screen readers
 *   TextInput / TextArea / SelectInput   the controls a Field holds
 *   ToggleRow   a switch with its label and help; applies at once
 *   IconButton  an icon-only button: 44 px, and a name it cannot go without
 *   Tile        one option among several (a provider, a model maker, a channel)
 *   Dialog      the one modal: focus trap, Escape, focus returned, aria-modal
 *   SettingsKitScope   sets the primary colour for everything inside it
 *
 * RULES THE KIT HOLDS SO A PAGE CANNOT BREAK THEM
 *
 *   Type floor   Body and labels 13 px, help and errors 12 px. Nothing in the
 *                kit is smaller, and no size prop goes below it.
 *   Touch        Every control is at least 44 px tall wherever a finger is the
 *                pointer. Only a desktop with a mouse (`pointer: fine`, 768 px
 *                and up) gets the 36 px height.
 *   Typing       Inputs are 16 px on a phone, so iOS Safari does not zoom the
 *                page when one takes focus; 13 px from 768 px up.
 *
 * A RED BRAND MUST NOT READ AS DANGER (decided once, here)
 *
 *   Primary  = filled with the organization's brand colour.
 *   Danger   = an OUTLINE: white, red text, red border. Never filled.
 *
 *   So the two differ by shape, not only by hue. And when the brand colour is
 *   itself a red (`readsAsDanger`), `SettingsKitScope` swaps the primary fill
 *   to near-black ink for everything inside Settings: a filled red "Save"
 *   next to an outlined red "Remove" would still ask the reader to tell two
 *   reds apart. The brand colour keeps painting the product chrome and the
 *   screens; only the Settings action buttons step aside.
 */
import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ComponentType,
  type CSSProperties,
  type InputHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import Link from 'next/link';
import { CheckCircle2, Loader2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useOverlayLock } from '@/hooks/use-overlay-lock';
import { useGuardedNavigate } from './inside-shell';

type IconType = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;

// ── Brand colour vs danger ───────────────────────────────────────────

/** `#rgb` / `#rrggbb` (alpha ignored) → hue 0–360, saturation and lightness 0–1. */
export function hexToHsl(hex: string): { h: number; s: number; l: number } | null {
  const m = hex.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})(?:[0-9a-f]{2})?$/i);
  if (!m) return null;
  const full = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l };
}

/**
 * Would a button filled with this colour be taken for "delete"? True for a
 * saturated red: hue within 20° of red (340°–20°), saturation 45 % or more,
 * lightness 25–65 %. Maroon, crimson, scarlet and cardinal are in; orange,
 * pink, burgundy-brown and pale rose are out.
 */
export function readsAsDanger(hex: string | null | undefined): boolean {
  if (!hex) return false;
  const c = hexToHsl(hex);
  if (!c) return false;
  const red = c.h >= 340 || c.h <= 20;
  return red && c.s >= 0.45 && c.l >= 0.25 && c.l <= 0.65;
}

const INK_PRIMARY = '#0f172a';

/**
 * Everything inside takes its primary colour from here. The shell wraps every
 * Settings page in one; a page outside the shell that uses the kit (My
 * account) wraps itself.
 *
 * The brand colour is read from the computed `--brand-primary` on mount and
 * whenever the palette on `<html>` changes; state moves only when the answer
 * does.
 */
export function SettingsKitScope({
  children,
  className,
  style,
  ...rest
}: { children: ReactNode; className?: string; style?: CSSProperties } & Record<`data-${string}`, string | undefined>) {
  const ref = useRef<HTMLDivElement>(null);
  const [redBrand, setRedBrand] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof window === 'undefined') return;
    const read = () => {
      const next = readsAsDanger(window.getComputedStyle(el).getPropertyValue('--brand-primary'));
      setRedBrand((prev) => (prev === next ? prev : next));
    };
    read();
    // The palette is written to <html style> (BrandStyleInjector) — after the
    // first paint on a cold load, and again when Logo & colors is saved.
    // Watching that one attribute is event-driven: no timer, no polling.
    if (typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    return () => observer.disconnect();
  }, []);
  const vars = (redBrand
    ? { '--settings-primary': INK_PRIMARY, '--settings-primary-ink': '#ffffff' }
    : { '--settings-primary': 'var(--brand-primary)', '--settings-primary-ink': 'var(--brand-primary-ink)' }) as CSSProperties;
  return (
    <div ref={ref} className={className} style={{ ...vars, ...style }} data-brand-reads-as-danger={redBrand ? 'true' : undefined} {...rest}>
      {children}
    </div>
  );
}

// ── Button ───────────────────────────────────────────────────────────

export type SettingsButtonVariant = 'primary' | 'secondary' | 'danger';

/** 44 px for a finger everywhere; 36 px only for a mouse on a desktop. */
const TOUCH_HEIGHT = 'min-h-[44px] pointer-fine:md:min-h-[36px]';

const BUTTON_BASE =
  'inline-flex items-center justify-center gap-1.5 px-3.5 rounded-[10px] border text-[13px] leading-[18px] font-medium whitespace-nowrap transition-colors ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-slate-400 ' +
  'disabled:cursor-not-allowed aria-disabled:cursor-not-allowed';

const BUTTON_VARIANT: Record<SettingsButtonVariant, string> = {
  primary:
    'border-transparent bg-[var(--settings-primary,var(--brand-primary))] text-[var(--settings-primary-ink,var(--brand-primary-ink))] hover:brightness-95 ' +
    'disabled:bg-slate-100 disabled:text-slate-400 disabled:hover:brightness-100',
  secondary: 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:text-slate-400 disabled:hover:bg-white',
  danger: 'border-red-300 bg-white text-red-700 hover:bg-red-50 disabled:border-slate-200 disabled:text-slate-400 disabled:hover:bg-white',
};

export function settingsButtonClass(variant: SettingsButtonVariant = 'secondary', className?: string): string {
  return cn(BUTTON_BASE, TOUCH_HEIGHT, BUTTON_VARIANT[variant], className);
}

interface ButtonOwnProps {
  variant?: SettingsButtonVariant;
  /** Shows a spinner and blocks a second press. The label stays. */
  loading?: boolean;
  icon?: IconType;
  /** Full width below 768 px (the usual shape for the main action on a phone). */
  fullWidthOnPhone?: boolean;
  /** Render a link that looks like the button. */
  href?: string;
  /** With `href`: open in a new tab (an invoice, an external console). */
  external?: boolean;
  /**
   * With `href`: a plain `<a>` in the same tab, not a client-side route
   * change — for an address the server answers with a file or a redirect
   * (`/download/player`).
   */
  download?: boolean;
}

export type SettingsButtonProps = ButtonOwnProps & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className'> & { className?: string };

/**
 * The one button in Settings.
 *
 *   primary     the page's or the dialog's main action — one per group
 *   secondary   everything else (the default)
 *   danger      removes or revokes something; an outline, never filled
 */
export const Button = forwardRef<HTMLButtonElement, SettingsButtonProps>(function Button(
  { variant = 'secondary', loading, icon: Icon, fullWidthOnPhone, href, external, download, className, children, disabled, type, ...rest },
  ref,
) {
  const cls = settingsButtonClass(variant, cn(fullWidthOnPhone && 'w-full md:w-auto', className));
  const guardedNavigate = useGuardedNavigate();
  const inner = (
    <>
      {loading ? <Loader2 className="w-4 h-4 shrink-0 animate-spin" aria-hidden /> : Icon ? <Icon className="w-4 h-4 shrink-0" aria-hidden /> : null}
      {children}
    </>
  );
  if (href && !disabled) {
    const data = Object.fromEntries(Object.entries(rest).filter(([k]) => k.startsWith('data-') || k.startsWith('aria-')));
    if (external || download || /^[a-z]+:/i.test(href)) {
      return (
        <a href={href} target={external ? '_blank' : undefined} rel={external ? 'noopener noreferrer' : undefined} className={cls} {...data}>
          {inner}
        </a>
      );
    }
    return (
      <Link
        href={href}
        className={cls}
        // Inside Settings a plain click goes through the unsaved-changes
        // guard. A modified click (new tab) is the browser's, as before.
        onClick={guardedNavigate ? (e) => {
          if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          guardedNavigate(href);
        } : undefined}
        {...data}
      >
        {inner}
      </Link>
    );
  }
  return (
    <button ref={ref} type={type ?? 'button'} disabled={disabled || loading} aria-busy={loading || undefined} className={cls} {...rest}>
      {inner}
    </button>
  );
});

// ── Field ────────────────────────────────────────────────────────────

const CONTROL_BASE =
  'block w-full rounded-[10px] border bg-white px-3 text-[16px] md:text-[13px] leading-[20px] text-slate-900 placeholder:text-slate-400 ' +
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-0 focus-visible:ring-slate-400 ' +
  'disabled:bg-slate-50 disabled:text-slate-500 disabled:cursor-not-allowed ' +
  'border-slate-300 aria-[invalid=true]:border-red-500';

/**
 * The kit's control and label as class names, for markup that cannot take the
 * components yet (a native `<select>` inside a third-party form, a `<label>`
 * that wraps its input). Prefer `Field` + `TextInput`; these exist so a page
 * moved in steps still gets the 44 px height and the 13 px text.
 */
export const settingsControlClass = cn(CONTROL_BASE, 'min-h-[44px]');
export const settingsLabelClass = 'block text-[13px] leading-[18px] font-medium text-slate-800 mb-1';
/** A native checkbox or radio with its text: the whole row is the 44 px target. */
export const settingsCheckRowClass = 'flex min-h-[44px] items-center gap-2 text-[13px] leading-[18px] text-slate-700';

export interface FieldControlProps {
  id: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
}

/**
 * A label, its control, one line of help and — when there is one — the error.
 *
 *   <Field label="Name" help="Shown on invoices." error={nameError}>
 *     {(control) => <TextInput {...control} value={name} onChange={…} />}
 *   </Field>
 *
 * The render prop hands the control its `id`, `aria-describedby` and
 * `aria-invalid`, so the label, the help and the error are announced with it.
 * An error replaces nothing: the help stays, the error is added under it in
 * red with `role="alert"`.
 */
export function Field({
  label,
  help,
  error,
  optional,
  id: givenId,
  className,
  children,
}: {
  label: ReactNode;
  help?: ReactNode;
  error?: ReactNode;
  /** A short word after the label ("Optional"), already translated. */
  optional?: string;
  id?: string;
  className?: string;
  children: (control: FieldControlProps) => ReactNode;
}) {
  const auto = useId();
  const id = givenId ?? `sf-${auto}`;
  const helpId = help ? `${id}-help` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [helpId, errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('min-w-0', className)} data-settings-field>
      <label htmlFor={id} className="block mb-1.5 text-[13px] leading-[18px] font-medium text-slate-800">
        {label}
        {optional && <span className="ml-1.5 font-normal text-[12px] text-slate-500">{optional}</span>}
      </label>
      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
      {help && (
        <p id={helpId} className="mt-1.5 text-[12px] leading-[17px] text-slate-500">
          {help}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="mt-1.5 text-[12px] leading-[17px] font-medium text-red-700" data-testid="settings-field-error">
          {error}
        </p>
      )}
    </div>
  );
}

export const TextInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function TextInput(
  { className, type, ...rest },
  ref,
) {
  return <input ref={ref} type={type ?? 'text'} className={cn(CONTROL_BASE, 'min-h-[44px]', className)} {...rest} />;
});

export const TextArea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function TextArea(
  { className, rows, ...rest },
  ref,
) {
  return <textarea ref={ref} rows={rows ?? 3} className={cn(CONTROL_BASE, 'py-2.5 min-h-[88px]', className)} {...rest} />;
});

const SELECT_CHEVRON =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2364748b' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")";

export const SelectInput = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function SelectInput(
  { className, children, style, ...rest },
  ref,
) {
  return (
    // `appearance-none` + our own chevron: the native control is drawn
    // differently by every engine (grey and bevelled in WebKit).
    <select
      ref={ref}
      className={cn(CONTROL_BASE, 'min-h-[44px] pr-9 appearance-none bg-no-repeat bg-[length:16px_16px] bg-[position:right_12px_center]', className)}
      style={{ backgroundImage: SELECT_CHEVRON, ...style }}
      {...rest}
    >
      {children}
    </select>
  );
});

// ── Toggle ───────────────────────────────────────────────────────────

/**
 * A switch with its label and one line of help. The whole row is the press
 * target (at least 44 px tall).
 *
 * A switch APPLIES AT ONCE — it never waits for the page's Save. Pair
 * `onChange` with `useApplyNow()` so the change is confirmed by a toast with
 * Undo, and put back if the server refuses it.
 */
export function ToggleRow({
  label,
  help,
  checked,
  onChange,
  disabled,
  busy,
  testId,
}: {
  label: ReactNode;
  help?: ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  /** The change is on its way to the server. */
  busy?: boolean;
  testId?: string;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-3 min-h-[44px] py-1.5">
      <div className="min-w-0 flex-1">
        <span id={`${id}-label`} className="block text-[13px] leading-[18px] font-medium text-slate-800">
          {label}
        </span>
        {help && (
          <span id={`${id}-help`} className="block mt-0.5 text-[12px] leading-[17px] text-slate-500">
            {help}
          </span>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-label`}
        aria-describedby={help ? `${id}-help` : undefined}
        aria-busy={busy || undefined}
        disabled={disabled || busy}
        onClick={() => onChange(!checked)}
        data-testid={testId}
        // The 44 px box is the button; the 24 px track is drawn inside it.
        className="shrink-0 w-[52px] h-[44px] grid place-items-center rounded-[10px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 disabled:opacity-60 disabled:cursor-not-allowed"
      >
        <span
          aria-hidden
          className={cn('relative block w-[40px] h-[24px] rounded-full transition-colors', checked ? 'bg-[var(--settings-primary,var(--brand-primary))]' : 'bg-slate-300')}
        >
          <span
            className={cn('absolute top-[2px] left-[2px] w-[20px] h-[20px] rounded-full bg-white shadow transition-transform', checked && 'translate-x-[16px]')}
          />
        </span>
      </button>
    </div>
  );
}

// ── IconButton ───────────────────────────────────────────────────────

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'children' | 'className'> {
  /**
   * The button's name, already translated ("Remove Main feed", "Copy entity
   * ID"). Required: an icon alone says nothing to a screen reader. It is the
   * `aria-label`, and the tooltip a mouse sees.
   */
  label: string;
  icon: IconType;
  /** `danger` for remove / disconnect: red on hover, never filled. */
  tone?: 'neutral' | 'danger';
  /** Shows a spinner in place of the icon and blocks a second press. */
  loading?: boolean;
  className?: string;
}

const ICON_BUTTON_BASE =
  'inline-grid shrink-0 place-items-center rounded-[10px] text-slate-500 transition-colors ' +
  // 44 × 44 wherever a finger is the pointer; 36 only for a mouse at desktop width.
  'w-11 h-11 pointer-fine:md:w-9 pointer-fine:md:h-9 ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-slate-400 ' +
  'disabled:cursor-not-allowed disabled:opacity-50';

const ICON_BUTTON_TONE = {
  neutral: 'hover:bg-slate-100 hover:text-slate-900',
  danger: 'hover:bg-red-50 hover:text-red-700',
} as const;

/** An icon-only button: a 44 px target and a name it cannot be drawn without. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon: Icon, tone = 'neutral', loading, disabled, type, className, title, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type ?? 'button'}
      aria-label={label}
      title={title ?? label}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(ICON_BUTTON_BASE, ICON_BUTTON_TONE[tone], className)}
      {...rest}
    >
      {loading ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <Icon className="w-4 h-4" aria-hidden />}
    </button>
  );
});

// ── Tile ─────────────────────────────────────────────────────────────

export type TileTagTone = 'neutral' | 'success' | 'warning' | 'info';

const TILE_TAG_TONE: Record<TileTagTone, string> = {
  neutral: 'bg-slate-100 text-slate-700',
  success: 'bg-emerald-50 text-emerald-800',
  warning: 'bg-amber-50 text-amber-800',
  info: 'bg-indigo-50 text-indigo-800',
};

export interface TileTag {
  label: string;
  tone?: TileTagTone;
}

interface TileContent {
  title: ReactNode;
  description?: ReactNode;
  /** A small picture at the start: an emoji or an icon element. */
  media?: ReactNode;
  /** Read-only facts about the option ("Self-serve", "Real-time"). Never pressable. */
  tags?: readonly TileTag[];
  /**
   * Shown after the option, OUTSIDE the pressable part: a link that must not
   * also select the tile ("Get a key").
   */
  footer?: ReactNode;
  /**
   * `done` — this option is already in place (connected, picked): a check,
   * and the tile cannot be pressed again. `muted` — information only.
   */
  state?: 'default' | 'done' | 'muted';
  testId?: string;
  className?: string;
}

export interface TileButtonProps extends TileContent {
  kind?: 'button';
  onClick: () => void;
  disabled?: boolean;
  /** A trailing icon for an action tile (a plus to add, an arrow to open). */
  actionIcon?: IconType;
}

export interface TileRadioProps extends TileContent {
  kind: 'radio';
  name: string;
  value: string;
  checked: boolean;
  onChange: (value: string) => void;
  disabled?: boolean;
}

const TILE_FRAME =
  'relative flex flex-col rounded-[12px] border bg-white transition-colors ' +
  'focus-within:ring-2 focus-within:ring-offset-1 focus-within:ring-slate-400';

const TILE_PRESS = 'flex w-full min-h-[44px] items-start gap-3 p-3.5 text-left rounded-[12px] focus-visible:outline-none';

function TileBody({ title, description, media, tags, trailing }: Pick<TileContent, 'title' | 'description' | 'media' | 'tags'> & { trailing?: ReactNode }) {
  return (
    <>
      {media != null && (
        <span aria-hidden className="shrink-0 grid place-items-center w-9 h-9 rounded-[10px] bg-slate-100 text-[18px] leading-none">
          {media}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] leading-[18px] font-semibold text-slate-900">{title}</span>
        {description && <span className="mt-0.5 block text-[12px] leading-[17px] text-slate-500 line-clamp-2">{description}</span>}
        {tags && tags.length > 0 && (
          <span className="mt-2 flex flex-wrap gap-1.5">
            {tags.map((tag) => (
              <span key={tag.label} className={cn('inline-flex items-center rounded-[6px] px-1.5 py-0.5 text-[12px] leading-[16px] font-medium', TILE_TAG_TONE[tag.tone ?? 'neutral'])}>
                {tag.label}
              </span>
            ))}
          </span>
        )}
      </span>
      {trailing}
    </>
  );
}

/**
 * One option among several, drawn as a tile: a provider to connect, a model
 * maker to pick, a channel to add.
 *
 *   kind="button" (default)  pressing it does something (opens a dialog,
 *                             adds the channel). `state="done"` disables it.
 *   kind="radio"              one choice in a group; a real radio input, so
 *                             arrow keys move between the tiles of a group.
 *
 * The whole tile is the target (at least 44 px). Tags are read-only words,
 * never pills to press; a link that must not select the tile goes in
 * `footer`, outside the pressable part.
 */
export function Tile(props: TileButtonProps | TileRadioProps) {
  const { title, description, media, tags, footer, state = 'default', testId, className } = props;
  const selected = props.kind === 'radio' && props.checked;
  const frame = cn(
    TILE_FRAME,
    state === 'done'
      ? 'border-emerald-200 bg-emerald-50/60'
      : state === 'muted'
        ? 'border-slate-200 bg-slate-50'
        : selected
          ? 'border-[var(--settings-primary,var(--brand-primary))] ring-1 ring-[var(--settings-primary,var(--brand-primary))]'
          : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50/60',
    className,
  );
  const doneMark = state === 'done' ? <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600" aria-hidden /> : null;

  if (props.kind === 'radio') {
    return (
      <div className={frame} data-testid={testId} data-selected={selected ? 'true' : undefined}>
        <label className={cn(TILE_PRESS, props.disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer')}>
          <input
            type="radio"
            className="sr-only"
            name={props.name}
            value={props.value}
            checked={props.checked}
            disabled={props.disabled}
            onChange={() => props.onChange(props.value)}
          />
          <TileBody
            title={title}
            description={description}
            media={media}
            tags={tags}
            trailing={selected ? <CheckCircle2 className="w-5 h-5 shrink-0 text-[var(--settings-primary,var(--brand-primary))]" aria-hidden /> : doneMark}
          />
        </label>
        {footer && <div className="px-3.5 pb-2 -mt-1">{footer}</div>}
      </div>
    );
  }

  const ActionIcon = props.actionIcon;
  return (
    <div className={frame} data-testid={testId}>
      <button
        type="button"
        onClick={props.onClick}
        disabled={props.disabled || state === 'done'}
        className={cn(TILE_PRESS, 'disabled:cursor-default')}
      >
        <TileBody
          title={title}
          description={description}
          media={media}
          tags={tags}
          trailing={doneMark ?? (ActionIcon ? <ActionIcon className="w-5 h-5 shrink-0 text-slate-400" aria-hidden /> : null)}
        />
      </button>
      {footer && <div className="px-3.5 pb-2 -mt-1">{footer}</div>}
    </div>
  );
}

// ── Dialog ───────────────────────────────────────────────────────────

const DIALOG_FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

function dialogFocusable(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(DIALOG_FOCUSABLE)).filter(
    // Not by layout box: hidden parts of a dialog are `hidden` or unmounted
    // here, and a layout test would find nothing under jsdom.
    (el) => !el.closest('[hidden], [inert], [aria-hidden="true"]'),
  );
}

export interface DialogProps {
  /** The dialog's heading, already translated. It names the dialog. */
  title: ReactNode;
  /** One line under the title; read with the name. */
  description?: ReactNode;
  /** A small picture beside the title (an emoji or an icon element). */
  media?: ReactNode;
  /** Escape, the close button and a click on the backdrop all call this. */
  onClose: () => void;
  /** The close button's name ("Close", "Cancel"), already translated. */
  closeLabel: string;
  /** The buttons at the foot (Cancel, the primary action). */
  footer?: ReactNode;
  /** `lg` for a dialog that holds a list (the channel picker). */
  size?: 'md' | 'lg';
  /** What takes focus when the dialog opens; else its first control. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  testId?: string;
  children?: ReactNode;
}

/**
 * The one dialog in Settings. Mount it while it is open:
 *
 *   {open && <Dialog title="Connect Square" onClose={close} closeLabel={t('close')} footer={…}>…</Dialog>}
 *
 * What it does so a page cannot forget:
 *   - `role="dialog"`, `aria-modal`, named by its title and described by its
 *     description;
 *   - focus moves in when it opens (the first control, or `initialFocusRef`)
 *     and goes back to whatever opened it when it closes;
 *   - Tab and Shift+Tab stay inside it;
 *   - Escape closes it — only while focus is inside, so an `appConfirm`
 *     opened on top of it takes Escape first;
 *   - the phone's bottom tab bar steps aside while it is up (`useOverlayLock`).
 */
export function Dialog({ title, description, media, onClose, closeLabel, footer, size = 'md', initialFocusRef, testId, children }: DialogProps) {
  useOverlayLock();
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  // The latest onClose, without making the focus effect depend on it.
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

  useEffect(() => {
    const opener = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    const panel = panelRef.current;
    if (panel) {
      const target = initialFocusRef?.current ?? dialogFocusable(panel).find((el) => !el.hasAttribute('data-dialog-close')) ?? panel;
      target.focus();
    }
    return () => {
      // Back to what opened the dialog, if it is still on the page.
      if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus();
    };
    // Mount and unmount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      onCloseRef.current();
      return;
    }
    if (e.key !== 'Tab' || !panelRef.current) return;
    const items = dialogFocusable(panelRef.current);
    if (items.length === 0) {
      e.preventDefault();
      panelRef.current.focus();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement as HTMLElement | null;
    const inside = !!active && panelRef.current.contains(active) && active !== panelRef.current;
    if (e.shiftKey && (!inside || active === first)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (!inside || active === last)) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4" data-testid={testId ? `${testId}-layer` : undefined}>
      {/* The backdrop is a mouse convenience; Escape and the close button
          are the keyboard and screen-reader ways out. */}
      <div aria-hidden className="absolute inset-0 bg-slate-900/50" onClick={() => onCloseRef.current()} data-testid={testId ? `${testId}-backdrop` : undefined} />
      {/* The dialog owns its keyboard: Escape and the Tab trap. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        data-testid={testId}
        className={cn(
          'relative z-10 flex w-full flex-col bg-white shadow-2xl focus:outline-none',
          'max-h-[92dvh] rounded-t-[16px] sm:max-h-[85dvh] sm:rounded-[16px] pb-[env(safe-area-inset-bottom)] sm:pb-0',
          size === 'lg' ? 'sm:max-w-3xl' : 'sm:max-w-lg',
        )}
      >
        <div className="flex items-start gap-3 border-b border-slate-100 px-5 pt-4 pb-3">
          {media != null && (
            <span aria-hidden className="shrink-0 grid place-items-center w-10 h-10 rounded-[10px] bg-slate-100 text-[22px] leading-none">
              {media}
            </span>
          )}
          <div className="min-w-0 flex-1 pt-1">
            <h2 id={titleId} className="text-[16px] leading-[22px] font-semibold text-slate-900 [overflow-wrap:anywhere]">
              {title}
            </h2>
            {description && (
              <p id={descId} className="mt-0.5 text-[12px] leading-[17px] text-slate-500">
                {description}
              </p>
            )}
          </div>
          <IconButton icon={X} label={closeLabel} onClick={() => onCloseRef.current()} data-dialog-close="" className="-mr-2 -mt-1" />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-4">{children}</div>
        {footer && (
          <div className="flex flex-col-reverse gap-2 border-t border-slate-100 px-5 py-3 sm:flex-row sm:justify-end">{footer}</div>
        )}
      </div>
    </div>
  );
}
