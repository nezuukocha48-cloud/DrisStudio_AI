"use client";

import { Captions, Upload } from "lucide-react";
import { useCallback, useEffect, useRef } from "react";

import type { SubtitleConfig, SubtitleMode, SubtitleStyle } from "@/lib/api";

export type SubtitleState = {
  mode: SubtitleMode;
  /**
   * One entry per scene. When mode === "manual" and an entry is non-empty
   * it overrides the scene narration in the output captions; blank entries
   * fall back to the narration so partial edits still work.
   */
  manualTexts: string[];
  /** Raw .srt the user uploaded (mode === "custom"). */
  customSrt: string | null;
  customFilename: string | null;
  style: Required<SubtitleStyle>;
};

export const DEFAULT_SUBTITLE_STYLE: Required<SubtitleStyle> = {
  font: "DejaVu Sans",
  font_size: 48,
  primary_color: "&H00FFFFFF",
  outline_color: "&H80000000",
  back_color: "&H80000000",
  outline: 2,
  shadow: 0,
  alignment: 2,
  margin_v: 80,
  bold: true,
  italic: false,
};

export const DEFAULT_SUBTITLE_STATE: SubtitleState = {
  mode: "off",
  manualTexts: [],
  customSrt: null,
  customFilename: null,
  style: DEFAULT_SUBTITLE_STYLE,
};

const PREFS_KEY = "drisstudio:subtitles:prefs:v1";

type PersistedPrefs = {
  mode: SubtitleMode;
  style: Required<SubtitleStyle>;
};

export function loadSubtitlePrefs(): PersistedPrefs | null {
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
    // Ignore quota / privacy-mode errors.
  }
}

/**
 * Assemble the server-side payload. Returns `undefined` for the off mode so
 * the backend short-circuits cleanly and we don't send a useless field.
 *
 * `narrations` is the array of per-scene narration strings from the current
 * script; we seed `manual_texts` with any local edits from `state.manualTexts`
 * and the backend falls back to the scene's own `narration` when an entry is
 * blank.
 */
export function buildSubtitleConfig(
  state: SubtitleState,
  narrations: string[],
): SubtitleConfig | undefined {
  if (state.mode === "off") return undefined;
  const style: SubtitleStyle = { ...state.style };
  if (state.mode === "custom") {
    const srt = state.customSrt?.trim();
    if (!srt) return undefined;
    return { mode: "custom", srt_content: srt, style };
  }
  if (state.mode === "manual") {
    const texts = narrations.map((n, i) => state.manualTexts[i] ?? n);
    return { mode: "manual", manual_texts: texts, style };
  }
  return { mode: "auto", style };
}

const MODE_OPTIONS: { id: SubtitleMode; label: string; desc: string }[] = [
  { id: "off", label: "Off", desc: "Tanpa subtitle." },
  { id: "auto", label: "Auto", desc: "Satu cue per scene dari narasi." },
  { id: "manual", label: "Manual", desc: "Edit teks caption per scene." },
  { id: "custom", label: "Custom (.srt)", desc: "Upload file .srt sendiri." },
];

const ALIGNMENTS: { id: number; label: string }[] = [
  { id: 2, label: "Bawah tengah" },
  { id: 8, label: "Atas tengah" },
  { id: 10, label: "Tengah layar" },
  { id: 1, label: "Bawah kiri" },
  { id: 3, label: "Bawah kanan" },
];

export type SubtitlePickerProps = {
  value: SubtitleState;
  onChange: (next: SubtitleState) => void;
  /** Narration texts from the current script; drives the manual editor. */
  narrations: string[];
};

export function SubtitlePicker({ value, onChange, narrations }: SubtitlePickerProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);

  // Persist mode + style so revisiting the app restores the user's look.
  // Raw SRT and per-scene edits are deliberately NOT persisted: they're
  // script-specific.
  useEffect(() => {
    savePrefs({ mode: value.mode, style: value.style });
  }, [value.mode, value.style]);

  const setMode = (mode: SubtitleMode) => onChange({ ...value, mode });

  const setStyle = useCallback(
    (patch: Partial<Required<SubtitleStyle>>) =>
      onChange({ ...value, style: { ...value.style, ...patch } }),
    [value, onChange],
  );

  const setManualText = (i: number, text: string) => {
    const next = [...value.manualTexts];
    next[i] = text;
    onChange({ ...value, manualTexts: next });
  };

  const onFile = async (f: File | null) => {
    if (!f) return;
    const text = await f.text();
    onChange({ ...value, customSrt: text, customFilename: f.name });
  };

  return (
    <div className="rounded-lg border border-white/10 bg-white/[0.03] p-3">
      <div className="mb-2 flex items-center gap-2 text-xs uppercase tracking-wide text-zinc-400">
        <Captions className="h-3.5 w-3.5" />
        Subtitle / Caption
      </div>

      <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
        {MODE_OPTIONS.map((m) => {
          const active = value.mode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              title={m.desc}
              className={`rounded-md border px-2 py-1.5 text-xs transition ${
                active
                  ? "border-fuchsia-400/60 bg-fuchsia-500/10 text-white"
                  : "border-white/10 bg-black/30 text-zinc-300 hover:border-white/20"
              }`}
            >
              {m.label}
            </button>
          );
        })}
      </div>

      {value.mode === "manual" && (
        <div className="mt-3 space-y-2">
          <div className="text-[11px] text-zinc-500">
            Edit teks caption untuk tiap scene. Kosongkan untuk pakai narasi asli.
          </div>
          {narrations.length === 0 ? (
            <div className="rounded-md border border-dashed border-white/10 bg-black/20 px-3 py-4 text-center text-[11px] text-zinc-500">
              Generate skrip dulu — mode Manual butuh daftar scene.
            </div>
          ) : (
            narrations.map((n, i) => (
              <label key={i} className="block">
                <span className="mb-1 block text-[11px] text-zinc-500">Scene {i + 1}</span>
                <textarea
                  value={value.manualTexts[i] ?? n}
                  onChange={(e) => setManualText(i, e.target.value)}
                  rows={2}
                  className="w-full rounded-md border border-white/10 bg-black/40 px-2 py-1.5 text-xs outline-none focus:border-fuchsia-500"
                />
              </label>
            ))
          )}
        </div>
      )}

      {value.mode === "custom" && (
        <div className="mt-3 space-y-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/10"
            >
              <Upload className="h-3.5 w-3.5" />
              Upload .srt
            </button>
            <span className="truncate text-[11px] text-zinc-500">
              {value.customFilename
                ? `${value.customFilename} (${(value.customSrt?.length ?? 0).toLocaleString()} chars)`
                : "Belum ada file."}
            </span>
            <input
              ref={fileRef}
              type="file"
              accept=".srt,text/plain"
              className="hidden"
              onChange={(e) => {
                void onFile(e.target.files?.[0] ?? null);
                if (fileRef.current) fileRef.current.value = "";
              }}
            />
          </div>
          <textarea
            value={value.customSrt ?? ""}
            onChange={(e) =>
              onChange({ ...value, customSrt: e.target.value, customFilename: value.customFilename ?? "pasted.srt" })
            }
            placeholder="Atau paste isi .srt di sini…"
            rows={6}
            className="w-full rounded-md border border-white/10 bg-black/40 px-2 py-1.5 font-mono text-[11px] outline-none focus:border-fuchsia-500"
          />
        </div>
      )}

      {value.mode !== "off" && (
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <label className="block">
            <span className="mb-1 block text-[11px] text-zinc-500">Ukuran font</span>
            <input
              type="number"
              min={16}
              max={120}
              value={value.style.font_size}
              onChange={(e) => setStyle({ font_size: Number(e.target.value) || 48 })}
              className="w-full rounded-md border border-white/10 bg-black/40 px-2 py-1.5 text-xs outline-none focus:border-fuchsia-500"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] text-zinc-500">Posisi</span>
            <select
              value={value.style.alignment}
              onChange={(e) => setStyle({ alignment: Number(e.target.value) })}
              className="w-full rounded-md border border-white/10 bg-black/40 px-2 py-1.5 text-xs outline-none focus:border-fuchsia-500"
            >
              {ALIGNMENTS.map((a) => (
                <option key={a.id} value={a.id} className="bg-zinc-900">
                  {a.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] text-zinc-500">Margin (px)</span>
            <input
              type="number"
              min={0}
              max={400}
              value={value.style.margin_v}
              onChange={(e) => setStyle({ margin_v: Number(e.target.value) || 0 })}
              className="w-full rounded-md border border-white/10 bg-black/40 px-2 py-1.5 text-xs outline-none focus:border-fuchsia-500"
            />
          </label>
          <label className="col-span-2 flex items-center gap-2 text-xs text-zinc-300 sm:col-span-1">
            <input
              type="checkbox"
              checked={value.style.bold}
              onChange={(e) => setStyle({ bold: e.target.checked })}
              className="h-4 w-4"
            />
            Bold
          </label>
          <label className="col-span-2 flex items-center gap-2 text-xs text-zinc-300 sm:col-span-1">
            <input
              type="checkbox"
              checked={value.style.italic}
              onChange={(e) => setStyle({ italic: e.target.checked })}
              className="h-4 w-4"
            />
            Italic
          </label>
        </div>
      )}
    </div>
  );
}
