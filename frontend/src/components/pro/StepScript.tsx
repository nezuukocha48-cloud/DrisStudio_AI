"use client";

import {
  ArrowDown,
  ArrowUp,
  Loader2,
  Plus,
  RefreshCcw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useState } from "react";

import { CATEGORIES, DURATIONS, LANGS, STYLES, type CategoryId } from "@/lib/presets";
import { generateScript, type Scene } from "@/lib/api";
import { runWithProvider } from "@/lib/fallback";
import type { AllCredentials, ProviderAssignments } from "@/lib/storage";
import type { Capability, ProviderId } from "@/lib/providers";

import type { PatchFn, ProProject } from "./types";
import { scriptToScenes } from "./types";

export function StepScript({
  project,
  patch,
  onNext,
  creds,
  autoAssignments,
  providerFor,
}: {
  project: ProProject;
  patch: PatchFn;
  onNext: () => void;
  creds: AllCredentials;
  autoAssignments: ProviderAssignments;
  providerFor: (cap: Capability) => ProviderId | null;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pickCategory = (id: CategoryId) => {
    const c = CATEGORIES.find((x) => x.id === id)!;
    patch({
      category: id,
      style: c.style,
      extra_instructions: c.extra,
      topic:
        project.topic.trim().length === 0 ||
        CATEGORIES.some((x) => x.sample === project.topic.trim())
          ? c.sample
          : project.topic,
    });
  };

  const generateAll = async () => {
    const textId = providerFor("text");
    if (!textId) {
      setError("Belum ada provider text — sambungkan API key dulu.");
      return;
    }
    if (!project.topic.trim()) {
      setError("Topik belum diisi.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const s = await runWithProvider(creds, textId, autoAssignments.text?.model, (provider) =>
        generateScript({
          provider,
          topic: project.topic,
          language: project.language,
          style: project.style,
          num_scenes: project.num_scenes,
          extra_instructions: project.extra_instructions.trim() || undefined,
        }),
      );
      patch({
        title: s.title,
        scenes: scriptToScenes(s.scenes),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const updateScene = (idx: number, p: Partial<Scene & { duration_seconds: number }>) => {
    const next = project.scenes.map((s, i) => (i === idx ? { ...s, ...p } : s));
    patch({ scenes: next });
  };

  const addScene = () => {
    const nextNumber = project.scenes.length + 1;
    patch({
      scenes: [
        ...project.scenes,
        {
          scene_number: nextNumber,
          narration: "",
          image_prompt: "",
          duration_seconds: 5,
          image_candidates: [],
          selected_image_index: -1,
          audio: null,
          voice_id: null,
        },
      ],
    });
  };

  const removeScene = (idx: number) => {
    const next = project.scenes
      .filter((_, i) => i !== idx)
      .map((s, i) => ({ ...s, scene_number: i + 1 }));
    patch({ scenes: next });
  };

  const moveScene = (idx: number, delta: -1 | 1) => {
    const j = idx + delta;
    if (j < 0 || j >= project.scenes.length) return;
    const next = [...project.scenes];
    [next[idx], next[j]] = [next[j], next[idx]];
    patch({ scenes: next.map((s, i) => ({ ...s, scene_number: i + 1 })) });
  };

  const durationId =
    DURATIONS.find((d) => d.scenes === project.num_scenes)?.id ?? "custom";

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-zinc-200 bg-white/80 dark:border-white/10 dark:bg-zinc-950/60 p-5 shadow-xl">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">Step 1 · Naskah</h3>
          <span className="text-xs text-zinc-600 dark:text-zinc-500">
            Edit narasi, prompt gambar, dan durasi per scene sebelum lanjut.
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-9">
          {CATEGORIES.map((c) => {
            const active = project.category === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => pickCategory(c.id)}
                title={c.sub}
                className={`group flex flex-col items-center gap-1 rounded-xl border p-2 text-center transition ${
                  active
                    ? "border-fuchsia-500 bg-fuchsia-100 dark:border-fuchsia-400/60 dark:bg-fuchsia-500/10"
                    : "border-zinc-200 bg-white/70 hover:border-zinc-300 hover:bg-white dark:border-white/10 dark:bg-white/[0.03] dark:hover:border-white/20 dark:hover:bg-white/[0.06]"
                }`}
              >
                <span className="text-xl">{c.emoji}</span>
                <span className="text-[11px] font-medium leading-tight text-zinc-800 dark:text-zinc-200">
                  {c.label}
                </span>
              </button>
            );
          })}
        </div>

        <textarea
          rows={2}
          value={project.topic}
          onChange={(e) => patch({ topic: e.target.value })}
          placeholder="Topik video (mis. kenapa langit biru, dijelaskan buat anak SMP)."
          className="mt-4 w-full resize-none rounded-xl border border-zinc-200 bg-white dark:border-white/10 dark:bg-black/40 p-3 text-sm outline-none placeholder:text-zinc-500 focus:border-fuchsia-500"
        />

        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-4">
          <label className="block">
            <span className="mb-1 block text-[11px] uppercase tracking-wide text-zinc-600 dark:text-zinc-500">Bahasa</span>
            <select
              value={project.language}
              onChange={(e) => patch({ language: e.target.value })}
              className="w-full rounded-md border border-zinc-200 bg-white dark:border-white/10 dark:bg-black/40 px-3 py-2 text-sm outline-none focus:border-fuchsia-500"
            >
              {LANGS.map((l) => (
                <option key={l.id} value={l.id} className="bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100">
                  {l.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] uppercase tracking-wide text-zinc-600 dark:text-zinc-500">Gaya</span>
            <select
              value={project.style}
              onChange={(e) => patch({ style: e.target.value })}
              className="w-full rounded-md border border-zinc-200 bg-white dark:border-white/10 dark:bg-black/40 px-3 py-2 text-sm outline-none focus:border-fuchsia-500"
            >
              {STYLES.map((s) => (
                <option key={s.id} value={s.id} className="bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100">
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block md:col-span-2">
            <span className="mb-1 block text-[11px] uppercase tracking-wide text-zinc-600 dark:text-zinc-500">
              Durasi / jumlah scene
            </span>
            <select
              value={durationId}
              onChange={(e) => {
                const d = DURATIONS.find((x) => x.id === e.target.value);
                if (d) patch({ num_scenes: d.scenes });
              }}
              className="w-full rounded-md border border-zinc-200 bg-white dark:border-white/10 dark:bg-black/40 px-3 py-2 text-sm outline-none focus:border-fuchsia-500"
            >
              {DURATIONS.map((d) => (
                <option key={d.id} value={d.id} className="bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100">
                  {d.label}
                </option>
              ))}
              {durationId === "custom" ? (
                <option value="custom" className="bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100">
                  Custom ({project.num_scenes} scene)
                </option>
              ) : null}
            </select>
          </label>
        </div>

        <textarea
          rows={2}
          value={project.extra_instructions}
          onChange={(e) => patch({ extra_instructions: e.target.value })}
          placeholder="Instruksi gaya tambahan (opsional)"
          className="mt-3 w-full resize-none rounded-xl border border-zinc-200 bg-white dark:border-white/10 dark:bg-black/40 p-3 text-xs text-zinc-700 dark:text-zinc-300 outline-none placeholder:text-zinc-500 focus:border-fuchsia-500"
        />

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={generateAll}
            disabled={busy || !project.topic.trim()}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-fuchsia-500/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
            {project.scenes.length > 0 ? "Regenerate semua naskah" : "Generate naskah"}
          </button>
          {error ? <span className="text-xs text-red-600 dark:text-red-400">{error}</span> : null}
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={onNext}
              disabled={project.scenes.length === 0}
              className="rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition hover:brightness-110 dark:bg-white dark:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Lanjut ke Gambar →
            </button>
          </div>
        </div>
      </div>

      {project.scenes.length > 0 ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <input
              value={project.title}
              onChange={(e) => patch({ title: e.target.value })}
              placeholder="Judul video"
              className="w-full max-w-md rounded-lg border border-zinc-200 bg-white dark:border-white/10 dark:bg-black/40 px-3 py-2 text-sm outline-none focus:border-fuchsia-500"
            />
            <button
              type="button"
              onClick={addScene}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white dark:border-white/10 dark:bg-white/5 px-3 py-2 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10"
            >
              <Plus size={12} /> Tambah scene
            </button>
          </div>

          {project.scenes.map((s, i) => (
            <div
              key={i}
              className="rounded-xl border border-zinc-200 bg-white/80 dark:border-white/10 dark:bg-zinc-950/60 p-4"
            >
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  Scene {s.scene_number}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => moveScene(i, -1)}
                    disabled={i === 0}
                    className="rounded p-1 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/10 disabled:opacity-30"
                    title="Naikkan"
                  >
                    <ArrowUp size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveScene(i, 1)}
                    disabled={i === project.scenes.length - 1}
                    className="rounded p-1 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/10 disabled:opacity-30"
                    title="Turunkan"
                  >
                    <ArrowDown size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeScene(i)}
                    className="rounded p-1 text-zinc-600 dark:text-zinc-400 hover:bg-red-500/20 hover:text-red-400"
                    title="Hapus"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
              <label className="mb-1 block text-[10px] uppercase tracking-wide text-zinc-600 dark:text-zinc-500">
                Narasi
              </label>
              <textarea
                rows={3}
                value={s.narration}
                onChange={(e) => updateScene(i, { narration: e.target.value })}
                className="w-full resize-y rounded-md border border-zinc-200 bg-white dark:border-white/10 dark:bg-black/40 p-2 text-sm outline-none focus:border-fuchsia-500"
              />
              <label className="mt-2 mb-1 block text-[10px] uppercase tracking-wide text-zinc-600 dark:text-zinc-500">
                Prompt gambar
              </label>
              <textarea
                rows={2}
                value={s.image_prompt}
                onChange={(e) => updateScene(i, { image_prompt: e.target.value })}
                className="w-full resize-y rounded-md border border-zinc-200 bg-white dark:border-white/10 dark:bg-black/40 p-2 text-xs text-zinc-700 dark:text-zinc-300 outline-none focus:border-fuchsia-500"
              />
              <div className="mt-2 flex items-center gap-3">
                <label className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
                  Durasi
                  <input
                    type="number"
                    min={1}
                    max={30}
                    step={0.5}
                    value={s.duration_seconds}
                    onChange={(e) =>
                      updateScene(i, {
                        duration_seconds: Number(e.target.value) || 5,
                      })
                    }
                    className="w-20 rounded-md border border-zinc-200 bg-white dark:border-white/10 dark:bg-black/40 px-2 py-1 text-sm"
                  />
                  <span>detik</span>
                </label>
                {(s.image_candidates.length > 0 || s.audio) && (
                  <span className="text-[11px] text-amber-700 dark:text-amber-400">
                    <RefreshCcw size={10} className="mr-1 inline" />
                    Aset lama scene ini akan di-regenerate kalau kamu ubah narasi/prompt.
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
