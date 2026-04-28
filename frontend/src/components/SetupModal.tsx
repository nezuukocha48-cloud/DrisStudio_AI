"use client";

import { ArrowRight, Check, Key, Loader2, ShieldCheck, Sparkles, X } from "lucide-react";
import { useEffect, useState } from "react";
import { CapabilityInfo, checkApi } from "@/lib/api";
import { Capability, CAPABILITY_LABEL, PROVIDERS, ProviderId } from "@/lib/providers";
import type { AllCredentials } from "@/lib/storage";

type Status =
  | { kind: "idle" }
  | { kind: "probing" }
  | { kind: "ok"; caps: Partial<Record<Capability, CapabilityInfo>> }
  | { kind: "error"; message: string };

type Props = {
  open: boolean;
  onClose: () => void;
  onSaved: (creds: AllCredentials) => void;
  initialCreds?: AllCredentials;
};

const FEATURED_PROVIDERS: ProviderId[] = ["minimax", "openai", "gemini", "elevenlabs", "custom"];

export function SetupModal({ open, onClose, onSaved, initialCreds }: Props) {
  const [provider, setProvider] = useState<ProviderId>("minimax");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [groupId, setGroupId] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  useEffect(() => {
    if (!open) return;
    // Hydrate current values for the selected provider from existing creds.
    const c = initialCreds?.[provider];
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setApiKey(c?.apiKey ?? "");
    setBaseUrl(c?.baseUrl ?? "");
    setGroupId(c?.extra?.group_id ?? "");
    setStatus({ kind: "idle" });
  }, [open, provider, initialCreds]);

  const meta = PROVIDERS.find((p) => p.id === provider)!;
  const needsGroupId = provider === "minimax" && baseUrl.includes("minimaxi.chat");
  const needsBaseUrl = meta.requiresBaseUrl;

  const run = async () => {
    if (!apiKey.trim()) {
      setStatus({ kind: "error", message: "API key kosong." });
      return;
    }
    setStatus({ kind: "probing" });
    try {
      const extra: Record<string, string> = {};
      if (needsGroupId && groupId.trim()) extra.group_id = groupId.trim();
      const r = await checkApi({
        provider,
        api_key: apiKey.trim(),
        base_url: baseUrl.trim() || undefined,
        extra: Object.keys(extra).length ? extra : undefined,
      });
      if (!r.ok) {
        setStatus({ kind: "error", message: r.error || "Key ditolak provider." });
        return;
      }
      setStatus({ kind: "ok", caps: r.capabilities });
      // Persist
      const next: AllCredentials = { ...(initialCreds ?? {}) };
      const detected: NonNullable<AllCredentials[ProviderId]>["detectedCapabilities"] = {};
      (Object.entries(r.capabilities) as [Capability, CapabilityInfo][]).forEach(([cap, info]) => {
        detected[cap] = {
          supported: info.supported,
          models: info.models ?? [],
          voices: info.voices ?? [],
        };
      });
      next[provider] = {
        apiKey: apiKey.trim(),
        baseUrl: baseUrl.trim() || undefined,
        extra: Object.keys(extra).length ? extra : undefined,
        detectedCapabilities: detected,
        lastCheckedAt: new Date().toISOString(),
      };
      onSaved(next);
    } catch (e) {
      setStatus({
        kind: "error",
        message: e instanceof Error ? e.message : String(e),
      });
    }
  };

  if (!open) return null;

  return (
    <div className="modal-fade-in fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="modal-pop-in relative w-full max-w-lg rounded-2xl border border-white/10 bg-zinc-950/90 p-6 shadow-2xl">
      <button
        type="button"
        className="absolute right-4 top-4 rounded-md p-1 text-zinc-400 hover:bg-white/5 hover:text-white"
        onClick={onClose}
        aria-label="Tutup"
      >
        <X size={18} />
      </button>

      <div className="mb-4 flex items-center gap-2">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-fuchsia-500 to-indigo-500">
          <Sparkles size={18} className="text-white" />
        </div>
        <div>
          <h2 className="text-lg font-semibold">Sambungkan provider AI</h2>
          <p className="text-xs text-zinc-400">Key disimpan hanya di browser kamu.</p>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap gap-1.5">
        {FEATURED_PROVIDERS.map((id) => {
          const p = PROVIDERS.find((pp) => pp.id === id)!;
          const active = provider === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setProvider(id)}
              className={`rounded-full px-3 py-1 text-xs transition-colors ${
                active
                  ? "bg-white text-zinc-900"
                  : "bg-white/5 text-zinc-300 hover:bg-white/10"
              }`}
            >
              {p.label}
            </button>
          );
        })}
      </div>

      <p className="mb-3 text-xs text-zinc-500">{meta.description}</p>

      <div className="space-y-3">
        <label className="block">
          <span className="mb-1 flex items-center gap-1.5 text-xs text-zinc-400">
            <Key size={12} /> API Key
          </span>
          <input
            type="password"
            autoComplete="off"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={provider === "minimax" ? "sk-..." : "masukkan key"}
            className="w-full rounded-md border border-white/10 bg-black/40 px-3 py-2 text-sm outline-none focus:border-fuchsia-500"
          />
        </label>

        {(provider === "minimax" || needsBaseUrl) && (
          <label className="block">
            <span className="mb-1 block text-xs text-zinc-400">
              Base URL {provider === "minimax" ? "(opsional)" : ""}
            </span>
            <input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={
                provider === "minimax"
                  ? "https://api.minimax.io/v1"
                  : "https://..../v1"
              }
              className="w-full rounded-md border border-white/10 bg-black/40 px-3 py-2 text-sm outline-none focus:border-fuchsia-500"
            />
          </label>
        )}

        {needsGroupId && (
          <label className="block">
            <span className="mb-1 block text-xs text-zinc-400">Group ID (legacy host)</span>
            <input
              value={groupId}
              onChange={(e) => setGroupId(e.target.value)}
              placeholder="1234567890123456789"
              className="w-full rounded-md border border-white/10 bg-black/40 px-3 py-2 text-sm outline-none focus:border-fuchsia-500"
            />
          </label>
        )}

        {meta.docsUrl && (
          <p className="text-xs text-zinc-500">
            Belum punya key?{" "}
            <a
              href={meta.docsUrl}
              target="_blank"
              rel="noreferrer"
              className="text-fuchsia-400 underline-offset-2 hover:underline"
            >
              Buka dashboard {meta.label}
            </a>
          </p>
        )}
      </div>

      {status.kind === "error" && (
        <div className="mt-3 rounded-md border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-300">
          {status.message}
        </div>
      )}

      {status.kind === "ok" && (
        <div className="mt-3 rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
          <div className="mb-1.5 flex items-center gap-1 font-medium">
            <Check size={14} /> Key valid — kapabilitas terdeteksi:
          </div>
          <ul className="space-y-0.5 text-emerald-300/90">
            {(Object.entries(status.caps) as [Capability, CapabilityInfo][])
              .filter(([, i]) => i.supported)
              .map(([cap, info]) => (
                <li key={cap}>
                  • {CAPABILITY_LABEL[cap]} — {(info.models ?? []).slice(0, 3).join(", ")}
                </li>
              ))}
          </ul>
        </div>
      )}

      <div className="mt-5 flex items-center justify-between gap-2">
        <p className="flex items-center gap-1 text-[10px] text-zinc-500">
          <ShieldCheck size={12} /> BYOK — key cuma di device kamu.
        </p>
        <button
          type="button"
          onClick={run}
          disabled={status.kind === "probing"}
          className="inline-flex items-center gap-1.5 rounded-md bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-fuchsia-500/20 hover:brightness-110 disabled:opacity-60"
        >
          {status.kind === "probing" ? (
            <Loader2 size={14} className="animate-spin" />
          ) : status.kind === "ok" ? (
            <Check size={14} />
          ) : (
            <ArrowRight size={14} />
          )}
          {status.kind === "probing"
            ? "Memverifikasi…"
            : status.kind === "ok"
              ? "Selesai"
              : "Sambungkan"}
        </button>
      </div>
      </div>
    </div>
  );
}
