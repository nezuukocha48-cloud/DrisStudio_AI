"use client";

import { Loader2, RefreshCcw, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import {
  deleteProject as apiDeleteProject,
  getProject as apiGetProject,
  listProjects as apiListProjects,
  type ProjectSummary,
} from "@/lib/api";

import type { ProProject } from "./types";

const STEP_LABELS = ["Naskah", "Gambar", "Suara", "Compose"];

export function ProjectHistory({
  open,
  onClose,
  onLoad,
}: {
  open: boolean;
  onClose: () => void;
  onLoad: (p: ProProject) => void;
}) {
  const [summaries, setSummaries] = useState<ProjectSummary[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiListProjects();
      setSummaries(res.projects);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const handle = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(handle);
  }, [open, refresh]);

  const handleLoad = async (id: string) => {
    setLoadingId(id);
    setError(null);
    try {
      const record = await apiGetProject<ProProject>(id);
      onLoad(record);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Hapus project ini?")) return;
    try {
      await apiDeleteProject(id);
      setSummaries((prev) => (prev ? prev.filter((s) => s.id !== id) : prev));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-end bg-black/60 backdrop-blur-sm">
      <div className="h-full w-full max-w-md overflow-y-auto border-l border-zinc-200 bg-white p-5 shadow-2xl dark:border-white/10 dark:bg-zinc-950">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">Riwayat Project</h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={refresh}
              className="rounded p-1.5 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-zinc-100"
              title="Muat ulang"
            >
              <RefreshCcw size={14} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1.5 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-zinc-100"
              title="Tutup"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        {error ? <div className="mb-3 text-xs text-red-600 dark:text-red-400">{error}</div> : null}
        {loading ? (
          <div className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-500">
            <Loader2 size={14} className="animate-spin" /> Memuat…
          </div>
        ) : null}

        {summaries && summaries.length === 0 ? (
          <div className="rounded-lg border border-dashed border-white/10 bg-black/20 p-6 text-center text-xs text-zinc-600 dark:text-zinc-500">
            Belum ada project Pro mode yang tersimpan.
          </div>
        ) : null}

        <div className="space-y-2">
          {(summaries ?? []).map((s) => {
            const stepLabel = STEP_LABELS[Math.max(0, Math.min(3, (s.step ?? 1) - 1))];
            return (
              <div
                key={s.id}
                className="rounded-xl border border-white/10 bg-white/[0.02] p-3 text-xs hover:bg-white/[0.05]"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-zinc-100">
                      {s.title || s.topic || "(untitled)"}
                    </div>
                    <div className="mt-0.5 text-[10px] text-zinc-600 dark:text-zinc-500">
                      Step · {stepLabel} · {s.num_scenes} scene ·{" "}
                      {new Date(s.updated_at).toLocaleString("id-ID")}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDelete(s.id)}
                    className="rounded p-1 text-zinc-600 dark:text-zinc-400 hover:bg-red-500/20 hover:text-red-400"
                    title="Hapus"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
                <div className="mt-2 flex justify-end">
                  <button
                    type="button"
                    onClick={() => handleLoad(s.id)}
                    disabled={loadingId === s.id}
                    className="rounded-md bg-white px-3 py-1 text-[11px] font-medium text-zinc-900 hover:brightness-110 disabled:opacity-40"
                  >
                    {loadingId === s.id ? "Memuat…" : "Buka project"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
