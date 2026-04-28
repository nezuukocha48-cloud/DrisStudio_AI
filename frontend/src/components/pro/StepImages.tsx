"use client";

import { Check, Loader2, RefreshCcw, Sparkles, Upload } from "lucide-react";
import { useState } from "react";

import { generateImage } from "@/lib/api";
import { runWithProvider } from "@/lib/fallback";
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
  return { base64: btoa(binary), mime: file.type || "image/png" };
}

export function StepImages({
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
  const [busySceneIdx, setBusySceneIdx] = useState<number | null>(null);
  const [allBusy, setAllBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Use the functional form of patch so the map runs against the *latest*
  // scenes array. Going through project.scenes from render closure would
  // drop every prior iteration's update during regenAll's async for-loop.
  const updateScene = (
    idx: number,
    updater: (prev: ProProject["scenes"][number]) => ProProject["scenes"][number],
  ) => {
    patch((prev) => ({
      scenes: prev.scenes.map((s, i) => (i === idx ? updater(s) : s)),
    }));
  };

  const generateForScene = async (idx: number, n: number): Promise<AssetRef[]> => {
    const imageId = providerFor("image");
    if (!imageId) throw new Error("Provider image belum diset.");
    const scene = project.scenes[idx];
    const calls = Array.from({ length: n }, () =>
      runWithProvider(creds, imageId, autoAssignments.image?.model, (provider) =>
        generateImage({
          provider,
          prompt: scene.image_prompt,
          aspect_ratio: project.aspect_ratio,
        }),
      ),
    );
    const results = await Promise.all(calls);
    return results.map((r) => ({
      mime_type: r.mime_type,
      data_base64: r.data_base64,
      source: "ai" as const,
    }));
  };

  const generateOne = async (idx: number) => {
    setBusySceneIdx(idx);
    setError(null);
    try {
      const n = project.image_candidate_count;
      const cands = await generateForScene(idx, n);
      updateScene(idx, (s) => ({
        ...s,
        image_candidates: cands,
        selected_image_index: 0,
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusySceneIdx(null);
    }
  };

  const regenerateAll = async () => {
    setAllBusy(true);
    setError(null);
    try {
      for (let i = 0; i < project.scenes.length; i++) {
        setBusySceneIdx(i);
        const cands = await generateForScene(i, project.image_candidate_count);
        updateScene(i, (s) => ({
          ...s,
          image_candidates: cands,
          selected_image_index: 0,
        }));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusySceneIdx(null);
      setAllBusy(false);
    }
  };

  const addCandidate = async (idx: number) => {
    setBusySceneIdx(idx);
    setError(null);
    try {
      const cands = await generateForScene(idx, 1);
      updateScene(idx, (s) => ({
        ...s,
        image_candidates: [...s.image_candidates, ...cands],
        selected_image_index:
          s.selected_image_index < 0 ? 0 : s.selected_image_index,
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusySceneIdx(null);
    }
  };

  const uploadCandidate = async (idx: number, file: File) => {
    const { base64, mime } = await fileToBase64(file);
    updateScene(idx, (s) => {
      const added: AssetRef = { data_base64: base64, mime_type: mime, source: "upload" };
      const candidates = [...s.image_candidates, added];
      return {
        ...s,
        image_candidates: candidates,
        selected_image_index: candidates.length - 1,
      };
    });
  };

  const setPromptAndReset = (idx: number, prompt: string) => {
    updateScene(idx, (s) => ({ ...s, image_prompt: prompt }));
  };

  const pickCandidate = (idx: number, c: number) => {
    updateScene(idx, (s) => ({ ...s, selected_image_index: c }));
  };

  const allHaveImage = project.scenes.every((s) => s.selected_image_index >= 0);

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-zinc-200 bg-white/80 dark:border-white/10 dark:bg-zinc-950/60 p-5 shadow-xl">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">Step 2 · Gambar</h3>
            <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-500">
              Generate kandidat per-scene. Klik thumbnail untuk pilih.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
              Kandidat per scene
              <div className="inline-flex overflow-hidden rounded-md border border-white/10">
                {[1, 2, 3].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => patch({ image_candidate_count: n })}
                    className={`px-3 py-1 text-xs transition ${
                      project.image_candidate_count === n
                        ? "bg-white text-zinc-900"
                        : "bg-zinc-100 dark:bg-white/5 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10"
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </label>
            <button
              type="button"
              onClick={regenerateAll}
              disabled={allBusy || project.scenes.length === 0}
              className="inline-flex items-center gap-2 rounded-lg border border-zinc-200 bg-white dark:border-white/10 dark:bg-white/5 px-3 py-2 text-xs text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {allBusy ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Sparkles size={12} />
              )}
              Generate semua
            </button>
          </div>
        </div>
        {error ? <div className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</div> : null}
      </div>

      <div className="space-y-4">
        {project.scenes.map((s, i) => (
          <div key={i} className="rounded-xl border border-zinc-200 bg-white/80 dark:border-white/10 dark:bg-zinc-950/60 p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Scene {s.scene_number}
              </span>
              <span className="text-[10px] text-zinc-600 dark:text-zinc-500">{s.duration_seconds}s</span>
            </div>
            <p className="line-clamp-2 text-xs text-zinc-600 dark:text-zinc-400">{s.narration}</p>
            <textarea
              rows={2}
              value={s.image_prompt}
              onChange={(e) => setPromptAndReset(i, e.target.value)}
              className="mt-2 w-full resize-y rounded-md border border-zinc-200 bg-white dark:border-white/10 dark:bg-black/40 p-2 text-xs text-zinc-700 dark:text-zinc-300 outline-none focus:border-fuchsia-500"
              placeholder="Prompt gambar"
            />

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => generateOne(i)}
                disabled={busySceneIdx === i || allBusy || !s.image_prompt.trim()}
                className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-3 py-1.5 text-xs text-zinc-800 dark:text-zinc-200 hover:bg-white/20 disabled:opacity-40"
              >
                {busySceneIdx === i ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <Sparkles size={12} />
                )}
                Generate {project.image_candidate_count} kandidat
              </button>
              {s.image_candidates.length > 0 ? (
                <button
                  type="button"
                  onClick={() => addCandidate(i)}
                  disabled={busySceneIdx === i}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-transparent px-3 py-1.5 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10 disabled:opacity-40"
                >
                  <RefreshCcw size={12} /> + 1 kandidat
                </button>
              ) : null}
              <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-dashed border-white/15 px-3 py-1.5 text-xs text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/5">
                <Upload size={12} /> Upload sendiri
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void uploadCandidate(i, f);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>

            {s.image_candidates.length > 0 ? (
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {s.image_candidates.map((c, ci) => {
                  const selected = ci === s.selected_image_index;
                  return (
                    <button
                      key={ci}
                      type="button"
                      onClick={() => pickCandidate(i, ci)}
                      className={`group relative overflow-hidden rounded-lg border transition ${
                        selected
                          ? "border-fuchsia-400 ring-2 ring-fuchsia-400/50"
                          : "border-white/10 hover:border-white/30"
                      }`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`data:${c.mime_type};base64,${c.data_base64}`}
                        alt={`Scene ${s.scene_number} kandidat ${ci + 1}`}
                        className="aspect-[9/16] w-full object-cover"
                      />
                      {selected ? (
                        <span className="absolute right-1 top-1 rounded-full bg-fuchsia-500 p-1 text-white">
                          <Check size={10} />
                        </span>
                      ) : null}
                      {c.source === "upload" ? (
                        <span className="absolute left-1 top-1 rounded bg-black/60 px-1 text-[9px] text-zinc-800 dark:text-zinc-200">
                          upload
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="mt-3 rounded-lg border border-dashed border-white/10 bg-black/20 px-3 py-5 text-center text-xs text-zinc-600 dark:text-zinc-500">
                Belum ada kandidat untuk scene ini.
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="rounded-lg border border-zinc-200 bg-white dark:border-white/10 dark:bg-white/5 px-4 py-2 text-sm text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10"
        >
          ← Kembali ke Naskah
        </button>
        <button
          type="button"
          onClick={onNext}
          disabled={!allHaveImage}
          className="rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition hover:brightness-110 dark:bg-white dark:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Lanjut ke Suara →
        </button>
      </div>
    </div>
  );
}
