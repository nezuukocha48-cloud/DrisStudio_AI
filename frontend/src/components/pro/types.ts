import type { AspectRatio, Scene } from "@/lib/api";
import type { BgmState } from "@/components/BgmPicker";
import type { CategoryId } from "@/lib/presets";

export type AssetRef = {
  mime_type: string;
  data_base64: string;
  source: "ai" | "upload";
};

export type ProSceneState = {
  scene_number: number;
  narration: string;
  image_prompt: string;
  duration_seconds: number;
  /** Candidate images the user can flip through; only the selected one is used at compose. */
  image_candidates: AssetRef[];
  /** Index into image_candidates; -1 = no image yet. */
  selected_image_index: number;
  audio: AssetRef | null;
  /** Per-scene voice override — falls back to project narrator_id when null. */
  voice_id: string | null;
};

export type ProStep = 1 | 2 | 3 | 4;

export type ProProject = {
  /** Server-assigned id once the project has been persisted at least once. */
  id: string | null;
  title: string;
  topic: string;
  category: CategoryId | null;
  language: string;
  style: string;
  aspect_ratio: AspectRatio;
  fps: number;
  narrator_id: string;
  num_scenes: number;
  extra_instructions: string;
  /** Default N of image candidates to request per scene on Step 2. 1..3. */
  image_candidate_count: number;
  scenes: ProSceneState[];
  step: ProStep;
  bgm_state: BgmState;
  created_at: string | null;
  updated_at: string | null;
};

/** Signature of the `patch` helper returned by useProProject. Accepts either
 *  a literal diff or a functional updater so async callers can map over the
 *  *latest* scenes array instead of a stale render closure. */
export type PatchFn = (
  p:
    | Partial<ProProject>
    | ((prev: ProProject) => Partial<ProProject>),
) => void;

export function scriptToScenes(scenes: Scene[]): ProSceneState[] {
  return scenes.map((s) => ({
    scene_number: s.scene_number,
    narration: s.narration,
    image_prompt: s.image_prompt,
    duration_seconds: s.duration_seconds,
    image_candidates: [],
    selected_image_index: -1,
    audio: null,
    voice_id: null,
  }));
}
