/**
 * Editor invariant 4, "the newest choice wins", for EVERY writer that finishes
 * later than it started — so the list cannot silently grow.
 *
 * `async-writers-scan.ts` finds each place in the builder that writes into the
 * template (or the builder's record of it) after waiting for something: an
 * `await`; a `.then` / `.catch` / `.finally` callback; a callback handed to a
 * timer or an animation frame; a `load` / `error` handler of a file read, a
 * picture or a video. Each one must either
 *  - take a token from `upload-intent.ts` and check it before writing
 *    (`how: 'token'`; the scan sees the check), or
 *  - be listed here as an EQUIVALENT, with the reason its own check is as good
 *    (`how: 'equivalent'`).
 * A new asynchronous writer that does neither fails this suite, and so does an
 * entry whose writer is gone or whose token check was removed.
 *
 * The behaviour of each entry is proven by the suites named in `proof`.
 */
import fs from 'fs';
import path from 'path';
import { scanSource, type LateWrite } from './async-writers-scan';

type Entry = {
  how: 'token' | 'equivalent';
  /** What "its place" is: what a newer choice must be about to win over it. */
  place: string;
  /** For an equivalent: why its own check is as good as a token. */
  why?: string;
  proof: string;
};

const WEB = path.resolve(__dirname, '../../../..');
const rel = (p: string) => `src/components/${p}`;

export const ASYNC_WRITERS: Record<string, Entry> = {
  // ── uploads ──────────────────────────────────────────────────────────────
  [`${rel('template-builder/BackgroundPanel.tsx')}::BackgroundPanel>handleFile`]: {
    how: 'token', place: 'the design background', proof: 'upload-newest-choice-wins, newest-choice-crossings',
  },
  [`${rel('template-builder/PropertiesPanel.tsx')}::CanvasBackdropSection>handleFile`]: {
    how: 'token', place: 'the design background', proof: 'upload-newest-choice-wins',
  },
  [`${rel('template-builder/BuilderZone.tsx')}::BuilderZoneImpl>handleDrop`]: {
    how: 'token', place: "the zone's picture (image, logo, staff photo); a carousel's photo list (adds)", proof: 'upload-newest-choice-wins, newest-choice-crossings',
  },
  [`${rel('template-builder/BuilderCanvas.tsx')}::placeDroppedImageFiles`]: {
    how: 'token', place: 'a new picture on the page it was dropped on (adds)', proof: 'upload-newest-choice-wins, async-writers-zone-pictures',
  },
  [`${rel('template-builder/AssetLibraryModal.tsx')}::AssetLibraryModal>handleUpload`]: {
    how: 'equivalent', place: 'whatever the open picker is choosing for',
    why: 'The picker is modal and blocks every editing shortcut while it is open, so nothing can choose for the same place meanwhile; the result is handed on only while the picker is still open (closedRef), and a closed picker says the file is in the library. What it is handed to checks its own place again (MediaInsertPicker.pick, ContentFields.setMediaField).',
    proof: 'upload-newest-choice-wins (media picker upload)',
  },
  // ── a picture whose size is read first ──────────────────────────────────
  [`${rel('template-builder/PropertiesPanel.tsx')}::ContentFields>setMediaField`]: {
    how: 'token', place: "the zone's picture (Properties ▸ Image / Logo / Video)", proof: 'async-writers-zone-pictures',
  },
  [`${rel('template-builder/MediaInsertPicker.tsx')}::MediaInsertPicker>pick`]: {
    how: 'token', place: "the zone's picture; one carousel slot (the photo that was in it); a board's picture slot; a new picture (adds)", proof: 'async-writers-zone-pictures',
  },
  [`${rel('template-builder/MediaInsertPicker.tsx')}::tightenWhenKnown`]: {
    how: 'token', place: "the frame of a picture just added (only while its picture and frame are untouched)", proof: 'async-writers-zone-pictures (design token), media-insert specs (frame)',
  },
  [`${rel('template-builder/media-source.ts')}::assignMediaSource`]: {
    how: 'equivalent', place: "the zone's picture, in the moment its size is read",
    why: 'Called only by a writer that already holds a zone token, after that token was checked (BuilderZone.handleDrop). It checks the same three things itself for the measuring moment: same design and load, same widget, no other picture chosen (zoneMediaChanged over ZONE_MEDIA_KEYS).',
    proof: 'upload-newest-choice-wins (measured cases)',
  },
  [`${rel('template-builder/SelectionControls.tsx')}::MediaQuickControls>fitFrame`]: {
    how: 'token', place: "the zone's frame (Fit frame)", proof: 'async-writers-zone-pictures',
  },
  // ── fetched or drawn, then applied ──────────────────────────────────────
  [`${rel('template-builder/PropertiesPanel.tsx')}::ContentFields>onChange`]: {
    how: 'token', place: "an HTML board zone's board (Switch template)", proof: 'async-writers-zone-pictures',
  },
  [`${rel('template-builder/ExternalHtmlTextEditor.tsx')}::QrUrlField>gen`]: {
    how: 'equivalent', place: "a board's QR field",
    why: 'The value lives in this one field: only the drawing for the link as it was last typed may write (a sequence number), clearing the link supersedes a drawing in progress, and nothing writes once the field has unmounted — which it does when the zone is deselected or the design is reloaded, replaced or left.',
    proof: 'async-writers-zone-pictures',
  },
  [`${rel('template-builder/WeekMenuEditor.tsx')}::LunchEmojiPicker>onChange`]: {
    how: 'equivalent', place: "a lunch menu item's icon (an uploaded picture, read from disk first)",
    why: 'The value lives in this one picker: only the latest choice may write (a sequence number — an emoji picked or a second file chosen meanwhile supersedes the read), it is written through the callback of the current render so anything typed meanwhile is kept, only while the picker still stands for the same item showing the same icon (rows are keyed by position: a row removed or another day opened is not written into), and nothing writes once the picker has unmounted.',
    proof: 'week-menu-icon-late-read',
  },
  [`${rel('template-builder/MediaSourcePicker.tsx')}::MediaSourcePicker>onConnected`]: {
    how: 'token', place: "a board's streaming source (the slot just connected)",
    why: "A zone token ('add': the board still stands in the design that asked, or its copy) taken when Connect is pressed, plus what both slots held then: the bind is written into the board as it stands, and only if that slot has not been given another source since. A connect that loses is saved and listed, so nothing is said.",
    proof: 'async-writers-zone-pictures',
  },
  // ── adds to the design, or replaces it as a whole ───────────────────────
  [`${rel('template-builder/BrandKitPanel.tsx')}::BrandKitPanel>addLogoAt`]: {
    how: 'token', place: 'a new logo zone (adds)', proof: 'async-writers-design-adds',
  },
  [`${rel('template-builder/BrandKitPanel.tsx')}::BrandKitPanel>handleScrape`]: {
    how: 'token', place: "the design's brand styling (restyle)", proof: 'async-writers-design-adds',
  },
  [`${rel('apps/AppConfigForm.tsx')}::AppConfigForm>handleDesignWithAi`]: {
    how: 'token', place: 'a new AI board, or the app zone it replaces', proof: 'async-writers-design-adds',
  },
  [`${rel('template-builder/usePages.ts')}::usePages>addPage`]: {
    how: 'token', place: "the design's page list (adds) and the page shown", proof: 'async-writers-design-adds',
  },
  [`${rel('template-builder/usePages.ts')}::usePages>deletePage`]: {
    how: 'token', place: "the design's page list and its save baseline", proof: 'async-writers-design-adds',
  },
  [`${rel('template-builder/usePages.ts')}::usePages>useEffect`]: {
    how: 'token', place: "a touch design's first page (Home)", proof: 'async-writers-design-adds (same token as Add page)',
  },
  [`${rel('template-builder/GoToPage.tsx')}::GoToPageSelect>onChange`]: {
    how: 'equivalent', place: "a button's target page (\"New page…\")",
    why: 'Waits only for addPage, which returns null when the design is no longer the one open (its own token); the target is written only for a page addPage returned.',
    proof: 'async-writers-design-adds (Add page)',
  },
  [`${rel('template-builder/BuilderShell.tsx')}::BuilderShell>handleSave`]: {
    how: 'token', place: "the design's saved state and save baseline", proof: 'newest-choice-crossings',
  },
  [`${rel('template-builder/BuilderShell.tsx')}::BuilderShell>handleReloadTheirs`]: {
    how: 'token', place: 'the whole design (replaced by the saved copy)', proof: 'newest-choice-crossings',
  },
  [`${rel('template-builder/BuilderShell.tsx')}::BuilderShell>handleRestoreVersion`]: {
    how: 'token', place: 'the whole design (replaced by a version)', proof: 'guarded like handleReloadTheirs; no direct test (the history panel is not mounted in the shell suites)',
  },
  // ── waits only for the operator's own answer in a dialog ────────────────
  [`${rel('template-builder/BuilderShell.tsx')}::BuilderShell>handleRestoreDraft`]: {
    how: 'equivalent', place: 'the whole design (replaced by a draft)',
    why: 'Waits only for the operator\'s answer in a modal dialog that blocks the editor; the answer is the newest choice, made at the moment of writing.',
    proof: 'editor-recovery-safety',
  },
  [`${rel('template-builder/BuilderShell.tsx')}::BuilderShell>handleBack`]: {
    how: 'equivalent', place: "the design's unsaved state (Leave without saving)",
    why: 'Waits only for the operator\'s answer in a modal dialog; then leaves the design.',
    proof: 'editor-recovery-safety',
  },
  [`${rel('template-builder/BuilderShell.tsx')}::BuilderShell>handleDiscard`]: {
    how: 'equivalent', place: 'the whole design (Discard → the saved copy)',
    why: 'Waits for the operator\'s answer, then calls handleReloadTheirs, which holds its own token.',
    proof: 'newest-choice-crossings (Reload theirs)',
  },
  [`${rel('template-builder/MakeItLive.tsx')}::MakeItLive>apply`]: {
    how: 'equivalent', place: "the zone's widget type",
    why: 'Waits only for the operator\'s answer in a modal dialog; the change is the newest choice, made at the moment of writing.',
    proof: 'MakeItLive.escape-hatch',
  },
  [`${rel('template-builder/VariantPicker.tsx')}::QuickLayoutsSection>onPick`]: {
    how: 'equivalent', place: "the page's layout",
    why: 'Waits only for the operator\'s answer in a modal dialog; the layout is the newest choice, made at the moment of writing.',
    proof: 'layout specs',
  },
  // ── outside the builder folder, handed to builder pickers ───────────────
  ['src/components/ai/AiImageGenerateButton.tsx::AiImageModal>run']: {
    how: 'equivalent', place: 'whatever the picker that asked for the AI image is choosing for',
    why: 'The modal hands the image to AiImageGenerateButton, which passes it on only while it is still mounted (the picker that asked is still open); otherwise the image is in the library and the operator is told.',
    proof: 'async-writers-design-adds (Generate with AI)',
  },
};

/** Every non-test source the builder's writers can live in. */
function sources(): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) { if (f !== '__tests__' && f !== 'node_modules') walk(p); continue; }
      if (!/\.tsx?$/.test(f) || /\.(test|spec)\./.test(f) || f.endsWith('.d.ts')) continue;
      const text = fs.readFileSync(p, 'utf8');
      if (p.includes(`${path.sep}template-builder${path.sep}`) || text.includes('useBuilderStore') || EXTRA.has(path.relative(WEB, p))) out.push(p);
    }
  };
  walk(path.join(WEB, 'src'));
  return out;
}
/** Not in the builder folder and not reading the store, but handed to builder pickers. */
const EXTRA = new Set(['src/components/ai/AiImageGenerateButton.tsx']);

function scanAll(): LateWrite[] {
  return sources().flatMap((p) => scanSource(path.relative(WEB, p).split(path.sep).join('/'), fs.readFileSync(p, 'utf8')));
}

describe('every asynchronous writer goes through upload-intent.ts (or a listed equivalent)', () => {
  const found = scanAll();
  const keys = new Set(found.map((w) => w.key));

  it('finds the writers it is meant to find (a scan that finds nothing proves nothing)', () => {
    expect(keys.has(`${rel('template-builder/BackgroundPanel.tsx')}::BackgroundPanel>handleFile`)).toBe(true);
    expect(keys.has(`${rel('template-builder/BuilderZone.tsx')}::BuilderZoneImpl>handleDrop`)).toBe(true);
    expect(found.length).toBeGreaterThan(20);
  });

  it('no asynchronous writer is missing from the list', () => {
    const missing = [...new Set(found.filter((w) => !ASYNC_WRITERS[w.key]).map((w) => `${w.key} (${w.writer}, line ${w.line})`))];
    expect(missing).toEqual([]);
  });

  it('every writer listed as taking a token checks it before writing', () => {
    const unguarded = found.filter((w) => ASYNC_WRITERS[w.key]?.how === 'token' && !w.guarded).map((w) => `${w.key} (${w.writer}, line ${w.line})`);
    expect(unguarded).toEqual([]);
  });

  it('every equivalent says why', () => {
    const bare = Object.entries(ASYNC_WRITERS).filter(([, e]) => e.how === 'equivalent' && !(e.why && e.why.length > 40)).map(([k]) => k);
    expect(bare).toEqual([]);
  });

  it('no entry is stale (its writer still exists)', () => {
    const stale = Object.keys(ASYNC_WRITERS).filter((k) => !keys.has(k));
    expect(stale).toEqual([]);
  });
});

// The scan itself, on examples written to be wrong and right. Each of these
// fails if the scan stops seeing the case.
describe('the scan, on deliberate examples', () => {
  const scan = (code: string) => scanSource('example.tsx', code);

  it('flags a writer after an await with no token (the deliberately wrong example)', () => {
    const out = scan(`
      export function Panel() {
        const onFile = async (file) => {
          const { fileUrl } = await uploadAssetDirect(file);
          useBuilderStore.getState().setMeta({ bgImage: fileUrl });
        };
      }`);
    expect(out).toEqual([expect.objectContaining({ key: 'example.tsx::Panel>onFile', writer: 'setMeta', guarded: false })]);
  });

  it('does not count a guard elsewhere in the component', () => {
    const out = scan(`
      export function Panel() {
        const other = () => backgroundUploadStillWanted(t);
        const onFile = async (file) => {
          const { fileUrl } = await uploadAssetDirect(file);
          setMeta({ bgImage: fileUrl });
        };
      }`);
    expect(out.map((w) => w.guarded)).toEqual([false]);
  });

  it('sees the token check when the writer has one', () => {
    const out = scan(`
      export function Panel() {
        const onFile = async (file) => {
          const intent = beginBackgroundUpload();
          const { fileUrl } = await uploadAssetDirect(file);
          if (!backgroundUploadStillWanted(intent)) return;
          setMeta({ bgImage: fileUrl });
        };
      }`);
    expect(out.map((w) => w.guarded)).toEqual([true]);
  });

  it('flags a write in a .then callback, and one through a helper declared in the same file', () => {
    const out = scan(`
      function applyImage(url) { useBuilderStore.getState().setMeta({ bgImage: url }); }
      export function Panel() {
        const a = () => { fetchIt().then((url) => updateZone('z', { defaultConfig: { url } }, true)); };
        const b = async () => { const url = await fetchIt(); applyImage(url); };
      }`);
    expect(out.map((w) => `${w.key}:${w.writer}:${w.guarded}`).sort()).toEqual([
      'example.tsx::Panel>a:updateZone:false',
      'example.tsx::Panel>b:applyImage:false',
    ]);
  });

  // Lateness is not only promises. The first version of this scan saw only
  // `await` and `.then`; a file read that applied its result in `onload` was
  // found by hand, not by the scan.
  it('flags a write in a file-read or picture `onload` handler, a `load` listener, a timer and an animation frame', () => {
    const out = scan(`
      export function Panel() {
        const a = (file) => { const reader = new FileReader(); reader.onload = () => { onChange(reader.result); }; reader.readAsDataURL(file); };
        const b = (url) => { const img = new Image(); img.onload = img.onerror = () => updateZone('z', { defaultConfig: { url } }, true); img.src = url; };
        const c = (video) => { video.addEventListener('loadedmetadata', () => setMeta({ bgImage: video.src })); };
        const d = () => { setTimeout(() => setField({ url: 'x' }), 400); };
        const e = () => { requestAnimationFrame(() => { addZone('IMAGE'); }); };
      }`);
    expect(out.map((w) => `${w.key}:${w.writer}:${w.guarded}`).sort()).toEqual([
      'example.tsx::Panel>a:onChange:false',
      'example.tsx::Panel>b:updateZone:false',
      'example.tsx::Panel>c:setMeta:false',
      'example.tsx::Panel>d:setField:false',
      'example.tsx::Panel>e:addZone:false',
    ]);
  });

  it('a listener for something a person does (a click, a board message) is a new choice, not late work', () => {
    const out = scan(`
      export function Panel() {
        const a = (el) => { el.addEventListener('click', () => updateZone('z', {}, true)); };
        const b = () => { window.addEventListener('message', (e) => { setField({ url: e.data.url }); }); };
        const c = (el) => { el.onclick = () => setMeta({ bgColor: '#000' }); };
      }`);
    expect(out).toEqual([]);
  });

  it('a write BEFORE the await, a component\'s own React state and a Map.set are not writers', () => {
    const out = scan(`
      function set(k, v) { useBuilderStore.getState().setMeta({ [k]: v }); }
      export function Panel() {
        const [s, setState] = useState(0);
        const go = async () => {
          setMeta({ bgColor: '#000' });
          const found = new Map();
          await later();
          setState(1);
          found.set('a', 1);
        };
      }`);
    expect(out).toEqual([]);
  });
});
