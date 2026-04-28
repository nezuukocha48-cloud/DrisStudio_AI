"use client";

import Link from "next/link";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { CapabilityInfo, checkApi, CheckApiResponse } from "@/lib/api";
import {
  CAPABILITY_LABEL,
  Capability,
  PROVIDERS,
  ProviderId,
  providerSupportsCapability,
} from "@/lib/providers";
import {
  AllCredentials,
  ProviderAssignments,
  StockVideoKeys,
  clearAllCredentials,
  clearProviderCredentials,
  loadAssignments,
  loadCredentials,
  loadStockVideoKeys,
  pruneAssignments,
  saveAssignments,
  saveCredentials,
  saveStockVideoKeys,
} from "@/lib/storage";

type Status =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "done"; response: CheckApiResponse }
  | { state: "error"; message: string };

const CAPS: Capability[] = ["text", "image", "tts"];

export default function SettingsPage() {
  const [creds, setCreds] = useState<AllCredentials>({});
  const [assignments, setAssignments] = useState<ProviderAssignments>({});
  const [expanded, setExpanded] = useState<ProviderId | null>(null);
  const [statuses, setStatuses] = useState<Partial<Record<ProviderId, Status>>>({});
  const [stockKeys, setStockKeysState] = useState<StockVideoKeys>({});

  useEffect(() => {
    setCreds(loadCredentials());
    setAssignments(loadAssignments());
    setStockKeysState(loadStockVideoKeys());
  }, []);

  // Providers that (a) have a saved key AND (b) actually support each capability.
  const providersByCap = useMemo(() => {
    const map: Record<Capability, ProviderId[]> = { text: [], image: [], tts: [] };
    CAPS.forEach((cap) => {
      map[cap] = PROVIDERS.filter((p) => providerSupportsCapability(p, creds[p.id], cap)).map(
        (p) => p.id,
      );
    });
    return map;
  }, [creds]);

  const supportsFn = (id: ProviderId, cap: Capability) => {
    const meta = PROVIDERS.find((p) => p.id === id);
    if (!meta) return false;
    return providerSupportsCapability(meta, creds[id], cap);
  };

  const commitAssignments = (next: ProviderAssignments) => {
    const pruned = pruneAssignments(next, creds, supportsFn);
    setAssignments(pruned);
    saveAssignments(pruned);
  };

  const deleteProvider = (id: ProviderId) => {
    if (typeof window !== "undefined") {
      const ok = window.confirm(
        `Hapus API key untuk ${PROVIDERS.find((p) => p.id === id)?.label ?? id}? Aksi ini tidak bisa di-undo.`,
      );
      if (!ok) return;
    }
    const nextCreds = clearProviderCredentials(creds, id);
    setCreds(nextCreds);
    saveCredentials(nextCreds);
    setStatuses((s) => {
      const next = { ...s };
      delete next[id];
      return next;
    });
    // Routing yang masih nunjuk provider ini harus ikut dibersihkan.
    const prunedAssignments = pruneAssignments(assignments, nextCreds, (pid, cap) => {
      const meta = PROVIDERS.find((p) => p.id === pid);
      if (!meta) return false;
      return providerSupportsCapability(meta, nextCreds[pid], cap);
    });
    setAssignments(prunedAssignments);
    saveAssignments(prunedAssignments);
    if (expanded === id) setExpanded(null);
  };

  const deleteAll = () => {
    if (typeof window !== "undefined") {
      const ok = window.confirm(
        "Hapus SEMUA API key yang tersimpan di browser ini? Semua routing juga ikut di-reset.",
      );
      if (!ok) return;
    }
    const empty = clearAllCredentials();
    setCreds(empty);
    saveCredentials(empty);
    setAssignments({});
    saveAssignments({});
    setStatuses({});
    setExpanded(null);
  };

  const update = (id: ProviderId, patch: Partial<NonNullable<AllCredentials[ProviderId]>>) => {
    setCreds((prev) => {
      const next: AllCredentials = {
        ...prev,
        [id]: { apiKey: "", ...(prev[id] ?? {}), ...patch },
      };
      saveCredentials(next);
      return next;
    });
  };

  const runCheck = async (id: ProviderId, opts: { autoDetect?: boolean } = {}) => {
    const c = creds[id];
    if (!c?.apiKey) {
      setStatuses((s) => ({
        ...s,
        [id]: { state: "error", message: "Belum ada API key." },
      }));
      return;
    }
    // Auto-detect probes *all* capabilities on the custom endpoint, so drop
    // the user's prior hint list — otherwise skipped capabilities would be
    // silently unchecked forever. The regular Check API path keeps the hint.
    const capabilitiesHint = opts.autoDetect ? undefined : c?.capabilities;
    setStatuses((s) => ({ ...s, [id]: { state: "checking" } }));
    try {
      const response = await checkApi({
        provider: id,
        api_key: c.apiKey,
        base_url: c?.baseUrl || undefined,
        capabilities_hint: capabilitiesHint,
        auto_detect: opts.autoDetect,
        extra: c?.extra,
      });
      setStatuses((s) => ({ ...s, [id]: { state: "done", response } }));
      const detected: NonNullable<AllCredentials[ProviderId]>["detectedCapabilities"] = {};
      (
        Object.entries(response.capabilities) as [Capability, CapabilityInfo][]
      ).forEach(([cap, info]) => {
        detected[cap] = {
          supported: info.supported,
          models: info.models ?? [],
          voices: info.voices ?? [],
        };
      });
      const patch: Partial<NonNullable<AllCredentials[ProviderId]>> = {
        detectedCapabilities: detected,
        lastCheckedAt: new Date().toISOString(),
      };
      // Auto-detect on the Custom provider: also tick the capability
      // checkboxes for the user so generate flows route to this endpoint
      // without a manual follow-up click.
      if (opts.autoDetect && id === "custom") {
        patch.capabilities = (["text", "image", "tts"] as Capability[]).filter(
          (cap) => detected[cap]?.supported,
        );
      }
      update(id, patch);
    } catch (err) {
      setStatuses((s) => ({
        ...s,
        [id]: { state: "error", message: err instanceof Error ? err.message : String(err) },
      }));
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-5 py-8">
      <Link
        href="/"
        className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white/70 px-3 py-1 text-xs text-zinc-700 hover:bg-white dark:border-white/10 dark:bg-white/5 dark:text-zinc-300 dark:hover:bg-white/10"
      >
        <ArrowLeft size={12} /> Kembali ke Studio
      </Link>
      <header className="space-y-2">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold text-zinc-900 dark:text-white">Kelola API</h1>
            <p className="mt-1 max-w-2xl text-sm text-zinc-600 dark:text-zinc-400">
              Tambah satu atau <b>beberapa</b> API key per provider. Kalau key utama kena rate-limit
              atau kehabisan kuota, sistem otomatis lanjut ke akun berikutnya. Semua key disimpan
              hanya di browser kamu.
            </p>
          </div>
          {Object.values(creds).some((c) => c?.apiKey) ? (
            <button
              type="button"
              onClick={deleteAll}
              className="shrink-0 rounded-md border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-800/70 dark:bg-transparent dark:text-rose-300 dark:hover:bg-rose-950/40"
            >
              Hapus semua API
            </button>
          ) : null}
        </div>
      </header>

      <section className="space-y-4 rounded-xl border border-zinc-200 bg-white/80 p-5 backdrop-blur dark:border-white/10 dark:bg-zinc-900/60">
        <div>
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">Routing per kemampuan</h2>
          <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
            Kombinasikan beberapa API. Misal OpenAI buat script, Gemini buat gambar, MiniMax buat
            voice-over. Pilih model spesifik (contoh MiniMax <i>speech-2.8-hd</i> vs{" "}
            <i>speech-2.5-turbo</i>) di tiap baris.
          </p>
        </div>
        <div className="space-y-3">
          {CAPS.map((cap) => {
            const options = providersByCap[cap];
            const currentProvider = assignments[cap]?.provider ?? "auto";
            const fallback = options[0] ?? null;
            const pid = currentProvider === "auto" ? fallback : (currentProvider as ProviderId);
            const c = pid ? creds[pid] : undefined;
            const detected = pid ? c?.detectedCapabilities?.[cap] : undefined;
            const models = detected?.models ?? [];
            const voices = detected?.voices ?? [];
            const selectedModel = assignments[cap]?.model ?? "auto";
            const selectedVoice = assignments[cap]?.voice ?? "auto";

            const setCapRouting = (patch: {
              provider?: ProviderId | "auto";
              model?: string | "auto";
              voice?: string | "auto";
            }) => {
              const next: ProviderAssignments = { ...assignments };
              if (patch.provider !== undefined) {
                if (patch.provider === "auto") delete next[cap];
                else next[cap] = { provider: patch.provider };
                commitAssignments(next);
                return;
              }
              const cur = next[cap];
              if (!cur) return;
              const merged = { ...cur };
              if (patch.model !== undefined) {
                if (patch.model === "auto") delete merged.model;
                else merged.model = patch.model;
              }
              if (patch.voice !== undefined) {
                if (patch.voice === "auto") delete merged.voice;
                else merged.voice = patch.voice;
              }
              next[cap] = merged;
              commitAssignments(next);
            };

            return (
              <div
                key={cap}
                className="rounded-lg border border-zinc-200 bg-zinc-50 p-4 dark:border-white/5 dark:bg-white/[0.02]"
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-sm font-medium text-zinc-900 dark:text-white">
                    {CAPABILITY_LABEL[cap]}
                  </span>
                  {currentProvider === "auto" && fallback ? (
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-500">
                      Otomatis → {PROVIDERS.find((p) => p.id === fallback)?.label ?? fallback}
                    </span>
                  ) : null}
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <select
                    value={currentProvider}
                    onChange={(e) =>
                      setCapRouting({ provider: e.target.value as ProviderId | "auto" })
                    }
                    disabled={options.length === 0}
                    className="w-full rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm text-zinc-900 dark:border-white/10 dark:bg-zinc-950 dark:text-white"
                  >
                    <option value="auto">Otomatis</option>
                    {options.map((id) => (
                      <option key={id} value={id}>
                        {PROVIDERS.find((p) => p.id === id)?.label ?? id}
                      </option>
                    ))}
                  </select>
                  <select
                    value={selectedModel}
                    onChange={(e) => setCapRouting({ model: e.target.value })}
                    disabled={models.length === 0 || currentProvider === "auto"}
                    className="w-full rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm text-zinc-900 disabled:opacity-50 dark:border-white/10 dark:bg-zinc-950 dark:text-white"
                  >
                    <option value="auto">Default model</option>
                    {models.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                  {cap === "tts" ? (
                    <select
                      value={selectedVoice}
                      onChange={(e) => setCapRouting({ voice: e.target.value })}
                      disabled={voices.length === 0 || currentProvider === "auto"}
                      className="w-full rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm text-zinc-900 disabled:opacity-50 dark:border-white/10 dark:bg-zinc-950 dark:text-white"
                    >
                      <option value="auto">Default voice</option>
                      {voices.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="hidden sm:block" />
                  )}
                </div>
                {options.length === 0 ? (
                  <p className="mt-2 text-[11px] text-amber-400">
                    Belum ada API key yang support {CAPABILITY_LABEL[cap].toLowerCase()}.
                  </p>
                ) : currentProvider !== "auto" && models.length === 0 ? (
                  <p className="mt-2 text-[11px] text-zinc-500">
                    Klik <b>Check API</b> di kartu provider buat deteksi model.
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>

      <section className="space-y-3 rounded-xl border border-zinc-200 bg-white/80 p-5 backdrop-blur dark:border-white/10 dark:bg-zinc-900/60">
        <div>
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">Clip Mode · stok video</h2>
          <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
            Clip Mode cari klip stok CC0 dari lima sumber. <b>Archive.org</b>,{" "}
            <b>Wikimedia Commons</b>, dan <b>NASA</b> tidak butuh key (selalu aktif).
            Pexels &amp; Pixabay perlu API key gratis dari akunmu.
          </p>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <label className="text-xs text-zinc-600 dark:text-zinc-400">
            Pexels API key
            <div className="mt-1 flex gap-2">
              <input
                type="password"
                autoComplete="off"
                placeholder="563492ad6f9170..."
                value={stockKeys.pexels ?? ""}
                onChange={(e) => {
                  const next: StockVideoKeys = {
                    ...stockKeys,
                    pexels: e.target.value || undefined,
                  };
                  setStockKeysState(next);
                  saveStockVideoKeys(next);
                }}
                className="flex-1 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-fuchsia-500 dark:border-white/10 dark:bg-zinc-950 dark:text-white"
              />
            </div>
            <a
              href="https://www.pexels.com/api/new/"
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 inline-block text-[10px] text-fuchsia-600 hover:underline dark:text-fuchsia-400"
            >
              Dapatkan key gratis di pexels.com/api
            </a>
          </label>
          <label className="text-xs text-zinc-600 dark:text-zinc-400">
            Pixabay API key
            <div className="mt-1 flex gap-2">
              <input
                type="password"
                autoComplete="off"
                placeholder="43842091-xxxx..."
                value={stockKeys.pixabay ?? ""}
                onChange={(e) => {
                  const next: StockVideoKeys = {
                    ...stockKeys,
                    pixabay: e.target.value || undefined,
                  };
                  setStockKeysState(next);
                  saveStockVideoKeys(next);
                }}
                className="flex-1 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-fuchsia-500 dark:border-white/10 dark:bg-zinc-950 dark:text-white"
              />
            </div>
            <a
              href="https://pixabay.com/api/docs/"
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 inline-block text-[10px] text-fuchsia-600 hover:underline dark:text-fuchsia-400"
            >
              Dapatkan key gratis di pixabay.com/api/docs
            </a>
          </label>
        </div>

        <div className="flex flex-wrap gap-1.5 text-[10px]">
          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
            Archive.org — aktif
          </span>
          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
            Wikimedia — aktif
          </span>
          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
            NASA — aktif
          </span>
          <span
            className={`rounded-full px-2 py-0.5 ${
              stockKeys.pexels
                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                : "bg-zinc-200 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-500"
            }`}
          >
            Pexels — {stockKeys.pexels ? "aktif" : "butuh key"}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 ${
              stockKeys.pixabay
                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                : "bg-zinc-200 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-500"
            }`}
          >
            Pixabay — {stockKeys.pixabay ? "aktif" : "butuh key"}
          </span>
        </div>
      </section>

      <ul className="space-y-3">
        {PROVIDERS.map((p) => {
          const c = creds[p.id];
          const status = statuses[p.id];
          const isOpen = expanded === p.id;
          const extras = c?.extraKeys ?? [];
          const totalKeys = (c?.apiKey ? 1 : 0) + extras.filter((e) => e.apiKey).length;
          return (
            <li
              key={p.id}
              className="rounded-xl border border-zinc-200 bg-white/80 backdrop-blur dark:border-white/10 dark:bg-zinc-900/60"
            >
              <button
                type="button"
                className="flex w-full items-start justify-between gap-4 p-4 text-left"
                onClick={() => setExpanded(isOpen ? null : p.id)}
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-zinc-900 dark:text-white">{p.label}</span>
                    {totalKeys > 0 ? (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                        {totalKeys} key{totalKeys > 1 ? "s" : ""}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{p.description}</p>
                  {c?.detectedCapabilities ? (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {(
                        Object.entries(c.detectedCapabilities) as [
                          Capability,
                          { supported: boolean },
                        ][]
                      )
                        .filter(([, info]) => info?.supported)
                        .map(([cap]) => (
                          <span
                            key={cap}
                            className="rounded-full bg-indigo-100 px-2 py-0.5 text-xs text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300"
                          >
                            {CAPABILITY_LABEL[cap]}
                          </span>
                        ))}
                    </div>
                  ) : null}
                </div>
                <span className="text-zinc-500">{isOpen ? "▾" : "▸"}</span>
              </button>

              {isOpen ? (
                <div className="space-y-4 border-t border-zinc-200 p-4 dark:border-white/10">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium uppercase tracking-wide text-zinc-600 dark:text-zinc-400">
                        API keys
                      </span>
                      <span className="text-[11px] text-zinc-500 dark:text-zinc-500">
                        Urutan = prioritas. Kalau key atas kena rate-limit/quota, lanjut ke bawah.
                      </span>
                    </div>
                    <KeyRow
                      label={c?.primaryLabel ?? "Utama"}
                      apiKey={c?.apiKey ?? ""}
                      onLabelChange={(v) => update(p.id, { primaryLabel: v })}
                      onKeyChange={(v) => update(p.id, { apiKey: v })}
                      onDelete={c?.apiKey ? () => deleteProvider(p.id) : undefined}
                      deleteTitle="Hapus key utama + semua cadangan"
                    />
                    {extras.map((ek, idx) => (
                      <KeyRow
                        key={idx}
                        label={ek.label ?? `Cadangan ${idx + 1}`}
                        apiKey={ek.apiKey}
                        onLabelChange={(v) => {
                          const next = [...extras];
                          next[idx] = { ...ek, label: v };
                          update(p.id, { extraKeys: next });
                        }}
                        onKeyChange={(v) => {
                          const next = [...extras];
                          next[idx] = { ...ek, apiKey: v };
                          update(p.id, { extraKeys: next });
                        }}
                        onDelete={() => {
                          const next = extras.filter((_, i) => i !== idx);
                          update(p.id, { extraKeys: next });
                        }}
                        deleteTitle="Hapus key cadangan ini"
                        baseUrl={
                          p.requiresBaseUrl || p.id === "custom" ? ek.baseUrl ?? "" : undefined
                        }
                        onBaseUrlChange={
                          p.requiresBaseUrl || p.id === "custom"
                            ? (v) => {
                                const next = [...extras];
                                next[idx] = { ...ek, baseUrl: v };
                                update(p.id, { extraKeys: next });
                              }
                            : undefined
                        }
                        baseUrlPlaceholder={c?.baseUrl || "https://api.example.com/v1"}
                      />
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        const next = [...extras, { label: "", apiKey: "", baseUrl: "" }];
                        update(p.id, { extraKeys: next });
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-dashed border-zinc-300 px-3 py-1.5 text-xs text-zinc-600 hover:bg-zinc-50 dark:border-white/15 dark:text-zinc-300 dark:hover:bg-white/5"
                    >
                      <Plus size={12} /> Tambah key cadangan
                    </button>
                  </div>

                  {p.requiresBaseUrl || p.id === "custom" ? (
                    <label className="block text-sm">
                      <span className="mb-1 block text-zinc-700 dark:text-zinc-300">
                        Base URL {p.id === "custom" ? "(wajib)" : "(opsional)"}
                        <span className="ml-1 text-[11px] font-normal text-zinc-500 dark:text-zinc-500">
                          — default untuk semua key kalau Base URL per-key dikosongkan
                        </span>
                      </span>
                      <input
                        type="url"
                        placeholder="https://api.example.com/v1"
                        value={c?.baseUrl ?? ""}
                        onChange={(e) => update(p.id, { baseUrl: e.target.value })}
                        className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 outline-none focus:border-indigo-500 dark:border-white/10 dark:bg-zinc-950 dark:text-white dark:placeholder:text-zinc-600"
                      />
                    </label>
                  ) : null}

                  {p.requiresGroupId ? (
                    <label className="block text-sm">
                      <span className="mb-1 block text-zinc-700 dark:text-zinc-300">
                        Group ID (opsional — hanya wajib untuk host lama api.minimaxi.chat)
                      </span>
                      <input
                        type="text"
                        placeholder="1234567890123456789"
                        value={c?.extra?.group_id ?? ""}
                        onChange={(e) =>
                          update(p.id, {
                            extra: { ...(c?.extra ?? {}), group_id: e.target.value },
                          })
                        }
                        className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 outline-none focus:border-indigo-500 dark:border-white/10 dark:bg-zinc-950 dark:text-white dark:placeholder:text-zinc-600"
                      />
                    </label>
                  ) : null}

                  {p.id === "custom" ? (
                    <div className="space-y-2 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className="block text-zinc-700 dark:text-zinc-300">Endpoint ini mendukung:</span>
                        <span className="text-[11px] text-zinc-500 dark:text-zinc-500">
                          Belum tahu? Pakai <b className="text-zinc-700 dark:text-zinc-300">Auto-detect</b> di
                          bawah.
                        </span>
                      </div>
                      <div className="flex gap-3 text-zinc-700 dark:text-zinc-200">
                        {(["text", "image", "tts"] as const).map((cap) => {
                          const checked = (c?.capabilities ?? p.defaultCapabilities).includes(cap);
                          return (
                            <label key={cap} className="flex items-center gap-1">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  const current = c?.capabilities ?? p.defaultCapabilities;
                                  const next = e.target.checked
                                    ? Array.from(new Set([...current, cap]))
                                    : current.filter((x) => x !== cap);
                                  update(p.id, { capabilities: next });
                                }}
                              />
                              {CAPABILITY_LABEL[cap]}
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => runCheck(p.id)}
                      disabled={status?.state === "checking" || !c?.apiKey}
                      className="rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                    >
                      {status?.state === "checking" ? "Checking..." : "Check API"}
                    </button>
                    {p.id === "custom" ? (
                      <button
                        type="button"
                        onClick={() => runCheck(p.id, { autoDetect: true })}
                        disabled={
                          status?.state === "checking" ||
                          !c?.apiKey ||
                          !c?.baseUrl
                        }
                        title={
                          !c?.baseUrl
                            ? "Isi Base URL dulu"
                            : !c?.apiKey
                              ? "Isi API key dulu"
                              : "Uji /chat/completions, /images/generations, dan /audio/speech, lalu centang otomatis yang didukung"
                        }
                        className="rounded-md border border-indigo-500/60 bg-indigo-500/10 px-3 py-1.5 text-sm font-medium text-indigo-200 hover:bg-indigo-500/20 disabled:opacity-50"
                      >
                        {status?.state === "checking" ? "Detecting..." : "Auto-detect"}
                      </button>
                    ) : null}
                    {p.docsUrl ? (
                      <a
                        href={p.docsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-indigo-400 underline hover:text-indigo-300"
                      >
                        Dapatkan API key →
                      </a>
                    ) : null}
                    {c?.lastCheckedAt ? (
                      <span className="text-xs text-zinc-500">
                        Last checked: {new Date(c.lastCheckedAt).toLocaleString()}
                      </span>
                    ) : null}
                  </div>

                  {status?.state === "error" ? (
                    <div className="rounded-md bg-rose-950/40 p-3 text-sm text-rose-300">
                      {status.message}
                    </div>
                  ) : null}

                  {status?.state === "done" ? (
                    <CapabilityReport response={status.response} />
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function KeyRow({
  label,
  apiKey,
  onLabelChange,
  onKeyChange,
  onDelete,
  deleteTitle,
  baseUrl,
  onBaseUrlChange,
  baseUrlPlaceholder,
}: {
  label: string;
  apiKey: string;
  onLabelChange: (v: string) => void;
  onKeyChange: (v: string) => void;
  onDelete?: () => void;
  deleteTitle?: string;
  /** When set, render a second input for a per-key Base URL override. Used
   *  by the Custom provider so each key can point at a different
   *  OpenAI-compatible endpoint. */
  baseUrl?: string;
  onBaseUrlChange?: (v: string) => void;
  baseUrlPlaceholder?: string;
}) {
  const showBaseUrl = typeof onBaseUrlChange === "function";
  return (
    <div className="space-y-2">
      <div className="flex items-stretch gap-2">
        <input
          type="text"
          value={label}
          onChange={(e) => onLabelChange(e.target.value)}
          placeholder="Label"
          className="w-28 shrink-0 rounded-md border border-zinc-200 bg-white px-2 py-2 text-xs text-zinc-700 outline-none focus:border-indigo-500 dark:border-white/10 dark:bg-zinc-950 dark:text-zinc-200"
        />
        <input
          type="password"
          autoComplete="off"
          placeholder="sk-..."
          value={apiKey}
          onChange={(e) => onKeyChange(e.target.value)}
          className="flex-1 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-indigo-500 dark:border-white/10 dark:bg-zinc-950 dark:text-white"
        />
        {onDelete ? (
          <button
            type="button"
            onClick={onDelete}
            title={deleteTitle}
            aria-label={deleteTitle ?? "Hapus key"}
            className="rounded-md border border-rose-300 bg-rose-50 px-2 text-rose-700 hover:bg-rose-100 dark:border-rose-800/70 dark:bg-transparent dark:text-rose-300 dark:hover:bg-rose-950/40"
          >
            <Trash2 size={14} />
          </button>
        ) : null}
      </div>
      {showBaseUrl ? (
        <div className="flex items-stretch gap-2">
          <span className="flex w-28 shrink-0 items-center px-2 text-[11px] uppercase tracking-wide text-zinc-500 dark:text-zinc-500">
            Base URL
          </span>
          <input
            type="url"
            value={baseUrl ?? ""}
            onChange={(e) => onBaseUrlChange?.(e.target.value)}
            placeholder={baseUrlPlaceholder ?? "https://api.example.com/v1"}
            className="flex-1 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 outline-none focus:border-indigo-500 dark:border-white/10 dark:bg-zinc-950 dark:text-white dark:placeholder:text-zinc-600"
          />
          {onDelete ? <div className="w-8 shrink-0" aria-hidden /> : null}
        </div>
      ) : null}
    </div>
  );
}

function CapabilityReport({ response }: { response: CheckApiResponse }) {
  const entries = Object.entries(response.capabilities) as [Capability, CapabilityInfo][];
  if (!response.ok && entries.length === 0) {
    return (
      <div className="rounded-md bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
        {response.error ?? "Tidak ada kapabilitas terdeteksi."}
      </div>
    );
  }
  return (
    <div className="space-y-2 rounded-md bg-zinc-50 p-3 text-sm dark:bg-zinc-950/40">
      {!response.ok && response.error ? (
        <div className="text-xs text-amber-400">{response.error}</div>
      ) : null}
      {entries.map(([cap, info]) => (
        <div key={cap} className="flex flex-col">
          <div className="flex items-center gap-2">
            <span
              className={`inline-block h-2 w-2 rounded-full ${
                info.supported ? "bg-emerald-500" : "bg-zinc-300 dark:bg-zinc-600"
              }`}
            />
            <span className="font-medium">{CAPABILITY_LABEL[cap]}</span>
            {info.supported ? (
              <span className="text-xs text-zinc-500">
                {info.models?.length ?? 0} model
                {(info.voices?.length ?? 0) > 0 ? `, ${info.voices.length} voice` : ""}
              </span>
            ) : (
              <span className="text-xs text-zinc-500">tidak didukung</span>
            )}
          </div>
          {info.note ? <div className="pl-4 text-xs text-zinc-500">{info.note}</div> : null}
        </div>
      ))}
    </div>
  );
}
