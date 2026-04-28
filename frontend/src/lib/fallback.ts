import type { ProviderConfig } from "./api";
import type { ProviderId } from "./providers";
import {
  AllCredentials,
  candidatesForProvider,
  type KeyCandidate,
} from "./storage";

/**
 * Provider-level key fallback.
 *
 * When the user has configured multiple API keys for the same provider
 * (e.g. three free-tier MiniMax accounts), we attempt every request against
 * the primary key first and only advance to the next key when the current
 * one returns a *retryable* error — rate-limit, quota-exceeded, or auth.
 *
 * This stays conservative on purpose: 5xx server errors and network
 * timeouts are **not** retried with a different key, because those usually
 * mean "try again later", not "this key is spent". Retrying them on another
 * key would just burn through the user's remaining free-tier credits.
 */

/** Errors we bounce to the next key on. Conservative by design. */
export function isQuotaOrAuthError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const m = err.message;
  if (!m) return false;
  // ``postJson`` shapes errors as ``${status}: ${body}`` — grep both sides.
  if (/^(401|403|429)\b/.test(m)) return true;
  const body = m.toLowerCase();
  return (
    body.includes("quota") ||
    body.includes("rate limit") ||
    body.includes("rate_limit") ||
    body.includes("insufficient") ||
    body.includes("exceeded") ||
    body.includes("invalid api key") ||
    body.includes("invalid_api_key") ||
    body.includes("authentication") ||
    body.includes("unauthor")
  );
}

/**
 * Try ``fn`` against each candidate (key + baseUrl) in order; stop on the
 * first success. If every candidate fails, re-throw the last error so
 * callers still see a meaningful message (typically the final "429 quota
 * exceeded"). The list is expected to already be primary-first,
 * de-duplicated, and non-empty — see ``candidatesForProvider`` in
 * ``storage.ts``.
 */
export async function callWithFallback<T>(
  candidates: KeyCandidate[],
  fn: (candidate: KeyCandidate) => Promise<T>,
): Promise<T> {
  if (candidates.length === 0) throw new Error("No API key available for provider.");
  let lastErr: unknown;
  for (let i = 0; i < candidates.length; i++) {
    try {
      return await fn(candidates[i]);
    } catch (err) {
      lastErr = err;
      // Last candidate — no point retrying, just surface the error.
      if (i === candidates.length - 1) break;
      // Non-retryable (5xx, network, unknown) — surface immediately so the
      // user isn't billed against their second free-tier account for a
      // problem on the server side.
      if (!isQuotaOrAuthError(err)) break;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/**
 * Convenience wrapper: builds the ``ProviderConfig`` from the user's saved
 * credentials for ``id`` (primary key + base URL + extras + optional model)
 * and runs ``call`` against each available key with fallback semantics.
 *
 * Every generate-* call site in the app should go through this so multi-key
 * fallback works uniformly — Quick mode, Pro mode, regenerate, metadata,
 * all the same.
 */
export async function runWithProvider<T>(
  creds: AllCredentials,
  id: ProviderId,
  model: string | undefined,
  call: (provider: ProviderConfig) => Promise<T>,
): Promise<T> {
  const c = creds[id];
  if (!c) throw new Error(`No credentials saved for provider ${id}`);

  const candidates = candidatesForProvider(creds, id);
  return callWithFallback(candidates, ({ apiKey, baseUrl }) =>
    call({
      provider: id,
      api_key: apiKey,
      base_url: baseUrl || c.baseUrl || undefined,
      extra: c.extra,
      ...(model ? { model } : {}),
    }),
  );
}
