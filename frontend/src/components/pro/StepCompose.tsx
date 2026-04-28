"use client";

import { Download, Film, Loader2, Package } from "lucide-react";
import { useMemo, useState } from "react";

import { BgmPicker, type BgmState } from "@/components/BgmPicker";
import {
  composeMp4,
  composeZip,
  fetchBgmTrackBase64,
  type BgmConfig,
  type ComposeSceneInput,
} from "@/lib/api";
import { ASPECTS } from "@/lib/presets";

import type { PatchFn, ProProject } from "./types";

async function resolveBgmPayload(bgm: BgmState): Promise<BgmConfig | undefined> {
  if (bgm.mode === "none") return undefined;
  let audioBase64 = bgm.audioBase64;
  let audioMime = bgm.audioMime;
  if (!audioBase64) {
    const trackId =
      bgm.mode === "library"
        ? bgm.libraryTrackId
        : bgm.mode === "auto"
          ? bgm.autoResolvedTrackId
          : null;
    if (!trackId) return undefined;
    const b64 = await fetchBgmTrackBase64(trackId);
    audioBase64 = b64;
    audioMime = "audio/mpeg";
  }
  return {
    audio_base64: audioBase64,
    audio_mime: audioMime,
    volume: bgm.volume,
    ducking: bgm.ducking,
    duck_reduction_db: bgm.duckDb,
    fade_in_seconds: bgm.fadeIn,
    fade_out_seconds: bgm.fadeOut,
  };
}

export function StepCompose({
  project,
  patch,
  onBack,
}: {
  project: ProProject;
  patch: PatchFn;
  onBack: () => void;
}) {
  const [busy, setBusy] = useState<"mp4" | "zip" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);

  const readyScenes = useMemo<ComposeSceneInput[]>(() => {
    return project.scenes
      .filter((s) => s.selected_image_index >= 0 && s.audio)
      .map((s) => {
        const img = s.image_candidates[s.selected_image_index]!;
        return {
          image_base64: img.data_base64,
          image_mime: img.mime_type,
          audio_base64: s.audio!.data_base64,
          audio_mime: s.audio!.mime_type,
          duration_seconds: s.duration_seconds,
        };
      });
  }, [project.scenes]);

  const canRender =
    readyScenes.length === project.scenes.length && project.scenes.length > 0;

  const doRender = async () => {
    setBusy("mp4");
    setError(null);
    try {
      const bgm = await resolveBgmPayload(project.bgm_state);
      const blob = await composeMp4({
        scenes: readyScenes,
        aspect_ratio: project.aspect_ratio,
        fps: project.fps,
        bgm,
      });
      const url = URL.createObjectURL(blob);
      setVideoUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const doZip = async () => {
    setBusy("zip");
    setError(null);
    try {
      const bgm = await resolveBgmPayload(project.bgm_state);
      const blob = await composeZip({ scenes: readyScenes, bgm });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${project.title || "drisstudio"}-assets.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-zinc-200 bg-white/80 dark:border-white/10 dark:bg-zinc-950/60 p-5 shadow-xl">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">Step 4 · Compose</h3>
            <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-500">
              Atur aspek, BGM, lalu render MP4 final.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <label className="block">
            <span className="mb-1 block text-[11px] uppercase tracking-wide text-zinc-600 dark:text-zinc-500">Aspek</span>
            <select
              value={project.aspect_ratio}
              onChange={(e) =>
                patch({ aspect_ratio: e.target.value as ProProject["aspect_ratio"] })
              }
              className="w-full rounded-md border border-zinc-200 bg-white dark:border-white/10 dark:bg-black/40 px-3 py-2 text-sm outline-none focus:border-fuchsia-500"
            >
              {ASPECTS.map((a) => (
                <option key={a.id} value={a.id} className="bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100">
                  {a.label} · {a.sub}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] uppercase tracking-wide text-zinc-600 dark:text-zinc-500">FPS</span>
            <input
              type="number"
              min={15}
              max={60}
              value={project.fps}
              onChange={(e) => patch({ fps: Number(e.target.value) || 30 })}
              className="w-full rounded-md border border-zinc-200 bg-white dark:border-white/10 dark:bg-black/40 px-3 py-2 text-sm outline-none focus:border-fuchsia-500"
            />
          </label>
          <div className="rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-600 dark:border-white/10 dark:bg-black/20 dark:text-zinc-400">
            {readyScenes.length} / {project.scenes.length} scene siap di-render.
          </div>
        </div>
      </div>

      <BgmPicker
        value={project.bgm_state}
        onChange={(v) => patch({ bgm_state: v })}
        categoryId={project.category}
      />

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          className="rounded-lg border border-zinc-200 bg-white dark:border-white/10 dark:bg-white/5 px-4 py-2 text-sm text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10"
        >
          ← Kembali ke Suara
        </button>
        <div className="ml-auto flex flex-wrap gap-2">
          <button
            type="button"
            onClick={doZip}
            disabled={!canRender || busy !== null}
            className="inline-flex items-center gap-2 rounded-lg border border-zinc-200 bg-white dark:border-white/10 dark:bg-white/5 px-4 py-2 text-sm text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy === "zip" ? <Loader2 size={14} className="animate-spin" /> : <Package size={14} />}
            Download ZIP aset
          </button>
          <button
            type="button"
            onClick={doRender}
            disabled={!canRender || busy !== null}
            className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-fuchsia-500/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy === "mp4" ? <Loader2 size={14} className="animate-spin" /> : <Film size={14} />}
            Render MP4
          </button>
        </div>
      </div>

      {error ? <div className="text-xs text-red-600 dark:text-red-400">{error}</div> : null}

      {videoUrl ? (
        <div className="rounded-2xl border border-zinc-200 bg-white/80 dark:border-white/10 dark:bg-zinc-950/60 p-4 shadow-xl">
          <video src={videoUrl} controls className="mx-auto max-h-[70vh] rounded-lg" />
          <div className="mt-3 flex justify-end">
            <a
              href={videoUrl}
              download={`${project.title || "drisstudio"}.mp4`}
              className="inline-flex items-center gap-2 rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition hover:brightness-110 dark:bg-white dark:text-zinc-900"
            >
              <Download size={14} /> Download MP4
            </a>
          </div>
        </div>
      ) : null}
    </div>
  );
}
