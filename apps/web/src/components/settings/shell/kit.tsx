"use client";

/**
 * The Settings kit (redesign R1, 2026-12-04) — the controls every Settings
 * page is built from, so no page hand-rolls a button, a label or a switch.
 *
 *   Button      primary · secondary · danger
 *   Field       label, control, help, error — wired for screen readers
 *   TextInput / TextArea / SelectInput   the controls a Field holds
 *   ToggleRow   a switch with its label and help; applies at once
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
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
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
