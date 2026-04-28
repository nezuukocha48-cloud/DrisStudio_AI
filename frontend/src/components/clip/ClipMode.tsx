"use client";

import {
  Check,
  Download,
  Eye,
  EyeOff,
  Film,
  Loader2,
  Mic,
  Pencil,
  Play,
  RefreshCcw,
  Sparkles,
  Type as TypeIcon,
  Wand2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
/* eslint-disable react-hooks/set-state-in-effect */

import {
  composeMp4,
  generateSceneNarration,
  generateScript,
  generateTts,
  searchStockVideos,
  type AspectRatio,
  type Scene,
  type Script,
  type StockOrientation,
  type StockVideoClip,
  type StockVideoSelection,
  type StockVideoSourceKeys,
} from "@/lib/api";
import type { Capability, ProviderId } from "@/lib/providers";
import { runWithProvider } from "@/lib/fallback";
import type { AllCredentials, ProviderAssignments } from "@/lib/storage";
import { loadStockVideoKeys } from "@/lib/storage";

import { StockVideoPicker } from "@/components/StockVideoPicker";

const ASPECT_TO_ORIENTATION: Record<AspectRatio, StockOrientation> = {
  "9:16": "portrait",
  "3:4": "portrait",
  "16:9": "landscape",
  "4:3": "landscape",
  "1:1": "square",
};

type ClipSceneAsset = {
  scene: Scene;
  clip: StockVideoClip | null;
  /** Ids of clips the user has rejected via "Ulangi" — we skip these when
   *  re-searching so the next pick is always different. */
  seenClipIds: string[];
  clipError?: string;
  audioB64?: string;
  audioMime?: string;
  /** True when the user changed the narration after the current audioB64 was
   *  generated. Surfaces a "suara belum sinkron" banner + unlocks the
   *  "Regen voice" button until the user explicitly re-runs TTS. */
  audioStale?: boolean;
  status:
    | "pending"
    | "searching"
    | "voice"
    | "regenerating"
    | "narration_regen"
    | "voice_regen"
    | "done"
    | "error";
  error?: string;
};

type Phase = "idle" | "script" | "scenes" | "composing" | "done" | "error";

// Theme-aware Tailwind token sets. Dark-mode preserves the existing look
// verbatim; light-mode uses soft neutrals so text + borders have enough
// contrast against the radial-wash background from globals.css.
const panelCls =
  "rounded-2xl border border-zinc-200 bg-white/80 p-5 shadow-xl backdrop-blur dark:border-white/10 dark:bg-zinc-950/60";
const labelCls = "text-xs text-zinc-600 dark:text-zinc-400";
const inputCls =
  "mt-1 w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-fuchsia-500 dark:border-white/10 dark:bg-zinc-900 dark:text-white";
const sceneCardCls =
  "flex flex-wrap items-start gap-3 rounded-lg border border-zinc-200 bg-white p-3 dark:border-white/10 dark:bg-black/30";

/** Self-contained "Clip Mode" workflow: generate script, auto-pick a stock
 *  video for each scene (from Pexels / Pixabay / Archive.org / Wikimedia /
 *  NASA), synthesize voice-overs, and compose an MP4 — all without any AI
 *  image generation.
 *
 *  Independent of the Quick mode's generate flow so it can't destabilize it;
 *  both paths share the same ``composeMp4`` / ``generateTts`` helpers.
 */
export function ClipMode({
  creds,
  autoAssignments,
  providerFor,
}: {
  creds: AllCredentials;
  autoAssignments: ProviderAssignments;
  providerFor: (cap: Capability) => ProviderId | null;
}) {
  const [topic, setTopic] = useState("");
  const [language, setLanguage] = useState("id");
  const [style, setStyle] = useState("cinematic");
  const [numScenes, setNumScenes] = useState(5);
  const [aspect, setAspect] = useState<AspectRatio>("9:16");
  const [selection, setSelection] = useState<StockVideoSelection>("auto");
  const [stockKeys, setStockKeys] = useState<StockVideoSourceKeys>({});
  const [script, setScript] = useState<Script | null>(null);
  const [assets, setAssets] = useState<ClipSceneAsset[]>([]);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [finalUrl, setFinalUrl] = useState<string | null>(null);
  const [finalMime, setFinalMime] = useState<string>("");
  const [pickerFor, setPickerFor] = useState<number | null>(null);
  const [previewFor, setPreviewFor] = useState<number | null>(null);

  useEffect(() => {
    // localStorage is not safe to read during SSR; mirror into React state
    // exactly once after mount. The rule wants us to move this to an event
    // handler or external store, but neither applies — this is a pure
    // hydration bridge.
    setStockKeys(loadStockVideoKeys());
  }, []);

  const textId = providerFor("text");
  const ttsId = providerFor("tts");
  const missingProviders = [
    !textId ? "text (script)" : null,
    !ttsId ? "tts (voice)" : null,
  ].filter(Boolean);

  const anyStockSource =
    Boolean(stockKeys.pexels) ||
    Boolean(stockKeys.pixabay) ||
    true; // archive / wikimedia / nasa are always available

  const canGenerate =
    topic.trim().length > 0 &&
    missingProviders.length === 0 &&
    anyStockSource &&
    phase !== "script" &&
    phase !== "scenes" &&
    phase !== "composing";

  const orientation = ASPECT_TO_ORIENTATION[aspect];

  const setSceneAsset = (i: number, patch: Partial<ClipSceneAsset>) => {
    setAssets((prev) => {
      const next = [...prev];
      next[i] = { ...next[i], ...patch };
      return next;
    });
  };

  /** Search stock sources for a scene and return the first result whose id is
   *  not in ``excludeIds``. We pull a slightly larger page than usual so
   *  "Ulangi" has room to pick something different. */
  const pickClipForScene = async (
    scene: Scene,
    excludeIds: string[] = [],
  ): Promise<StockVideoClip | null> => {
    // Primary query: the scene's visual prompt. Most image_prompts are already
    // in English and descriptive, which is what stock-video search engines
    // want. If that returns nothing we retry with a truncated version of the
    // narration as a last-ditch fallback.
    const queries = [scene.image_prompt, scene.narration.slice(0, 120)].filter(
      (q) => q && q.trim().length > 0,
    );
    const excluded = new Set(excludeIds);
    for (const q of queries) {
      try {
        const res = await searchStockVideos({
          query: {
            query: q.trim(),
            orientation,
            per_page: 12,
            min_duration: Math.max(1, scene.duration_seconds * 0.5),
          },
          selection,
          keys: stockKeys,
        });
        const fresh = res.clips.find((c) => !excluded.has(`${c.source}:${c.id}`));
        if (fresh) return fresh;
        // All results already seen — fall through to the next query (narration
        // fallback) and ultimately to null, which lets the caller surface the
        // "tidak ada klip lain" message rather than silently recycle the same
        // clip the user just rejected.
      } catch {
        // swallow and try the next query
      }
    }
    return null;
  };

  const revokeFinal = () => {
    if (finalUrl) URL.revokeObjectURL(finalUrl);
    setFinalUrl(null);
    setFinalMime("");
  };

  const generate = async () => {
    if (!textId || !ttsId) return;
    setError(null);
    revokeFinal();
    setPhase("script");
    try {
      const s = await runWithProvider(
        creds,
        textId,
        autoAssignments.text?.model,
        (provider) =>
          generateScript({
            provider,
            topic,
            language,
            style,
            num_scenes: numScenes,
          }),
      );
      setScript(s);

      const initial: ClipSceneAsset[] = s.scenes.map((scene) => ({
        scene,
        clip: null,
        seenClipIds: [],
        status: "searching",
      }));
      setAssets(initial);
      setPhase("scenes");

      // Fill in each scene sequentially so we don't flood Pexels/Pixabay with
      // parallel requests (both have rate limits), and so TTS quota is spent
      // in order if the run aborts halfway.
      for (let i = 0; i < s.scenes.length; i++) {
        const scene = s.scenes[i];
        setSceneAsset(i, { status: "searching" });
        const clip = await pickClipForScene(scene);
        if (!clip) {
          setSceneAsset(i, {
            status: "error",
            clipError:
              "Tidak ada klip stok untuk keyword ini. Klik 'Edit' untuk cari manual, atau ubah topik.",
          });
          continue;
        }
        setSceneAsset(i, {
          clip,
          seenClipIds: [`${clip.source}:${clip.id}`],
          status: "voice",
        });

        try {
          const tts = await runWithProvider(
            creds,
            ttsId,
            autoAssignments.tts?.model,
            (provider) =>
              generateTts({
                provider,
                text: scene.narration,
                language,
              }),
          );
          setSceneAsset(i, {
            audioB64: tts.data_base64,
            audioMime: tts.mime_type,
            status: "done",
          });
        } catch (e) {
          setSceneAsset(i, {
            status: "error",
            error: e instanceof Error ? e.message : String(e),
          });
        }
      }

      setPhase("idle");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    }
  };

  /** Replace a scene's narration with user-edited text. Marks the TTS audio
   *  as stale so the "Regen voice" button becomes actionable and compose
   *  is blocked on this scene until voice is re-synthesized. */
  const updateSceneNarration = (i: number, narration: string) => {
    setAssets((prev) => {
      const next = [...prev];
      const cur = next[i];
      if (!cur) return prev;
      const trimmed = narration.trim();
      const changed = trimmed !== cur.scene.narration.trim();
      next[i] = {
        ...cur,
        scene: { ...cur.scene, narration },
        audioStale: changed ? Boolean(cur.audioB64) : cur.audioStale,
      };
      return next;
    });
  };

  /** Regenerate the narration for a single scene by prompting the text
   *  provider directly. Keeps the clip + script structure untouched. */
  const regenerateNarration = async (i: number) => {
    if (!textId) return;
    const asset = assets[i];
    if (!asset) return;
    setSceneAsset(i, {
      status: "narration_regen",
      error: undefined,
    });
    try {
      const res = await runWithProvider(
        creds,
        textId,
        autoAssignments.text?.model,
        (provider) =>
          generateSceneNarration({
            provider,
            topic,
            language,
            style,
            scene_index: i,
            total_scenes: assets.length,
            image_prompt: asset.scene.image_prompt,
            duration_seconds: asset.scene.duration_seconds,
            current_narration: asset.scene.narration,
          }),
      );
      setSceneAsset(i, {
        scene: { ...asset.scene, narration: res.narration },
        audioStale: Boolean(asset.audioB64),
        status: asset.clip ? (asset.audioB64 ? "done" : "voice") : "error",
        error: undefined,
      });
    } catch (e) {
      setSceneAsset(i, {
        status: asset.clip ? (asset.audioB64 ? "done" : "voice") : "error",
        error: e instanceof Error ? e.message : String(e),
      });
    }
  };

  /** Re-synthesize TTS for a single scene using the current narration text. */
  const regenerateVoice = async (i: number) => {
    if (!ttsId) return;
    const asset = assets[i];
    if (!asset) return;
    setSceneAsset(i, { status: "voice_regen", error: undefined });
    try {
      const tts = await runWithProvider(
        creds,
        ttsId,
        autoAssignments.tts?.model,
        (provider) =>
          generateTts({
            provider,
            text: asset.scene.narration,
            language,
          }),
      );
      setSceneAsset(i, {
        audioB64: tts.data_base64,
        audioMime: tts.mime_type,
        audioStale: false,
        status: "done",
        error: undefined,
      });
    } catch (e) {
      setSceneAsset(i, {
        status: asset.clip ? (asset.audioB64 ? "done" : "voice") : "error",
        error: e instanceof Error ? e.message : String(e),
      });
    }
  };

  /** Re-search a single scene without touching the script or TTS. Skips any
   *  clip the user already saw on this scene so "Ulangi" always returns a
   *  fresh pick if one exists. */
  const regenerateScene = async (i: number) => {
    const asset = assets[i];
    if (!asset) return;
    setSceneAsset(i, { status: "regenerating", clipError: undefined });
    const seen = asset.seenClipIds ?? [];
    const next = await pickClipForScene(asset.scene, seen);
    if (!next) {
      setSceneAsset(i, {
        status: asset.clip ? (asset.audioB64 ? "done" : "voice") : "error",
        clipError:
          "Tidak ada klip lain yang cocok. Coba ubah kata kunci di 'Edit'.",
      });
      return;
    }
    setSceneAsset(i, {
      clip: next,
      seenClipIds: [...seen, `${next.source}:${next.id}`],
      clipError: undefined,
      status: asset.audioB64 ? "done" : "voice",
    });
  };

  const compose = async () => {
    const ready = assets.every(
      (a) => a.clip && a.audioB64 && a.status !== "error",
    );
    if (!ready) return;
    setPhase("composing");
    setError(null);
    try {
      const blob = await composeMp4({
        aspect_ratio: aspect,
        scenes: assets.map((a) => ({
          // Intentionally blank — compose falls through to ``stock_video_url``
          // as the visual source. If the download fails at ffmpeg time it'll
          // 400 us, which we surface below.
          image_base64: "",
          image_mime: "image/png",
          audio_base64: a.audioB64!,
          audio_mime: a.audioMime || "audio/mpeg",
          duration_seconds: a.scene.duration_seconds,
          narration: a.scene.narration,
          stock_video_url: a.clip!.download_url,
        })),
      });
      const url = URL.createObjectURL(blob);
      setFinalUrl(url);
      setFinalMime(blob.type);
      setPhase("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    }
  };

  const allScenesReady = useMemo(
    () =>
      assets.length > 0 &&
      assets.every((a) => a.clip && a.audioB64 && !a.audioStale),
    [assets],
  );

  const busy = phase === "script" || phase === "scenes" || phase === "composing";

  return (
    <div className="space-y-5">
      <section className={panelCls}>
        <div className="flex items-center gap-2 text-sm">
          <Film size={16} className="text-fuchsia-500 dark:text-fuchsia-400" />
          <span className="font-medium text-zinc-900 dark:text-white">Clip Mode</span>
          <span className="text-xs text-zinc-500 dark:text-zinc-500">
            Pakai klip stok dari Pexels / Pixabay / Archive.org / Wikimedia / NASA
          </span>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <label className={labelCls}>
            Topik
            <input
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="Mis. Sejarah singkat penemuan listrik"
              className={inputCls}
            />
          </label>
          <label className={labelCls}>
            Bahasa
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className={inputCls}
            >
              <option value="id">Indonesia</option>
              <option value="en">English</option>
              <option value="jv">Jawa</option>
              <option value="su">Sunda</option>
              <option value="ms">Melayu</option>
            </select>
          </label>
          <label className={labelCls}>
            Jumlah scene
            <input
              type="number"
              min={1}
              max={20}
              value={numScenes}
              onChange={(e) => setNumScenes(Math.max(1, Math.min(20, Number(e.target.value))))}
              className={inputCls}
            />
          </label>
          <label className={labelCls}>
            Aspek rasio
            <select
              value={aspect}
              onChange={(e) => setAspect(e.target.value as AspectRatio)}
              className={inputCls}
            >
              <option value="9:16">9:16 (Shorts / TikTok / Reels)</option>
              <option value="16:9">16:9 (YouTube)</option>
              <option value="1:1">1:1 (Instagram feed)</option>
              <option value="4:3">4:3</option>
              <option value="3:4">3:4</option>
            </select>
          </label>
          <label className={labelCls}>
            Gaya
            <select
              value={style}
              onChange={(e) => setStyle(e.target.value)}
              className={inputCls}
            >
              <option value="cinematic">Cinematic</option>
              <option value="educational">Edukasi</option>
              <option value="storytelling">Storytelling</option>
              <option value="news">Berita</option>
            </select>
          </label>
          <label className={labelCls}>
            Sumber klip
            <select
              value={selection}
              onChange={(e) => setSelection(e.target.value as StockVideoSelection)}
              className={inputCls}
            >
              <option value="auto">Auto — gabungan semua sumber</option>
              <option value="pexels">Pexels{stockKeys.pexels ? "" : " (butuh key)"}</option>
              <option value="pixabay">
                Pixabay{stockKeys.pixabay ? "" : " (butuh key)"}
              </option>
              <option value="archive_org">Archive.org</option>
              <option value="wikimedia">Wikimedia Commons</option>
              <option value="nasa">NASA</option>
            </select>
          </label>
        </div>

        {missingProviders.length > 0 ? (
          <div className="mt-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800 dark:border-transparent dark:bg-amber-950/40 dark:text-amber-300">
            Belum ada provider untuk: {missingProviders.join(", ")}. Atur di Settings → Routing.
          </div>
        ) : null}

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={() => void generate()}
            disabled={!canGenerate}
            className="inline-flex items-center gap-2 rounded-lg bg-fuchsia-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-fuchsia-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Wand2 size={16} />
            )}
            {phase === "script"
              ? "Membuat naskah…"
              : phase === "scenes"
                ? "Cari klip + voice…"
                : "Generate video (script + klip + voice)"}
          </button>
        </div>

        {error ? (
          <div className="mt-3 rounded-md border border-rose-300 bg-rose-50 p-3 text-sm text-rose-700 dark:border-transparent dark:bg-rose-950/40 dark:text-rose-300">
            {error}
          </div>
        ) : null}
      </section>

      {assets.length > 0 ? (
        <section className={panelCls}>
          <div className="flex items-center justify-between">
            <div className="text-sm font-medium text-zinc-900 dark:text-white">Scenes</div>
            <button
              type="button"
              onClick={() => void compose()}
              disabled={!allScenesReady || phase === "composing"}
              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {phase === "composing" ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Sparkles size={14} />
              )}
              Compose MP4
            </button>
          </div>

          <div className="mt-3 space-y-2">
            {assets.map((a, i) => (
              <ClipSceneRow
                key={i}
                index={i}
                asset={a}
                isPreviewOpen={previewFor === i}
                canEditNarration={Boolean(textId)}
                canRegenVoice={Boolean(ttsId)}
                onTogglePreview={() =>
                  setPreviewFor((prev) => (prev === i ? null : i))
                }
                onEdit={() => setPickerFor(i)}
                onRegenerate={() => void regenerateScene(i)}
                onSaveNarration={(text) => updateSceneNarration(i, text)}
                onRegenNarration={() => void regenerateNarration(i)}
                onRegenVoice={() => void regenerateVoice(i)}
              />
            ))}
          </div>
        </section>
      ) : null}

      {finalUrl ? (
        <section className="rounded-2xl border border-emerald-300 bg-emerald-50 p-5 shadow-xl dark:border-emerald-500/30 dark:bg-emerald-950/20">
          <div className="flex items-center gap-2 text-sm font-medium text-emerald-800 dark:text-emerald-200">
            <Play size={16} />
            Video siap
          </div>
          <video
            src={finalUrl}
            controls
            className="mt-3 w-full max-w-xl rounded-md border border-zinc-200 bg-black dark:border-white/10"
          />
          <a
            href={finalUrl}
            download={finalMime.endsWith("webm") ? "clip.webm" : "clip.mp4"}
            className="mt-3 inline-flex items-center gap-1.5 rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-100"
          >
            <Download size={14} />
            Download
          </a>
        </section>
      ) : null}

      {pickerFor !== null && script?.scenes[pickerFor] ? (
        <StockVideoPicker
          initialQuery={script.scenes[pickerFor].image_prompt}
          orientation={orientation}
          sourceKeys={stockKeys}
          defaultSelection={selection}
          onPick={(clip) => {
            const i = pickerFor!;
            setAssets((prev) => {
              const next = [...prev];
              const cur = next[i];
              if (!cur) return prev;
              const key = `${clip.source}:${clip.id}`;
              next[i] = {
                ...cur,
                clip,
                clipError: undefined,
                seenClipIds: cur.seenClipIds.includes(key)
                  ? cur.seenClipIds
                  : [...cur.seenClipIds, key],
                status: cur.audioB64 ? "done" : cur.status === "error" ? "voice" : cur.status,
              };
              return next;
            });
          }}
          onClose={() => setPickerFor(null)}
        />
      ) : null}
    </div>
  );
}

function ClipSceneRow({
  index,
  asset,
  isPreviewOpen,
  canEditNarration,
  canRegenVoice,
  onTogglePreview,
  onEdit,
  onRegenerate,
  onSaveNarration,
  onRegenNarration,
  onRegenVoice,
}: {
  index: number;
  asset: ClipSceneAsset;
  isPreviewOpen: boolean;
  canEditNarration: boolean;
  canRegenVoice: boolean;
  onTogglePreview: () => void;
  onEdit: () => void;
  onRegenerate: () => void;
  onSaveNarration: (text: string) => void;
  onRegenNarration: () => void;
  onRegenVoice: () => void;
}) {
  const { scene, clip, audioB64, audioStale, status, clipError, error } = asset;
  const regenBusy = status === "regenerating";
  const narrationBusy = status === "narration_regen";
  const voiceBusy = status === "voice_regen" || status === "voice";
  const previewSrc = clip?.preview_url || clip?.download_url || null;

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(scene.narration);

  // If the narration got regenerated upstream (or loaded fresh), reset the
  // local draft so opening the editor doesn't show stale text. We only sync
  // when not currently editing — otherwise user typing would be clobbered
  // by a concurrent regenerate.
  useEffect(() => {
    if (!editing) setDraft(scene.narration);
  }, [scene.narration, editing]);

  const startEdit = () => {
    setDraft(scene.narration);
    setEditing(true);
  };
  const cancelEdit = () => {
    setDraft(scene.narration);
    setEditing(false);
  };
  const saveEdit = () => {
    onSaveNarration(draft);
    setEditing(false);
  };

  const secondaryBtn =
    "inline-flex items-center justify-center gap-0.5 rounded-md border border-zinc-200 bg-white px-1.5 py-1 text-[10px] text-zinc-700 hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-white/10";

  return (
    <div className={sceneCardCls}>
      <div className="w-32 shrink-0">
        <div className="aspect-video w-full overflow-hidden rounded-md border border-zinc-200 bg-black dark:border-white/5">
          {clip?.thumb_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={clip.thumb_url}
              alt=""
              loading="lazy"
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full items-center justify-center text-[10px] text-zinc-500 dark:text-zinc-600">
              {status === "searching" || status === "regenerating"
                ? "cari klip…"
                : "belum ada klip"}
            </div>
          )}
        </div>
        <div className="mt-1.5 grid grid-cols-3 gap-1">
          <button
            type="button"
            onClick={onTogglePreview}
            disabled={!previewSrc}
            title={isPreviewOpen ? "Tutup preview" : "Preview klip"}
            className={secondaryBtn}
          >
            {isPreviewOpen ? <EyeOff size={11} /> : <Eye size={11} />}
            <span>Preview</span>
          </button>
          <button
            type="button"
            onClick={onEdit}
            title="Ganti klip dari picker"
            className={secondaryBtn}
          >
            <Pencil size={11} />
            <span>Klip</span>
          </button>
          <button
            type="button"
            onClick={onRegenerate}
            disabled={regenBusy}
            title="Cari klip lain otomatis"
            className={secondaryBtn}
          >
            {regenBusy ? (
              <Loader2 size={11} className="animate-spin" />
            ) : (
              <RefreshCcw size={11} />
            )}
            <span>Ulangi</span>
          </button>
        </div>
      </div>
      <div className="flex-1 space-y-1 text-xs">
        <div className="font-medium text-zinc-900 dark:text-zinc-100">
          Scene {index + 1}
          {clip?.source ? (
            <span className="ml-1 text-[10px] text-zinc-500 dark:text-zinc-500">
              ({clip.source}
              {clip.width && clip.height ? ` · ${clip.width}×${clip.height}` : ""})
            </span>
          ) : null}
        </div>

        {editing ? (
          <div className="space-y-1">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              rows={Math.max(2, Math.min(6, Math.ceil(draft.length / 70)))}
              className="w-full resize-y rounded-md border border-zinc-300 bg-white p-2 text-xs text-zinc-900 outline-none focus:border-fuchsia-500 dark:border-white/10 dark:bg-black/40 dark:text-zinc-100"
              placeholder="Tulis narasi untuk scene ini…"
            />
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={saveEdit}
                className="inline-flex items-center gap-1 rounded-md bg-zinc-900 px-2 py-1 text-[10px] font-medium text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-100"
              >
                <Check size={11} />
                <span>Simpan</span>
              </button>
              <button
                type="button"
                onClick={cancelEdit}
                className={secondaryBtn}
              >
                <X size={11} />
                <span>Batal</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="whitespace-pre-wrap text-zinc-700 dark:text-zinc-300">
              {scene.narration}
            </div>
            <div className="flex flex-wrap items-center gap-1 pt-1">
              <button
                type="button"
                onClick={startEdit}
                title="Edit narasi scene ini"
                className={secondaryBtn}
              >
                <TypeIcon size={11} />
                <span>Edit narasi</span>
              </button>
              <button
                type="button"
                onClick={onRegenNarration}
                disabled={!canEditNarration || narrationBusy}
                title={
                  canEditNarration
                    ? "Minta LLM tulis ulang narasi scene ini"
                    : "Butuh provider text untuk regen narasi"
                }
                className={secondaryBtn}
              >
                {narrationBusy ? (
                  <Loader2 size={11} className="animate-spin" />
                ) : (
                  <Wand2 size={11} />
                )}
                <span>Regen narasi</span>
              </button>
              <button
                type="button"
                onClick={onRegenVoice}
                disabled={!canRegenVoice || voiceBusy}
                title={
                  canRegenVoice
                    ? "Bikin ulang voice-over pakai narasi sekarang"
                    : "Butuh provider tts untuk regen voice"
                }
                className={secondaryBtn}
              >
                {voiceBusy ? (
                  <Loader2 size={11} className="animate-spin" />
                ) : (
                  <Mic size={11} />
                )}
                <span>Regen voice</span>
              </button>
            </div>
          </>
        )}

        <div className="flex items-center gap-2 pt-1 text-[10px] text-zinc-600 dark:text-zinc-500">
          <StatusPill status={status} hasAudio={Boolean(audioB64)} />
          {scene.duration_seconds ? <span>{scene.duration_seconds.toFixed(1)}s</span> : null}
          {clip?.source_page_url ? (
            <a
              href={clip.source_page_url}
              target="_blank"
              rel="noreferrer"
              className="text-indigo-600 hover:underline dark:text-indigo-300"
            >
              sumber
            </a>
          ) : null}
        </div>
        {audioStale && !editing ? (
          <div className="text-[10px] text-amber-700 dark:text-amber-300">
            Suara belum disinkronkan dengan narasi terbaru — klik &quot;Regen voice&quot; sebelum Compose MP4.
          </div>
        ) : null}
        {clipError ? (
          <div className="text-[10px] text-amber-700 dark:text-amber-300">{clipError}</div>
        ) : null}
        {error ? (
          <div className="text-[10px] text-rose-700 dark:text-rose-300">{error}</div>
        ) : null}
        {isPreviewOpen && previewSrc ? (
          <video
            key={previewSrc}
            src={previewSrc}
            controls
            playsInline
            className="mt-2 w-full max-w-md rounded-md border border-zinc-200 bg-black dark:border-white/10"
          />
        ) : null}
      </div>
    </div>
  );
}

function StatusPill({
  status,
  hasAudio,
}: {
  status: ClipSceneAsset["status"];
  hasAudio: boolean;
}) {
  const label =
    status === "searching"
      ? "cari klip"
      : status === "regenerating"
        ? "cari ulang…"
        : status === "voice"
          ? "voice…"
          : status === "narration_regen"
            ? "tulis ulang…"
            : status === "voice_regen"
              ? "voice ulang…"
              : status === "done"
                ? hasAudio
                  ? "siap"
                  : "klip siap"
                : status === "error"
                  ? "error"
                  : "pending";
  const busy =
    status === "searching" ||
    status === "regenerating" ||
    status === "voice" ||
    status === "narration_regen" ||
    status === "voice_regen";
  const cls =
    status === "done"
      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
      : status === "error"
        ? "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
        : busy
          ? "bg-fuchsia-100 text-fuchsia-800 dark:bg-fuchsia-950/60 dark:text-fuchsia-200"
          : "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-400";
  return <span className={`rounded-full px-1.5 py-0.5 ${cls}`}>{label}</span>;
}
