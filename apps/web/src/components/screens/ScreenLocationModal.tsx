'use client';

/**
 * ScreenLocationModal — address-autocomplete UI for setting a screen's
 * physical location on the fleet map.
 *
 * Our API answers (`GET /api/v1/geocode`: Google, then the US Census, then
 * OpenStreetMap). When it cannot be asked or finds nothing, the browser asks
 * OpenStreetMap's Nominatim itself, pinned to the US (`countrycodes=us`):
 * without that filter it searches the world and finds nothing for an informal
 * query. No other address service is called: every one that receives an
 * address is named in the DPA's Annex B. OSM attribution linked at the bottom.
 */

import { useState, useEffect, useRef } from 'react';
import { Search, MapPin, X, Loader2, CheckCircle2 } from 'lucide-react';
import { useOverlayLock } from '@/hooks/use-overlay-lock';
import { geocodeViaApiFull, primeLocationBias } from '@/lib/geocode';

interface NominatimRaw {
  place_id?: number | string;
  display_name?: string;
  lat?: string;
  lon?: string;
}

interface NominatimResult {
  id: string;
  display_name: string;
  lat: string;
  lon: string;
}

function formatNominatim(n: NominatimRaw, idx: number): NominatimResult | null {
  const lat = parseFloat(n.lat || '');
  const lon = parseFloat(n.lon || '');
  if (!isFinite(lat) || !isFinite(lon) || !n.display_name) return null;
  return {
    id: `nom-${n.place_id || idx}-${lat}-${lon}`,
    display_name: n.display_name,
    lat: String(lat),
    lon: String(lon),
  };
}

interface Props {
  screenName: string;
  currentAddress?: string | null;
  onClose: () => void;
  onSave: (body: { address: string | null; latitude: number | null; longitude: number | null }) => Promise<void>;
}

export function ScreenLocationModal({ screenName, currentAddress, onClose, onSave }: Props) {
  // Hide the mobile tab bar so the Cancel/Save footer isn't occluded.
  useOverlayLock();
  const [query, setQuery] = useState(currentAddress || '');
  const [results, setResults] = useState<NominatimResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<NominatimResult | null>(null);
  const [noMatch, setNoMatch] = useState(false);
  // MOBILE BUG #216 (2026-07-01) — honestly surface when precise (Google)
  // house-number search isn't available for this deploy, instead of
  // silently returning less-precise matches with no explanation. `null` =
  // haven't heard back from the server yet; `false`/`true` once we know.
  const [googleConfigured, setGoogleConfigured] = useState<boolean | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<any>(null);
  const lastQueryRef = useRef<string>('');

  useEffect(() => {
    inputRef.current?.focus();
    primeLocationBias(); // request operator's coarse location to region-bias geocodes
    inputRef.current?.select();
  }, []);

  // Close on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Debounced search on each keystroke: our API first, then Nominatim (US).
  // 3-char threshold because Nominatim is brittle on shorter queries;
  // 300ms debounce so normal typing doesn't hammer the providers.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 3) {
      setResults([]);
      setNoMatch(false);
      return;
    }
    // Don't re-search what the user just picked.
    if (selected && selected.display_name === q) {
      setResults([]);
      return;
    }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      lastQueryRef.current = q;
      setSearching(true);
      setNoMatch(false);

      // Server-side geocode FIRST: GET /api/v1/geocode chains Google (when
      // the API has GOOGLE_MAPS_API_KEY — authoritative US house numbers) →
      // US Census Bureau Geocoder (free, keyless, real house-number coverage,
      // added 2026-07-01 for mobile bug #216) → Nominatim. The Google key
      // stays server-side. If it returns nothing (all three tiers missed /
      // error) we fall through to Nominatim from the browser.
      try {
        const apiRes = await geocodeViaApiFull(q);
        if (lastQueryRef.current !== q) return; // stale
        setGoogleConfigured(apiRes.googleConfigured);
        if (apiRes.hits.length) {
          setResults(
            apiRes.hits.map((h, i) => ({
              id: `api-${i}-${h.lat}-${h.lon}`,
              display_name: h.display_name,
              lat: h.lat,
              lon: h.lon,
            })),
          );
          setNoMatch(false);
          setSearching(false);
          return;
        }
      } catch {
        /* fall through to Nominatim */
      }

      const nomUrl = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=0&countrycodes=us&limit=5&q=${encodeURIComponent(q)}`;

      const nominatim = fetch(nomUrl, { headers: { 'Accept': 'application/json' } })
        .then((r) => (r.ok ? r.json() : null))
        .then((arr: NominatimRaw[] | null) => {
          const a = Array.isArray(arr) ? arr : [];
          return a.map((n, i) => formatNominatim(n, i)).filter((x): x is NominatimResult => x !== null);
        })
        .catch(() => [] as NominatimResult[]);

      try {
        const hits = await nominatim;
        if (lastQueryRef.current !== q) return; // stale
        setResults(hits);
        setNoMatch(hits.length === 0);
      } finally {
        if (lastQueryRef.current === q) setSearching(false);
      }
    }, 300);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [query, selected]);

  const pick = (r: NominatimResult) => {
    setSelected(r);
    setQuery(r.display_name);
    setResults([]);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      if (selected) {
        await onSave({
          address: selected.display_name,
          latitude: parseFloat(selected.lat),
          longitude: parseFloat(selected.lon),
        });
        onClose();
        return;
      }
      const q = query.trim();
      if (!q) {
        await onSave({ address: null, latitude: null, longitude: null });
        onClose();
        return;
      }
      // User typed but didn't pick — one more Nominatim US attempt
      // (it covers specific house-numbered addresses).
      try {
        const r = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&countrycodes=us&limit=1&q=${encodeURIComponent(q)}`,
          { headers: { 'Accept': 'application/json' } },
        );
        if (r.ok) {
          const arr = (await r.json()) as NominatimRaw[];
          const mapped = arr[0] ? formatNominatim(arr[0], 0) : null;
          if (mapped) {
            await onSave({
              address: mapped.display_name,
              latitude: parseFloat(mapped.lat),
              longitude: parseFloat(mapped.lon),
            });
            onClose();
            return;
          }
        }
      } catch { /* fall through */ }
      // No geocode match — save address only. Map can't pin it; the
      // list view still shows the address text so it's not wasted.
      await onSave({ address: q, latitude: null, longitude: null });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    setSaving(true);
    try {
      await onSave({ address: null, latitude: null, longitude: null });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Set screen location"
    >
      <button className="absolute inset-0 cursor-default" aria-label="Close" onClick={onClose} />
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6 relative z-10">
        <div className="flex justify-between items-center mb-4">
          <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
            <MapPin className="w-5 h-5 text-indigo-500" /> Where is &ldquo;{screenName}&rdquo;?
          </h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Close dialog">
            <X className="w-5 h-5" />
          </button>
        </div>
        <p className="text-sm text-slate-500 mb-4">
          Start typing the building address. Pick a suggestion so we get exact coordinates — the screen pin
          drops on the fleet map immediately.
        </p>

        {/* WAI-ARIA 1.2 combobox pattern — all the combobox semantics
            live on the <input> itself (not a wrapper), which is the
            form jsx-a11y's role-has-required-aria-props + role-
            supports-aria-props rules accept cleanly. The suggestion
            list uses role="listbox"/"option" on divs (not ul/li) so
            the no-noninteractive-element-to-interactive-role rule
            doesn't trip. */}
        <div className="relative">
          <div className="flex items-center gap-2 px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus-within:ring-2 focus-within:ring-indigo-500 focus-within:bg-white">
            <Search className="w-4 h-4 text-slate-400 shrink-0" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => { setQuery(e.target.value); setSelected(null); }}
              placeholder="e.g., 150 Chardon Ave, Chardon, OH"
              className="flex-1 bg-transparent outline-none text-sm"
              autoComplete="off"
              spellCheck={false}
              aria-label="Address"
              aria-autocomplete="list"
              aria-controls="screen-location-results"
              aria-expanded={results.length > 0}
              role="combobox"
            />
            {searching && <Loader2 className="w-4 h-4 text-indigo-500 animate-spin shrink-0" />}
          </div>

          {results.length > 0 && (
            <div
              id="screen-location-results"
              role="listbox"
              aria-label="Address suggestions"
              className="absolute z-10 top-full left-0 right-0 mt-1 bg-white rounded-xl border border-slate-200 shadow-xl max-h-64 overflow-y-auto"
            >
              {results.map((r) => (
                <div key={r.id} role="option" aria-selected={false}>
                  <button
                    type="button"
                    onClick={() => pick(r)}
                    className="w-full text-left px-3 py-2.5 hover:bg-indigo-50 flex items-start gap-2 text-sm border-b border-slate-50 last:border-0"
                  >
                    <MapPin className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    <span className="flex-1 text-slate-700 leading-tight">{r.display_name}</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {selected && (
          <div className="mt-3 text-xs text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2 flex items-start gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span className="flex-1">
              Pinned at <span className="font-mono">{parseFloat(selected.lat).toFixed(4)}, {parseFloat(selected.lon).toFixed(4)}</span>
            </span>
          </div>
        )}

        {noMatch && !selected && query.trim().length >= 3 && !searching && (
          <div className="mt-3 text-xs text-amber-700 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
            No matches. Try adding the city &amp; state, or save anyway — the address will show in the list
            but the screen won&rsquo;t pin on the map until coordinates are found.
            {googleConfigured === false && (
              <>
                {' '}Search is using free approximate address matching (no
                Google Maps key configured) — most street addresses still
                resolve, but some newer or rural addresses may not.
              </>
            )}
          </div>
        )}

        <div className="flex justify-between items-center gap-2 mt-5">
          <button
            type="button"
            onClick={handleClear}
            disabled={saving || (!currentAddress && !selected && !query.trim())}
            className="px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 rounded-lg disabled:opacity-30 disabled:cursor-not-allowed"
          >
            Clear location
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2 text-sm font-semibold text-slate-500 hover:bg-slate-100 rounded-lg disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || (!query.trim() && !currentAddress)}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-bold rounded-lg flex items-center gap-1.5 min-w-[110px] justify-center"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {saving ? 'Saving…' : 'Save location'}
            </button>
          </div>
        </div>

        <p className="text-[11px] text-slate-400 mt-4 text-center">
          Search powered by <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noopener noreferrer"
            className="underline hover:text-slate-600"
          >OpenStreetMap</a>.
        </p>
      </div>
    </div>
  );
}
