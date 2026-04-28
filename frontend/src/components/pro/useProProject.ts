"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { DEFAULT_BGM_STATE } from "@/components/BgmPicker";
import type { ProProject, ProStep } from "./types";
import {
  createProject as apiCreateProject,
  updateProject as apiUpdateProject,
} from "@/lib/api";

const DRAFT_KEY = "drisstudio:pro:draft:v1";

export function emptyProject(): ProProject {
  return {
    id: null,
    title: "",
    topic: "",
    category: null,
    language: "id",
    style: "cinematic",
    aspect_ratio: "9:16",
    fps: 30,
    narrator_id: "auto",
    num_scenes: 5,
    extra_instructions: "",
    image_candidate_count: 1,
    scenes: [],
    step: 1,
    bgm_state: { ...DEFAULT_BGM_STATE },
    created_at: null,
    updated_at: null,
  };
}

function stripTimestamps(snapshot: ProProject): Record<string, unknown> {
  const clone: Record<string, unknown> = { ...snapshot };
  delete clone.id;
  delete clone.created_at;
  delete clone.updated_at;
  return clone;
}

function loadDraft(): ProProject {
  if (typeof window === "undefined") return emptyProject();
  try {
    const raw = window.localStorage.getItem(DRAFT_KEY);
    if (!raw) return emptyProject();
    const parsed = JSON.parse(raw) as ProProject;
    if (parsed && typeof parsed === "object") {
      return { ...emptyProject(), ...parsed };
    }
  } catch {
    // Ignore: non-critical.
  }
  return emptyProject();
}

/** Round-trip `project` through the projects API so refresh / switch-device brings the draft back. */
export function useProProject() {
  const [project, setProject] = useState<ProProject>(loadDraft);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveError, setSaveError] = useState<string | null>(null);

  // Cache the latest project in a ref so the autosave effect can diff against
  // the last payload it sent up, avoiding a save loop on unrelated re-renders.
  const lastSavedRef = useRef<string>(
    JSON.stringify({ ...loadDraft(), updated_at: null }),
  );
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Tracks the in-flight POST for a brand-new project. While this is non-null,
  // later debounced saves await it (so only one create ever fires per project)
  // and then fall through to PUT against the id returned by the first create.
  const createInFlightRef = useRef<Promise<string | null> | null>(null);
  // Bumped every time the user resets or replaces the project. An in-flight
  // create captures the current generation up-front; if the generation has
  // moved on by the time it resolves, its .then skips applying the returned
  // id so it cannot clobber the identity of a fresh/loaded project.
  const projectGenerationRef = useRef(0);

  // Persist to backend with a debounce so rapid edits coalesce into one PUT.
  // The first save creates the record and stores its id back into project state.
  const flushSave = useCallback(async (snapshot: ProProject) => {
    try {
      setSaveStatus("saving");
      setSaveError(null);
      // Never POST/PUT empty shells — they clutter the history page.
      const hasContent =
        snapshot.topic.trim().length > 0 ||
        snapshot.title.trim().length > 0 ||
        snapshot.scenes.length > 0;
      if (!hasContent) {
        setSaveStatus("idle");
        return;
      }

      // A create is already in flight — wait for the id to come back, then
      // follow up with a PUT carrying the latest edits. Prevents the race
      // where two POSTs fire in parallel and create duplicate records.
      let effectiveId = snapshot.id;
      if (!effectiveId && createInFlightRef.current) {
        effectiveId = await createInFlightRef.current;
      }

      if (effectiveId) {
        const payload = stripTimestamps(snapshot);
        const updated = await apiUpdateProject(effectiveId, payload);
        const idForGuard = effectiveId;
        setProject((prev) =>
          prev.id === idForGuard
            ? {
                ...prev,
                created_at: (updated.created_at as string) ?? prev.created_at,
                updated_at: (updated.updated_at as string) ?? prev.updated_at,
              }
            : prev,
        );
      } else {
        const payload = stripTimestamps(snapshot);
        const generation = projectGenerationRef.current;
        const createPromise = apiCreateProject(payload).then((created) => {
          // Skip adopting this id if the user has since reset or loaded a
          // different project — otherwise we would overwrite the new project's
          // identity with the id of a now-orphaned record.
          if (projectGenerationRef.current !== generation) {
            return (created.id as string) ?? null;
          }
          setProject((prev) => ({
            ...prev,
            id: (created.id as string) ?? prev.id,
            created_at: (created.created_at as string) ?? prev.created_at,
            updated_at: (created.updated_at as string) ?? prev.updated_at,
          }));
          return (created.id as string) ?? null;
        });
        createInFlightRef.current = createPromise;
        try {
          await createPromise;
        } finally {
          // Clear only if this promise is still the one we installed — a
          // later save could have swapped in its own promise already.
          if (createInFlightRef.current === createPromise) {
            createInFlightRef.current = null;
          }
        }
      }
      setSaveStatus("saved");
    } catch (e) {
      setSaveStatus("error");
      setSaveError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(DRAFT_KEY, JSON.stringify(project));
    } catch {
      // Ignore quota errors.
    }
    const serialized = JSON.stringify({ ...project, updated_at: null });
    if (serialized === lastSavedRef.current) return;
    lastSavedRef.current = serialized;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      void flushSave(project);
    }, 1500);
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [project, flushSave]);

  const patch = useCallback(
    (
      p:
        | Partial<ProProject>
        | ((prev: ProProject) => Partial<ProProject>),
    ) => {
      setProject((prev) => ({
        ...prev,
        ...(typeof p === "function" ? p(prev) : p),
      }));
    },
    [],
  );

  const setStep = useCallback(
    (s: ProStep) => {
      patch({ step: s });
    },
    [patch],
  );

  const replaceProject = useCallback((p: ProProject) => {
    // Invalidate any in-flight create so its .then cannot overwrite the
    // loaded project's id. The orphaned POST is harmless — worst case it
    // leaves an empty record on disk for whatever the user was typing before.
    projectGenerationRef.current += 1;
    createInFlightRef.current = null;
    setProject(p);
    // Treat a "load" as already persisted — don't immediately POST again.
    lastSavedRef.current = JSON.stringify({ ...p, updated_at: null });
    setSaveStatus("saved");
  }, []);

  const resetProject = useCallback(() => {
    projectGenerationRef.current += 1;
    createInFlightRef.current = null;
    const fresh = emptyProject();
    setProject(fresh);
    lastSavedRef.current = JSON.stringify(fresh);
    setSaveStatus("idle");
  }, []);

  return {
    project,
    setProject,
    patch,
    setStep,
    saveStatus,
    saveError,
    replaceProject,
    resetProject,
  };
}
