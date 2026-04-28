"use client";

import {
  ArrowLeft,
  Check,
  Download,
  ExternalLink,
  Eye,
  Flame,
  Image as ImageIcon,
  Loader2,
  Mic,
  Newspaper,
  Pencil,
  RefreshCcw,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
/* eslint-disable react-hooks/set-state-in-effect */

import {
  composeMp4,
  fetchViralArticle,
  fetchViralSources,
  generateImage,
  generateSceneNarration,
  generateTts,
  generateViralScript,
  searchStockVideos,
  searchViral,
  type AspectRatio,
  type BgmConfig,
  type Scene,
  type Script,
  type StockOrientation,
  type StockVideoClip,
  type StockVideoSelection,
  type StockVideoSourceKeys,
  type SubtitleConfig,
  type ViralArticle,
  type ViralArticleBody,
  type ViralSource,
  type ViralSourceMeta,
  type ViralSourceStatus,
} from "@/lib/api";
import { BgmPicker, DEFAULT_BGM_STATE, type BgmState } from "@/components/BgmPicker";
import { runWithProvider } from "@/lib/fallback";
import type { Capability, ProviderId } from "@/lib/providers";
import type { AllCredentials, ProviderAssignments } from "@/lib/storage";
import { loadStockVideoKeys } from "@/lib/storage";
import {
  buildSubtitleConfig,
  DEFAULT_SUBTITLE_STATE,
  SubtitlePicker,
  type SubtitleState,
} from "@/components/SubtitlePicker";

const ASPECT_TO_ORIENTATION: Record<AspectRatio, StockOrientation> = {
  "9:16": "portrait",
  "3:4": "portrait",
  "16:9": "landscape",
  "4:3": "landscape",
  "1:1": "square",
};

// Theme-aware tokens shared with ClipMode / ProMode so this tab matches the
// rest of the app visually. Light-mode uses soft neutrals so text + borders
// stay readable on the radial wash background from globals.css.
const panelCls =
  "rounded-2xl border border-zinc-200 bg-white/80 p-5 shadow-xl backdrop-blur dark:border-white/10 dark:bg-zinc-950/60";
const labelCls = "text-xs text-zinc-600 dark:text-zinc-400";
const inputCls =
  "mt-1 w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-fuchsia-500 dark:border-white/10 dark:bg-zinc-900 dark:text-white";
const sceneCardCls =
  "flex flex-wrap items-start gap-3 rounded-lg border border-zinc-200 bg-white p-3 dark:border-white/10 dark:bg-black/30";
const chipCls =
  "inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-[11px] text-zinc-700 transition hover:border-fuchsia-400 hover:text-fuchsia-600 dark:border-white/10 dark:bg-white/5 dark:text-zinc-300 dark:hover:border-fuchsia-400 dark:hover:text-fuchsia-300";
const chipActiveCls =
  "inline-flex items-center gap-1 rounded-full border border-fuchsia-400 bg-fuchsia-50 px-2.5 py-1 text-[11px] text-fuchsia-700 dark:border-fuchsia-500/40 dark:bg-fuchsia-500/10 dark:text-fuchsia-300";

/** Which visual track each scene should use. ``stock`` reuses the Clip Mode
 *  stock-video search; ``ai_image`` reuses the Pro Mode image-gen pipeline.
 *  Per-scene (not global) so "Hybrid" is just every scene choosing its own.
 */
type FootageMode = "stock" | "ai_image";

type SceneAsset = {
  scene: Scene;
  footage: FootageMode;
  clip: StockVideoClip | null;
  /** Ids of clips the user has rejected via "Ulangi" — skipped on re-search. */
  seenClipIds: string[];
  clipError?: string;
  imageB64?: string;
  imageMime?: string;
  imageError?: string;
  audioB64?: string;
  audioMime?: string;
  audioStale?: boolean;
  status:
    | "pending"
    | "searching"
    | "image_gen"
    | "voice"
    | "regenerating"
    | "narration_regen"
    | "voice_regen"
    | "done"
    | "error";
  error?: string;
};

type Phase =
  | "idle"
  | "search"
  | "article"
  | "script"
  | "scenes"
  | "composing"
  | "done"
  | "error";

const DEFAULT_SOURCES: ViralSource[] = [
  "google_news_id",
  "detik",
  "tempo",
  "antara",
  "liputan6",
];

/** Viral Mode — build a short-form video from a trending news article or
 *  Reddit post. Flow:
 *
 *    1. Pick sources + search query → :func:`searchViral`
 *    2. Pick one article from the list → :func:`fetchViralArticle`
 *    3. Generate a scene-by-scene script from the article body
 *       (:func:`generateViralScript`)
 *    4. For each scene, fetch either a stock clip (Clip Mode pipeline) or
 *       generate an AI image (Pro Mode pipeline), then synthesize voice-over
 *    5. Compose the MP4 with an optional "Source: …" credit overlay
 *
 *  Shares helpers with ClipMode where the behaviour is identical (narration
 *  regen, voice regen, compose) — everything new is the article selection +
 *  per-scene footage-mode switch.
 */
export function ViralMode({
  creds,
  autoAssignments,
  providerFor,
}: {
  creds: AllCredentials;
  autoAssignments: ProviderAssignments;
  providerFor: (cap: Capability) => ProviderId | null;
}) {
  // --- Sources & search -----------------------------------------------------
  const [sourcesMeta, setSourcesMeta] = useState<ViralSourceMeta[]>([]);
  const [selectedSources, setSelectedSources] =
    useState<ViralSource[]>(DEFAULT_SOURCES);
  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<ViralArticle[]>([]);
  const [searchStatuses, setSearchStatuses] = useState<ViralSourceStatus[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  // --- Article → script --------------------------------------------------
  const [picked, setPicked] = useState<ViralArticle | null>(null);
  const [articleBody, setArticleBody] = useState<ViralArticleBody | null>(null);
  const [articleError, setArticleError] = useState<string | null>(null);

  // --- Script / scene config ------------------------------------------------
  const [language, setLanguage] = useState("id");
  const [style, setStyle] = useState("news");
  const [numScenes, setNumScenes] = useState(5);
  const [aspect, setAspect] = useState<AspectRatio>("9:16");
  const [defaultFootage, setDefaultFootage] = useState<FootageMode>("stock");
  const [stockSelection] = useState<StockVideoSelection>("auto");
  const [stockKeys, setStockKeys] = useState<StockVideoSourceKeys>({});
  const [creditOverlay, setCreditOverlay] = useState(true);

  // --- Compose options ------------------------------------------------------
  const [bgm, setBgm] = useState<BgmState>(DEFAULT_BGM_STATE);
  const [subtitle, setSubtitle] = useState<SubtitleState>(DEFAULT_SUBTITLE_STATE);

  // --- Run state ------------------------------------------------------------
  const [script, setScript] = useState<Script | null>(null);
  const [assets, setAssets] = useState<SceneAsset[]>([]);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [finalUrl, setFinalUrl] = useState<string | null>(null);
  const [previewFor, setPreviewFor] = useState<number | null>(null);
  const [editingFor, setEditingFor] = useState<number | null>(null);
  const [editBuffer, setEditBuffer] = useState<string>("");

  // Hydrate stock-video keys from localStorage on mount. This is the standard
  // React pattern for "read client-only storage during hydration" — the effect
  // runs once and does nothing else after, so the cascading-render warning
  // doesn't apply. Fetching the source metadata list is inside a .then so the
  // synchronous setState is limited to the initial stockKeys bridge.
  useEffect(() => {
    setStockKeys(loadStockVideoKeys());
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchViralSources()
      .then((res) => {
        if (!cancelled) setSourcesMeta(res.sources);
      })
      .catch(() => {
        // Non-fatal — the static DEFAULT_SOURCES list still lets the user
        // search. We just won't be able to show the full "Global" section.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const textId = providerFor("text");
  const ttsId = providerFor("tts");
  const imageId = providerFor("image");
  const missingProviders = [
    !textId ? "text (script)" : null,
    !ttsId ? "tts (voice)" : null,
    // AI image is only required if at least one scene will use it. Until the
    // user flips at least one scene to ``ai_image`` the check stays quiet.
    defaultFootage === "ai_image" && !imageId ? "image (AI)" : null,
  ].filter(Boolean);

  const idSources = useMemo(
    () => sourcesMeta.filter((s) => s.region === "id"),
    [sourcesMeta],
  );
  const globalSources = useMemo(
    () => sourcesMeta.filter((s) => s.region === "global"),
    [sourcesMeta],
  );

  const toggleSource = (id: ViralSource) => {
    setSelectedSources((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const orientation = ASPECT_TO_ORIENTATION[aspect];

  const setSceneAsset = (i: number, patch: Partial<SceneAsset>) => {
    setAssets((prev) => {
      const next = [...prev];
      next[i] = { ...next[i], ...patch };
      return next;
    });
  };

  const revokeFinal = () => {
    if (finalUrl) URL.revokeObjectURL(finalUrl);
    setFinalUrl(null);
  };

  const runSearch = async () => {
    if (selectedSources.length === 0) {
      setSearchError("Pilih minimal satu sumber berita.");
      return;
    }
    setSearchError(null);
    setPhase("search");
    setSearchResults([]);
    setSearchStatuses([]);
    try {
      const res = await searchViral({
        query: query.trim(),
        per_page: 20,
        sources: selectedSources,
      });
      setSearchResults(res.articles);
      setSearchStatuses(res.sources);
      setPhase("idle");
    } catch (e) {
      setSearchError(e instanceof Error ? e.message : String(e));
      setPhase("idle");
    }
  };

  const pickArticle = async (a: ViralArticle) => {
    setPicked(a);
    setArticleBody(null);
    setArticleError(null);
    setPhase("article");
    try {
      const body = await fetchViralArticle(a.url);
      setArticleBody(body);
      setPhase("idle");
    } catch (e) {
      setArticleError(e instanceof Error ? e.message : String(e));
      setPhase("idle");
    }
  };

  const clearArticle = () => {
    setPicked(null);
    setArticleBody(null);
    setArticleError(null);
    setScript(null);
    setAssets([]);
    revokeFinal();
  };

  /** Search stock sources for a scene and return the first non-seen clip. */
  const pickClipForScene = async (
    scene: Scene,
    excludeIds: string[] = [],
  ): Promise<StockVideoClip | null> => {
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
          selection: stockSelection,
          keys: stockKeys,
        });
        const fresh = res.clips.find((c) => !excluded.has(`${c.source}:${c.id}`));
        if (fresh) return fresh;
      } catch {
        // swallow and try the next query — final fall-through returns null
      }
    }
    return null;
  };

  const generateSceneImage = async (scene: Scene): Promise<{ b64: string; mime: string }> => {
    if (!imageId) throw new Error("Provider image belum diset.");
    const res = await runWithProvider(
      creds,
      imageId,
      autoAssignments.image?.model,
      (provider) =>
        generateImage({
          provider,
          prompt: scene.image_prompt,
          aspect_ratio: aspect,
        }),
    );
    return { b64: res.data_base64, mime: res.mime_type };
  };

  const synthScene = async (
    scene: Scene,
    footage: FootageMode,
  ): Promise<Partial<SceneAsset>> => {
    // Visual track
    if (footage === "stock") {
      const clip = await pickClipForScene(scene);
      if (!clip) {
        return {
          status: "error",
          footage,
          clipError:
            "Tidak ada klip stok untuk keyword ini. Klik 'Edit' untuk ganti footage atau pakai AI image.",
        };
      }
      return {
        footage,
        clip,
        seenClipIds: [`${clip.source}:${clip.id}`],
      };
    }
    try {
      const img = await generateSceneImage(scene);
      return {
        footage,
        imageB64: img.b64,
        imageMime: img.mime,
      };
    } catch (e) {
      return {
        status: "error",
        footage,
        imageError: e instanceof Error ? e.message : String(e),
      };
    }
  };

  const generate = async () => {
    if (!textId || !ttsId || !articleBody || !picked) return;
    if (defaultFootage === "ai_image" && !imageId) {
      setError("Pilih provider image di Settings atau ubah ke footage stok.");
      return;
    }
    setError(null);
    revokeFinal();
    setPhase("script");
    try {
      const s = await runWithProvider(
        creds,
        textId,
        autoAssignments.text?.model,
        (provider) =>
          generateViralScript({
            provider,
            article_title: articleBody.title || picked.title,
            article_body: articleBody.body,
            source_url: articleBody.source_url || picked.url,
            source_label: picked.source_label,
            language,
            style,
            num_scenes: numScenes,
          }),
      );
      setScript(s);

      const initial: SceneAsset[] = s.scenes.map((scene) => ({
        scene,
        footage: defaultFootage,
        clip: null,
        seenClipIds: [],
        status: defaultFootage === "stock" ? "searching" : "image_gen",
      }));
      setAssets(initial);
      setPhase("scenes");

      // Sequential fill — avoids slamming rate-limited stock/image APIs and
      // keeps the TTS quota burn order deterministic if the run aborts.
      for (let i = 0; i < s.scenes.length; i++) {
        const scene = s.scenes[i];
        setSceneAsset(i, {
          status: defaultFootage === "stock" ? "searching" : "image_gen",
        });
        const patch = await synthScene(scene, defaultFootage);
        setSceneAsset(i, patch);
        if (patch.status === "error") continue;

        setSceneAsset(i, { status: "voice" });
        try {
          const tts = await runWithProvider(
            creds,
            ttsId,
            autoAssignments.tts?.model,
            (provider) =>
              generateTts({ provider, text: scene.narration, language }),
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

  // --- Per-scene actions ----------------------------------------------------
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

  const regenerateNarration = async (i: number) => {
    if (!textId || !picked) return;
    const asset = assets[i];
    if (!asset) return;
    setSceneAsset(i, { status: "narration_regen", error: undefined });
    try {
      const res = await runWithProvider(
        creds,
        textId,
        autoAssignments.text?.model,
        (provider) =>
          generateSceneNarration({
            provider,
            topic: picked.title,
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
        status: sceneReady(asset) ? "done" : "voice",
        error: undefined,
      });
    } catch (e) {
      setSceneAsset(i, {
        status: sceneReady(asset) ? "done" : "error",
        error: e instanceof Error ? e.message : String(e),
      });
    }
  };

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
          generateTts({ provider, text: asset.scene.narration, language }),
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
        status: sceneReady(asset) ? "done" : "error",
        error: e instanceof Error ? e.message : String(e),
      });
    }
  };

  const regenerateVisual = async (i: number) => {
    const asset = assets[i];
    if (!asset) return;
    setSceneAsset(i, {
      status: "regenerating",
      clipError: undefined,
      imageError: undefined,
    });
    if (asset.footage === "stock") {
      const seen = asset.seenClipIds ?? [];
      const next = await pickClipForScene(asset.scene, seen);
      if (!next) {
        setSceneAsset(i, {
          status: sceneReady(asset) ? "done" : "error",
          clipError: "Tidak ada klip lain yang cocok. Coba ubah footage ke AI image.",
        });
        return;
      }
      setSceneAsset(i, {
        clip: next,
        seenClipIds: [...seen, `${next.source}:${next.id}`],
        clipError: undefined,
        status: asset.audioB64 ? "done" : "voice",
      });
      return;
    }
    // AI image regen
    try {
      const img = await generateSceneImage(asset.scene);
      setSceneAsset(i, {
        imageB64: img.b64,
        imageMime: img.mime,
        imageError: undefined,
        status: asset.audioB64 ? "done" : "voice",
      });
    } catch (e) {
      setSceneAsset(i, {
        status: sceneReady(asset) ? "done" : "error",
        imageError: e instanceof Error ? e.message : String(e),
      });
    }
  };

  /** Swap the visual track for a single scene between stock and AI image. */
  const swapFootageMode = async (i: number, to: FootageMode) => {
    const asset = assets[i];
    if (!asset || asset.footage === to) return;
    setSceneAsset(i, {
      footage: to,
      clip: to === "stock" ? asset.clip : null,
      imageB64: to === "ai_image" ? asset.imageB64 : undefined,
      imageMime: to === "ai_image" ? asset.imageMime : undefined,
      status: to === "stock" ? "searching" : "image_gen",
      clipError: undefined,
      imageError: undefined,
    });
    if (to === "stock") {
      const clip = await pickClipForScene(asset.scene);
      if (!clip) {
        setSceneAsset(i, {
          status: "error",
          clipError: "Tidak ada klip stok yang cocok — coba kata kunci lain.",
        });
        return;
      }
      setSceneAsset(i, {
        clip,
        seenClipIds: [`${clip.source}:${clip.id}`],
        status: asset.audioB64 ? "done" : "voice",
      });
    } else {
      try {
        const img = await generateSceneImage(asset.scene);
        setSceneAsset(i, {
          imageB64: img.b64,
          imageMime: img.mime,
          status: asset.audioB64 ? "done" : "voice",
        });
      } catch (e) {
        setSceneAsset(i, {
          status: "error",
          imageError: e instanceof Error ? e.message : String(e),
        });
      }
    }
  };

  const compose = async () => {
    const ready = assets.every(
      (a) =>
        (a.footage === "stock" ? Boolean(a.clip) : Boolean(a.imageB64)) &&
        a.audioB64 &&
        a.status !== "error",
    );
    if (!ready) return;
    setPhase("composing");
    setError(null);
    try {
      let bgmConfig: BgmConfig | undefined;
      if (bgm.audioBase64) {
        bgmConfig = {
          audio_base64: bgm.audioBase64,
          audio_mime: bgm.audioMime,
          volume: bgm.volume,
          ducking: bgm.ducking,
          duck_reduction_db: bgm.duckDb,
          fade_in_seconds: bgm.fadeIn,
          fade_out_seconds: bgm.fadeOut,
        };
      }
      // When credit overlay is on, append "Source: …" to the last scene's
      // narration for subtitle/auto mode so the viewer sees attribution at
      // the end. TTS audio is NOT regenerated — the credit is written-only.
      const narrations = assets.map((a) => a.scene.narration);
      if (creditOverlay && picked && narrations.length > 0) {
        const last = narrations.length - 1;
        const credit = `Source: ${picked.source_label}`;
        if (!narrations[last].includes(credit)) {
          narrations[last] = `${narrations[last]}\n\n${credit}`;
        }
      }
      const subtitleCfg: SubtitleConfig | undefined = buildSubtitleConfig(
        subtitle,
        narrations,
      );
      const blob = await composeMp4({
        aspect_ratio: aspect,
        scenes: assets.map((a, idx) => ({
          image_base64: a.footage === "ai_image" ? a.imageB64 || "" : "",
          image_mime: a.imageMime || "image/png",
          audio_base64: a.audioB64!,
          audio_mime: a.audioMime || "audio/mpeg",
          duration_seconds: a.scene.duration_seconds,
          narration: narrations[idx],
          stock_video_url:
            a.footage === "stock" ? a.clip?.download_url : undefined,
        })),
        bgm: bgmConfig,
        subtitles: subtitleCfg,
      });
      const url = URL.createObjectURL(blob);
      setFinalUrl(url);
      setPhase("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    }
  };

  const allScenesReady = useMemo(
    () =>
      assets.length > 0 &&
      assets.every(
        (a) =>
          (a.footage === "stock" ? Boolean(a.clip) : Boolean(a.imageB64)) &&
          a.audioB64 &&
          !a.audioStale,
      ),
    [assets],
  );

  const busy =
    phase === "search" ||
    phase === "article" ||
    phase === "script" ||
    phase === "scenes" ||
    phase === "composing";

  // --------------------------------------------------------------------------
  //   Render: article picker (empty-script state) vs scene editor (script set)
  // --------------------------------------------------------------------------

  if (!picked || !articleBody || !script || assets.length === 0) {
    return (
      <div className="space-y-5">
        <section className={panelCls}>
          <div className="flex items-center gap-2 text-sm">
            <Flame size={16} className="text-fuchsia-500 dark:text-fuchsia-400" />
            <span className="font-medium text-zinc-900 dark:text-white">
              Viral Mode · dari berita trending
            </span>
          </div>
          <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
            Cari berita viral/trending dari 10 sumber CC-friendly (Google News,
            Detik, Kompas, CNN Indonesia, Tempo, Liputan6, Tribun, Antara, Reddit),
            pilih satu, dan tools akan rewrite jadi script video pendek + cari
            visual + narator.
          </p>

          {/* --- Sources picker ----- */}
          <div className="mt-4 space-y-3">
            {idSources.length > 0 ? (
              <div>
                <div className={labelCls}>Sumber Indonesia</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {idSources.map((s) => {
                    const active = selectedSources.includes(s.id);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => toggleSource(s.id)}
                        className={active ? chipActiveCls : chipCls}
                      >
                        {active ? <Check size={10} /> : null}
                        {s.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
            {globalSources.length > 0 ? (
              <div>
                <div className={labelCls}>Sumber Global</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {globalSources.map((s) => {
                    const active = selectedSources.includes(s.id);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => toggleSource(s.id)}
                        className={active ? chipActiveCls : chipCls}
                      >
                        {active ? <Check size={10} /> : null}
                        {s.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
            {sourcesMeta.length === 0 ? (
              <p className={`${labelCls} italic`}>
                Memuat daftar sumber dari server…
              </p>
            ) : null}
          </div>

          {/* --- Query + search ----- */}
          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-[1fr_auto]">
            <div>
              <label className={labelCls}>Keyword (opsional — kosongkan untuk trending)</label>
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="contoh: timnas indonesia, crypto, AI, gempa, dll"
                className={inputCls}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !busy) runSearch();
                }}
              />
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={runSearch}
                disabled={busy || selectedSources.length === 0}
                className="inline-flex items-center gap-2 rounded-md bg-fuchsia-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-fuchsia-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {phase === "search" ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Newspaper size={14} />
                )}
                Cari berita
              </button>
            </div>
          </div>

          {searchError ? (
            <p className="mt-3 text-xs text-red-600 dark:text-red-400">
              {searchError}
            </p>
          ) : null}
        </section>

        {/* --- Search results ----- */}
        {searchStatuses.length > 0 ? (
          <section className={panelCls}>
            <div className="flex items-center justify-between">
              <div className="text-sm font-medium text-zinc-900 dark:text-white">
                Hasil pencarian
              </div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400">
                {searchResults.length} artikel
              </div>
            </div>

            {/* Per-source status chips: surfaces per-source failures (e.g.
                Cloudflare block on Kompas when running from a datacenter IP)
                so users know why a source returned nothing. */}
            <div className="mt-2 flex flex-wrap gap-1.5">
              {searchStatuses.map((s) => (
                <span
                  key={s.source}
                  title={s.note ?? undefined}
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] ${
                    s.ok
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
                      : "border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300"
                  }`}
                >
                  {s.source}: {s.ok ? `${s.count}` : "gagal"}
                </span>
              ))}
            </div>

            <ul className="mt-4 space-y-2">
              {searchResults.map((a) => (
                <li
                  key={`${a.source}:${a.id}`}
                  className="flex items-start gap-3 rounded-lg border border-zinc-200 bg-white p-3 transition hover:border-fuchsia-400 dark:border-white/10 dark:bg-black/30 dark:hover:border-fuchsia-400"
                >
                  {a.thumb_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={a.thumb_url}
                      alt=""
                      className="h-16 w-16 shrink-0 rounded object-cover"
                    />
                  ) : (
                    <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded bg-zinc-100 text-zinc-400 dark:bg-white/5">
                      <Newspaper size={20} />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-zinc-900 dark:text-white">
                      {a.title}
                    </div>
                    {a.summary ? (
                      <div className="mt-1 line-clamp-2 text-xs text-zinc-600 dark:text-zinc-400">
                        {a.summary}
                      </div>
                    ) : null}
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-500">
                      <span>{a.source_label}</span>
                      {a.published_at ? <span>· {a.published_at}</span> : null}
                      {typeof a.extra?.score === "number" && a.source === "reddit" ? (
                        <span>· ↑ {a.extra.score}</span>
                      ) : null}
                      <a
                        href={a.url}
                        target="_blank"
                        rel="noreferrer"
                        className="ml-auto inline-flex items-center gap-0.5 text-fuchsia-600 hover:underline dark:text-fuchsia-400"
                      >
                        <ExternalLink size={10} /> sumber
                      </a>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => pickArticle(a)}
                    disabled={busy}
                    className="shrink-0 self-center rounded-md bg-fuchsia-600 px-3 py-1.5 text-xs text-white shadow-sm transition hover:bg-fuchsia-500 disabled:opacity-60"
                  >
                    Pakai
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {/* --- Article loading / preview before script ----- */}
        {picked && !script ? (
          <section className={panelCls}>
            <div className="flex items-start gap-3">
              <button
                type="button"
                onClick={clearArticle}
                className="mt-0.5 rounded-md border border-zinc-200 p-1 text-zinc-600 transition hover:bg-zinc-50 dark:border-white/10 dark:text-zinc-400 dark:hover:bg-white/5"
                title="Kembali ke daftar"
              >
                <ArrowLeft size={14} />
              </button>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-zinc-900 dark:text-white">
                  {picked.title}
                </div>
                <div className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  {picked.source_label} · {picked.url}
                </div>
              </div>
            </div>

            {phase === "article" ? (
              <div className="mt-4 flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                <Loader2 size={12} className="animate-spin" /> Mengambil isi artikel…
              </div>
            ) : articleError ? (
              <div className="mt-4 rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
                Gagal mengambil artikel: {articleError}. Coba artikel lain atau
                cek koneksi sumber.
              </div>
            ) : articleBody ? (
              <>
                <div className="mt-3 max-h-52 overflow-auto rounded-md border border-zinc-200 bg-zinc-50 p-3 text-xs text-zinc-700 dark:border-white/10 dark:bg-black/30 dark:text-zinc-300">
                  <div className="whitespace-pre-wrap">{articleBody.body.slice(0, 2000)}{articleBody.body.length > 2000 ? "…" : ""}</div>
                </div>

                {/* Script config */}
                <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
                  <div>
                    <label className={labelCls}>Bahasa</label>
                    <select
                      value={language}
                      onChange={(e) => setLanguage(e.target.value)}
                      className={inputCls}
                    >
                      <option value="id">Indonesia</option>
                      <option value="en">English</option>
                      <option value="ms">Malay</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Gaya</label>
                    <select
                      value={style}
                      onChange={(e) => setStyle(e.target.value)}
                      className={inputCls}
                    >
                      <option value="news">Berita / Informatif</option>
                      <option value="storytelling">Storytelling</option>
                      <option value="explainer">Explainer</option>
                      <option value="educational">Edukasi</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Jumlah scene</label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={numScenes}
                      onChange={(e) => setNumScenes(Math.max(1, Math.min(20, Number(e.target.value) || 5)))}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Aspect</label>
                    <select
                      value={aspect}
                      onChange={(e) => setAspect(e.target.value as AspectRatio)}
                      className={inputCls}
                    >
                      <option value="9:16">9:16 (Shorts/TikTok)</option>
                      <option value="16:9">16:9 (YouTube)</option>
                      <option value="1:1">1:1 (IG Feed)</option>
                      <option value="4:3">4:3</option>
                      <option value="3:4">3:4</option>
                    </select>
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div>
                    <label className={labelCls}>Footage default</label>
                    <div className="mt-1 flex gap-2">
                      <button
                        type="button"
                        onClick={() => setDefaultFootage("stock")}
                        className={
                          defaultFootage === "stock" ? chipActiveCls : chipCls
                        }
                      >
                        Klip stok
                      </button>
                      <button
                        type="button"
                        onClick={() => setDefaultFootage("ai_image")}
                        className={
                          defaultFootage === "ai_image" ? chipActiveCls : chipCls
                        }
                      >
                        AI image
                      </button>
                    </div>
                    <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-500">
                      Tiap scene bisa diganti manual di timeline (hybrid).
                    </p>
                  </div>
                  <div>
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300">
                      <input
                        type="checkbox"
                        checked={creditOverlay}
                        onChange={(e) => setCreditOverlay(e.target.checked)}
                      />
                      Tampilkan credit &quot;Source: {picked.source_label}&quot; di subtitle scene terakhir
                    </label>
                  </div>
                </div>

                {missingProviders.length > 0 ? (
                  <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                    Belum ada provider untuk: {missingProviders.join(", ")}.
                    Setel di Settings dulu.
                  </div>
                ) : null}

                <div className="mt-4 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={generate}
                    disabled={busy || missingProviders.length > 0}
                    className="inline-flex items-center gap-2 rounded-md bg-fuchsia-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-fuchsia-500 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {phase === "script" || phase === "scenes" ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Wand2 size={14} />
                    )}
                    Buat script + visual + narator
                  </button>
                  {error ? (
                    <span className="text-xs text-red-600 dark:text-red-400">
                      {error}
                    </span>
                  ) : null}
                </div>
              </>
            ) : null}
          </section>
        ) : null}
      </div>
    );
  }

  // --- Script loaded — scene editor -----------------------------------------
  const sourceCreditText =
    creditOverlay && picked
      ? `Source: ${picked.source_label} — ${picked.url}`
      : null;

  return (
    <div className="space-y-5">
      <section className={panelCls}>
        <div className="flex items-center justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-sm">
              <Flame size={16} className="text-fuchsia-500 dark:text-fuchsia-400" />
              <span className="font-medium text-zinc-900 dark:text-white">
                {script.title}
              </span>
            </div>
            <div className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              {picked.source_label} ·{" "}
              <a
                className="text-fuchsia-600 hover:underline dark:text-fuchsia-400"
                href={picked.url}
                target="_blank"
                rel="noreferrer"
              >
                Sumber asli
              </a>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              clearArticle();
              setScript(null);
              setAssets([]);
            }}
            className="shrink-0 rounded-md border border-zinc-200 px-3 py-1.5 text-xs text-zinc-700 transition hover:bg-zinc-50 dark:border-white/10 dark:text-zinc-300 dark:hover:bg-white/5"
          >
            Ganti artikel
          </button>
        </div>
      </section>

      <section className={panelCls}>
        <div className="flex items-center justify-between">
          <div className="text-sm font-medium text-zinc-900 dark:text-white">
            Scenes ({assets.length})
          </div>
          {phase === "scenes" ? (
            <span className="inline-flex items-center gap-1 text-xs text-zinc-500 dark:text-zinc-400">
              <Loader2 size={12} className="animate-spin" /> memproses…
            </span>
          ) : null}
        </div>

        <ul className="mt-3 space-y-3">
          {assets.map((a, i) => (
            <li key={i} className={sceneCardCls}>
              <div className="w-24 shrink-0 overflow-hidden rounded-md bg-zinc-100 dark:bg-black/40">
                {a.footage === "stock" && a.clip ? (
                  previewFor === i ? (
                    <video
                      src={a.clip.preview_url || a.clip.download_url}
                      controls
                      autoPlay
                      className="aspect-[9/16] w-full object-cover"
                    />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={a.clip.thumb_url || ""}
                      alt=""
                      className="aspect-[9/16] w-full object-cover"
                    />
                  )
                ) : a.footage === "ai_image" && a.imageB64 ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={`data:${a.imageMime || "image/png"};base64,${a.imageB64}`}
                    alt=""
                    className="aspect-[9/16] w-full object-cover"
                  />
                ) : (
                  <div className="flex aspect-[9/16] w-full items-center justify-center text-[10px] text-zinc-400">
                    {a.status === "searching" || a.status === "image_gen" || a.status === "regenerating" ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : a.status === "error" ? (
                      <X size={14} />
                    ) : (
                      "—"
                    )}
                  </div>
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="font-medium text-zinc-700 dark:text-zinc-200">
                    Scene {i + 1}
                  </span>
                  <span className="text-zinc-400 dark:text-zinc-500">
                    · {a.scene.duration_seconds.toFixed(1)}s
                  </span>
                  <span className="ml-auto inline-flex overflow-hidden rounded-md border border-zinc-200 dark:border-white/10">
                    <button
                      type="button"
                      onClick={() => swapFootageMode(i, "stock")}
                      className={`px-2 py-0.5 text-[10px] ${a.footage === "stock" ? "bg-fuchsia-600 text-white" : "bg-white text-zinc-700 dark:bg-white/5 dark:text-zinc-300"}`}
                    >
                      Stok
                    </button>
                    <button
                      type="button"
                      onClick={() => swapFootageMode(i, "ai_image")}
                      className={`px-2 py-0.5 text-[10px] ${a.footage === "ai_image" ? "bg-fuchsia-600 text-white" : "bg-white text-zinc-700 dark:bg-white/5 dark:text-zinc-300"}`}
                    >
                      AI
                    </button>
                  </span>
                </div>

                {editingFor === i ? (
                  <div className="space-y-2">
                    <textarea
                      value={editBuffer}
                      onChange={(e) => setEditBuffer(e.target.value)}
                      rows={3}
                      className={inputCls}
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          updateSceneNarration(i, editBuffer);
                          setEditingFor(null);
                        }}
                        className="rounded-md bg-fuchsia-600 px-2.5 py-1 text-[11px] text-white shadow-sm hover:bg-fuchsia-500"
                      >
                        Simpan
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingFor(null)}
                        className="rounded-md border border-zinc-200 px-2.5 py-1 text-[11px] text-zinc-700 dark:border-white/10 dark:text-zinc-300"
                      >
                        Batal
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-zinc-700 dark:text-zinc-300">
                    {a.scene.narration}
                  </p>
                )}

                {a.clipError ? (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    {a.clipError}
                  </p>
                ) : null}
                {a.imageError ? (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    Image gagal: {a.imageError}
                  </p>
                ) : null}
                {a.error ? (
                  <p className="text-[11px] text-red-700 dark:text-red-300">
                    {a.error}
                  </p>
                ) : null}
                {a.audioStale ? (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    Suara belum disinkronkan dengan narasi baru — klik &quot;Regen voice&quot;.
                  </p>
                ) : null}

                <div className="flex flex-wrap items-center gap-1.5">
                  {a.footage === "stock" ? (
                    <button
                      type="button"
                      disabled={!a.clip}
                      onClick={() =>
                        setPreviewFor(previewFor === i ? null : i)
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2 py-1 text-[10px] text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 dark:border-white/10 dark:text-zinc-300 dark:hover:bg-white/5"
                    >
                      <Eye size={10} />
                      {previewFor === i ? "Tutup" : "Preview"}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setEditingFor(i);
                      setEditBuffer(a.scene.narration);
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2 py-1 text-[10px] text-zinc-700 hover:bg-zinc-50 dark:border-white/10 dark:text-zinc-300 dark:hover:bg-white/5"
                  >
                    <Pencil size={10} /> Edit narasi
                  </button>
                  <button
                    type="button"
                    onClick={() => regenerateNarration(i)}
                    disabled={!textId || a.status === "narration_regen"}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2 py-1 text-[10px] text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 dark:border-white/10 dark:text-zinc-300 dark:hover:bg-white/5"
                  >
                    {a.status === "narration_regen" ? (
                      <Loader2 size={10} className="animate-spin" />
                    ) : (
                      <Sparkles size={10} />
                    )}
                    Regen narasi
                  </button>
                  <button
                    type="button"
                    onClick={() => regenerateVoice(i)}
                    disabled={!ttsId || a.status === "voice_regen"}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2 py-1 text-[10px] text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 dark:border-white/10 dark:text-zinc-300 dark:hover:bg-white/5"
                  >
                    {a.status === "voice_regen" ? (
                      <Loader2 size={10} className="animate-spin" />
                    ) : (
                      <Mic size={10} />
                    )}
                    Regen voice
                  </button>
                  <button
                    type="button"
                    onClick={() => regenerateVisual(i)}
                    disabled={a.status === "regenerating"}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2 py-1 text-[10px] text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 dark:border-white/10 dark:text-zinc-300 dark:hover:bg-white/5"
                  >
                    {a.status === "regenerating" ? (
                      <Loader2 size={10} className="animate-spin" />
                    ) : (
                      <RefreshCcw size={10} />
                    )}
                    Ulangi {a.footage === "stock" ? "klip" : "image"}
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className={panelCls}>
        <div className="text-sm font-medium text-zinc-900 dark:text-white">
          Compose MP4
        </div>
        <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
          <BgmPicker value={bgm} onChange={setBgm} />
          <SubtitlePicker
            value={subtitle}
            onChange={setSubtitle}
            narrations={assets.map((a) => a.scene.narration)}
          />
          {sourceCreditText ? (
            <div className="md:col-span-2 rounded-md border border-zinc-200 bg-zinc-50 p-2 text-[11px] text-zinc-600 dark:border-white/10 dark:bg-black/30 dark:text-zinc-400">
              Credit: <span className="font-medium">{sourceCreditText}</span>
              <span className="ml-1 text-zinc-500 dark:text-zinc-500">
                (otomatis ditambahkan ke narasi scene terakhir saat compose)
              </span>
            </div>
          ) : null}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={compose}
            disabled={!allScenesReady || phase === "composing"}
            className="inline-flex items-center gap-2 rounded-md bg-fuchsia-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-fuchsia-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {phase === "composing" ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <ImageIcon size={14} />
            )}
            Compose MP4
          </button>
          {!allScenesReady ? (
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              {assets.some((a) => a.audioStale)
                ? "Ada scene yang suara-nya belum disinkronkan — regen voice dulu."
                : "Tunggu semua scene selesai…"}
            </span>
          ) : null}
          {finalUrl ? (
            <a
              href={finalUrl}
              download="viral-mode.mp4"
              className="inline-flex items-center gap-2 rounded-md border border-fuchsia-400 px-4 py-2 text-sm text-fuchsia-600 hover:bg-fuchsia-50 dark:text-fuchsia-300 dark:hover:bg-fuchsia-500/10"
            >
              <Download size={14} />
              Download
            </a>
          ) : null}
          {error ? (
            <span className="text-xs text-red-600 dark:text-red-400">{error}</span>
          ) : null}
        </div>
        {finalUrl ? (
          <video
            src={finalUrl}
            controls
            className="mt-4 w-full max-w-sm rounded-md border border-zinc-200 dark:border-white/10"
          />
        ) : null}
      </section>
    </div>
  );
}

function sceneReady(a: SceneAsset): boolean {
  const visualReady = a.footage === "stock" ? Boolean(a.clip) : Boolean(a.imageB64);
  return visualReady && Boolean(a.audioB64) && !a.audioStale;
}
