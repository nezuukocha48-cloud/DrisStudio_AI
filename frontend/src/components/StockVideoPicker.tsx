"use client";

import { Film, Loader2, Search, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  searchStockVideos,
  type StockOrientation,
  type StockSourceStatus,
  type StockVideoClip,
  type StockVideoSelection,
  type StockVideoSourceKeys,
} from "@/lib/api";

const SOURCE_LABELS: Record<StockVideoSelection, string> = {
  auto: "Semua sumber",
  pexels: "Pexels",
  pixabay: "Pixabay",
  archive_org: "Archive.org",
  wikimedia: "Wikimedia",
  nasa: "NASA",
};

/** Modal picker shown when the user clicks "Ganti klip" on a scene.
 *
 * Takes ``initialQuery`` (usually the scene's ``image_prompt``), runs a stock
 * video search on mount, and calls ``onPick`` with the clip the user chose.
 * The parent closes the modal via ``onClose`` — this component stays
 * controlled and never mutates the scene state directly.
 */
export function StockVideoPicker({
  initialQuery,
  orientation,
  sourceKeys,
  defaultSelection = "auto",
  onPick,
  onClose,
}: {
  initialQuery: string;
  orientation: StockOrientation;
  sourceKeys: StockVideoSourceKeys;
  defaultSelection?: StockVideoSelection;
  onPick: (clip: StockVideoClip) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [selection, setSelection] = useState<StockVideoSelection>(defaultSelection);
  const [clips, setClips] = useState<StockVideoClip[]>([]);
  const [sources, setSources] = useState<StockSourceStatus[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const didInitialSearch = useRef(false);

  const runSearch = useCallback(async () => {
    if (!query.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await searchStockVideos({
        query: { query: query.trim(), orientation, per_page: 18 },
        selection,
        keys: sourceKeys,
      });
      setClips(res.clips);
      setSources(res.sources);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [query, orientation, selection, sourceKeys]);

  // Kick off an initial search once on mount. Subsequent searches are
  // user-driven (enter/button). The effect intentionally omits runSearch
  // from deps so changing the selection dropdown doesn't auto-fire.
  useEffect(() => {
    if (didInitialSearch.current) return;
    didInitialSearch.current = true;
    void runSearch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/50 p-4 backdrop-blur-sm dark:bg-black/70">
      <div className="w-full max-w-4xl overflow-hidden rounded-2xl border border-zinc-200 bg-white text-zinc-900 shadow-2xl dark:border-white/10 dark:bg-zinc-950 dark:text-zinc-100">
        <div className="flex items-center justify-between border-b border-zinc-200 p-4 dark:border-white/10">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Film size={16} className="text-fuchsia-500 dark:text-fuchsia-400" />
            Cari klip stok
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white"
            aria-label="Tutup"
          >
            <X size={18} />
          </button>
        </div>

        <div className="space-y-3 border-b border-zinc-200 p-4 dark:border-white/10">
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void runSearch();
                }
              }}
              placeholder="Kata kunci (mis. sunset city timelapse)"
              className="flex-1 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-fuchsia-500 dark:border-white/10 dark:bg-zinc-900 dark:text-white"
            />
            <select
              value={selection}
              onChange={(e) => setSelection(e.target.value as StockVideoSelection)}
              className="rounded-md border border-zinc-200 bg-white px-2 py-2 text-xs text-zinc-700 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-200"
            >
              {(Object.keys(SOURCE_LABELS) as StockVideoSelection[]).map((s) => (
                <option key={s} value={s}>
                  {SOURCE_LABELS[s]}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void runSearch()}
              disabled={busy || !query.trim()}
              className="inline-flex items-center gap-1.5 rounded-md bg-fuchsia-600 px-3 py-2 text-xs font-medium text-white hover:bg-fuchsia-500 disabled:opacity-50"
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />}
              Cari
            </button>
          </div>
          {sources.length ? (
            <div className="flex flex-wrap gap-1.5 text-[10px]">
              {sources.map((s) => (
                <span
                  key={s.source}
                  className={`rounded-full px-2 py-0.5 ${
                    !s.available
                      ? "bg-zinc-200 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-500"
                      : s.ok
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                        : "bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300"
                  }`}
                  title={s.note ?? undefined}
                >
                  {SOURCE_LABELS[s.source]}:{" "}
                  {!s.available
                    ? "butuh key"
                    : s.ok
                      ? `${s.count} hasil`
                      : "gagal"}
                </span>
              ))}
            </div>
          ) : null}
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-4">
          {error ? (
            <div className="rounded-md border border-rose-300 bg-rose-50 p-3 text-sm text-rose-700 dark:border-transparent dark:bg-rose-950/40 dark:text-rose-300">
              {error}
            </div>
          ) : clips.length === 0 && !busy ? (
            <div className="p-6 text-center text-sm text-zinc-500 dark:text-zinc-500">
              Tidak ada hasil. Coba kata kunci yang lebih umum atau ganti sumber.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {clips.map((clip) => (
                <button
                  key={`${clip.source}:${clip.id}`}
                  type="button"
                  onClick={() => {
                    onPick(clip);
                    onClose();
                  }}
                  className="group relative overflow-hidden rounded-md border border-zinc-200 bg-white text-left transition hover:border-fuchsia-500 dark:border-white/10 dark:bg-zinc-900"
                >
                  <div className="aspect-video w-full bg-black">
                    {clip.thumb_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={clip.thumb_url}
                        alt=""
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center text-xs text-zinc-500 dark:text-zinc-600">
                        no preview
                      </div>
                    )}
                  </div>
                  <div className="flex items-center justify-between p-1.5 text-[10px] text-zinc-600 dark:text-zinc-400">
                    <span className="uppercase tracking-wide">
                      {SOURCE_LABELS[clip.source]}
                    </span>
                    {clip.duration_seconds ? (
                      <span>{clip.duration_seconds.toFixed(0)}s</span>
                    ) : null}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
