"use client";

import { Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";

export type Theme = "light" | "dark";

const STORAGE_KEY = "drisstudio:theme";

/**
 * Resolve the effective theme at load time. Priority:
 * 1. Explicit user choice persisted in localStorage.
 * 2. OS `prefers-color-scheme`.
 * 3. Fall back to dark to match the legacy behavior.
 *
 * Kept side-effect free so it's safe to call from the no-flash inline
 * script and from the React toggle.
 */
export function resolveInitialTheme(): Theme {
  if (typeof window === "undefined") return "dark";
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // localStorage can throw in privacy mode — fall through to OS preference.
  }
  if (window.matchMedia?.("(prefers-color-scheme: light)").matches) return "light";
  return "dark";
}

function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.dataset.theme = theme;
}

export function ThemeToggle({ className }: { className?: string }) {
  // Start as `null` so the server-rendered markup (no window) matches
  // whatever the no-flash script in layout.tsx set on <html> before
  // hydration. Once mounted on the client we read the actual theme.
  const [theme, setTheme] = useState<Theme | null>(null);

  useEffect(() => {
    // Intentional setState-in-effect: the theme is stored outside React
    // (HTML class + localStorage) and is not safe to read during SSR or
    // the first render, so we must hydrate the local mirror exactly once
    // after mount.
    //
    // We also re-run applyTheme() here to reconcile with the no-flash
    // script. When localStorage.getItem throws (privacy/incognito), the
    // no-flash script hard-falls back to dark while resolveInitialTheme
    // falls through to matchMedia. Without re-applying we'd desync: DOM
    // says dark, React state says light, first click is a no-op.
    const resolved = resolveInitialTheme();
    applyTheme(resolved);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTheme(resolved);
  }, []);

  const onToggle = () => {
    const next: Theme = (theme ?? resolveInitialTheme()) === "dark" ? "light" : "dark";
    setTheme(next);
    applyTheme(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Non-critical; toggle still works for the current tab.
    }
  };

  // Before mount we render an icon-sized placeholder so the header layout
  // doesn't jump when the toggle hydrates.
  const isDark = theme === "dark";
  const label = isDark ? "Mode terang" : "Mode gelap";

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={label}
      title={label}
      className={
        "inline-flex h-8 w-8 items-center justify-center rounded-full border border-zinc-200/80 bg-white/80 text-zinc-700 transition hover:bg-white dark:border-white/10 dark:bg-white/5 dark:text-zinc-200 dark:hover:bg-white/10 " +
        (className ?? "")
      }
    >
      {theme === null ? null : isDark ? <Sun size={14} /> : <Moon size={14} />}
    </button>
  );
}

/**
 * Inline <script> body that runs before React hydrates to prevent a flash
 * of the wrong theme. Kept as a plain string so it can be injected via
 * `dangerouslySetInnerHTML` in the root layout.
 */
export const THEME_NO_FLASH_SCRIPT = `(() => {
  try {
    // Isolate the localStorage read in its own try/catch so a throw
    // (privacy/incognito, some embedded browsers) doesn't skip the
    // matchMedia fallback and silently force dark on a light-OS user —
    // which would cause the exact dark→light flash this script exists to
    // prevent once resolveInitialTheme runs post-hydration.
    var saved = null;
    try { saved = localStorage.getItem(${JSON.stringify(STORAGE_KEY)}); } catch (_) {}
    var theme = saved === "light" || saved === "dark" ? saved : null;
    if (!theme) {
      theme = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
    }
    var root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    root.dataset.theme = theme;
  } catch (_) {
    // Last-resort guard (e.g. matchMedia missing). Fall back to dark
    // to match the legacy default.
    document.documentElement.classList.add("dark");
  }
})();`;
