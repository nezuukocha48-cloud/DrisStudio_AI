"use client";

import { Loader2, Play, Sparkles, Square, Upload } from "lucide-react";
import { useRef, useState } from "react";

import { generateTts } from "@/lib/api";
import { runWithProvider } from "@/lib/fallback";
import { NARRATORS, resolveMinimaxVoice } from "@/lib/presets";
import type { AllCredentials, ProviderAssignments } from "@/lib/storage";
import type { Capability, ProviderId } from "@/lib/providers";

import type { AssetRef, PatchFn, ProProject } from "./types";

async function fileToBase64(file: File): Promise<{ base64: string; mime: string }> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return { base64: btoa(binary), mime: file.type || "audio/mpeg" };
}

export function StepVoice({
  project,
  patch,
  onNext,
  onBack,
  creds,
  autoAssignments,
  providerFor,
}: {
  project: ProProject;
  patch: PatchFn;
  onNext: () => void;
  onBack: () => void;
  creds: AllCredentials;
  autoAssignments: ProviderAssignments;
  providerFor: (cap: Capability) => ProviderId | null;
}) {
  const [busyIdx, setBusyIdx] = useState<number | null>(null);
  const [allBusy, setAllBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingIdx, setPlayingIdx] = useState<number | null>(null);

  // Functional patch so map operates on the latest scenes array. Using the
  // closed-over project.scenes caused each iteration of regenAll to overwrite
  // the previous scene's audio because React re-renders between awaits.
  const updateScene = (
    idx: number,
    updater: (s: ProProject["scenes"][number]) => ProProject["scenes"][number],
  ) => {
    patch((prev) => ({
      scenes: prev.scenes.map((s, i) => (i === idx ? updater(s) : s)),
    }));
  };

  const voiceForScene = (idx: number): string =>
    project.scenes[idx].voice_id ?? project.narrator_id;

  const generateOne = async (idx: number): Promise<AssetRef> => {
    const ttsId = providerFor("tts");
    if (!ttsId) throw new Error("Provider TTS belum diset.");
    const scene = project.scenes[idx];
    const narratorId = voiceForScene(idx);
    // Named narrator presets map to MiniMax voice IDs and are only valid when
    // the active TTS provider is MiniMax. For any other provider (OpenAI,
    // ElevenLabs, ...) fall back to the user's configured tts voice to avoid
    // sending an unknown MiniMax ID to an unrelated API.
    const mmVoice = resolveMinimaxVoice(narratorId);
    const voice =
      ttsId === "minimax" ? mmVoice : (autoAssignments.tts?.voice ?? mmVoice);
    const r = await runWithProvider(creds, ttsId, autoAssignments.tts?.model, (provider) =>
      generateTts({
        provider,
        text: scene.narration,
        voice,
        language: project.language,
      }),
    );
    return {
      mime_type: r.mime_type,
      data_base64: r.data_base64,
      source: "ai",
    };
  };

  const regenScene = async (idx: number) => {
    setBusyIdx(idx);
    setError(null);
    try {
      const audio = await generateOne(idx);
      updateScene(idx, (s) => ({ ...s, audio }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyIdx(null);
    }
  };

  const regenAll = async () => {
    setAllBusy(true);
    setError(null);
    try {
      for (let i = 0; i < project.scenes.length; i++) {
        setBusyIdx(i);
        const audio = await generateOne(i);
        updateScene(i, (s) => ({ ...s, audio }));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyIdx(null);
      setAllBusy(false);
    }
  };

  const uploadAudio = async (idx: number, file: File) => {
    const { base64, mime } = await fileToBase64(file);
    updateScene(idx, (s) => ({
      ...s,
      audio: { data_base64: base64, mime_type: mime, source: "upload" },
    }));
  };

  const togglePlay = (idx: number) => {
    const scene = project.scenes[idx];
    if (!scene.audio) return;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (playingIdx === idx) {
      setPlayingIdx(null);
      return;
    }
    const a = new Audio(`data:${scene.audio.mime_type};base64,${scene.audio.data_base64}`);
    a.onended = () => setPlayingIdx(null);
    audioRef.current = a;
    setPlayingIdx(idx);
    void a.play();
  };

  const allHaveAudio = project.scenes.every((s) => !!s.audio);

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-zinc-200 bg-white/80 dark:border-white/10 dark:bg-zinc-950/60 p-5 shadow-xl">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">Step 3 · Suara</h3>
            <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-500">
              Generate TTS per scene. Bisa ganti suara per scene atau upload rekaman sendiri.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
              Narator default
              <select
                value={project.narrator_id}
                onChange={(e) => patch({ narrator_id: e.target.value })}
                className="rounded-md border border-zinc-200 bg-white dark:border-white/10 dark:bg-black/40 px-2 py-1 text-xs outline-none focus:border-fuchsia-500"
              >
                <option value="auto" className="bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100">
                  Otomatis (provider)
                </option>
                <optgroup label="Pria">
                  {NARRATORS.filter((n) => n.group === "pria" && n.id !== "auto").map((n) => (
                    <option key={n.id} value={n.id} className="bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100">
                      {n.label} · {n.hint}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Wanita">
                  {NARRATORS.filter((n) => n.group === "wanita").map((n) => (
                    <option key={n.id} value={n.id} className="bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100">
                      {n.label} · {n.hint}
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>
            <button
              type="button"
              onClick={regenAll}
              disabled={allBusy || project.scenes.length === 0}
              className="inline-flex items-center gap-2 rounded-lg border border-zinc-200 bg-white dark:border-white/10 dark:bg-white/5 px-3 py-2 text-xs text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {allBusy ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
              Generate semua suara
            </button>
          </div>
        </div>
        {error ? <div className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</div> : null}
      </div>

      <div className="space-y-3">
        {project.scenes.map((s, i) => (
          <div key={i} className="rounded-xl border border-zinc-200 bg-white/80 dark:border-white/10 dark:bg-zinc-950/60 p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Scene {s.scene_number}
              </span>
              <span className="text-[10px] text-zinc-600 dark:text-zinc-500">{s.duration_seconds}s</span>
            </div>
            <p className="text-xs text-zinc-700 dark:text-zinc-300">{s.narration}</p>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1 text-xs text-zinc-600 dark:text-zinc-400">
                Suara
                <select
                  value={s.voice_id ?? ""}
                  onChange={(e) =>
                    updateScene(i, (prev) => ({
                      ...prev,
                      voice_id: e.target.value || null,
                    }))
                  }
                  className="rounded-md border border-zinc-200 bg-white dark:border-white/10 dark:bg-black/40 px-2 py-1 text-xs outline-none focus:border-fuchsia-500"
                >
                  <option value="" className="bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100">
                    (ikut default: {project.narrator_id})
                  </option>
                  {NARRATORS.filter((n) => n.id !== "auto").map((n) => (
                    <option key={n.id} value={n.id} className="bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100">
                      {n.label} · {n.hint}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                onClick={() => regenScene(i)}
                disabled={busyIdx === i || allBusy || !s.narration.trim()}
                className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-3 py-1.5 text-xs text-zinc-800 dark:text-zinc-200 hover:bg-white/20 disabled:opacity-40"
              >
                {busyIdx === i ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                {s.audio ? "Regenerate" : "Generate"}
              </button>
              {s.audio ? (
                <button
                  type="button"
                  onClick={() => togglePlay(i)}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-transparent px-3 py-1.5 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10"
                >
                  {playingIdx === i ? <Square size={12} /> : <Play size={12} />}
                  {playingIdx === i ? "Stop" : "Putar"}
                </button>
              ) : null}
              <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-dashed border-white/15 px-3 py-1.5 text-xs text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/5">
                <Upload size={12} /> Upload rekaman
                <input
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void uploadAudio(i, f);
                    e.target.value = "";
                  }}
                />
              </label>
              {s.audio?.source === "upload" ? (
                <span className="text-[10px] text-amber-700 dark:text-amber-400">upload</span>
              ) : null}
            </div>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="rounded-lg border border-zinc-200 bg-white dark:border-white/10 dark:bg-white/5 px-4 py-2 text-sm text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10"
        >
          ← Kembali ke Gambar
        </button>
        <button
          type="button"
          onClick={onNext}
          disabled={!allHaveAudio}
          className="rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition hover:brightness-110 dark:bg-white dark:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Lanjut ke Compose →
        </button>
      </div>
    </div>
  );
}
