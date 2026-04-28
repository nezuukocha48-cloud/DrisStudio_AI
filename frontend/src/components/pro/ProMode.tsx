"use client";

import { Clock, FilePlus2 } from "lucide-react";
import { useState } from "react";

import type { AllCredentials, ProviderAssignments } from "@/lib/storage";
import type { Capability, ProviderId } from "@/lib/providers";

import { ProjectHistory } from "./ProjectHistory";
import { StepCompose } from "./StepCompose";
import { StepImages } from "./StepImages";
import { StepScript } from "./StepScript";
import { StepVoice } from "./StepVoice";
import { useProProject } from "./useProProject";
import type { ProStep } from "./types";

const STEP_TITLES: Record<ProStep, string> = {
  1: "Naskah",
  2: "Gambar",
  3: "Suara",
  4: "Compose",
};

export function ProMode({
  creds,
  autoAssignments,
  providerFor,
}: {
  creds: AllCredentials;
  autoAssignments: ProviderAssignments;
  providerFor: (cap: Capability) => ProviderId | null;
}) {
  const {
    project,
    patch,
    setStep,
    saveStatus,
    saveError,
    replaceProject,
    resetProject,
  } = useProProject();

  const [historyOpen, setHistoryOpen] = useState(false);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white/80 dark:border-white/10 dark:bg-zinc-950/60 p-3 shadow-xl">
        <div className="flex flex-wrap items-center gap-2">
          {([1, 2, 3, 4] as ProStep[]).map((n) => {
            const active = project.step === n;
            const passed = n < project.step;
            return (
              <button
                key={n}
                type="button"
                onClick={() => setStep(n)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
                    : passed
                      ? "bg-fuchsia-100 text-fuchsia-800 hover:bg-fuchsia-200 dark:bg-fuchsia-500/20 dark:text-fuchsia-200 dark:hover:bg-fuchsia-500/30"
                      : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-white/5 dark:text-zinc-400 dark:hover:bg-white/10"
                }`}
              >
                {n}. {STEP_TITLES[n]}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-3">
          <SaveIndicator status={saveStatus} error={saveError} />
          <button
            type="button"
            onClick={() => {
              if (
                project.scenes.length > 0 &&
                !confirm("Mulai project baru? Draft sekarang akan disimpan di riwayat.")
              ) {
                return;
              }
              resetProject();
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white dark:border-white/10 dark:bg-white/5 px-3 py-1.5 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10"
            title="Project baru"
          >
            <FilePlus2 size={12} /> Baru
          </button>
          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white dark:border-white/10 dark:bg-white/5 px-3 py-1.5 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10"
          >
            <Clock size={12} /> Riwayat
          </button>
        </div>
      </div>

      {project.step === 1 ? (
        <StepScript
          project={project}
          patch={patch}
          onNext={() => setStep(2)}
          creds={creds}
          autoAssignments={autoAssignments}
          providerFor={providerFor}
        />
      ) : null}
      {project.step === 2 ? (
        <StepImages
          project={project}
          patch={patch}
          onNext={() => setStep(3)}
          onBack={() => setStep(1)}
          creds={creds}
          autoAssignments={autoAssignments}
          providerFor={providerFor}
        />
      ) : null}
      {project.step === 3 ? (
        <StepVoice
          project={project}
          patch={patch}
          onNext={() => setStep(4)}
          onBack={() => setStep(2)}
          creds={creds}
          autoAssignments={autoAssignments}
          providerFor={providerFor}
        />
      ) : null}
      {project.step === 4 ? (
        <StepCompose project={project} patch={patch} onBack={() => setStep(3)} />
      ) : null}

      <ProjectHistory
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        onLoad={(p) => {
          replaceProject(p);
          setHistoryOpen(false);
        }}
      />
    </div>
  );
}

function SaveIndicator({
  status,
  error,
}: {
  status: "idle" | "saving" | "saved" | "error";
  error: string | null;
}) {
  if (status === "idle") return null;
  if (status === "saving")
    return <span className="text-[11px] text-zinc-600 dark:text-zinc-500">Menyimpan…</span>;
  if (status === "saved")
    return <span className="text-[11px] text-emerald-700 dark:text-emerald-400">Tersimpan</span>;
  return (
    <span className="text-[11px] text-red-600 dark:text-red-400" title={error ?? ""}>
      Gagal menyimpan
    </span>
  );
}
