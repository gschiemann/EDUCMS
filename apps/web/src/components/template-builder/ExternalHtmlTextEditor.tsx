"use client";

// Moved verbatim out of PropertiesPanel.tsx so it loads on demand (next/dynamic) instead of in the builder's main chunk.

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { isFromDocumentFrame } from '@/lib/board-message-source';
import { boardClickAnswered, holdBoardClick, waitingBoardClick, type BoardFieldClick } from './board-click-handoff';
import { isBindingToken, parseMenuBindings, slotOfField, type BoundField, type FieldBinding } from '@/lib/menu/resolve-menu-bindings';
import { PosSlotFieldChip, inlineBoardSlots } from './PosBoundBoardPanel';
import { useBuilderStore } from './useBuilderStore';
import { SelectField, TextField } from './field-controls';
import { ExternalLink, Eye, EyeOff, Link2, Plus, RotateCcw, Unlink, X as XIcon } from 'lucide-react';
import WALL_CLOCK_FIELDS from '@/lib/wall-clock-fields.json';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { AssetLibraryModal, AssetListPickerField, AssetPickerField, BOARD_TIMEZONES, PHOTO_FIT_OPTIONS, PhotoPlaybackFields, SettingNumber, SettingSelect, StyleableAreaField, StyleableField, ToggleField, photoOptions, prettyFieldLabel, prettySectionLabel, type FieldStyleMap } from './properties-panel-fields';

/** Controls in a board field row that take typed text. Colour swatches,
 *  checkboxes and sliders are inputs too, but typing into them does nothing. */
const BOARD_ROW_TEXT_ENTRY =
  'input:not([type=color]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]):not([type=hidden]),textarea,[contenteditable]:not([contenteditable="false"])';

/**
 * Put the caret in the panel row of the board part the operator clicked.
 * False when that row is not rendered (yet): the click then waits for it
 * (board-click-handoff.ts).
 */
function openBoardClickRow(key: string, kind: string | undefined): boolean {
  const safeKey = key.replace(/"/g, '');
  // kind:'media' is a value that can only come from a connected
  // source — a now-playing track, a provider, an audio zone. There
  // is no text row to jump to, and inventing one is the bug. Send
  // the operator to the integration picker instead: the fix has to
  // be reachable from the thing that is wrong.
  // The board reports `kind` from the attribute it found, and an
  // element marked BOTH `data-field` and `data-imgslot` reports
  // 'text' — but that photo is edited in the Images block, so its
  // text row does not exist. Try every lane for the key rather than
  // dropping the click on the floor (the "I clicked the photo and
  // nothing happened" half of the 2026-08-25 report).
  const lanes = kind === 'media'
    ? ['[data-edit-media]']
    : kind === 'action'
    ? [`[data-edit-action="${safeKey}"]`]
    : kind === 'video'
    ? [`[data-edit-video="${safeKey}"]`, `[data-edit-img="${safeKey}"]`, `[data-edit-field="${safeKey}"]`]
    : kind === 'img'
    ? [`[data-edit-img="${safeKey}"]`, `[data-edit-video="${safeKey}"]`, `[data-edit-field="${safeKey}"]`]
    : [`[data-edit-field="${safeKey}"]`, `[data-edit-img="${safeKey}"]`, `[data-edit-video="${safeKey}"]`];
  let row: HTMLElement | null = null;
  for (const sel of lanes) {
    try { row = document.querySelector(sel); } catch { row = null; }
    if (row) break;
  }
  if (!row) return false;
  row.scrollIntoView({ block: 'center', behavior: 'smooth' });
  // Prefer the control you type into. A text row renders its Hide
  // toggle before the input, so "first focusable in the row" put the
  // focus on Hide and the first Space or Enter removed the text from
  // the board. Rows with no text box (photo, video, action, media)
  // keep the old order.
  const input = (row.querySelector(BOARD_ROW_TEXT_ENTRY)
    ?? row.querySelector('input,textarea,select,button')) as HTMLElement | null;
  if (input) { try { input.focus({ preventScroll: true }); } catch { input.focus(); } }
  const el = row;
  const prev = el.style.outline;
  el.style.outline = '2px solid #06b6d4';
  el.style.outlineOffset = '2px';
  el.style.borderRadius = '8px';
  window.setTimeout(() => { el.style.outline = prev; el.style.outlineOffset = ''; }, 1500);
  return true;
}

/**
 * ── Is this packaged-board `data-field` really a PHOTO SLOT? ──────────
 *
 * Operator, 2026-08-25: *"when i select the image background of this
 * template it takes me to a free text field and not a new background
 * picker option."* They were on the fitness Soundfloor board, section
 * PROGRAM, field "Program · Image" — an empty single-line input where a
 * photo belongs. Every `[data-field]` a board declares renders as text,
 * because only `data-imgslot`/`data-img`/`data-slot` reach the image lane.
 *
 * TWO SIGNALS, AND THEY MUST AGREE — key tokens ALONE are catastrophic
 * here. A sweep of all 273 packaged boards found 178 `data-field` keys
 * carrying an image-ish token; 110 of them are `hero.eyebrow` /
 * `hero.deck` / `hero.lede` … where "hero" names the SECTION, not a
 * photo, and 27 are `theme.bg` holding a hex colour. Firing on the key
 * would have turned a third of the copy on every board into a photo
 * picker.
 *
 * So:
 *   1. THE LEAF decides, not the whole key. `hero.photo_url` → leaf
 *      `photo_url` ✓; `hero.eyebrow` → leaf `eyebrow` ✗. That one rule
 *      kills the entire `hero.*` false-positive class.
 *   2. THE VALUE has to agree. Empty (a photo slot the board paints in
 *      CSS) or an actual image reference — a URL, a path, an image file
 *      extension, a `data:image/…` URI. Anything with whitespace is
 *      prose and stays a text box, which is what keeps `program.posterUrl`
 *      ("MOBILITY / 042" — a caption wearing a URL-shaped key) and
 *      `foot.cover` ("None tonight") editable as words.
 *
 * Against the shipped boards this fires on exactly 6 fields — the two
 * `program.image` photo panels and the four `*.photo_url` bindings on the
 * hospitality flagship — and on zero text fields.
 *
 * VIDEO IS DELIBERATELY NOT HANDLED. The same sweep found ZERO video-ish
 * orphan `data-field`s, so a `kind="video"` branch would be a costume: no
 * board would exercise it, and dropping a video URL into a text node
 * paints the URL on the glass. Real `<video>` sources already declare
 * `data-videoslot` and get a proper picker.
 */
const IMAGEISH_LEAF_TOKENS = new Set([
  'image', 'images', 'img', 'photo', 'photos', 'picture', 'pic',
  'bg', 'background', 'logo', 'poster', 'hero',
  'thumb', 'thumbnail', 'avatar', 'headshot', 'artwork',
]);

const IMAGE_FILE_RE = /\.(jpe?g|png|webp|avif|gif|svg)(\?|#|$)/i;

/** Split a leaf into words: `photo_url` / `posterUrl` / `bg-image` → tokens. */
function leafTokens(leaf: string): string[] {
  return leaf
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((t) => t.toLowerCase());
}

/**
 * True when the field's CURRENT value reads as an image reference — or is
 * empty, which is how a board declares "the photo goes here" (the slot is
 * painted from CSS). A value containing whitespace is prose, full stop.
 */
function valueLooksLikeImage(value: string): boolean {
  const v = (value || '').trim();
  if (!v) return true;                       // empty slot — nothing to lose
  if (/^data:image\//i.test(v)) return true;
  if (/\s/.test(v)) return false;            // prose can never be a URL
  if (IMAGE_FILE_RE.test(v)) return true;
  return /^(https?:\/\/|\/)/i.test(v);       // absolute URL or site-root path
}

/**
 * Should this `data-field` render an asset picker instead of a text box?
 * BOTH signals must agree — see the note above for why either alone is a
 * regression.
 */
function isImageishField(key: string, currentValue: string): boolean {
  const parts = key.split('.');
  const leaf = parts[parts.length - 1] || '';
  if (!leafTokens(leaf).some((t) => IMAGEISH_LEAF_TOKENS.has(t))) return false;
  return valueLooksLikeImage(currentValue);
}

/**
 * ExternalHtmlTextEditor — make every data-field in a signage template
 * editable from the panel.
 *
 * The 80 signage / HS templates are self-contained HTML rendered in a
 * sandboxed iframe (no allow-same-origin), so we cannot reach into
 * them from React. Instead we fetch the template HTML (same-origin
 * static file in /public/templates), parse it with DOMParser, walk
 * every `[data-field]` to discover its key + default text, and render
 * an editable field per one. The operator's edits write to
 * cfg.textOverrides[fieldKey] — the ExternalHtmlWidget then encodes
 * that map into the `?text=` URL param, and the V2 brand shim inside
 * the iframe applies the overrides at first paint (both in the editor
 * preview and on every player at runtime).
 *
 * Style overrides flow through the same path: the StyleableField
 * wrapper threads `cfg._styles` (the shared schema HS widgets already
 * use; the editor's bottom-bar reads + writes this map). The widget's
 * URL-encoder picks up `_styles` and sends it as `?textStyles=`, so a
 * font-size or color change applied via the bottom bar is visible on
 * the iframe immediately AND propagates to every screen.
 *
 * Why fetch + parse instead of postMessage-bridge: the bridge approach
 * has a race condition (panel mounts before iframe → first message
 * lost). Static fetch + parse is deterministic — every data-field
 * shows up in the panel within ~50ms of the operator selecting the
 * EXTERNAL_HTML zone, regardless of iframe load order.
 */
// Button-wiring catalog — the operator-facing "When tapped…" choices. Each
// maps to a primitive the player's dispatchTouchAction already executes (with
// its http-only / no-private-IP / no-javascript: security gates). 'open-url'
// doubles as Phone (tel:) + Email (mailto:) since the dispatcher navigates
// those schemes directly.
const KIOSK_ACTION_TYPES: Array<{ value: string; label: string; targetPlaceholder?: string }> = [
  { value: '', label: '— Not wired (button does its normal thing) —' },
  { value: 'open-url', label: 'Open a web page / phone / email', targetPlaceholder: 'https://…  (or tel:+15551234567, mailto:hi@co.com)' },
  { value: 'webhook', label: 'Send a webhook (POS / CRM / Zapier)', targetPlaceholder: 'https://hooks.example.com/…' },
  { value: 'request-help', label: 'Notify staff (request help)', targetPlaceholder: 'Message title (optional)' },
  { value: 'play-video', label: 'Play a video', targetPlaceholder: 'Asset ID' },
  { value: 'show-overlay', label: 'Show an image / asset overlay', targetPlaceholder: 'Asset ID' },
  { value: 'goto-template', label: 'Switch to another template', targetPlaceholder: 'Template ID' },
  { value: 'reset-idle', label: 'Stay on screen (reset idle timer)' },
  { value: 'sound-toggle', label: 'Toggle sound on / off' },
];

function KioskActionRow({
  label,
  fieldKey,
  current,
  onChange,
  onFocus,
}: {
  label: string;
  fieldKey: string;
  current: { type: string; target?: string };
  onChange: (type: string, target: string) => void;
  onFocus?: () => void;
}) {
  const [target, setTarget] = useState(current.target || '');
  useEffect(() => { setTarget(current.target || ''); }, [current.target]);
  const meta = KIOSK_ACTION_TYPES.find((t) => t.value === current.type);
  const needsTarget = !!current.type && current.type !== 'reset-idle' && current.type !== 'sound-toggle';
  return (
    <div className="space-y-1" data-edit-action={fieldKey} onFocusCapture={onFocus}>
      <label className="block text-[10px] font-semibold text-slate-600">{label}</label>
      <select
        className="w-full text-[12px] rounded-md border border-slate-300 bg-white px-2 py-1.5"
        value={current.type}
        onChange={(e) => onChange(e.target.value, target)}
      >
        {KIOSK_ACTION_TYPES.map((t) => (
          <option key={t.value || 'none'} value={t.value}>{t.label}</option>
        ))}
      </select>
      {needsTarget && (
        <input
          // A URL, webhook or asset/template ID — except request-help's
          // message title, which is words.
          spellCheck={current.type === 'request-help' ? undefined : false}
          type="text"
          className="w-full text-[12px] rounded-md border border-slate-300 bg-white px-2 py-1.5"
          placeholder={meta?.targetPlaceholder || ''}
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          onBlur={() => onChange(current.type, target)}
        />
      )}
    </div>
  );
}

export function ExternalHtmlTextEditor({
  cfg,
  setField,
}: {
  cfg: any;
  setField: (patch: Record<string, any>) => void;
}) {
  const tB = useTranslations('builderPanel');
  const url = typeof cfg?.url === 'string' ? cfg.url.trim() : '';
  // AI Designer boards carry their HTML INLINE (cfg.html, srcdoc) — no url to
  // fetch. Discover fields from that string directly; static boards fetch url.
  const inlineHtml = typeof cfg?.html === 'string' ? cfg.html.trim() : '';
  const [nativeCarousels, setNativeCarousels] = useState(false);
  const [addImageSlot, setAddImageSlot] = useState<string | null>(null);
  // discoveredFields: ordered list of {key, defaultText, sectionKey}
  // null = still loading, [] = no fields (or fetch failed gracefully).
  const [discoveredFields, setDiscoveredFields] = useState<
    Array<{ key: string; defaultText: string; sectionKey: string; isShortish: boolean }> | null
  >(null);
  // G3 (§19) — discoveredImages: ordered list of swappable image slots.
  // Mirrors the text discovery but for images. Each entry is keyed by the
  // template's `data-img` attr (preferred / forward-compat) OR the existing
  // `data-widget="image-slot"` convention's `data-slot` value (38 such slots
  // ship across 17 templates today — verified in public/templates). null =
  // loading, [] = none.
  const [discoveredImages, setDiscoveredImages] = useState<
    Array<{ key: string; label: string; aspect: string }> | null
  >(null);
  // Video slots use a dedicated override map so the asset picker can enforce
  // video MIME types instead of pretending a clip is an image URL. Posters
  // remain image slots via data-posterslot and are edited independently.
  const [discoveredVideos, setDiscoveredVideos] = useState<
    Array<{ key: string; label: string; aspect: string }> | null
  >(null);
  // Button wiring (operator: "wire our touch content manager to each button").
  // discoveredActions: leaf buttons marked [data-action] that can fire a
  // PLATFORM touch-action (open-url, webhook, request-help, …). The shim posts
  // educms-action on tap in the player; the player runs it via dispatchTouchAction.
  const [discoveredActions, setDiscoveredActions] = useState<
    Array<{ key: string; label: string }> | null
  >(null);

  useEffect(() => {
    if (!url && !inlineHtml) {
      setDiscoveredFields([]);
      setDiscoveredImages([]); setDiscoveredVideos([]); setDiscoveredActions([]);
      return;
    }
    let cancelled = false;
    setDiscoveredFields(null);
    setDiscoveredImages(null); setDiscoveredVideos(null); setDiscoveredActions(null);
    // Inline (AI Designer) → parse cfg.html directly; url board → fetch it.
    const htmlSource: Promise<string> = inlineHtml
      ? Promise.resolve(inlineHtml)
      : fetch(url, { credentials: 'omit' }).then((res) => (res.ok ? res.text() : ''));
    htmlSource
      .then((html) => {
        if (cancelled) return;
        if (!html) {
          setDiscoveredFields([]);
          setDiscoveredImages([]); setDiscoveredVideos([]); setDiscoveredActions([]);
          return;
        }
        try {
          const doc = new DOMParser().parseFromString(html, 'text/html');
          setNativeCarousels(doc.documentElement.dataset.nativeCarousels === 'true');
          const seen = new Set<string>();
          const out: Array<{ key: string; defaultText: string; sectionKey: string; isShortish: boolean }> = [];
          const nodes = doc.querySelectorAll('[data-field]');
          nodes.forEach((el) => {
            const key = (el as HTMLElement).getAttribute('data-field');
            if (!key || seen.has(key)) return;
            seen.add(key);
            // Use the FIRST text node only — many fields wrap nested
            // child elements (e.g. <small>) we don't want to flatten
            // into the editable text. Falls back to textContent for
            // simple leaf elements.
            let defaultText = '';
            for (let i = 0; i < el.childNodes.length; i++) {
              const c = el.childNodes[i];
              if (c.nodeType === 3) {
                defaultText = (c.textContent || '').trim();
                if (defaultText) break;
              }
            }
            if (!defaultText) defaultText = (el.textContent || '').trim();
            const dotIdx = key.indexOf('.');
            const sectionKey = dotIdx > 0 ? key.slice(0, dotIdx) : key;
            const isShortish = defaultText.length < 60;
            out.push({ key, defaultText, sectionKey, isShortish });
          });
          setDiscoveredFields(out);

          // G3 — image-slot discovery. The shipped templates mark a
          // replaceable photo with `data-widget="image-slot"` + a unique
          // `data-slot="<key>"`; we ALSO honor a literal `data-img="<key>"`
          // (forward-compat). Key precedence: data-img → data-slot. The
          // shim (inject-shim-v2.cjs) applies the override to the element
          // with the matching key, so editor key === render key === shim key.
          const imgSeen = new Set<string>();
          const imgOut: Array<{ key: string; label: string; aspect: string }> = [];
          // Flagship templates mark a photo slot with `data-imgslot="<key>"`
          // and hold its URL in that element's own `data-img` attr (the
          // template paints it). So data-imgslot wins as the KEY; for the older
          // convention, data-slot / data-img IS the key. (V4 shim applies by
          // the same precedence.)
          const imgNodes = doc.querySelectorAll('[data-imgslot],[data-posterslot],[data-img],[data-widget="image-slot"]');
          imgNodes.forEach((el) => {
            const e = el as HTMLElement;
            const key = e.getAttribute('data-imgslot') || e.getAttribute('data-posterslot') || e.getAttribute('data-slot') || e.getAttribute('data-img') || '';
            if (!key || imgSeen.has(key)) return;
            imgSeen.add(key);
            // Friendly label: the slot's caption text (e.g. "Group portrait"),
            // else the key humanized.
            const lblNode = e.querySelector('.lbl, .label, figcaption');
            const label = (lblNode?.textContent || '').trim() || prettyFieldLabel(key);
            const aspect = e.getAttribute('data-aspect') || '';
            imgOut.push({ key, label, aspect });
          });
          setDiscoveredImages(imgOut);

          // First-class replaceable video sources. A template marks the
          // playable <video> (or its <source>) with data-videoslot. The poster
          // is intentionally a separate data-posterslot image hook so schools
          // can replace either asset without coupling the two.
          const videoSeen = new Set<string>();
          const videoOut: Array<{ key: string; label: string; aspect: string }> = [];
          doc.querySelectorAll('[data-videoslot]').forEach((el) => {
            const e = el as HTMLElement;
            const key = e.getAttribute('data-videoslot') || '';
            if (!key || videoSeen.has(key)) return;
            videoSeen.add(key);
            const lblNode = e.querySelector('.lbl, .label, figcaption');
            const label = (lblNode?.textContent || '').trim() || prettyFieldLabel(key);
            const aspect = e.getAttribute('data-aspect') || '';
            videoOut.push({ key, label, aspect });
          });
          setDiscoveredVideos(videoOut);

          // Button wiring — discover [data-action] leaf buttons. Static parse,
          // same as text/images. The button's own text is the friendly label.
          const actSeen = new Set<string>();
          const actOut: Array<{ key: string; label: string }> = [];
          doc.querySelectorAll('[data-action]').forEach((el) => {
            const e = el as HTMLElement;
            const key = e.getAttribute('data-action') || '';
            if (!key || actSeen.has(key) || e.closest('#venueos-fields')) return;
            actSeen.add(key);
            const label = (e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40) || prettyFieldLabel(key);
            actOut.push({ key, label });
          });
          setDiscoveredActions(actOut);
        } catch {
          setDiscoveredFields([]);
          setDiscoveredImages([]); setDiscoveredVideos([]); setDiscoveredActions([]);
        }
      })
      .catch(() => {
        if (!cancelled) { setDiscoveredFields([]); setDiscoveredImages([]); setDiscoveredVideos([]); setDiscoveredActions([]); }
      });
    return () => { cancelled = true; };
  }, [url, inlineHtml]);

  // 2026-06-01 — board → panel "hot zones" (the operator's actual ask:
  // "click a section and have it jump to the editable area"). The board
  // lives in a sandboxed null-origin iframe, so clicks can't bubble to
  // React — instead the in-board shim posts {type:'educms-field-click',
  // key, kind} out when an editable element is clicked, and we scroll +
  // focus the matching field row here. We also flip the iframe into edit
  // mode (enables its hover hot-zones + click reporting) the moment this
  // editor mounts, and re-arm it whenever the iframe announces it
  // (re)loaded via {type:'educms-ready'} — covering the remount-on-edit
  // race. Edit mode is NEVER sent on the player, so a live sign stays
  // non-interactive.
  //
  // MUST stay ABOVE the early-returns below (loading / no-fields guards):
  // a hook placed after a conditional return runs a different number of
  // times across renders → "Rendered more hooks than during the previous
  // render" → the whole builder route crashes the moment field discovery
  // completes. (Regression fixed 2026-06-01 after the Domino's board
  // crash on Customize.)
  useEffect(() => {
    const base = url.split('?')[0];
    const sendEditMode = () => {
      try {
        document.querySelectorAll('iframe[title="Signage template"],iframe[title="AI-designed signage board"]').forEach((f) => {
          const fr = f as HTMLIFrameElement;
          try {
            if (base && fr.src && !fr.src.includes(base)) return;
            fr.contentWindow?.postMessage({ type: 'educms-edit-mode', on: true }, '*');
          } catch { /* detached — ignore */ }
        });
      } catch { /* no-op */ }
    };
    const onMsg = (e: MessageEvent) => {
      // H-9 (2026-10-11): only a frame in THIS document (or the builder's own
      // replay) — never another window that holds a reference to ours.
      if (!isFromDocumentFrame(e)) return;
      const d = e.data as { type?: string; key?: string; kind?: string } | null;
      if (!d || typeof d !== 'object') return;
      if (d.type === 'educms-ready') {
        try { (e.source as Window | null)?.postMessage({ type: 'educms-edit-mode', on: true }, '*'); } catch { /* ignore */ }
        return;
      }
      if (d.type === 'educms-field-click' && typeof d.key === 'string') {
        // Its row may not be rendered yet (this editor is still reading the
        // board): then the click waits, and the effect below answers it.
        if (openBoardClickRow(d.key, d.kind)) boardClickAnswered(d);
        else holdBoardClick(d as BoardFieldClick);
      }
    };
    window.addEventListener('message', onMsg);
    sendEditMode();
    const t1 = window.setTimeout(sendEditMode, 400);
    const t2 = window.setTimeout(sendEditMode, 1200);
    return () => { window.removeEventListener('message', onMsg); window.clearTimeout(t1); window.clearTimeout(t2); };
  }, [url]);

  // The rows are rendered (or changed): answer the click that was waiting for
  // one of them — made while this editor was still reading the board, or
  // before it was mounted at all. Runs after the commit, so a row the lists
  // below produce is in the document. (Above the early returns, like the
  // effect before it.)
  useEffect(() => {
    const click = waitingBoardClick();
    if (click && openBoardClickRow(click.data.key, click.data.kind)) boardClickAnswered(click.data);
  }, [discoveredFields, discoveredImages, discoveredVideos, discoveredActions]);

  // Pull current overrides + styles map. textOverrides is the canonical
  // per-key string map (what the V2 shim applies); _styles is the
  // canonical per-key inline-style map (HS schema, also applied by the
  // V2 shim via the textStyles URL param).
  const textOverrides: Record<string, string> =
    (cfg?.textOverrides && typeof cfg.textOverrides === 'object') ? cfg.textOverrides : {};
  const styles: FieldStyleMap =
    (cfg?._styles && typeof cfg._styles === 'object') ? (cfg._styles as FieldStyleMap) : {};
  // G3 — imageOverrides: per-slot URL map the V2 shim applies as
  // background-image / src on the matching [data-img]/[data-slot] element.
  // An image slot holds ONE url or a LIST — a list rotates on the board
  // (EDUCMS-SHIM-V13). Legacy configs are all strings, so everything reads
  // through `imageList` / writes through `setImageList`.
  const imageOverrides: Record<string, string | string[]> =
    (cfg?.imageOverrides && typeof cfg.imageOverrides === 'object') ? cfg.imageOverrides : {};
  const imageList = (key: string): string[] => {
    const v = imageOverrides[key];
    if (typeof v === 'string') return v ? [v] : [];
    if (Array.isArray(v)) return v.filter((x) => typeof x === 'string' && x.trim());
    if (nativeCarousels) {
      try {
        const value = JSON.parse(textOverrides[`media.${key}.slides`] ?? discoveredFields?.find((f) => f.key === `media.${key}.slides`)?.defaultText ?? '[]');
        return Array.isArray(value) ? value.filter((url): url is string => typeof url === 'string' && !!url.trim()) : [];
      } catch { return []; }
    }
    return [];
  };
  const videoOverrides: Record<string, string> =
    (cfg?.videoOverrides && typeof cfg.videoOverrides === 'object') ? cfg.videoOverrides : {};

  // AI Designer boards have no url (inline srcdoc) — only show the "pick a
  // template" placeholder when there's NEITHER a url NOR inline html. Without
  // the inlineHtml escape, designer boards short-circuit here and the
  // discovered fields below never render (the 2026-06-29 "0 editable rows" bug).
  if (!url && !inlineHtml) {
    return (
      <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-500">
        Pick a template above to expose its editable text.
      </div>
    );
  }
  if (discoveredFields === null || discoveredImages === null || discoveredVideos === null || discoveredActions === null) {
    return (
      <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-500">
        Scanning template…
      </div>
    );
  }
  if (discoveredFields.length === 0 && discoveredImages.length === 0 && discoveredVideos.length === 0 && discoveredActions.length === 0) {
    return (
      <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-800">
        This template has no editable text, image, or video hooks yet. Recolor / restyle via the controls below; we&apos;ll add inline editing to this template in a future update.
      </div>
    );
  }

  // ── Repeating groups (2026-08-25) ────────────────────────────────
  // Operator: "if i want to add a 4th event i should be able to and the
  // cards resize… they need to just work no matter what the user is
  // trying to do."
  //
  // A board that ships `event.0.name` … `event.2.name` already declares
  // a list; nothing extra has to be marked up. Count the contiguous
  // indices per prefix and that is the authored length. The shim grows
  // or shrinks the real DOM (see EDUCMS-SHIM-V11) and distributes the
  // height across however many rows there are.
  const repeatGroups: Array<{ group: string; authored: number; leaves: string[] }> = [];
  {
    const byGroup: Record<string, { idx: Set<number>; leaves: Set<string> }> = {};
    for (const f of discoveredFields) {
      const m = /^([A-Za-z][\w-]*)\.(\d+)\.(.+)$/.exec(f.key);
      if (!m) continue;
      const g = (byGroup[m[1]] ||= { idx: new Set(), leaves: new Set() });
      g.idx.add(Number(m[2]));
      g.leaves.add(m[3]);
    }
    for (const [group, g] of Object.entries(byGroup)) {
      const idx = [...g.idx].sort((a, b) => a - b);
      if (idx.length < 2) continue;
      // Contiguous only — a gap means these are not one list.
      if (idx.some((n, i) => i > 0 && n !== idx[i - 1] + 1)) continue;
      repeatGroups.push({ group, authored: idx.length, leaves: [...g.leaves] });
    }
  }
  const repeatCounts: Record<string, number> =
    (cfg?.repeatCounts && typeof cfg.repeatCounts === 'object') ? cfg.repeatCounts as Record<string, number> : {};

  // A row the operator just added has no fields in the board HTML — it is
  // cloned at render time — so synthesize its keys here. Without this you
  // can add a 4th event and have nothing to type into it.
  const fieldsWithAddedRows = (() => {
    const extra: typeof discoveredFields = [];
    for (const rg of repeatGroups) {
      const want = repeatCounts[rg.group];
      if (typeof want !== 'number' || want <= rg.authored) continue;
      const base = discoveredFields.find((f) => f.key.startsWith(`${rg.group}.`));
      const firstIdx = base ? Number(/^[^.]+\.(\d+)\./.exec(base.key)?.[1] ?? 0) : 0;
      for (let n = rg.authored; n < want; n += 1) {
        for (const leaf of rg.leaves) {
          const key = `${rg.group}.${firstIdx + n}.${leaf}`;
          if (discoveredFields.some((f) => f.key === key)) continue;
          extra.push({ key, defaultText: '', sectionKey: rg.group, isShortish: true });
        }
      }
    }
    return extra.length ? [...discoveredFields, ...extra] : discoveredFields;
  })();

  // A photo slot is edited ONCE, in the Images block above.
  //
  // 14 boards mark the same element with BOTH `data-field="hero.photo_url"`
  // AND `data-widget="image-slot"`, so the operator got a real picker under
  // Images *and* a bare text box for the same photo further down — two
  // controls for one thing, one of which does nothing useful. The slot
  // lanes own those keys; the text lane skips them.
  const mediaSlotKeys = new Set<string>([
    ...discoveredImages.map((i) => i.key),
    ...discoveredVideos.map((v) => v.key),
    ...(nativeCarousels ? discoveredImages.filter((img) => /\.qr$/.test(img.key)).map((img) => img.key.replace(/\.qr$/, '.url')) : []),
  ]);

  // Group by sectionKey so a 70-field template (QSR drive-thru) shows
  // sections instead of a 70-row flat list.
  const sections: Record<string, typeof discoveredFields> = {};
  for (const f of fieldsWithAddedRows) {
    if (mediaSlotKeys.has(f.key)) continue;
    if (!sections[f.sectionKey]) sections[f.sectionKey] = [];
    sections[f.sectionKey].push(f);
  }
  // ── Board settings (2026-08-21) — operator: "the time and date on these
  // templates has way too many fields and the time zone is free text…"
  // The boards' hidden config spans (clock / carousel / video / media /
  // motion) are real data-fields, so they rendered as a wall of cryptic
  // free-text inputs. They are CONFIGURATION, not copy: pull the exact keys
  // out of the generic sections and render curated controls (dropdowns,
  // checkboxes, numbers) below. Everything still writes the same
  // textOverrides transport the boards already read — no new protocol.
  // Unknown keys under those prefixes (e.g. a visible `video.status` label)
  // stay in the generic list untouched.
  const cfgDefaults: Record<string, string> = {};
  for (const sec of Object.keys(sections)) {
    const kept: typeof discoveredFields = [];
    for (const f of sections[sec]) {
      if (BOARD_CONFIG_KEYS.has(f.key) || (nativeCarousels && (/^media\..+\.(slides|mode|fit|position|alt)$/.test(f.key) || f.key === 'carousel.transition'))) cfgDefaults[f.key] = f.defaultText;
      else kept.push(f);
    }
    if (kept.length) sections[sec] = kept;
    else delete sections[sec];
  }
  const sectionOrder = Object.keys(sections);
  const hasCfg = (k: string) => k in cfgDefaults;

  const setOverride = (key: string, value: string, defaultText: string) => {
    const next = { ...textOverrides };
    // AN EMPTY FIELD IS A VALUE, NOT A RESET.
    //
    // This used to delete the override when the input went empty, on the
    // theory that clearing a field is how you ask for the template's own
    // copy back. In practice it made a field impossible to retype: the
    // input renders `textOverrides[key] ?? defaultText`, so the instant
    // you deleted the LAST character the override vanished and the
    // original copy sprang back into both the input and the board. You
    // could never get to an empty box to type your own name into.
    // (Reported on the worship welcome board: deleting the church name
    // one letter at a time, then watching the old name reappear.)
    //
    // Empty now means empty. Typing the template's own text back still
    // clears the override — that genuinely IS the uncustomized state, and
    // it keeps the config free of no-op entries — and the Reset control
    // on each row restores the original copy for anyone who wants it.
    if (value === defaultText) {
      delete next[key];
    } else {
      next[key] = value;
    }
    setField({ textOverrides: Object.keys(next).length ? next : undefined });
  };
  /** Put a field back to the copy the template ships with. */
  const resetOverride = (key: string) => {
    const next = { ...textOverrides };
    delete next[key];
    setField({ textOverrides: Object.keys(next).length ? next : undefined });
  };
  // Board-settings writes. One PATCH → one setField commit: the naive
  // "call setOverride twice" would build both `next` maps from the SAME
  // stale textOverrides prop inside a single event handler, and the second
  // write would silently drop the first (the time-style control writes
  // clock.mode AND clock.hour12 together). Values equal to the board's own
  // default are removed, so untouched settings never bloat the config.
  const setCfgMany = (patch: Record<string, string>) => {
    const next = { ...textOverrides };
    const mediaStyles = { ...cfg.mediaStyles };
    for (const [k, v] of Object.entries(patch)) {
      const dflt = cfgDefaults[k] ?? '';
      if (v === dflt || (!v && !(nativeCarousels && /^media\..+\.alt$/.test(k)))) delete next[k];
      else next[k] = v;
      const mediaFit = /^media\.(.+)\.fit$/.exec(k);
      if (mediaFit && ['contain', 'cover', 'fill'].includes(v)) mediaStyles[mediaFit[1]] = { ...mediaStyles[mediaFit[1]], fit: v };
    }
    setField({ textOverrides: Object.keys(next).length ? next : undefined, ...(Object.keys(mediaStyles).length ? { mediaStyles } : {}) });
  };
  const cfgVal = (k: string, fb = ''): string => {
    const mediaFit = /^media\.(.+)\.fit$/.exec(k);
    return (mediaFit ? cfg.mediaStyles?.[mediaFit[1]]?.fit : undefined) ?? textOverrides[k] ?? cfgDefaults[k] ?? fb;
  };
  const cfgOn = (k: string, fb = 'yes'): boolean => !BOARD_OFFISH.test(cfgVal(k, fb) || fb);
  const nativeImageRotates = (key: string): boolean => {
    if (!cfgOn('carousel.autoplay')) return false;
    const mode = textOverrides[`media.${key}.mode`];
    if (mode !== undefined) return mode === 'carousel';
    // The adapter automatically rotates an uploaded list unless the operator
    // explicitly selected single-image mode. Reflect that same rule here.
    if (key in imageOverrides) return imageList(key).length > 1;
    return cfgVal(`media.${key}.mode`, 'carousel') === 'carousel';
  };
  const clockStyle: 'live12' | 'live24' | 'fixed' =
    /^(manual|static)$/i.test(cfgVal('clock.mode', 'live')) ? 'fixed'
      : BOARD_OFFISH.test(cfgVal('clock.hour12', 'yes')) ? 'live24' : 'live12';
  const setStylesMap = (s: FieldStyleMap) => {
    setField({ _styles: Object.keys(s).length ? s : undefined });
  };
  // E6 — hide/show a field on the rendered board (CRUSH Wave E, 2026-07-03).
  // THE BUG: clearing a field's text via setOverride deletes its
  // textOverrides entry, so the BOARD'S OWN DEFAULT COPY resurfaces — an
  // operator had no way to actually blank an element. FIX: toggle
  // `styles[key].hidden` in the SAME `_styles` override map the color/
  // font-size controls already write. The packaged-board shim
  // (inject-shim-v2.cjs EDUCMS-SHIM-V7) reads that key and sets
  // `display:none` (or clears it back to the template's own CSS) — no new
  // transport, no new postMessage type, reversible with one more click.
  const toggleFieldHidden = (key: string) => {
    const current = styles[key] || {};
    const next: FieldStyleMap = { ...styles };
    if (current.hidden) {
      // Un-hide: drop the whole per-field entry if hidden was the only
      // override set, else just clear the hidden flag.
      const { hidden: _drop, ...rest } = current;
      if (Object.keys(rest).length) next[key] = rest;
      else delete next[key];
    } else {
      next[key] = { ...current, hidden: true };
    }
    setStylesMap(next);
  };
  // G3 — set / clear a per-slot image override. Empty value removes the
  // key so the template's own placeholder shows through again.
  const setImageOverride = (key: string, value: string) => {
    const next = { ...imageOverrides };
    if (!value || !value.trim()) delete next[key];
    else next[key] = value.trim();
    setField({ imageOverrides: Object.keys(next).length ? next : undefined });
  };
  /** Write a slot's whole list. One url is stored as a plain string so a
   *  single-image slot's config is byte-identical to before this existed. */
  const setImageList = (key: string, list: string[]) => {
    const clean = list.map((x) => (x || '').trim()).filter(Boolean);
    const next = { ...imageOverrides };
    if (clean.length === 0 && !nativeCarousels) delete next[key];
    else if (clean.length === 0) next[key] = [];
    else if (clean.length === 1) next[key] = clean[0];
    else next[key] = clean;
    setField({ imageOverrides: Object.keys(next).length ? next : undefined, ...(nativeCarousels ? { textOverrides: { ...textOverrides, [`media.${key}.slides`]: JSON.stringify(clean) } } : {}) });
  };
  const setVideoOverride = (key: string, value: string) => {
    const next = { ...videoOverrides };
    if (!value || !value.trim()) delete next[key];
    else next[key] = value.trim();
    setField({ videoOverrides: Object.keys(next).length ? next : undefined });
  };

  // Button wiring — per-[data-action] platform action map. Stored as
  // actionOverrides[key] = { type, target? }; WidgetRenderer encodes it as
  // ?actions=, the shim posts educms-action on tap, the player runs it via
  // dispatchTouchAction. Empty type clears the wiring (button reverts to its
  // own kiosk behavior). 'open-url' with a tel:/mailto: target = phone/email.
  const actionOverrides: Record<string, { type: string; target?: string }> =
    (cfg?.actionOverrides && typeof cfg.actionOverrides === 'object') ? cfg.actionOverrides : {};
  const setActionOverride = (key: string, type: string, target: string) => {
    const next = { ...actionOverrides };
    if (!type) {
      delete next[key];
    } else {
      const needsTarget = !['reset-idle', 'sound-toggle'].includes(type);
      next[key] = needsTarget && target.trim() ? { type, target: target.trim() } : { type };
    }
    setField({ actionOverrides: Object.keys(next).length ? next : undefined });
  };

  // ── 2026-05-29 — BYO field-binding to a live POS item ──────────────
  // A BYO / signage template's text field can be BOUND to a specific
  // catalog item so it auto-fills the live (per-location) value: its price,
  // name, or an in-stock flag. The binding is stored in
  // cfg.posItemBindings[fieldKey] = { externalId, field }, and the SCREEN
  // resolves it against its own location's live menu
  // (lib/menu/resolve-menu-bindings.ts, called from ExternalHtmlWidget).
  //
  // 2026-09-23 — this used to ALSO write a `{{pos.item:<id>.<field>}}` token
  // into textOverrides "for the server to resolve". Nothing ever resolved it:
  // with no menu the literal token reached the glass. No token is written any
  // more; one saved by an older builder is still READ as a binding (so it
  // shows as a chip, never as a text box holding the token), is stripped from
  // everything a board is sent, and is removed the next time that field is
  // bound or unbound here.
  // POS "connected" for THIS board — the per-field bind control is an
  // OVERRIDE that only appears once the top-level "Driven by: POS" toggle is on
  // (cfg.posSync). Mirrors the CTS model (auto-map first; override only if the
  // name-match is wrong) instead of cluttering every field with a bind control
  // even when no POS is connected (operator: "stop reinventing the wheel").
  const posSyncOn = (cfg as Record<string, unknown> | null)?.posSync === true
    || (cfg as Record<string, unknown> | null)?.dataSource === 'POS';
  const fieldBindings: Record<string, FieldBinding> = parseMenuBindings(cfg?.posItemBindings, textOverrides).fields;
  // A kept POS-bound AI board's rows (`item.N` → POS id) — inline boards only;
  // a packaged board with its own runtime resolves its slots itself.
  const boundRowSlots: Record<string, string> = inlineBoardSlots(cfg);
  const setPosBinding = (key: string, binding: FieldBinding | null) => {
    // Every other entry — a row slot, another field — is kept as saved.
    const nextBindings: Record<string, unknown> =
      (cfg?.posItemBindings && typeof cfg.posItemBindings === 'object' && !Array.isArray(cfg.posItemBindings))
        ? { ...(cfg.posItemBindings as Record<string, unknown>) }
        : {};
    const nextOverrides = { ...textOverrides };
    // A legacy token for this field never survives a bind or an unbind.
    if (isBindingToken(nextOverrides[key])) delete nextOverrides[key];
    // Unbind: the field goes back to the template's copy (or whatever the
    // operator types next). Bind: the screen fills it from the live menu.
    if (!binding) delete nextBindings[key];
    else nextBindings[key] = { externalId: binding.externalId, field: binding.field };
    setField({
      posItemBindings: Object.keys(nextBindings).length ? nextBindings : undefined,
      textOverrides: Object.keys(nextOverrides).length ? nextOverrides : undefined,
    });
  };

  // 2026-06-01 — click-to-locate ("hot zones"). Operator: "there are no hot
  // zones on the template so it doesnt move to the area i click to edit."
  // When a field/image row gets focus, postMessage the field key into the
  // template iframe (matched by src) where the shim's highlightField()
  // scrolls to + flashes that exact element. Sandboxed allow-scripts frames
  // still receive postMessage (null origin), so this works in the editor
  // preview AND on any player. No-op for templates whose shim predates the
  // educms-highlight handler — safe to call unconditionally.
  const pingHighlight = (key: string) => {
    if (!key) return;
    const st = useBuilderStore.getState();
    const id = st.selectedIds.length === 1 ? st.selectedIds[0] : null;
    const owner = Array.from(document.querySelectorAll<HTMLIFrameElement>('[data-canvas-media-fields]')).find(frame => frame.closest<HTMLElement>('[data-zone-id]')?.dataset.zoneId === id);
    if (owner) {
      try {
        const field = (JSON.parse(owner.dataset.canvasMediaFields || '[]') as import('./types').BoardMediaField[]).find(field => field.key === key);
        if (field) st.setActiveMediaField(field);
      } catch { /* A detached frame cannot provide a media selection. */ }
    }
    const base = url.split('?')[0];
    try {
      document.querySelectorAll('iframe[title="Signage template"]').forEach((f) => {
        const fr = f as HTMLIFrameElement;
        try {
          if (base && fr.src && !fr.src.includes(base)) return;
          fr.contentWindow?.postMessage({ type: 'educms-highlight', key }, '*');
        } catch { /* detached / cross-origin — ignore */ }
      });
    } catch { /* no-op */ }
  };

  return (
    <div className="space-y-3">
      {discoveredVideos.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white/70 p-3 space-y-2">
          <div className="text-[10px] font-bold text-indigo-500 uppercase tracking-widest border-b border-slate-200 pb-1">
            Videos
          </div>
          {discoveredVideos.map((vid) => (
            <div
              key={`video:${vid.key}`}
              data-edit-video={vid.key}
              onFocusCapture={() => pingHighlight(vid.key)}
              onClickCapture={() => pingHighlight(vid.key)}
            >
              <AssetPickerField
                label={vid.aspect ? `${vid.label} (${vid.aspect})` : vid.label}
                kind="video"
                value={videoOverrides[vid.key] || ''}
                onChange={(v) => setVideoOverride(vid.key, v)}
              />
            </div>
          ))}
        </div>
      )}
      {addImageSlot && <AssetLibraryModal kind="image" multi onPick={(url) => { setImageList(addImageSlot, [...imageList(addImageSlot), url]); setAddImageSlot(null); }} onPickMulti={(urls) => {
        setImageList(addImageSlot, [...imageList(addImageSlot), ...urls]);
        setAddImageSlot(null);
      }} onClose={() => setAddImageSlot(null)} />}
      {/* G3 — image slots. Rendered first so a hero photo is the operator's
          top edit. AssetPickerField supports both the asset library AND a
          pasted URL (its built-in URL input), satisfying the §19 "asset
          picker OR URL paste" requirement. */}
      {discoveredImages.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white/70 p-3 space-y-2">
          <div className="text-[10px] font-bold text-indigo-500 uppercase tracking-widest border-b border-slate-200 pb-1">
            Images
          </div>
      {nativeCarousels && hasCfg('carousel.intervalSeconds') && (
        <div className="space-y-2 pb-3 border-b border-slate-200">
          <div className="text-[10px] font-bold text-indigo-500 uppercase tracking-widest border-b border-slate-200 pb-1">{tB('photoPlayback')}</div>
          <PhotoPlaybackFields seconds={cfgVal('carousel.intervalSeconds', '7')} transition={cfgVal('carousel.transition', 'fade')}
            onSeconds={(value) => setCfgMany({ 'carousel.intervalSeconds': String(Math.max(1, parseInt(value) || 7)) })}
            onTransition={(value) => setCfgMany({ 'carousel.transition': value })} />
        </div>
      )}
          {discoveredImages.map((img) => {
            // A QR slot (key contains "qr", e.g. scan.qr / product.qr) gets the
            // paste-a-URL → auto-generate control, plus the normal picker as a
            // manual fallback (upload your own QR image).
            const isQr = /(^|[.\-_])qr([.\-_]|$)|qrcode/i.test(img.key);
            return (
              <div
                key={`img:${img.key}`}
                data-edit-img={img.key}
                onFocusCapture={() => pingHighlight(img.key)}
                onClickCapture={() => pingHighlight(img.key)}
                className="space-y-2"
              >
                {isQr && !nativeCarousels && (
                  <QrUrlField
                    label={`${img.label} — from a link`}
                    value={imageList(img.key)[0] || ''}
                    onChange={(v) => setImageOverride(img.key, v)}
                  />
                )}
                {nativeCarousels && isQr ? (
                  <TextField label={tB('qrDestination')} value={textOverrides[img.key.replace(/\.qr$/, '.url')] ?? discoveredFields.find(field => field.key === img.key.replace(/\.qr$/, '.url'))?.defaultText ?? ''}
                    onChange={(value) => { const key = img.key.replace(/\.qr$/, '.url'); setOverride(key, value, discoveredFields.find(field => field.key === key)?.defaultText ?? ''); }} />
                ) : nativeCarousels && !/logo/i.test(img.key) ? (
                  <>
                    <AssetListPickerField label={img.label} kind="image" value={imageList(img.key)} onChange={(urls) => setImageList(img.key, urls)} />
                    <SelectField label={tB('imageFit')} value={cfgVal(`media.${img.key}.fit`, '') || (img.key === 'home.plan' ? 'contain' : 'cover')}
                      options={photoOptions(tB, PHOTO_FIT_OPTIONS)} onChange={(value) => setCfgMany({ [`media.${img.key}.fit`]: value })} />
                    {imageList(img.key).length > 1 && <ToggleField label={tB('rotatePhotos')} value={nativeImageRotates(img.key)} onChange={(rotate) => setCfgMany({ [`media.${img.key}.mode`]: rotate ? 'carousel' : 'single', ...(rotate ? { 'carousel.autoplay': 'yes' } : {}) })} />}
                  </>
                ) : (
                  <AssetPickerField
                    label={isQr ? 'Or pick a QR image' : img.aspect ? `${img.label} (${img.aspect})` : img.label}
                    kind="image" value={imageList(img.key)[0] || ''}
                    onChange={(value) => setImageList(img.key, [value, ...imageList(img.key).slice(1)])} />
                )}
                {nativeCarousels && !isQr && <details className="text-[11px] text-slate-500">
                  <summary className="cursor-pointer font-semibold">{tB('advancedImage')}</summary>
                  <div className="mt-2 space-y-2">
                    {/logo/i.test(img.key) && <SelectField label={tB('imageFit')} value={cfgVal(`media.${img.key}.fit`, '') || 'contain'} options={photoOptions(tB, PHOTO_FIT_OPTIONS)} onChange={(value) => setCfgMany({ [`media.${img.key}.fit`]: value })} />}
                    <TextField label={tB('altText')} value={cfgVal(`media.${img.key}.alt`, '')} onChange={(value) => setCfgMany({ [`media.${img.key}.alt`]: value })} />
                    <SelectField label={tB('imageFocus')} value={cfgVal(`media.${img.key}.position`, '')} options={[[ '', tB('focus.template') ], [ 'center', tB('focus.center') ], [ 'left center', tB('focus.left') ], [ 'right center', tB('focus.right') ], [ 'center top', tB('focus.top') ], [ 'center bottom', tB('focus.bottom') ]]} onChange={(value) => setCfgMany({ [`media.${img.key}.position`]: value })} />
                  </div>
                </details>}
                {/* A slot takes a LIST if the operator wants one — the board
                    rotates through it. QR codes are excluded: a rotating QR is
                    a QR nobody can scan. */}
                {!nativeCarousels && !isQr && imageList(img.key).slice(1).map((url, i) => (
                  <div key={`${img.key}-extra-${i}`} className="flex items-end gap-1.5">
                    <div className="flex-1 min-w-0">
                      <AssetPickerField
                        label={`Then show (${i + 2})`}
                        kind="image"
                        value={url}
                        onChange={(v) => {
                          const list = imageList(img.key).slice();
                          list[i + 1] = v;
                          setImageList(img.key, list);
                        }}
                      />
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove image ${i + 2} from ${img.label}`}
                      onClick={() => setImageList(img.key, imageList(img.key).filter((_, n) => n !== i + 1))}
                      className="mb-1 w-7 h-7 shrink-0 rounded-md border border-slate-300 text-slate-500 hover:border-rose-300 hover:text-rose-600"
                    >
                      &times;
                    </button>
                  </div>
                ))}
                {!nativeCarousels && !isQr && imageList(img.key).length > 0 && (
                  <button
                    type="button"
                    onClick={() => setAddImageSlot(img.key)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:underline"
                  >
                    <Plus className="w-3 h-3" /> Add another image
                    {imageList(img.key).length > 1 && (
                      <span className="font-normal text-slate-400">
                        &nbsp;&middot; {imageList(img.key).length} rotating
                      </span>
                    )}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {hasCfg('clock.timeZone') && (
        <div className="rounded-xl border border-slate-200 bg-white/70 p-3 space-y-2" data-edit-field="clock.time">
          <div className="text-[10px] font-bold text-indigo-500 uppercase tracking-widest border-b border-slate-200 pb-1">
            Clock
          </div>
          <SettingSelect
            label="Time zone"
            value={cfgVal('clock.timeZone', '')}
            options={BOARD_TIMEZONES}
            onChange={(v) => setCfgMany({ 'clock.timeZone': v })}
          />
          <SettingSelect
            label="Time style"
            value={clockStyle}
            options={[
              ['live12', '2:30 PM — live, 12-hour'],
              ['live24', '14:30 — live, 24-hour'],
              ['fixed', 'Fixed text — always show what I type'],
            ]}
            onChange={(v) =>
              v === 'fixed'
                ? setCfgMany({ 'clock.mode': 'manual' })
                : setCfgMany({ 'clock.mode': 'live', 'clock.hour12': v === 'live24' ? 'no' : 'yes' })
            }
          />
          {clockStyle === 'fixed' && (
            <TextField
              label="Clock text"
              value={cfgVal('clock.time')}
              placeholder="7:58 PM"
              onChange={(v) => setCfgMany({ 'clock.time': v })}
            />
          )}
        </div>
      )}
      {!nativeCarousels && hasCfg('carousel.intervalSeconds') && (
        <div className="rounded-xl border border-slate-200 bg-white/70 p-3 space-y-2">
          <div className="text-[10px] font-bold text-indigo-500 uppercase tracking-widest border-b border-slate-200 pb-1">
            Slideshow
          </div>
          <SettingCheck label="Rotate slides automatically" checked={cfgOn('carousel.autoplay')} onChange={(on) => setCfgMany({ 'carousel.autoplay': on ? 'yes' : 'no' })} />
          <SettingNumber label="Seconds per slide" value={cfgVal('carousel.intervalSeconds', '6')} min={3} max={30} onChange={(v) => setCfgMany({ 'carousel.intervalSeconds': v })} />
          <SettingSelect label="Start on slide" value={cfgVal('carousel.initialIndex', '1')} options={[['1', 'Slide 1'], ['2', 'Slide 2'], ['3', 'Slide 3']]} onChange={(v) => setCfgMany({ 'carousel.initialIndex': v })} />
          <SettingCheck label="Show the slide buttons" checked={cfgOn('carousel.showProgress')} onChange={(on) => setCfgMany({ 'carousel.showProgress': on ? 'yes' : 'no' })} />
          {hasCfg('media.fit') && (
            <>
              <SettingSelect label="Photo crop" value={cfgVal('media.fit', 'cover')} options={[['cover', 'Fill the frame (crops edges)'], ['contain', 'Show the whole photo (may letterbox)']]} onChange={(v) => setCfgMany({ 'media.fit': v })} />
              <div className="grid grid-cols-2 gap-2">
                <SettingSelect label="Focus — horizontal" value={cfgVal('media.positionX', '50%')} options={[['0%', 'Left'], ['50%', 'Center'], ['100%', 'Right']]} onChange={(v) => setCfgMany({ 'media.positionX': v })} />
                <SettingSelect label="Focus — vertical" value={cfgVal('media.positionY', '50%')} options={[['0%', 'Top'], ['50%', 'Center'], ['100%', 'Bottom']]} onChange={(v) => setCfgMany({ 'media.positionY': v })} />
              </div>
            </>
          )}
        </div>
      )}
      {hasCfg('video.playbackRate') && (
        <div className="rounded-xl border border-slate-200 bg-white/70 p-3 space-y-2">
          <div className="text-[10px] font-bold text-indigo-500 uppercase tracking-widest border-b border-slate-200 pb-1">
            Video playback
          </div>
          <SettingCheck label="Play automatically" checked={cfgOn('video.autoplay')} onChange={(on) => setCfgMany({ 'video.autoplay': on ? 'yes' : 'no' })} />
          <SettingCheck label="Loop" checked={cfgOn('video.loop')} onChange={(on) => setCfgMany({ 'video.loop': on ? 'yes' : 'no' })} />
          <SettingCheck label="Muted (screens require this for autoplay)" checked={cfgOn('video.muted')} onChange={(on) => setCfgMany({ 'video.muted': on ? 'yes' : 'no' })} />
          <SettingSelect label="Speed" value={cfgVal('video.playbackRate', '1')} options={[['0.5', '0.5× — half speed'], ['0.75', '0.75×'], ['1', 'Normal'], ['1.25', '1.25×'], ['1.5', '1.5×'], ['2', '2× — double speed']]} onChange={(v) => setCfgMany({ 'video.playbackRate': v })} />
          <SettingNumber label="Start at (seconds in)" value={cfgVal('video.startSeconds', '0')} min={0} max={600} onChange={(v) => setCfgMany({ 'video.startSeconds': v })} />
          <SettingSelect label="Video crop" value={cfgVal('video.fit', 'cover')} options={[['cover', 'Fill the frame (crops edges)'], ['contain', 'Show the whole video (may letterbox)']]} onChange={(v) => setCfgMany({ 'video.fit': v })} />
          <div className="grid grid-cols-2 gap-2">
            <SettingSelect label="Focus — horizontal" value={cfgVal('video.positionX', '50%')} options={[['0%', 'Left'], ['50%', 'Center'], ['100%', 'Right']]} onChange={(v) => setCfgMany({ 'video.positionX': v })} />
            <SettingSelect label="Focus — vertical" value={cfgVal('video.positionY', '50%')} options={[['0%', 'Top'], ['50%', 'Center'], ['100%', 'Bottom']]} onChange={(v) => setCfgMany({ 'video.positionY': v })} />
          </div>
        </div>
      )}
      {sectionOrder.map((sec) => (
        <div key={sec} className="rounded-xl border border-slate-200 bg-white/70 p-3 space-y-2">
          <div className="text-[10px] font-bold text-indigo-500 uppercase tracking-widest border-b border-slate-200 pb-1">
            {prettySectionLabel(sec)}
          </div>
          {/* A repeating list gets a count control right above its rows. */}
          {repeatGroups.filter((rg) => rg.group === sec).map((rg) => (
            <RepeatCountField
              key={`repeat-${rg.group}`}
              group={rg.group}
              authored={rg.authored}
              value={repeatCounts[rg.group] ?? rg.authored}
              onChange={(n) => {
                const next = { ...repeatCounts };
                if (n === rg.authored) delete next[rg.group];
                else next[rg.group] = n;
                setField({ repeatCounts: Object.keys(next).length ? next : undefined });
              }}
            />
          ))}
          {sections[sec].map((f) => {
            const label = prettyFieldLabel(f.key);
            const binding = fieldBindings[f.key];
            // BOUND fields render a live-binding chip instead of an
            // editable input — the value comes from the connected POS
            // item per location, so a free-text box would be misleading.
            if (binding) {
              return (
                <PosItemBindField
                  key={f.key}
                  label={label}
                  binding={binding}
                  onBind={(b) => setPosBinding(f.key, b)}
                />
              );
            }
            // 2026-09-23 (POS-A) — a field in a POS-bound ROW of an AI board
            // (`item.N.name|price|desc`, row `item.N` bound by id): the same
            // rule — what the screens show, not a text box whose words would
            // never reach one. Its row can be unbound right here.
            const slotRef = inlineHtml ? slotOfField(f.key) : null;
            if (slotRef && boundRowSlots[slotRef.slot]) {
              return (
                <div key={f.key} data-edit-field={f.key} onFocusCapture={() => pingHighlight(f.key)}>
                  <PosSlotFieldChip cfg={cfg} setField={setField} fieldKey={f.key} label={label} />
                </div>
              );
            }
            const current = textOverrides[f.key] ?? f.defaultText;
            // A photo the board declared as a plain `data-field` gets the
            // real picker — upload, pick from the library, or paste a URL —
            // writing the SAME textOverrides[key] the board already reads.
            // (See isImageishField: leaf token AND value must agree, so
            // "Program · Image" becomes a picker while `theme.bg` = "#0a0806"
            // and `hero.eyebrow` stay the text boxes they are.)
            if (isImageishField(f.key, current)) {
              return (
                <div
                  key={f.key}
                  data-edit-field={f.key}
                  onFocusCapture={() => pingHighlight(f.key)}
                  onClickCapture={() => pingHighlight(f.key)}
                >
                  <AssetPickerField
                    label={label}
                    kind="image"
                    value={current}
                    onChange={(v) => setOverride(f.key, v, f.defaultText)}
                  />
                </div>
              );
            }
            // E6 — is this field hidden on the board right now?
            const isHidden = !!styles[f.key]?.hidden;
            // Long text → textarea; short → single-line input. Heuristic
            // is just len < 60 in the source default; works well across
            // titles (short), descriptions (medium), and copy blocks
            // (long, multi-line).
            return (
              <div
                key={f.key}
                className={`space-y-1 rounded-lg ${isHidden ? 'opacity-50' : ''}`}
                data-edit-field={f.key}
                onFocusCapture={() => pingHighlight(f.key)}
              >
                {/* E6 — hide/show toggle, own row above the field so it never
                    overlaps the label or input. One click sets
                    `_styles[key].hidden` (applied by the packaged-board shim
                    as display:none); a second click clears it and the
                    element reappears. Dims the whole row (opacity-50 above)
                    so a hidden field reads as hidden in the panel too, not
                    just on the board. */}
                <div className="flex items-center justify-end gap-1 -mb-1">
                  {/* Restores the template's own copy. This is the affordance
                      that used to be "clear the input", which cost the
                      operator the ability to empty a field at all. */}
                  {f.key in textOverrides && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); resetOverride(f.key); }}
                      className="flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"
                      title={`Put back the template's text: "${f.defaultText.slice(0, 60)}"`}
                      aria-label={`Reset ${label} to the template text`}
                    >
                      <RotateCcw className="w-3 h-3" /> Reset
                    </button>
                  )}
                  {(!nativeCarousels || !f.key.startsWith("theme.")) && (
                  // pill-allow: this toggle moved here unchanged when the Properties panel was split (it was that file's one counted entry); it is still owed a shared control.
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); toggleFieldHidden(f.key); }}
                    className={`flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-md transition-colors ${
                      isHidden
                        ? 'text-amber-700 bg-amber-100 hover:bg-amber-200'
                        : 'text-slate-400 hover:bg-slate-100 hover:text-slate-600'
                    }`}
                    title={isHidden ? tB('removedFromBoard') : tB('removeFromBoard')}
                    aria-label={isHidden ? tB('restoreField', { label }) : nativeCarousels ? tB('deleteField', { label }) : tB('hideField', { label })}
                    aria-pressed={isHidden}
                  >
                    {isHidden ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                    {isHidden ? tB('restore') : nativeCarousels ? tB('delete') : ''}
                  </button>
                  )}
                  {nativeCarousels && (styles[f.key]?.offsetX || styles[f.key]?.offsetY) ? (
                    <button type="button" onClick={() => setStylesMap({ ...styles, [f.key]: { ...styles[f.key], offsetX: 0, offsetY: 0 } })}
                      className="text-[10px] font-medium px-1.5 py-0.5 rounded-md text-slate-500 hover:bg-slate-100" aria-label={tB('resetPositionOf', { label })}>{tB('resetPosition')}</button>
                  ) : null}
                </div>
                {f.isShortish ? (
                  <StyleableField
                    fieldName={f.key}
                    styles={styles}
                    onStylesChange={setStylesMap}
                    label={label}
                    value={current}
                    placeholder={f.defaultText}
                    onChange={(v) => setOverride(f.key, v, f.defaultText)}
                  />
                ) : (
                  <StyleableAreaField
                    fieldName={f.key}
                    styles={styles}
                    onStylesChange={setStylesMap}
                    label={label}
                    value={current}
                    placeholder={f.defaultText}
                    rows={3}
                    onChange={(v) => setOverride(f.key, v, f.defaultText)}
                  />
                )}
                {isHidden && (
                  <div className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-2 py-1">
                    Hidden on the board — text edits above still save, they just won&apos;t show until you click the eye to restore it.
                  </div>
                )}
                {/* BYO binding OVERRIDE — bind this field to a specific live
                    POS item when the auto name-match is wrong. Only on short
                    fields (price/name/availability) AND only once POS is
                    connected at the top level, so it reads as an override of
                    the auto-map, not a primary action. */}
                {f.isShortish && posSyncOn && (
                  <PosItemBindField
                    label={label}
                    binding={undefined}
                    onBind={(b) => setPosBinding(f.key, b)}
                  />
                )}
              </div>
            );
          })}
        </div>
      ))}
      {/* Button wiring — "When tapped…" pickers for [data-action] leaf buttons.
          Rendered last so the operator edits content first, then wires buttons. */}
      {discoveredActions.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-3 space-y-2">
          <div className="text-[10px] font-bold text-amber-600 uppercase tracking-widest border-b border-amber-200 pb-1">
            When tapped…
          </div>
          <div className="text-[10px] text-amber-700/80 -mt-1">
            Wire a button to a real action (open a page, fire a POS webhook, notify staff). Leave “Not wired” to keep its normal behavior.
          </div>
          {discoveredActions.map((a) => (
            <KioskActionRow
              key={`act:${a.key}`}
              fieldKey={a.key}
              label={a.label}
              current={actionOverrides[a.key] || { type: '', target: '' }}
              onChange={(type, target) => setActionOverride(a.key, type, target)}
              onFocus={() => pingHighlight(a.key)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * RepeatCountField — how many rows a repeating list shows.
 *
 * The board ships an authored count (three events, four menu rows). The
 * operator can go up or down from there and the board redistributes its
 * space; at the authored count nothing about the render changes at all,
 * which is what makes this safe to expose on every board that has an
 * indexed group.
 *
 * MAX is a real cap, not a suggestion: past some point the rows are too
 * small to read at viewing distance, and a board that silently accepts
 * "20" and renders unreadable slivers is worse than one that says no.
 */
const REPEAT_MAX = 12;

function RepeatCountField({ group, authored, value, onChange }: {
  group: string;
  authored: number;
  value: number;
  onChange: (n: number) => void;
}) {
  const noun = prettySectionLabel(group).toLowerCase();
  const set = (n: number) => onChange(Math.max(1, Math.min(REPEAT_MAX, n)));
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2">
      <div className="min-w-0">
        <div className="text-[11px] font-semibold text-slate-700">How many {noun}s</div>
        <div className="text-[10px] text-slate-500">
          {value === authored ? `${authored} — as designed` : `${value} · they resize to fit (max ${REPEAT_MAX})`}
        </div>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button" aria-label={`Remove one ${noun}`}
          disabled={value <= 1}
          onClick={() => set(value - 1)}
          className="w-7 h-7 rounded-md border border-slate-300 bg-white text-slate-600 font-bold disabled:opacity-40 hover:border-indigo-400"
        >−</button>
        <span className="w-6 text-center text-xs font-bold text-slate-800 tabular-nums">{value}</span>
        <button
          type="button" aria-label={`Add one ${noun}`}
          disabled={value >= REPEAT_MAX}
          onClick={() => set(value + 1)}
          className="w-7 h-7 rounded-md border border-slate-300 bg-white text-slate-600 font-bold disabled:opacity-40 hover:border-indigo-400"
        >+</button>
      </div>
    </div>
  );
}

/**
 * QrUrlField — for a QR image slot on an EXTERNAL_HTML board. Operator pastes
 * their website link; we generate a QR **client-side** with the `qrcode` pkg
 * (dynamic-import, keeps it out of the initial bundle) and store the resulting
 * PNG data-URL as the slot's image override. Baked as a data-URL, so the QR
 * displays offline on the player — no server/network at scan-display time.
 * (Greg 2026-07-24: "you should be able to dump in your website link and it
 * updates the QR code.")
 */
export function QrUrlField({ label, value, onChange }: { label: string; value: string; onChange: (dataUrl: string) => void }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The code is drawn after a pause and lands later: only the drawing for the
  // link as it was LAST typed may write, and nothing writes once the field is
  // gone (the zone deselected, the design closed). Clearing the link while a
  // code is being drawn is the newest choice: the old code must not come back.
  // (The equivalent of upload-intent.ts for a value that lives in this field.)
  // -1 while the field is not on screen. Set back on every mount: React Strict
  // Mode (`next dev`) unmounts and remounts a component once as it appears,
  // and a flag only ever lowered then said "gone" for the field on screen.
  const drawing = useRef(0);
  useEffect(() => {
    if (drawing.current < 0) drawing.current = 0;
    return () => { drawing.current = -1; if (timer.current) clearTimeout(timer.current); };
  }, []);
  const gen = (raw: string) => {
    setUrl(raw);
    setErr('');
    if (timer.current) clearTimeout(timer.current);
    const mine = drawing.current < 0 ? -1 : ++drawing.current;
    const clean = raw.trim();
    if (!clean) { setBusy(false); onChange(''); return; }
    timer.current = setTimeout(() => {
      setBusy(true);
      const current = () => mine >= 0 && drawing.current === mine;
      import('qrcode')
        .then((m) => ((m as any).default || m).toDataURL(clean, { width: 512, margin: 1, errorCorrectionLevel: 'M' }))
        .then((dataUrl: string) => { if (current()) onChange(dataUrl); })
        .catch(() => { if (current()) setErr('Could not generate a QR for that link.'); })
        .finally(() => { if (current()) setBusy(false); });
    }, 400);
  };
  return (
    <div>
      <label className="block text-[10px] font-semibold text-slate-500 mb-1.5">{label}</label>
      <div className="flex items-center gap-2">
        {value ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={value} alt="QR preview" className="w-14 h-14 rounded border border-slate-200 bg-white shrink-0 object-contain p-1" />
        ) : (
          <div className="w-14 h-14 rounded border border-dashed border-slate-300 shrink-0 grid place-items-center text-[9px] font-semibold text-slate-400">QR</div>
        )}
        <input
          type="url"
          inputMode="url"
          value={url}
          placeholder="https://yourstore.com/shop"
          onChange={(e) => gen(e.target.value)}
          className="flex-1 min-w-0 rounded border border-slate-200 px-2 py-1.5 text-sm focus:border-indigo-400 focus:outline-none"
        />
      </div>
      <p className="text-[10px] text-slate-500 mt-1 leading-snug">
        {busy ? 'Generating QR…' : err ? <span className="text-rose-500">{err}</span> : 'Paste your link — the QR code regenerates automatically. It bakes into the board, so it scans even offline.'}
      </p>
    </div>
  );
}

// ── Board-settings primitives (2026-08-21) ─────────────────────────────────
// The exact hidden-config keys the packaged boards read (elem-lunch clock
// spans; ms-lunch carousel/media; morning-news video). Only these keys are
// lifted out of the generic free-text list — any OTHER key under the same
// prefixes is real board copy and stays editable as text.
const BOARD_CONFIG_KEYS = new Set([
  'clock.mode', 'clock.timeZone', 'clock.locale', 'clock.hour12',
  // Every key that holds a CURRENT time or date. Only `clock.time` was here,
  // so the 76 boards that name their wall clock `clock.hhmm` showed a
  // free-text box with a stale authored value ("10:42 PM") even while the
  // board itself ticked correctly on screen. Shared with the shim so the two
  // halves cannot drift apart again — see the file's own comment for why
  // service.time / next.time / feat.time are deliberately NOT in it.
  ...WALL_CLOCK_FIELDS.time, ...WALL_CLOCK_FIELDS.date,
  'carousel.autoplay', 'carousel.intervalSeconds', 'carousel.initialIndex', 'carousel.showProgress',
  'media.fit', 'media.positionX', 'media.positionY',
  'video.autoplay', 'video.loop', 'video.muted', 'video.playbackRate', 'video.startSeconds',
  'video.fit', 'video.positionX', 'video.positionY',
  'motion.reduced', // honored automatically from the OS setting — never an operator knob
]);

// Same falsy vocabulary the boards' inline engines parse.
const BOARD_OFFISH = /^(no|false|off|0)$/i;

function SettingCheck({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-3.5 w-3.5 rounded border-slate-300 accent-indigo-600"
      />
      {label}
    </label>
  );
}

// Shape of one row from GET /pos/items (subset we need for the per-item
// binding picker). Mirrors PosMenuItem in @cms/api-types.
interface PosMenuItemDto {
  id: string;
  externalId: string;
  name: string;
  priceCents: number;
  category?: string;
}

// ─────────────────────────────────────────────────────────
// PosItemBindField — bind ONE template text field to a live POS item.
//
// 2026-05-29 — BYO field-binding (docs/research/2026-05-29-menu-mgmt-
// scale §"Tier 3"). The per-CATEGORY posSync above fills a whole menu
// board. This binds a SINGLE field on a customer's OWN designed
// (EXTERNAL_HTML) template to a specific catalog item's live value, so
// e.g. their hand-built hero "$8.99" tracks the real Square price per
// location. The binding is stored as cfg.posItemBindings[fieldKey] =
// { externalId, field } and each SCREEN resolves it against its own
// location's live menu (lib/menu/resolve-menu-bindings.ts). No
// `{{pos.item:…}}` token is written any more (2026-09-23 — nothing ever
// resolved one, so with no menu it reached the glass literally).
//
// Two states:
//   • bound → a chip showing the item + which value, with an unbind.
//   • unbound → a collapsed "Bind to a menu item" link that expands to
//     an item picker + value selector (price / name / availability).
function PosItemBindField({
  label,
  binding,
  onBind,
}: {
  label: string;
  binding: FieldBinding | undefined;
  onBind: (b: FieldBinding | null) => void;
}) {
  const t = useTranslations('posBind');
  const params = useParams<{ schoolId?: string | string[] }>();
  const schoolId = Array.isArray(params?.schoolId) ? params.schoolId[0] : params?.schoolId;
  const [open, setOpen] = useState(false);

  // Only fetch the catalog once the operator opens the picker (or a
  // binding already exists, so we can resolve the item's name to show).
  const enabled = open || !!binding;
  const { data: items, isLoading, isError } = useQuery<PosMenuItemDto[]>({
    queryKey: ['pos-items-bind-picker'],
    queryFn: () => apiFetch<PosMenuItemDto[]>('/pos/items'),
    staleTime: 60_000,
    enabled,
  });

  // `desc` is never offered by the picker below, but a binding saved with it
  // (a legacy `{{pos.item:<id>.desc}}` token) must still render its chip.
  const FIELD_LABEL: Record<BoundField, string> = {
    price: t('fieldPrice'),
    name: t('fieldName'),
    desc: t('fieldDesc'),
    available: t('fieldAvailable'),
  };

  if (binding) {
    const item = (items || []).find((i) => i.externalId === binding.externalId);
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5">
        <div className="min-w-0">
          <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 flex items-center gap-1">
            <Link2 className="w-3 h-3" /> {label}
          </div>
          <div className="text-[11px] text-emerald-800 truncate">
            {t('liveFrom', { field: (FIELD_LABEL[binding.field] || binding.field).toLowerCase() })}{' '}
            <span className="font-semibold">{item?.name || binding.externalId}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onBind(null)}
          title={t('unbindTitle')}
          aria-label={t('unbindAria')}
          className="inline-flex items-center justify-center w-6 h-6 rounded text-emerald-600 hover:text-rose-600 hover:bg-white transition-colors shrink-0"
        >
          <Unlink className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-600 hover:text-indigo-700"
      >
        <Link2 className="w-3 h-3" /> {t('bindLink')}
      </button>
    );
  }

  return (
    <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-2.5 space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-600">{t('bindTitle', { label })}</span>
        <button type="button" onClick={() => setOpen(false)} className="text-indigo-400 hover:text-indigo-600" aria-label={t('cancelAria')}>
          <XIcon className="w-3.5 h-3.5" />
        </button>
      </div>
      {isLoading ? (
        <p className="text-[10px] text-slate-400">{t('loading')}</p>
      ) : isError ? (
        <p className="text-[10px] text-rose-600">{t('loadFailed')}</p>
      ) : !items || items.length === 0 ? (
        <p className="text-[10px] text-slate-500">
          {t('noPos')}{' '}
          <a href={schoolId ? `/${schoolId}/settings/pos` : '/settings/pos'} className="underline text-indigo-600 inline-flex items-center gap-0.5">
            {t('connectPos')} <ExternalLink className="w-2.5 h-2.5" />
          </a>
        </p>
      ) : (
        <PosItemBindControls items={items} fieldLabels={FIELD_LABEL} onConfirm={(b) => { onBind(b); setOpen(false); }} />
      )}
    </div>
  );
}

function PosItemBindControls({
  items,
  fieldLabels,
  onConfirm,
}: {
  items: PosMenuItemDto[];
  fieldLabels: Record<BoundField, string>;
  onConfirm: (b: FieldBinding) => void;
}) {
  const t = useTranslations('posBind');
  const [externalId, setExternalId] = useState('');
  const [field, setField] = useState<'price' | 'name' | 'available'>('price');
  return (
    <div className="space-y-2">
      <select
        value={externalId}
        onChange={(e) => setExternalId(e.target.value)}
        className="w-full px-2.5 py-2 rounded-md bg-white border border-slate-200 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-400 cursor-pointer"
      >
        <option value="">{t('pickItem')}</option>
        {items.map((i) => (
          <option key={i.externalId} value={i.externalId}>
            {i.name} (${(i.priceCents / 100).toFixed(2)})
          </option>
        ))}
      </select>
      <div className="flex items-center gap-1.5">
        {(['price', 'name', 'available'] as const).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setField(f)}
            className={[
              'flex-1 px-2 py-1.5 rounded-md text-[10px] font-bold uppercase tracking-wide transition-colors',
              field === f ? 'bg-indigo-600 text-white' : 'bg-white text-slate-500 border border-slate-200 hover:border-indigo-300',
            ].join(' ')}
          >
            {fieldLabels[f]}
          </button>
        ))}
      </div>
      <button
        type="button"
        disabled={!externalId}
        onClick={() => externalId && onConfirm({ externalId, field })}
        className="w-full px-3 py-2 rounded-md bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold transition-colors"
      >
        {t('confirm')}
      </button>
    </div>
  );
}
