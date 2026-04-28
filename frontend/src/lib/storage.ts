import type { Capability, ProviderId } from "./providers";

/** A secondary key for the same provider. Used to build a fallback chain
 *  (e.g. three free-tier MiniMax accounts — switch automatically when the
 *  current key returns 429 / quota-exceeded). */
export type ExtraKey = {
  /** Short human label shown in Settings ("Akun 1", "Akun backup", dll). */
  label?: string;
  apiKey: string;
  /** Optional per-key Base URL override. Only meaningful for providers that
   *  accept a custom endpoint (``custom``, ``openrouter``, etc.). When empty
   *  we fall back to the provider's primary ``baseUrl``. Lets users rotate
   *  through multiple OpenAI-compatible endpoints (e.g. LM Studio + vLLM +
   *  self-hosted) under one logical provider slot. */
  baseUrl?: string;
};

export type ProviderCredentials = {
  /** Primary API key. Tried first on every request. */
  apiKey: string;
  /** Optional friendly label for the primary key (shown in Settings UI). */
  primaryLabel?: string;
  /** Additional keys tried in order when the primary hits 429 / auth / quota.
   *  Capabilities, baseUrl, extra and detected probe results are shared across
   *  all keys for the same provider — we only vary the `apiKey` per retry. */
  extraKeys?: ExtraKey[];
  baseUrl?: string;
  capabilities?: Capability[];
  extra?: Record<string, string>;
  detectedCapabilities?: Partial<
    Record<Capability, { supported: boolean; models: string[]; voices: string[] }>
  >;
  lastCheckedAt?: string;
};

export type ProviderAssignments = Partial<
  Record<
    Capability,
    {
      provider: ProviderId;
      model?: string;
      voice?: string;
    }
  >
>;

const CREDS_KEY = "drisstudio:credentials:v1";
const ASSIGN_KEY = "drisstudio:assignments:v1";
const STOCK_KEYS_KEY = "drisstudio:stock-video-keys:v1";

/** Keys for the stock-video sources that require one. The keyless sources
 *  (Archive.org / Wikimedia / NASA) don't need an entry here. */
export type StockVideoKeys = {
  pexels?: string;
  pixabay?: string;
};

export function loadStockVideoKeys(): StockVideoKeys {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STOCK_KEYS_KEY);
    return raw ? (JSON.parse(raw) as StockVideoKeys) : {};
  } catch {
    return {};
  }
}

export function saveStockVideoKeys(keys: StockVideoKeys): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STOCK_KEYS_KEY, JSON.stringify(keys));
}

export type AllCredentials = Partial<Record<ProviderId, ProviderCredentials>>;

export function loadCredentials(): AllCredentials {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(CREDS_KEY);
    return raw ? (JSON.parse(raw) as AllCredentials) : {};
  } catch {
    return {};
  }
}

/** One entry in the fallback chain. Bundles the key with the base URL that
 *  should be paired with it — for providers (e.g. ``custom``) where each
 *  key points at a different OpenAI-compatible endpoint, using the primary
 *  baseUrl for every key would send requests to the wrong host. */
export type KeyCandidate = {
  apiKey: string;
  /** Resolved base URL for this key. undefined means "no endpoint override"
   *  (use the provider's hardcoded host). Empty string is treated the same. */
  baseUrl?: string;
};

/**
 * Return every unique API key saved for a provider, primary first, with
 * blanks removed. Consumed by the fallback chain in ``lib/fallback.ts``
 * and by the Settings multi-key UI when only the key strings are needed.
 *
 * NOTE: ``candidatesForProvider`` is deduped by ``(apiKey, baseUrl)`` so
 * the same apiKey can legitimately appear twice there. We collapse back to
 * unique apiKey strings here since this function's contract is "keys only".
 */
export function keysForProvider(creds: AllCredentials, id: ProviderId): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const { apiKey } of candidatesForProvider(creds, id)) {
    if (seen.has(apiKey)) continue;
    seen.add(apiKey);
    out.push(apiKey);
  }
  return out;
}

/** Like ``keysForProvider`` but also carries the per-key base URL so the
 *  fallback chain can hit different endpoints under the same provider
 *  slot (each key uses its own ``baseUrl`` when set, else the primary's).
 *
 *  Deduplication is by the ``(apiKey, resolvedBaseUrl)`` pair — not by
 *  apiKey alone — so legitimately-distinct endpoints that happen to share
 *  a dummy key (very common for self-hosted OpenAI-compatible servers like
 *  LM Studio / vLLM that accept any ``sk-dummy`` value) are all preserved.
 */
export function candidatesForProvider(
  creds: AllCredentials,
  id: ProviderId,
): KeyCandidate[] {
  const c = creds[id];
  if (!c) return [];
  const out: KeyCandidate[] = [];
  const seen = new Set<string>();
  const primaryBaseUrl = c.baseUrl || undefined;
  const push = (apiKey: string, baseUrl: string | undefined) => {
    // Compose a dedup key that distinguishes different (apiKey, baseUrl)
    // pairs. NUL separator avoids collisions with any URL character.
    const dedupKey = `${apiKey}\x00${baseUrl ?? ""}`;
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);
    out.push({ apiKey, baseUrl });
  };
  if (c.apiKey) push(c.apiKey, primaryBaseUrl);
  for (const e of c.extraKeys ?? []) {
    if (!e.apiKey) continue;
    // Per-key override takes precedence; empty string means "fall back to
    // the provider's primary baseUrl", keeping older stored configs valid.
    const resolved = e.baseUrl?.trim() ? e.baseUrl.trim() : primaryBaseUrl;
    push(e.apiKey, resolved);
  }
  return out;
}

export function saveCredentials(creds: AllCredentials): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(CREDS_KEY, JSON.stringify(creds));
}

export function loadAssignments(): ProviderAssignments {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(ASSIGN_KEY);
    return raw ? (JSON.parse(raw) as ProviderAssignments) : {};
  } catch {
    return {};
  }
}

export function saveAssignments(a: ProviderAssignments): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(ASSIGN_KEY, JSON.stringify(a));
}

/** Remove a single provider's credentials entirely (key + base url + detected caps). */
export function clearProviderCredentials(
  creds: AllCredentials,
  id: ProviderId,
): AllCredentials {
  const next = { ...creds };
  delete next[id];
  return next;
}

/** Remove all provider credentials. Used by the "Hapus semua API" button. */
export function clearAllCredentials(): AllCredentials {
  return {};
}

/**
 * Drop capability assignments that point at a provider that no longer has a
 * saved key (e.g. after a "Hapus API" click) or no longer advertises support
 * for that capability. Without this the home page would silently try to call
 * a deleted provider on the next generate.
 */
export function pruneAssignments(
  assignments: ProviderAssignments,
  creds: AllCredentials,
  supports: (id: ProviderId, cap: Capability) => boolean,
): ProviderAssignments {
  const out: ProviderAssignments = { ...assignments };
  (Object.keys(out) as Capability[]).forEach((cap) => {
    const pid = out[cap]?.provider;
    if (!pid) return;
    const c = creds[pid];
    const hasCred = !!c?.apiKey;
    if (!hasCred || !supports(pid, cap)) {
      delete out[cap];
    }
  });
  return out;
}
