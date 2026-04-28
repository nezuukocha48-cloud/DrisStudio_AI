"use client";

import { X } from "lucide-react";
import { useEffect, useMemo } from "react";
import {
  CAPABILITY_LABEL,
  Capability,
  PROVIDERS,
  ProviderId,
  providerSupportsCapability,
} from "@/lib/providers";
import { AllCredentials, ProviderAssignments } from "@/lib/storage";

const CAPS: Capability[] = ["text", "image", "tts"];

/**
 * Compact modal opened from the home page's "Ubah →" chip. Lets the user
 * pick which *provider* (and optionally which *model* / *voice*) to use
 * for each of the three capabilities — Script / Image / Voice-over.
 *
 * Deliberately *not* a place to add/edit API keys — that lives in Settings
 * (the "Kelola" button). If a user lands here without any keys the modal
 * tells them to go to Settings first.
 */
export function RoutingPopover({
  open,
  onClose,
  creds,
  assignments,
  onChange,
}: {
  open: boolean;
  onClose: () => void;
  creds: AllCredentials;
  assignments: ProviderAssignments;
  onChange: (next: ProviderAssignments) => void;
}) {
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onClose]);

  // Map: capability → list of provider ids that (a) have a key saved and
  // (b) actually support this capability (probed or declared).
  const providersByCap = useMemo(() => {
    const out: Record<Capability, ProviderId[]> = { text: [], image: [], tts: [] };
    for (const cap of CAPS) {
      out[cap] = PROVIDERS.filter((p) => providerSupportsCapability(p, creds[p.id], cap)).map(
        (p) => p.id,
      );
    }
    return out;
  }, [creds]);

  if (!open) return null;

  const setRouting = (cap: Capability, patch: {
    provider?: ProviderId | "auto";
    model?: string | "auto";
    voice?: string | "auto";
  }) => {
    const next: ProviderAssignments = { ...assignments };
    const current = next[cap] ?? { provider: "" as ProviderId };
    if (patch.provider !== undefined) {
      if (patch.provider === "auto") {
        delete next[cap];
      } else {
        next[cap] = { provider: patch.provider };
      }
      onChange(next);
      return;
    }
    if (!current.provider) return;
    const merged = { ...current };
    if (patch.model !== undefined) {
      if (patch.model === "auto") delete merged.model;
      else merged.model = patch.model;
    }
    if (patch.voice !== undefined) {
      if (patch.voice === "auto") delete merged.voice;
      else merged.voice = patch.voice;
    }
    next[cap] = merged;
    onChange(next);
  };

  const totalProviders = Object.values(creds).filter((c) => c?.apiKey).length;

  return (
    <div
      className="modal-fade-in fixed inset-0 z-30 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <div
        className="modal-pop-in w-full max-w-2xl overflow-hidden rounded-2xl border border-white/10 bg-zinc-950 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-start justify-between gap-3 border-b border-white/10 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-white">Routing provider & model</h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              Pilih provider + model untuk tiap kemampuan. Pakai <b>Otomatis</b> kalau mau
              sistem pilih sendiri dari API yang kamu punya.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X size={18} />
          </button>
        </header>

        {totalProviders === 0 ? (
          <div className="px-5 py-8 text-center text-sm text-zinc-400">
            Belum ada API key. Tambah dulu di{" "}
            <a href="/settings" className="text-indigo-400 underline hover:text-indigo-300">
              Settings → Kelola API
            </a>
            .
          </div>
        ) : (
          <div className="space-y-4 px-5 py-5">
            {CAPS.map((cap) => {
              const options = providersByCap[cap];
              const current = assignments[cap]?.provider ?? "auto";
              const fallback = options[0] ?? null;
              const pid = current === "auto" ? fallback : (current as ProviderId);
              const c = pid ? creds[pid] : undefined;
              const detected = pid ? c?.detectedCapabilities?.[cap] : undefined;
              const models = detected?.models ?? [];
              const voices = detected?.voices ?? [];
              const selectedModel = assignments[cap]?.model ?? "auto";
              const selectedVoice = assignments[cap]?.voice ?? "auto";

              return (
                <div
                  key={cap}
                  className="rounded-xl border border-white/10 bg-white/[0.02] p-4"
                >
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-white">
                      {CAPABILITY_LABEL[cap]}
                    </h3>
                    {current === "auto" && fallback ? (
                      <span className="text-[11px] text-zinc-500">
                        Otomatis →{" "}
                        {PROVIDERS.find((p) => p.id === fallback)?.label ?? fallback}
                      </span>
                    ) : null}
                  </div>

                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="Provider">
                      <select
                        value={current}
                        onChange={(e) =>
                          setRouting(cap, {
                            provider: e.target.value as ProviderId | "auto",
                          })
                        }
                        disabled={options.length === 0}
                        className="w-full rounded-md border border-white/10 bg-zinc-900 px-2 py-1.5 text-sm text-white"
                      >
                        <option value="auto">Otomatis</option>
                        {options.map((id) => (
                          <option key={id} value={id}>
                            {PROVIDERS.find((p) => p.id === id)?.label ?? id}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="Model">
                      <select
                        value={selectedModel}
                        onChange={(e) => setRouting(cap, { model: e.target.value })}
                        disabled={models.length === 0 || current === "auto"}
                        className="w-full rounded-md border border-white/10 bg-zinc-900 px-2 py-1.5 text-sm text-white disabled:opacity-50"
                      >
                        <option value="auto">Default provider</option>
                        {models.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                      {models.length === 0 ? (
                        <p className="mt-1 text-[10px] text-zinc-500">
                          Klik <b>Check API</b> di Settings buat deteksi model.
                        </p>
                      ) : null}
                    </Field>

                    {cap === "tts" ? (
                      <Field label="Voice">
                        <select
                          value={selectedVoice}
                          onChange={(e) => setRouting(cap, { voice: e.target.value })}
                          disabled={voices.length === 0 || current === "auto"}
                          className="w-full rounded-md border border-white/10 bg-zinc-900 px-2 py-1.5 text-sm text-white disabled:opacity-50"
                        >
                          <option value="auto">Default voice</option>
                          {voices.map((v) => (
                            <option key={v} value={v}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </Field>
                    ) : (
                      <div />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <footer className="flex items-center justify-end gap-3 border-t border-white/10 px-5 py-3 text-xs text-zinc-400">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md bg-white/10 px-3 py-1.5 text-white hover:bg-white/20"
          >
            Tutup
          </button>
        </footer>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block text-xs text-zinc-300">
      <span className="mb-1 block font-medium text-zinc-400">{label}</span>
      {children}
    </label>
  );
}
