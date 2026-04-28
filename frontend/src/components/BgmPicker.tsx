"use client";

import { Loader2, Music, Play, Sparkles, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  BgmLibraryManifest,
  BgmLibraryTrack,
  bgmTrackUrl,
  fetchBgmLibrary,
  fetchBgmTrackBase64,
} from "@/lib/api";

export type BgmSourceMode = "none" | "upload" | "library" | "auto";

export type BgmState = {
  /** Raw base64 of the audio file (no data: prefix). */
  audioBase64: string | null;
  audioMime: string;
  filename: string | null;
  /** Source mode — controls what the picker displays and how auto-pick runs. */
  mode: BgmSourceMode;
  /** When mode === "library", the user explicitly picked this track id. */
  libraryTrackId: string | null;
  /** When mode === "auto", the id resolved from the active category's mood. */
  autoResolvedTrackId: string | null;
  /** 0 – 1 linear gain multiplier. */
  volume: number;
  ducking: boolean;
  /** Approximate dB reduction during VO — maps to sidechain ratio server-side. */
  duckDb: number;
  fadeIn: number;
  fadeOut: number;
};

export const DEFAULT_BGM_STATE: BgmState = {
  audioBase64: null,
  audioMime: "audio/mpeg",
  filename: null,
  mode: "none",
  libraryTrackId: null,
  autoResolvedTrackId: null,
  volume: 0.22,
  ducking: true,
  duckDb: 16,
  fadeIn: 1.0,
  fadeOut: 2.0,
};

const PREFS_KEY = "drisstudio:bgm:prefs:v1";

type PersistedPrefs = Pick<
  BgmState,
  "volume" | "ducking" | "duckDb" | "fadeIn" | "fadeOut" | "mode" | "libraryTrackId"
>;

export function loadBgmPrefs(): PersistedPrefs | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as PersistedPrefs;
  } catch {
    return null;
  }
}

function savePrefs(prefs: PersistedPrefs): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore quota / privacy-mode errors — prefs are non-critical.
  }
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Stable "random" pick so a given (category, seed) reproduces the same track. */
function pickTrackForMoods(
  tracks: BgmLibraryTrack[],
  moods: string[],
  seed: string,
): BgmLibraryTrack | null {
  const pool = tracks.filter((t) => moods.includes(t.mood));
  if (pool.length === 0) return null;
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return pool[hash % pool.length];
}

export function BgmPicker({
  value,
  onChange,
  categoryId,
}: {
  value: BgmState;
  onChange: (v: BgmState) => void;
  /** Active category id on the Create page — drives the "Auto" mood picker. */
  categoryId?: string | null;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploadSizeBytes, setUploadSizeBytes] = useState<number | null>(null);

  const [library, setLibrary] = useState<BgmLibraryManifest | null>(null);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const libraryFetchInFlightRef = useRef(false);
  const [loadingTrackId, setLoadingTrackId] = useState<string | null>(null);
  const [moodFilter, setMoodFilter] = useState<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const [previewingId, setPreviewingId] = useState<string | null>(null);

  // Persist knob settings + non-file mode state so creators come back to the
  // same workflow on next visit without re-picking anything file-sized.
  useEffect(() => {
    savePrefs({
      volume: value.volume,
      ducking: value.ducking,
      duckDb: value.duckDb,
      fadeIn: value.fadeIn,
      fadeOut: value.fadeOut,
      mode: value.mode,
      libraryTrackId: value.libraryTrackId,
    });
  }, [
    value.volume,
    value.ducking,
    value.duckDb,
    value.fadeIn,
    value.fadeOut,
    value.mode,
    value.libraryTrackId,
  ]);

  // Lazy-load the library manifest only when the user enters library/auto mode.
  const needLibrary = value.mode === "library" || value.mode === "auto";
  const libraryLoading = needLibrary && !library && !libraryError;
  useEffect(() => {
    if (!needLibrary || library || libraryFetchInFlightRef.current) return;
    // Ref-based guard avoids a synchronous setState inside the effect body
    // (react-hooks/set-state-in-effect). The in-flight flag is cleared on
    // both success and error via the promise chain below.
    libraryFetchInFlightRef.current = true;
    fetchBgmLibrary()
      .then((m) => setLibrary(m))
      .catch((e: unknown) =>
        setLibraryError(e instanceof Error ? e.message : "Gagal memuat library BGM"),
      )
      .finally(() => {
        libraryFetchInFlightRef.current = false;
      });
  }, [needLibrary, library]);

  // Use a ref for `value` inside loadLibraryTrack so that once the async
  // fetchBgmTrackBase64 resolves we apply the patch on top of the *latest*
  // BgmState (including any extra fields like autoResolvedTrackId that the
  // auto-pick effect sets just before invoking us). Spreading the closed-over
  // `value` would otherwise clobber those fields with a stale snapshot.
  const valueRef = useRef(value);
  useEffect(() => {
    valueRef.current = value;
  });

  const loadLibraryTrack = useCallback(
    async (trackId: string, filename: string, extra?: Partial<BgmState>) => {
      setError(null);
      setLoadingTrackId(trackId);
      try {
        const base64 = await fetchBgmTrackBase64(trackId);
        onChange({
          ...valueRef.current,
          ...extra,
          audioBase64: base64,
          audioMime: "audio/mpeg",
          filename,
          libraryTrackId: trackId,
        });
      } catch (e: unknown) {
        setError(e instanceof Error ? e.message : "Gagal mengambil track");
      } finally {
        setLoadingTrackId(null);
      }
    },
    [onChange],
  );

  // Auto-pick: when mode=auto and category/library known, resolve a track and
  // load it. Re-resolves when the category changes. We run setState inside a
  // microtask to satisfy react-hooks/set-state-in-effect — this effect only
  // needs to *dispatch* the auto-pick, not render anything itself.
  useEffect(() => {
    if (value.mode !== "auto") return;
    if (!library || !categoryId) return;
    const moods = library.category_mood_map[categoryId] ?? [];
    const pick = pickTrackForMoods(library.tracks, moods, categoryId);
    if (!pick) {
      queueMicrotask(() =>
        setError(`Belum ada track library untuk kategori ${categoryId}.`),
      );
      return;
    }
    if (value.autoResolvedTrackId === pick.id && value.audioBase64) return;
    // Pass `autoResolvedTrackId` through loadLibraryTrack so it lands in the
    // same onChange patch as the audio payload — no separate pre-flight
    // onChange that a later stale spread could overwrite.
    queueMicrotask(() => {
      void loadLibraryTrack(pick.id, `${pick.title} — ${pick.author}`, {
        autoResolvedTrackId: pick.id,
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.mode, library, categoryId]);

  const audioSrc = useMemo(() => {
    if (!value.audioBase64) return null;
    return `data:${value.audioMime};base64,${value.audioBase64}`;
  }, [value.audioBase64, value.audioMime]);

  const handleFile = async (file: File) => {
    setError(null);
    const MAX = 25 * 1024 * 1024;
    if (file.size > MAX) {
      setError(`File terlalu besar (${humanSize(file.size)}). Maks ${humanSize(MAX)}.`);
      return;
    }
    if (!file.type.startsWith("audio/")) {
      setError("File harus berformat audio (mp3, wav, ogg, m4a).");
      return;
    }
    const base64 = await fileToBase64(file);
    setUploadSizeBytes(file.size);
    onChange({
      ...value,
      audioBase64: base64,
      audioMime: file.type || "audio/mpeg",
      filename: file.name,
      libraryTrackId: null,
      autoResolvedTrackId: null,
    });
  };

  const clearAudio = () => {
    setUploadSizeBytes(null);
    onChange({
      ...value,
      audioBase64: null,
      filename: null,
      libraryTrackId: null,
      autoResolvedTrackId: null,
    });
    if (inputRef.current) inputRef.current.value = "";
  };

  const setMode = (mode: BgmSourceMode) => {
    if (mode === value.mode) return;
    if (mode === "none") {
      clearAudio();
      onChange({
        ...value,
        mode,
        audioBase64: null,
        filename: null,
        libraryTrackId: null,
        autoResolvedTrackId: null,
      });
      return;
    }
    // Switching mode: drop current audio so we don't accidentally keep an
    // upload active when the user meant to browse the library.
    onChange({
      ...value,
      mode,
      audioBase64: null,
      filename: null,
      libraryTrackId: null,
      autoResolvedTrackId: null,
    });
    setUploadSizeBytes(null);
  };

  const togglePreview = (track: BgmLibraryTrack) => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current = null;
    }
    if (previewingId === track.id) {
      setPreviewingId(null);
      return;
    }
    const a = new Audio(bgmTrackUrl(track.id));
    a.volume = 0.7;
    a.play().catch(() => {
      setPreviewingId(null);
    });
    a.addEventListener("ended", () => setPreviewingId((id) => (id === track.id ? null : id)));
    previewAudioRef.current = a;
    setPreviewingId(track.id);
  };

  // Stop preview on unmount.
  useEffect(() => {
    return () => {
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
        previewAudioRef.current = null;
      }
    };
  }, []);

  const filteredTracks = useMemo(() => {
    if (!library) return [];
    if (!moodFilter) return library.tracks;
    return library.tracks.filter((t) => t.mood === moodFilter);
  }, [library, moodFilter]);

  const autoMoods = useMemo(() => {
    if (!library || !categoryId) return [] as string[];
    return library.category_mood_map[categoryId] ?? [];
  }, [library, categoryId]);

  return (
    <div className="space-y-3 rounded-xl border border-zinc-200 dark:border-white/10 bg-white/70 dark:bg-black/30 p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Music size={14} className="text-fuchsia-600 dark:text-fuchsia-300" />
          <span className="text-sm font-medium text-zinc-800 dark:text-zinc-200">Background music</span>
          <span className="text-[10px] uppercase tracking-wide text-zinc-600 dark:text-zinc-500">opsional</span>
        </div>
        {value.audioBase64 && value.mode !== "auto" ? (
          <button
            type="button"
            onClick={clearAudio}
            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 dark:border-white/10 bg-zinc-100 dark:bg-white/5 px-2 py-1 text-[11px] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-white/10"
          >
            <Trash2 size={11} /> hapus
          </button>
        ) : null}
      </div>

      {/* Mode tabs */}
      <div className="grid grid-cols-4 gap-1 rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-white/[0.02] p-1 text-[11px]">
        {(
          [
            { id: "none", label: "Tanpa BGM" },
            { id: "library", label: "Dari Library" },
            { id: "auto", label: "Auto (ikut kategori)" },
            { id: "upload", label: "Upload sendiri" },
          ] as { id: BgmSourceMode; label: string }[]
        ).map((m) => {
          const active = value.mode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              className={`rounded-md px-2 py-1.5 transition ${
                active
                  ? "bg-fuchsia-100 text-fuchsia-800 ring-1 ring-fuchsia-400 dark:bg-fuchsia-500/20 dark:text-fuchsia-100 dark:ring-fuchsia-400/40"
                  : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/5 hover:text-zinc-900 dark:hover:text-zinc-200"
              }`}
            >
              {m.label}
            </button>
          );
        })}
      </div>

      {/* Mode content */}
      {value.mode === "none" ? (
        <p className="rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-white/[0.02] p-3 text-[11px] text-zinc-600 dark:text-zinc-500">
          Video akan dirender tanpa musik latar — cuma narasi.
        </p>
      ) : null}

      {value.mode === "upload" ? (
        !value.audioBase64 ? (
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-dashed border-zinc-300 dark:border-white/15 bg-zinc-50 dark:bg-white/[0.02] p-6 text-center text-xs text-zinc-600 dark:text-zinc-400 hover:border-zinc-400 dark:hover:border-white/25 hover:bg-zinc-100 dark:hover:bg-white/[0.04]">
            <Upload size={18} className="text-zinc-600 dark:text-zinc-500" />
            <span>Klik / drop file audio (mp3, wav, ogg, m4a)</span>
            <span className="text-[10px] text-zinc-600">
              Track di-loop otomatis kalau lebih pendek dari video
            </span>
            <input
              ref={inputRef}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFile(f);
              }}
            />
          </label>
        ) : (
          <div className="space-y-2 rounded-lg border border-zinc-200 dark:border-white/10 bg-white/70 dark:bg-black/30 p-3">
            <div className="flex items-center justify-between gap-2 text-xs text-zinc-700 dark:text-zinc-300">
              <span className="truncate" title={value.filename ?? ""}>
                {value.filename ?? "bgm.mp3"}
              </span>
              {uploadSizeBytes !== null ? (
                <span className="text-zinc-600 dark:text-zinc-500">{humanSize(uploadSizeBytes)}</span>
              ) : null}
            </div>
            {audioSrc ? <audio src={audioSrc} controls className="w-full" /> : null}
          </div>
        )
      ) : null}

      {value.mode === "library" || value.mode === "auto" ? (
        <div className="space-y-2">
          {libraryLoading ? (
            <div className="flex items-center gap-2 rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-white/[0.02] p-3 text-[11px] text-zinc-600 dark:text-zinc-400">
              <Loader2 size={12} className="animate-spin" /> Memuat library…
            </div>
          ) : null}
          {libraryError ? (
            <div className="rounded-md bg-red-50 dark:bg-red-500/10 px-3 py-1.5 text-[11px] text-red-700 dark:text-red-300">
              {libraryError}
            </div>
          ) : null}

          {library && value.mode === "auto" ? (
            <div className="rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-white/[0.02] p-3 text-[11px] text-zinc-600 dark:text-zinc-400">
              <div className="flex items-center gap-1.5 font-medium text-zinc-800 dark:text-zinc-200">
                <Sparkles size={12} className="text-fuchsia-600 dark:text-fuchsia-300" /> Auto-pick per kategori
              </div>
              {categoryId ? (
                autoMoods.length > 0 ? (
                  <>
                    <p className="mt-1">
                      Kategori <span className="text-zinc-800 dark:text-zinc-200">{categoryId}</span> →{" "}
                      mood{" "}
                      <span className="text-fuchsia-700 dark:text-fuchsia-200">{autoMoods.join(" / ")}</span>.
                    </p>
                    {value.autoResolvedTrackId ? (
                      <p className="mt-1 text-zinc-700 dark:text-zinc-300">
                        Terpilih:{" "}
                        <span className="text-zinc-900 dark:text-zinc-100">
                          {library.tracks.find((t) => t.id === value.autoResolvedTrackId)?.title ??
                            "—"}
                        </span>
                        {loadingTrackId === value.autoResolvedTrackId ? (
                          <span className="ml-2 inline-flex items-center gap-1 text-zinc-600 dark:text-zinc-500">
                            <Loader2 size={10} className="animate-spin" /> memuat…
                          </span>
                        ) : null}
                      </p>
                    ) : null}
                  </>
                ) : (
                  <p className="mt-1">
                    Belum ada mapping mood untuk kategori {categoryId}. Pilih manual di tab
                    Library.
                  </p>
                )
              ) : (
                <p className="mt-1 text-amber-700 dark:text-amber-200/80">
                  Pilih kategori dulu di atas — nanti track BGM auto ikutin mood kategorinya.
                </p>
              )}
            </div>
          ) : null}

          {library && value.mode === "library" ? (
            <>
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => setMoodFilter(null)}
                  className={`rounded-full px-2 py-0.5 text-[10px] ${
                    moodFilter === null
                      ? "bg-fuchsia-100 text-fuchsia-800 ring-1 ring-fuchsia-400 dark:bg-fuchsia-500/20 dark:text-fuchsia-100 dark:ring-fuchsia-400/40"
                      : "border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-white/[0.03] text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-white/10"
                  }`}
                >
                  semua
                </button>
                {library.moods.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMoodFilter(m.id)}
                    title={m.description}
                    className={`rounded-full px-2 py-0.5 text-[10px] ${
                      moodFilter === m.id
                        ? "bg-fuchsia-100 text-fuchsia-800 ring-1 ring-fuchsia-400 dark:bg-fuchsia-500/20 dark:text-fuchsia-100 dark:ring-fuchsia-400/40"
                        : "border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-white/[0.03] text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-white/10"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <div className="max-h-64 overflow-y-auto rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-black/20">
                <ul className="divide-y divide-zinc-200 dark:divide-white/5">
                  {filteredTracks.map((t) => {
                    const selected = value.libraryTrackId === t.id;
                    const isLoading = loadingTrackId === t.id;
                    const isPreviewing = previewingId === t.id;
                    return (
                      <li
                        key={t.id}
                        className={`flex items-center gap-2 px-3 py-2 text-xs ${
                          selected ? "bg-fuchsia-500/10" : "hover:bg-zinc-100 dark:hover:bg-white/5"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => togglePreview(t)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-zinc-200 dark:border-white/10 bg-zinc-100 dark:bg-white/5 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-white/10"
                          title={isPreviewing ? "Stop preview" : "Preview"}
                        >
                          <Play size={11} className={isPreviewing ? "text-fuchsia-600 dark:text-fuchsia-300" : ""} />
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-zinc-800 dark:text-zinc-200">{t.title}</div>
                          <div className="text-[10px] text-zinc-600 dark:text-zinc-500">
                            {t.author} · {t.mood} · {t.license}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={isLoading}
                          onClick={() =>
                            loadLibraryTrack(t.id, `${t.title} — ${t.author}`)
                          }
                          className={`rounded-md px-2 py-1 text-[10px] ${
                            selected
                              ? "bg-fuchsia-100 text-fuchsia-800 ring-1 ring-fuchsia-400 dark:bg-fuchsia-500/20 dark:text-fuchsia-100 dark:ring-fuchsia-400/40"
                              : "border border-zinc-200 dark:border-white/10 bg-zinc-100 dark:bg-white/5 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-white/10"
                          } disabled:opacity-50`}
                        >
                          {isLoading ? (
                            <span className="inline-flex items-center gap-1">
                              <Loader2 size={10} className="animate-spin" />
                              memuat
                            </span>
                          ) : selected ? (
                            "terpilih"
                          ) : (
                            "pakai"
                          )}
                        </button>
                      </li>
                    );
                  })}
                  {filteredTracks.length === 0 ? (
                    <li className="px-3 py-4 text-center text-[11px] text-zinc-600 dark:text-zinc-500">
                      Tidak ada track di mood ini.
                    </li>
                  ) : null}
                </ul>
              </div>

              {value.audioBase64 && value.libraryTrackId ? (
                <div className="rounded-lg border border-zinc-200 dark:border-white/10 bg-white/70 dark:bg-black/30 p-2">
                  <div className="mb-1 text-[11px] text-zinc-600 dark:text-zinc-400">
                    Siap pakai: {value.filename ?? "track"}
                  </div>
                  {audioSrc ? <audio src={audioSrc} controls className="w-full" /> : null}
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <div className="rounded-md bg-red-50 dark:bg-red-500/10 px-3 py-1.5 text-[11px] text-red-700 dark:text-red-300">{error}</div>
      ) : null}

      {/* Mixing controls (hidden in "none" mode). */}
      {value.mode !== "none" ? (
        <div className="grid gap-3 md:grid-cols-2">
          <label className="block text-xs">
            <div className="mb-1 flex items-center justify-between text-zinc-600 dark:text-zinc-400">
              <span>Volume BGM</span>
              <span className="tabular-nums text-zinc-700 dark:text-zinc-300">{Math.round(value.volume * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={value.volume}
              onChange={(e) => onChange({ ...value, volume: Number(e.target.value) })}
              className="w-full accent-fuchsia-500"
            />
          </label>

          <label className="block text-xs">
            <div className="mb-1 flex items-center justify-between text-zinc-600 dark:text-zinc-400">
              <span>Ducking saat narasi</span>
              <span className="tabular-nums text-zinc-700 dark:text-zinc-300">
                {value.ducking ? `-${value.duckDb} dB` : "off"}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-600 dark:text-zinc-400">
                <input
                  type="checkbox"
                  checked={value.ducking}
                  onChange={(e) => onChange({ ...value, ducking: e.target.checked })}
                  className="accent-fuchsia-500"
                />
                auto
              </label>
              <input
                type="range"
                min={3}
                max={24}
                step={1}
                value={value.duckDb}
                disabled={!value.ducking}
                onChange={(e) => onChange({ ...value, duckDb: Number(e.target.value) })}
                className="w-full accent-fuchsia-500 disabled:opacity-40"
              />
            </div>
          </label>

          <label className="block text-xs">
            <div className="mb-1 flex items-center justify-between text-zinc-600 dark:text-zinc-400">
              <span>Fade in</span>
              <span className="tabular-nums text-zinc-700 dark:text-zinc-300">{value.fadeIn.toFixed(1)}s</span>
            </div>
            <input
              type="range"
              min={0}
              max={5}
              step={0.1}
              value={value.fadeIn}
              onChange={(e) => onChange({ ...value, fadeIn: Number(e.target.value) })}
              className="w-full accent-fuchsia-500"
            />
          </label>

          <label className="block text-xs">
            <div className="mb-1 flex items-center justify-between text-zinc-600 dark:text-zinc-400">
              <span>Fade out</span>
              <span className="tabular-nums text-zinc-700 dark:text-zinc-300">{value.fadeOut.toFixed(1)}s</span>
            </div>
            <input
              type="range"
              min={0}
              max={5}
              step={0.1}
              value={value.fadeOut}
              onChange={(e) => onChange({ ...value, fadeOut: Number(e.target.value) })}
              className="w-full accent-fuchsia-500"
            />
          </label>
        </div>
      ) : null}

      {value.mode !== "none" ? (
        <p className="text-[10px] leading-relaxed text-zinc-600 dark:text-zinc-500">
          Semua track library dari Komiku &amp; Monplaisir — lisensi CC0 (public domain), boleh
          dipakai di produk komersial tanpa atribusi. Ducking pakai sidechain compressor: BGM
          otomatis turun saat narator bicara, naik lagi saat jeda — biar voice-over tetap jelas.
        </p>
      ) : null}
    </div>
  );
}
