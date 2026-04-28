"use client";

import {
  ArrowDown,
  Check,
  Download,
  FileArchive,
  Film,
  Image as ImageIcon,
  Loader2,
  Mic,
  Play,
  RotateCcw,
  Settings2,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CapabilityInfo,
  checkApi,
  composeMp4,
  composeZip,
  generateImage,
  generateMetadata,
  generateScript,
  generateTts,
  Metadata,
  Scene,
  Script,
} from "@/lib/api";
import { Capability, CAPABILITY_LABEL, PROVIDERS, ProviderId } from "@/lib/providers";
import {
  AllCredentials,
  ProviderAssignments,
  loadAssignments,
  loadCredentials,
  saveAssignments,
  saveCredentials,
} from "@/lib/storage";
import { runWithProvider } from "@/lib/fallback";
import { SetupModal } from "@/components/SetupModal";
import { BgmPicker, BgmState, DEFAULT_BGM_STATE, loadBgmPrefs } from "@/components/BgmPicker";
import {
  DEFAULT_SUBTITLE_STATE,
  SubtitlePicker,
  SubtitleState,
  buildSubtitleConfig,
  loadSubtitlePrefs,
} from "@/components/SubtitlePicker";
import { ThemeToggle } from "@/components/ThemeToggle";
import { ProMode } from "@/components/pro/ProMode";
import { ClipMode } from "@/components/clip/ClipMode";
import { ViralMode } from "@/components/viral/ViralMode";
import { RoutingPopover } from "@/components/RoutingPopover";
import type { BgmConfig, SubtitleConfig } from "@/lib/api";

type AspectRatio = "9:16" | "16:9" | "1:1" | "4:3" | "3:4";

const ASPECTS: { id: AspectRatio; label: string; sub: string }[] = [
  { id: "9:16", label: "Potret", sub: "9:16" },
  { id: "16:9", label: "Lanskap", sub: "16:9" },
  { id: "1:1", label: "Kotak", sub: "1:1" },
  { id: "4:3", label: "Klasik", sub: "4:3" },
  { id: "3:4", label: "Vertikal", sub: "3:4" },
];

// Preset kategori konten ala tools di video referensi user.
// Tiap kategori preload style + contoh topik biar user cukup 1-klik.
type CategoryId =
  | "agama"
  | "kesehatan"
  | "horor"
  | "dracin"
  | "misteri"
  | "animasi"
  | "islami"
  | "sport"
  | "sains";

const CATEGORIES: {
  id: CategoryId;
  label: string;
  sub: string;
  style: string;
  extra: string;
  sample: string;
  emoji: string;
}[] = [
  {
    id: "agama",
    label: "Edukasi Agama",
    sub: "Nilai, ajaran, dan hikmah keagamaan yang menenangkan.",
    style: "educational",
    extra: "Nada tenang, reflektif, sopan. Hindari kontroversi antar-mazhab.",
    sample: "Makna sabar menurut Al-Qur'an dalam kehidupan modern",
    emoji: "✨",
  },
  {
    id: "kesehatan",
    label: "Edukasi Kesehatan",
    sub: "Storytelling informatif, medis, dan bermanfaat.",
    style: "educational",
    extra: "Nada jelas, ringan, sertakan angka/penelitian yang masuk akal.",
    sample: "5 kebiasaan pagi yang terbukti menurunkan kolesterol",
    emoji: "🩺",
  },
  {
    id: "horor",
    label: "Cerita Horor Storytelling",
    sub: "Atmosfer gelap, mencekam, dan penuh misteri.",
    style: "storytelling",
    extra: "Gaya naratif gelap, banyak onomatope, buka dengan hook menakutkan.",
    sample: "Kisah rumah kos angker di Jalan Kaliurang Yogyakarta",
    emoji: "👻",
  },
  {
    id: "dracin",
    label: "Dracin (Drama Cina)",
    sub: "Storytelling dramatis, emosional, dan penuh intrik.",
    style: "storytelling",
    extra: "Nada dramatis ala drama kerajaan, twist kuat, dialog emosional.",
    sample: "Selir miskin yang diam-diam jago ilmu pedang balas dendam ke Permaisuri",
    emoji: "🎭",
  },
  {
    id: "misteri",
    label: "Misteri & Konspirasi",
    sub: "Mengungkap rahasia dan kisah tersembunyi.",
    style: "storytelling",
    extra: "Nada investigatif, bangun ketegangan per scene, hook kuat.",
    sample: "Misteri hilangnya penerbangan MH370 dan teori-teori yang belum terpecahkan",
    emoji: "🕵️",
  },
  {
    id: "animasi",
    label: "Cerita Animasi Anak",
    sub: "Kisah ceria, mendidik, dan penuh pesan moral.",
    style: "storytelling",
    extra: "Bahasa sederhana untuk anak 5-10 thn, tokoh hewan lucu, pesan moral jelas.",
    sample: "Petualangan Kiko si kelinci belajar berbagi dengan teman-temannya",
    emoji: "🧸",
  },
  {
    id: "islami",
    label: "Kisah Islami",
    sub: "Cerita penuh hikmah dari sejarah Islam.",
    style: "storytelling",
    extra: "Nada khidmat, berbasis sirah/hadits shahih, tutup dengan hikmah.",
    sample: "Kisah Nabi Musa membelah Laut Merah dan kesombongan Fir'aun",
    emoji: "🕌",
  },
  {
    id: "sport",
    label: "Sport / Olahraga",
    sub: "Analisis tajam & sejarah epik dunia olahraga.",
    style: "news",
    extra: "Nada komentator semangat, data statistik, momentum dramatis.",
    sample: "Bagaimana Leicester City menjuarai Premier League 2015/16 dengan odds 5000:1",
    emoji: "⚽",
  },
  {
    id: "sains",
    label: "Edukasi & Sains",
    sub: "Menjelaskan hal rumit menjadi sederhana.",
    style: "educational",
    extra: "Analogi sehari-hari, visualisasi konkret, hindari jargon.",
    sample: "Kenapa langit berwarna biru padahal cahaya matahari putih?",
    emoji: "🔬",
  },
];

const STYLES = [
  { id: "cinematic", label: "Sinematik" },
  { id: "educational", label: "Edukasi" },
  { id: "storytelling", label: "Cerita" },
  { id: "vlog", label: "Vlog santai" },
  { id: "news", label: "Berita" },
];

// One-click platform presets. Each preset writes aspect + durationId +
// numScenes + style + extraStyle at once so the user can target a target
// platform (Shorts / Reels / TikTok / long-form YouTube) without tuning the
// advanced settings manually.
type PlatformId =
  | "youtube-shorts"
  | "tiktok"
  | "reels"
  | "youtube-long"
  | "ig-feed"
  | "x-twitter";

const PLATFORMS: {
  id: PlatformId;
  label: string;
  sub: string;
  emoji: string;
  aspect: AspectRatio;
  durationId: string;
  numScenes: number;
  style: string;
  extraStyle: string;
}[] = [
  {
    id: "youtube-shorts",
    label: "YouTube Shorts",
    sub: "9:16 · 30-60 dt · hook 3 detik",
    emoji: "▶️",
    aspect: "9:16",
    durationId: "short",
    numScenes: 5,
    style: "cinematic",
    extraStyle:
      "Optimalkan untuk YouTube Shorts. Hook kuat di 3 detik pertama, pacing cepat, ritme scene 5-7 detik, ajakan subscribe/like di scene terakhir.",
  },
  {
    id: "tiktok",
    label: "TikTok",
    sub: "9:16 · 30 dt · trend-aware",
    emoji: "🎵",
    aspect: "9:16",
    durationId: "short",
    numScenes: 5,
    style: "storytelling",
    extraStyle:
      "Gaya TikTok: hook super kuat di 2 detik pertama, bahasa Gen-Z santai, plot twist di tengah, CTA follow di akhir. Scene pendek 4-6 detik.",
  },
  {
    id: "reels",
    label: "Instagram Reels",
    sub: "9:16 · ~45 dt · visual dulu",
    emoji: "📸",
    aspect: "9:16",
    durationId: "45s",
    numScenes: 6,
    style: "cinematic",
    extraStyle:
      "Instagram Reels: visual dulu baru narasi, aesthetic tinggi, palette warna konsisten, hook di frame pertama. Captions ringkas.",
  },
  {
    id: "youtube-long",
    label: "YouTube (long)",
    sub: "16:9 · 3-5 menit",
    emoji: "🎬",
    aspect: "16:9",
    durationId: "3m",
    numScenes: 12,
    style: "educational",
    extraStyle:
      "YouTube long-form (3-5 menit). Intro singkat yang menjanjikan value, segmen jelas, narasi tenang, retention beat setiap 30-45 detik.",
  },
  {
    id: "ig-feed",
    label: "IG Feed",
    sub: "1:1 · 30 dt",
    emoji: "🖼️",
    aspect: "1:1",
    durationId: "short",
    numScenes: 5,
    style: "vlog",
    extraStyle:
      "Instagram Feed post video: aspect 1:1, tone santai, narasi percaya diri, cocok untuk carousel-style storytelling.",
  },
  {
    id: "x-twitter",
    label: "X / Twitter",
    sub: "16:9 · ~20 dt · punchy",
    emoji: "✖️",
    aspect: "16:9",
    durationId: "20s",
    numScenes: 4,
    style: "news",
    extraStyle:
      "X/Twitter: sangat ringkas, tone berita / hot-take, satu insight kuat per scene, durasi total ~20 detik.",
  },
];

const LANGS = [
  { id: "id", label: "Bahasa Indonesia" },
  { id: "en", label: "English" },
  { id: "es", label: "Español" },
  { id: "ja", label: "日本語" },
];

// Durasi naskah total dipakai sbg hint → num_scenes dihitung dari sini.
// Tiap scene ~6 detik, jadi 1 menit ≈ 10 scene, 5 menit ≈ 50 scene (capped 20).
const DURATIONS: { id: string; label: string; scenes: number }[] = [
  { id: "20s", label: "~20 detik (4 scene)", scenes: 4 },
  { id: "short", label: "~30 detik (5 scene)", scenes: 5 },
  { id: "45s", label: "~45 detik (6 scene)", scenes: 6 },
  { id: "1m", label: "~1 menit (8 scene)", scenes: 8 },
  { id: "3m", label: "~3 menit (12 scene)", scenes: 12 },
  { id: "5m", label: "~5 menit (16 scene)", scenes: 16 },
  { id: "10m", label: "~10 menit (20 scene)", scenes: 20 },
];

// Named Indonesian-sounding narrator voices ala tools di video referensi.
// Di-map ke voice_id MiniMax yang paling cocok karakternya.
type NarratorGroup = "pria" | "wanita";
const NARRATORS: {
  id: string;
  group: NarratorGroup;
  label: string;
  hint: string;
  minimaxVoiceId: string;
}[] = [
  { id: "denny", group: "pria", label: "Denny", hint: "Berat & Dramatis", minimaxVoiceId: "male-qn-badao" },
  { id: "doni", group: "pria", label: "Doni", hint: "Jelas & Enerjik", minimaxVoiceId: "male-qn-daxuesheng" },
  { id: "budi", group: "pria", label: "Budi", hint: "Tenang & Informatif", minimaxVoiceId: "male-qn-qingse" },
  { id: "andi", group: "pria", label: "Andi", hint: "Formal & Otoritatif", minimaxVoiceId: "presenter_male" },
  { id: "siti", group: "wanita", label: "Siti", hint: "Lembut & Ramah", minimaxVoiceId: "female-tianmei" },
  { id: "ani", group: "wanita", label: "Ani", hint: "Ceria & Jelas", minimaxVoiceId: "female-shaonv" },
  { id: "ratna", group: "wanita", label: "Ibu Ratna", hint: "Hangat & Keibuan", minimaxVoiceId: "female-yujie" },
  { id: "sari", group: "wanita", label: "Ibu Sari", hint: "Tenang & Bijak", minimaxVoiceId: "female-chengshu" },
  { id: "auto", group: "pria", label: "Otomatis", hint: "pilih dari provider", minimaxVoiceId: "" },
];

type SceneAsset = {
  scene: Scene;
  imageB64?: string;
  imageMime?: string;
  audioB64?: string;
  audioMime?: string;
  status: "pending" | "image" | "audio" | "done" | "error";
  error?: string;
};

type StepState = "pending" | "running" | "done" | "error";
type Step = {
  id: string;
  label: string;
  state: StepState;
  detail?: string;
};

function firstProviderWith(creds: AllCredentials, cap: Capability): ProviderId | null {
  for (const p of PROVIDERS) {
    const c = creds[p.id];
    if (!c?.apiKey) continue;
    const detected = c.detectedCapabilities?.[cap];
    if (detected ? detected.supported : p.defaultCapabilities.includes(cap)) return p.id;
  }
  return null;
}

function assignmentStillValid(
  creds: AllCredentials,
  providerId: ProviderId,
  cap: Capability,
): boolean {
  const c = creds[providerId];
  if (!c?.apiKey) return false;
  const detected = c.detectedCapabilities?.[cap];
  if (detected) return detected.supported;
  const meta = PROVIDERS.find((p) => p.id === providerId);
  const declared = c.capabilities ?? meta?.defaultCapabilities ?? [];
  return declared.includes(cap);
}

export default function StudioPage() {
  const [creds, setCreds] = useState<AllCredentials>({});
  const [assignments, setAssignments] = useState<ProviderAssignments>({});
  const [setupOpen, setSetupOpen] = useState(false);

  const [topic, setTopic] = useState("");
  const [language, setLanguage] = useState("id");
  const [style, setStyle] = useState("cinematic");
  const [numScenes, setNumScenes] = useState(5);
  const [durationId, setDurationId] = useState("short");
  const [aspect, setAspect] = useState<AspectRatio>("9:16");
  const [advanced, setAdvanced] = useState(false);
  const [narrator, setNarrator] = useState("auto");
  const [extraStyle, setExtraStyle] = useState("");
  const [category, setCategory] = useState<CategoryId | null>(null);
  const [platform, setPlatform] = useState<PlatformId | null>(null);
  const [mode, setMode] = useState<"quick" | "pro" | "clip" | "viral">("quick");
  const [routingOpen, setRoutingOpen] = useState(false);

  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<Step[]>([]);
  const [script, setScript] = useState<Script | null>(null);
  const [assets, setAssets] = useState<SceneAsset[]>([]);
  const [finalUrl, setFinalUrl] = useState<string | null>(null);
  const [finalMime, setFinalMime] = useState<string>("");
  const [regenerating, setRegenerating] = useState<Record<number, "image" | "audio" | null>>({});
  const [metadata, setMetadata] = useState<Metadata | null>(null);
  const [metadataBusy, setMetadataBusy] = useState(false);
  const [metadataError, setMetadataError] = useState<string | null>(null);
  const [bgm, setBgm] = useState<BgmState>(DEFAULT_BGM_STATE);
  const [subtitles, setSubtitles] = useState<SubtitleState>(DEFAULT_SUBTITLE_STATE);

  const finalUrlRef = useRef<string | null>(null);
  useEffect(() => {
    finalUrlRef.current = finalUrl;
  }, [finalUrl]);
  useEffect(() => () => {
    if (finalUrlRef.current) URL.revokeObjectURL(finalUrlRef.current);
  }, []);

  useEffect(() => {
    const c = loadCredentials();
    setCreds(c);
    setAssignments(loadAssignments());
    // First-visit: open setup modal if nothing configured.
    const anyKey = Object.values(c).some((v) => v?.apiKey);
    if (!anyKey) setSetupOpen(true);
    // Restore the user's last BGM knob settings (volume / ducking / fades).
    // Audio file itself is intentionally not persisted.
    const prefs = loadBgmPrefs();
    if (prefs) {
      setBgm((prev) => ({ ...prev, ...prefs }));
    }
    // Restore subtitle mode + style (per-scene edits & custom SRT are
    // intentionally script-specific and not persisted).
    const subPrefs = loadSubtitlePrefs();
    if (subPrefs) {
      setSubtitles((prev) => ({ ...prev, mode: subPrefs.mode, style: subPrefs.style }));
    }
  }, []);

  // Build the server-side BGM payload only when a track is actually loaded.
  // Returned as a plain object ready to spread into compose requests.
  const bgmPayload = useMemo<BgmConfig | undefined>(() => {
    if (!bgm.audioBase64) return undefined;
    return {
      audio_base64: bgm.audioBase64,
      audio_mime: bgm.audioMime,
      volume: bgm.volume,
      ducking: bgm.ducking,
      duck_reduction_db: bgm.duckDb,
      fade_in_seconds: bgm.fadeIn,
      fade_out_seconds: bgm.fadeOut,
    };
  }, [bgm]);

  // Resolve the subtitle payload from the current script (if any). `auto`
  // and `manual` modes need the narration list, so we key off whatever scenes
  // are currently loaded — both the generate and rebuildMp4 paths pick this
  // up without having to duplicate the logic.
  const subtitlesPayload = useMemo<SubtitleConfig | undefined>(() => {
    const narrations = (script?.scenes ?? []).map((s) => s.narration);
    return buildSubtitleConfig(subtitles, narrations);
  }, [subtitles, script]);

  const anyKey = useMemo(() => Object.values(creds).some((v) => v?.apiKey), [creds]);

  // Auto-assign providers based on detected capabilities (prefer existing user assignment).
  // Also prunes stale assignments left over from providers whose keys have since been deleted.
  const autoAssignments = useMemo(() => {
    const out: ProviderAssignments = {};
    (["text", "image", "tts"] as Capability[]).forEach((cap) => {
      const userPick = assignments[cap]?.provider;
      if (userPick && assignmentStillValid(creds, userPick, cap)) {
        out[cap] = assignments[cap];
        return;
      }
      const p = firstProviderWith(creds, cap);
      if (p) out[cap] = { provider: p };
    });
    return out;
  }, [creds, assignments]);

  const providerFor = (cap: Capability) => autoAssignments[cap]?.provider ?? null;

  const missingCaps = (["text", "image", "tts"] as Capability[]).filter(
    (cap) => !providerFor(cap),
  );

  const canGenerate = anyKey && topic.trim().length > 0 && missingCaps.length === 0 && !busy;

  const pickCategory = (id: CategoryId) => {
    const c = CATEGORIES.find((x) => x.id === id)!;
    setCategory(id);
    setStyle(c.style);
    // Category's "extra" carries tone / topic direction, platform's
    // "extraStyle" carries pacing / format. When both are active, merge them
    // so neither gets dropped.
    const plat = PLATFORMS.find((p) => p.id === platform);
    setExtraStyle(plat ? `${plat.extraStyle}\n${c.extra}` : c.extra);
    // Ganti topik ke sample kategori, KECUALI user sudah ngetik topik sendiri
    // (topik bukan hasil dari sample kategori sebelumnya).
    const prevSample = CATEGORIES.find((x) => x.sample === topic.trim());
    if (!topic.trim() || prevSample) {
      setTopic(c.sample);
    }
  };

  const pickPlatform = (id: PlatformId) => {
    const p = PLATFORMS.find((x) => x.id === id)!;
    setPlatform(id);
    setAspect(p.aspect);
    setDurationId(p.durationId);
    setNumScenes(p.numScenes);
    setStyle(p.style);
    // Re-merge with the active category's tone if the user already picked one,
    // so switching platform doesn't wipe their category guidance.
    const cat = CATEGORIES.find((x) => x.id === category);
    setExtraStyle(cat ? `${p.extraStyle}\n${cat.extra}` : p.extraStyle);
  };

  const resolveVoiceId = (): string | undefined => {
    const n = NARRATORS.find((x) => x.id === narrator);
    if (!n) return autoAssignments.tts?.voice;
    if (n.id === "auto" || !n.minimaxVoiceId) return autoAssignments.tts?.voice;
    // Currently mapping only covers MiniMax voice ids; other TTS providers fall
    // back to whatever default/user-assigned voice they already picked.
    const tp = providerFor("tts");
    if (tp === "minimax") return n.minimaxVoiceId;
    return autoAssignments.tts?.voice;
  };

  const setStep = (id: string, patch: Partial<Step>) => {
    setSteps((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const generate = async () => {
    if (!canGenerate) return;
    setBusy(true);
    setFinalUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return null;
    });
    setScript(null);
    setAssets([]);

    const initialSteps: Step[] = [
      { id: "script", label: "Menulis skrip", state: "running" },
    ];
    setSteps(initialSteps);

    const textId = providerFor("text")!;
    const imageId = providerFor("image")!;
    const ttsId = providerFor("tts")!;

    try {
      const s = await runWithProvider(creds, textId, autoAssignments.text?.model, (provider) =>
        generateScript({
          provider,
          topic,
          language,
          style,
          num_scenes: numScenes,
          extra_instructions: extraStyle.trim() || undefined,
        }),
      );
      setScript(s);
      setStep("script", { state: "done", detail: `${s.scenes.length} scene` });

      // Add steps per scene + compose
      const sceneSteps: Step[] = [];
      for (let i = 0; i < s.scenes.length; i++) {
        sceneSteps.push({
          id: `scene-${i}`,
          label: `Scene ${i + 1} — gambar + voice`,
          state: "pending",
        });
      }
      sceneSteps.push({ id: "compose", label: "Menggabung MP4", state: "pending" });
      setSteps((prev) => [...prev, ...sceneSteps]);

      const sceneAssets: SceneAsset[] = s.scenes.map((sc) => ({ scene: sc, status: "pending" }));
      setAssets(sceneAssets);

      for (let i = 0; i < s.scenes.length; i++) {
        const scene = s.scenes[i];
        setStep(`scene-${i}`, { state: "running", detail: "gambar…" });
        sceneAssets[i] = { ...sceneAssets[i], status: "image" };
        setAssets([...sceneAssets]);

        const img = await runWithProvider(creds, imageId, autoAssignments.image?.model, (provider) =>
          generateImage({
            provider,
            prompt: scene.image_prompt,
            aspect_ratio: aspect,
          }),
        );
        sceneAssets[i] = {
          ...sceneAssets[i],
          imageB64: img.data_base64,
          imageMime: img.mime_type,
          status: "audio",
        };
        setAssets([...sceneAssets]);
        setStep(`scene-${i}`, { detail: "voice…" });

        const tts = await runWithProvider(creds, ttsId, autoAssignments.tts?.model, (provider) =>
          generateTts({
            provider,
            text: scene.narration,
            voice: resolveVoiceId(),
            language,
          }),
        );
        sceneAssets[i] = {
          ...sceneAssets[i],
          audioB64: tts.data_base64,
          audioMime: tts.mime_type,
          status: "done",
        };
        setAssets([...sceneAssets]);
        setStep(`scene-${i}`, { state: "done", detail: "ok" });
      }

      setStep("compose", { state: "running", detail: "encoding mp4…" });
      const blob = await composeMp4({
        aspect_ratio: aspect,
        scenes: sceneAssets.map((a) => ({
          image_base64: a.imageB64!,
          image_mime: a.imageMime || "image/png",
          audio_base64: a.audioB64!,
          audio_mime: a.audioMime || "audio/mpeg",
          duration_seconds: a.scene.duration_seconds,
          narration: a.scene.narration,
        })),
        bgm: bgmPayload,
        subtitles: buildSubtitleConfig(
          subtitles,
          sceneAssets.map((a) => a.scene.narration),
        ),
      });
      const url = URL.createObjectURL(blob);
      setFinalUrl(url);
      setFinalMime(blob.type);
      setStep("compose", { state: "done", detail: `${(blob.size / 1024 / 1024).toFixed(1)} MB` });
      // Fire-and-forget metadata generation so the user gets title / description /
      // hashtags ready the moment the MP4 is rendered.
      void generateMetadataFor(s);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setSteps((prev) =>
        prev.map((s) => (s.state === "running" ? { ...s, state: "error", detail: msg } : s)),
      );
    } finally {
      setBusy(false);
    }
  };

  const generateMetadataFor = async (s: Script) => {
    const textId = providerFor("text");
    if (!textId) return;
    setMetadataBusy(true);
    setMetadataError(null);
    try {
      const summary = s.scenes
        .map((sc, idx) => `Scene ${idx + 1}: ${sc.narration}`)
        .join("\n");
      const m = await runWithProvider(creds, textId, autoAssignments.text?.model, (provider) =>
        generateMetadata({
          provider,
          topic,
          script_summary: summary,
          language,
        }),
      );
      setMetadata(m);
    } catch (e) {
      setMetadataError(e instanceof Error ? e.message : String(e));
    } finally {
      setMetadataBusy(false);
    }
  };

  const regenerateImage = async (i: number) => {
    if (!script || !assets[i]) return;
    const imageId = providerFor("image");
    if (!imageId) return;
    setRegenerating((r) => ({ ...r, [i]: "image" }));
    try {
      const img = await runWithProvider(creds, imageId, autoAssignments.image?.model, (provider) =>
        generateImage({
          provider,
          prompt: assets[i].scene.image_prompt,
          aspect_ratio: aspect,
        }),
      );
      setAssets((prev) => {
        const next = [...prev];
        next[i] = { ...next[i], imageB64: img.data_base64, imageMime: img.mime_type };
        return next;
      });
    } catch (e) {
      setAssets((prev) => {
        const next = [...prev];
        next[i] = {
          ...next[i],
          error: e instanceof Error ? e.message : String(e),
        };
        return next;
      });
    } finally {
      setRegenerating((r) => ({ ...r, [i]: null }));
    }
  };

  const regenerateAudio = async (i: number) => {
    if (!script || !assets[i]) return;
    const ttsId = providerFor("tts");
    if (!ttsId) return;
    setRegenerating((r) => ({ ...r, [i]: "audio" }));
    try {
      const tts = await runWithProvider(creds, ttsId, autoAssignments.tts?.model, (provider) =>
        generateTts({
          provider,
          text: assets[i].scene.narration,
          voice: resolveVoiceId(),
          language,
        }),
      );
      setAssets((prev) => {
        const next = [...prev];
        next[i] = { ...next[i], audioB64: tts.data_base64, audioMime: tts.mime_type };
        return next;
      });
    } catch (e) {
      setAssets((prev) => {
        const next = [...prev];
        next[i] = { ...next[i], error: e instanceof Error ? e.message : String(e) };
        return next;
      });
    } finally {
      setRegenerating((r) => ({ ...r, [i]: null }));
    }
  };

  const rebuildMp4 = async () => {
    if (!assets.length || assets.some((a) => !a.imageB64 || !a.audioB64)) return;
    setBusy(true);
    setFinalUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return null;
    });
    try {
      const blob = await composeMp4({
        aspect_ratio: aspect,
        scenes: assets.map((a) => ({
          image_base64: a.imageB64!,
          image_mime: a.imageMime || "image/png",
          audio_base64: a.audioB64!,
          audio_mime: a.audioMime || "audio/mpeg",
          duration_seconds: a.scene.duration_seconds,
          narration: a.scene.narration,
        })),
        bgm: bgmPayload,
        subtitles: subtitlesPayload,
      });
      const url = URL.createObjectURL(blob);
      setFinalUrl(url);
      setFinalMime(blob.type);
    } finally {
      setBusy(false);
    }
  };

  const downloadZip = async () => {
    if (!assets.length) return;
    const blob = await composeZip({
      scenes: assets.map((a) => ({
        image_base64: a.imageB64!,
        image_mime: a.imageMime || "image/png",
        audio_base64: a.audioB64!,
        audio_mime: a.audioMime || "audio/mpeg",
        duration_seconds: a.scene.duration_seconds,
      })),
      bgm: bgmPayload,
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "drisstudio-assets.zip";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const handleSaved = (c: AllCredentials) => {
    saveCredentials(c);
    setCreds(c);
    // Auto-assign capabilities for any provider now present with detected caps.
    const a = { ...assignments };
    let changed = false;
    (["text", "image", "tts"] as Capability[]).forEach((cap) => {
      if (!a[cap]) {
        const p = firstProviderWith(c, cap);
        if (p) {
          a[cap] = { provider: p };
          changed = true;
        }
      }
    });
    if (changed) {
      setAssignments(a);
      saveAssignments(a);
    }
    setSetupOpen(false);
  };

  return (
    <>
      <div className="relative min-h-screen">
        <div className="pointer-events-none absolute inset-0 -z-10 bg-grid opacity-70" />
        <Header
          anyKey={anyKey}
          providers={(Object.keys(creds) as ProviderId[]).filter((id) => creds[id]?.apiKey)}
          onOpenSetup={() => setSetupOpen(true)}
        />

        {anyKey ? (
          <ProviderStatusBar
            creds={creds}
            onUpdate={(c) => {
              saveCredentials(c);
              setCreds(c);
            }}
          />
        ) : null}

        <main className="mx-auto w-full max-w-6xl px-5 pb-24 pt-10 md:pt-16">
          <div className="mb-6 flex justify-center">
            <div className="inline-flex rounded-full border border-zinc-200 bg-white/70 p-1 text-xs shadow-sm backdrop-blur dark:border-white/10 dark:bg-white/5 dark:shadow-none">
              <button
                type="button"
                onClick={() => setMode("quick")}
                className={`rounded-full px-4 py-1.5 transition ${
                  mode === "quick"
                    ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
                    : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-white/10"
                }`}
              >
                Quick · 1 klik
              </button>
              <button
                type="button"
                onClick={() => setMode("pro")}
                className={`rounded-full px-4 py-1.5 transition ${
                  mode === "pro"
                    ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
                    : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-white/10"
                }`}
              >
                Pro · edit per step
              </button>
              <button
                type="button"
                onClick={() => setMode("clip")}
                className={`rounded-full px-4 py-1.5 transition ${
                  mode === "clip"
                    ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
                    : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-white/10"
                }`}
              >
                Clip Mode · klip stok
              </button>
              <button
                type="button"
                onClick={() => setMode("viral")}
                className={`rounded-full px-4 py-1.5 transition ${
                  mode === "viral"
                    ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
                    : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-white/10"
                }`}
              >
                Viral Mode · berita trending
              </button>
            </div>
          </div>

          {mode === "pro" ? (
            <ProMode
              creds={creds}
              autoAssignments={autoAssignments}
              providerFor={providerFor}
            />
          ) : mode === "clip" ? (
            <ClipMode
              creds={creds}
              autoAssignments={autoAssignments}
              providerFor={providerFor}
            />
          ) : mode === "viral" ? (
            <ViralMode
              creds={creds}
              autoAssignments={autoAssignments}
              providerFor={providerFor}
            />
          ) : (
            <>
          {/* HERO */}
          <section className="mx-auto max-w-3xl text-center">
            <div
              className="fade-in-up inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white/70 px-3 py-1 text-xs text-zinc-700 shadow-sm backdrop-blur dark:border-white/10 dark:bg-white/5 dark:text-zinc-300 dark:shadow-none"
            >
              <Sparkles size={12} className="text-fuchsia-500 dark:text-fuchsia-400" />
              Auto script · gambar · voice-over · MP4
            </div>
            <h1
              className="fade-in-up mt-5 text-balance text-4xl font-semibold leading-[1.05] tracking-tight md:text-6xl"
              style={{ animationDelay: "0.05s" }}
            >
              Dari ide, jadi video.{" "}
              <span className="gradient-text">Dalam satu klik.</span>
            </h1>
            <p
              className="fade-in-up mx-auto mt-4 max-w-xl text-balance text-sm text-zinc-600 dark:text-zinc-400 md:text-base"
              style={{ animationDelay: "0.15s" }}
            >
              Ketik topik, DrisStudio bikin skrip, gambar per-scene, suara narator, dan gabungin
              jadi video 9:16 siap upload.
            </p>
          </section>

          {/* PLATFORM PRESETS */}
          <section
            className="fade-in-up mx-auto mt-8 max-w-4xl"
            style={{ animationDelay: "0.16s" }}
          >
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="text-xs uppercase tracking-wide text-zinc-600 dark:text-zinc-500">
                Target platform (preset)
              </span>
              {platform ? (
                <button
                  type="button"
                  onClick={() => setPlatform(null)}
                  className="text-[11px] text-zinc-600 hover:text-zinc-900 dark:text-zinc-500 dark:hover:text-zinc-300"
                >
                  reset platform
                </button>
              ) : null}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {PLATFORMS.map((p) => {
                const active = platform === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => pickPlatform(p.id)}
                    title={p.sub}
                    className={`group flex flex-col items-center gap-1 rounded-xl border px-2 py-3 text-center transition ${
                      active
                        ? "border-indigo-500 bg-indigo-100 dark:border-indigo-400/60 dark:bg-indigo-500/10"
                        : "border-zinc-200 bg-white/70 hover:border-zinc-300 hover:bg-white dark:border-white/10 dark:bg-white/[0.03] dark:hover:border-white/20 dark:hover:bg-white/[0.06]"
                    }`}
                  >
                    <span className="text-xl leading-none">{p.emoji}</span>
                    <span className="text-[11px] font-medium leading-tight text-zinc-800 dark:text-zinc-200">
                      {p.label}
                    </span>
                    <span className="text-[10px] leading-tight text-zinc-600 dark:text-zinc-500">{p.sub}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* CATEGORY GRID */}
          <section
            className="fade-in-up mx-auto mt-8 max-w-4xl"
            style={{ animationDelay: "0.18s" }}
          >
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="text-xs uppercase tracking-wide text-zinc-600 dark:text-zinc-500">
                Pilih kategori cepat
              </span>
              {category ? (
                <button
                  type="button"
                  onClick={() => setCategory(null)}
                  className="text-[11px] text-zinc-600 hover:text-zinc-900 dark:text-zinc-500 dark:hover:text-zinc-300"
                >
                  reset kategori
                </button>
              ) : null}
            </div>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-9">
              {CATEGORIES.map((c) => {
                const active = category === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => pickCategory(c.id)}
                    title={c.sub}
                    className={`group flex flex-col items-center gap-1 rounded-xl border p-2 text-center transition ${
                      active
                        ? "border-fuchsia-500 bg-fuchsia-100 dark:border-fuchsia-400/60 dark:bg-fuchsia-500/10"
                        : "border-zinc-200 bg-white/70 hover:border-zinc-300 hover:bg-white dark:border-white/10 dark:bg-white/[0.03] dark:hover:border-white/20 dark:hover:bg-white/[0.06]"
                    }`}
                  >
                    <span className="text-xl">{c.emoji}</span>
                    <span className="text-[11px] font-medium leading-tight text-zinc-800 dark:text-zinc-200">
                      {c.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* PROMPT CARD */}
          <section
            className="fade-in-up mx-auto mt-6 max-w-3xl rounded-3xl border border-zinc-200 bg-white/80 p-5 shadow-xl backdrop-blur dark:border-white/10 dark:bg-zinc-950/60 dark:shadow-2xl dark:shadow-black/40 md:p-6"
            style={{ animationDelay: "0.2s" }}
          >
            <textarea
              rows={3}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="Contoh: misteri mengapa langit terlihat biru, dijelaskan buat anak SMP."
              className="w-full resize-none rounded-xl border border-zinc-200 bg-white p-4 text-base text-zinc-900 outline-none placeholder:text-zinc-500 focus:border-fuchsia-500 dark:border-white/10 dark:bg-black/40 dark:text-zinc-100"
            />

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-xs text-zinc-600 dark:text-zinc-500">Aspek:</span>
              {ASPECTS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setAspect(a.id)}
                  className={`rounded-full px-3 py-1 text-xs transition-colors ${
                    aspect === a.id
                      ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
                      : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-white/5 dark:text-zinc-300 dark:hover:bg-white/10"
                  }`}
                >
                  {a.label} · {a.sub}
                </button>
              ))}
              <div className="ml-auto flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAdvanced((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-white/5"
                >
                  <Settings2 size={12} /> Advanced
                </button>
                <button
                  type="button"
                  onClick={generate}
                  disabled={!canGenerate}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-5 py-2.5 text-sm font-medium text-white shadow-lg shadow-fuchsia-500/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busy ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <Wand2 size={16} />
                  )}
                  {busy ? "Meng-generate…" : "Buat video otomatis"}
                </button>
              </div>
            </div>

            {advanced ? (
              <div className="fade-in-up overflow-hidden">
                <div className="mt-4 space-y-4 border-t border-zinc-200 pt-4 dark:border-white/5">
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                      <LabeledSelect
                        label="Bahasa"
                        value={language}
                        options={LANGS}
                        onChange={setLanguage}
                      />
                      <LabeledSelect
                        label="Gaya"
                        value={style}
                        options={STYLES}
                        onChange={setStyle}
                      />
                      <label className="block">
                        <span className="mb-1 block text-[11px] uppercase tracking-wide text-zinc-600 dark:text-zinc-500">
                          Durasi naskah
                        </span>
                        <select
                          value={durationId}
                          onChange={(e) => {
                            const d = DURATIONS.find((x) => x.id === e.target.value);
                            if (!d) return;
                            setDurationId(d.id);
                            setNumScenes(d.scenes);
                          }}
                          className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-fuchsia-500 dark:border-white/10 dark:bg-black/40 dark:text-zinc-100"
                        >
                          {DURATIONS.map((d) => (
                            <option key={d.id} value={d.id} className="bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100">
                              {d.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_2fr]">
                      <label className="block">
                        <span className="mb-1 block text-[11px] uppercase tracking-wide text-zinc-600 dark:text-zinc-500">
                          Suara narator
                        </span>
                        <select
                          value={narrator}
                          onChange={(e) => setNarrator(e.target.value)}
                          className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-fuchsia-500 dark:border-white/10 dark:bg-black/40 dark:text-zinc-100"
                        >
                          <option value="auto" className="bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100">
                            Otomatis (sesuai provider)
                          </option>
                          <optgroup label="Suara Pria">
                            {NARRATORS.filter((n) => n.group === "pria" && n.id !== "auto").map(
                              (n) => (
                                <option key={n.id} value={n.id} className="bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100">
                                  Pria ({n.hint}) — {n.label}
                                </option>
                              ),
                            )}
                          </optgroup>
                          <optgroup label="Suara Wanita">
                            {NARRATORS.filter((n) => n.group === "wanita").map((n) => (
                              <option key={n.id} value={n.id} className="bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100">
                                Wanita ({n.hint}) — {n.label}
                              </option>
                            ))}
                          </optgroup>
                        </select>
                        {providerFor("tts") !== "minimax" && narrator !== "auto" ? (
                          <span className="mt-1 block text-[10px] text-amber-700 dark:text-amber-300/80">
                            Provider TTS aktif bukan MiniMax. Nama suara cuma label — voice_id asli
                            akan memakai default provider.
                          </span>
                        ) : null}
                      </label>

                      <label className="block">
                        <span className="mb-1 block text-[11px] uppercase tracking-wide text-zinc-600 dark:text-zinc-500">
                          Gaya bicara tambahan (opsional)
                        </span>
                        <input
                          type="text"
                          value={extraStyle}
                          onChange={(e) => setExtraStyle(e.target.value)}
                          placeholder="Contoh: bicara pelan, penuh penekanan."
                          className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 outline-none placeholder:text-zinc-500 focus:border-fuchsia-500 dark:border-white/10 dark:bg-black/40 dark:text-zinc-100"
                        />
                      </label>
                    </div>

                  <BgmPicker value={bgm} onChange={setBgm} categoryId={category} />

                  <SubtitlePicker
                    value={subtitles}
                    onChange={setSubtitles}
                    narrations={script?.scenes.map((s) => s.narration) ?? []}
                  />
                </div>
              </div>
            ) : null}

            {!anyKey && (
              <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/5 dark:text-amber-200">
                <div>Belum ada API key. Sambungkan minimal 1 provider dulu.</div>
                <button
                  type="button"
                  onClick={() => setSetupOpen(true)}
                  className="rounded-md bg-amber-200 px-3 py-1 text-amber-900 hover:bg-amber-300 dark:bg-amber-400/20 dark:text-amber-100 dark:hover:bg-amber-400/30"
                >
                  Sambungkan
                </button>
              </div>
            )}

            {anyKey && missingCaps.length > 0 && (
              <div className="mt-4 rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-xs text-amber-200">
                Key aktif belum cover kapabilitas:{" "}
                {missingCaps.map((c) => CAPABILITY_LABEL[c]).join(", ")}. Tambah provider lain di{" "}
                <button
                  className="underline"
                  onClick={() => setSetupOpen(true)}
                >
                  setup
                </button>
                .
              </div>
            )}

            {anyKey && missingCaps.length === 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                <span className="text-zinc-500">Routing:</span>
                {(["text", "image", "tts"] as Capability[]).map((cap) => {
                  const pid = providerFor(cap);
                  const overridden = !!assignments[cap]?.provider;
                  return (
                    <span
                      key={cap}
                      className={`rounded-full border px-2 py-0.5 ${
                        overridden
                          ? "border-indigo-400/40 bg-indigo-400/10 text-indigo-200"
                          : "border-white/5 bg-white/5"
                      }`}
                      title={overridden ? "Di-override manual di Settings" : "Otomatis"}
                    >
                      {CAPABILITY_LABEL[cap]}: {PROVIDERS.find((p) => p.id === pid)?.label ?? "—"}
                    </span>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setRoutingOpen(true)}
                  className="rounded-full border border-white/5 bg-white/5 px-2 py-0.5 text-zinc-300 hover:bg-white/10"
                >
                  Ubah →
                </button>
              </div>
            )}
          </section>

          {/* TIMELINE + RESULTS */}
          {steps.length > 0 ? (
            <section
              className="fade-in-up mx-auto mt-10 grid max-w-6xl grid-cols-1 gap-6 lg:grid-cols-[360px_minmax(0,1fr)]"
            >
                <Timeline steps={steps} />
                <div className="flex flex-col gap-6">
                  <Result
                    aspect={aspect}
                    finalUrl={finalUrl}
                    finalMime={finalMime}
                    assets={assets}
                    regenerating={regenerating}
                    onRegenImage={regenerateImage}
                    onRegenAudio={regenerateAudio}
                    onRebuild={rebuildMp4}
                    onDownloadZip={downloadZip}
                    rebuilding={busy && !!finalUrl === false && assets.every((a) => a.status === "done")}
                  />
                  {(metadata || metadataBusy || metadataError) && (
                    <MetadataPanel
                      metadata={metadata}
                      busy={metadataBusy}
                      error={metadataError}
                      onRetry={() => script && generateMetadataFor(script)}
                    />
                  )}
                </div>
            </section>
          ) : (
            <section className="mx-auto mt-16 max-w-3xl">
              <ExampleIdeas onPick={setTopic} />
            </section>
          )}
            </>
          )}
        </main>

        <footer className="border-t border-white/5 py-8 text-center text-xs text-zinc-500">
          <div>BYOK · keys cuma di browser kamu · backend open-source</div>
          <div className="mt-1">
            <a
              href="https://github.com/nezuukocha48-cloud/DrisStudio_AI"
              target="_blank"
              rel="noreferrer"
              className="text-zinc-400 hover:text-white"
            >
              github.com/nezuukocha48-cloud/DrisStudio_AI
            </a>
          </div>
        </footer>
      </div>

      <SetupModal
        open={setupOpen}
        onClose={() => setSetupOpen(false)}
        onSaved={handleSaved}
        initialCreds={creds}
      />

      <RoutingPopover
        open={routingOpen}
        onClose={() => setRoutingOpen(false)}
        creds={creds}
        assignments={assignments}
        onChange={(next) => {
          setAssignments(next);
          saveAssignments(next);
        }}
      />
    </>
  );
}

function ProviderStatusBar({
  creds,
  onUpdate,
}: {
  creds: AllCredentials;
  onUpdate: (c: AllCredentials) => void;
}) {
  const connected = (Object.keys(creds) as ProviderId[]).filter(
    (id) => creds[id]?.apiKey,
  );
  const [busy, setBusy] = useState<ProviderId | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const testOne = async (id: ProviderId) => {
    const c = creds[id];
    if (!c?.apiKey) return;
    setBusy(id);
    setToast(null);
    try {
      const r = await checkApi({
        provider: id,
        api_key: c.apiKey,
        base_url: c.baseUrl,
        extra: c.extra,
      });
      if (!r.ok) {
        setToast(`${id}: ${r.error || "gagal"}`);
        return;
      }
      const detected: NonNullable<AllCredentials[ProviderId]>["detectedCapabilities"] = {};
      (Object.entries(r.capabilities) as [Capability, CapabilityInfo][]).forEach(
        ([cap, info]) => {
          detected[cap] = {
            supported: info.supported,
            models: info.models ?? [],
            voices: info.voices ?? [],
          };
        },
      );
      onUpdate({
        ...creds,
        [id]: {
          ...c,
          detectedCapabilities: detected,
          lastCheckedAt: new Date().toISOString(),
        },
      });
      const okCaps = (["text", "image", "tts"] as Capability[]).filter(
        (cap) => detected[cap]?.supported,
      );
      setToast(
        okCaps.length
          ? `${id}: OK — ${okCaps.map((c) => CAPABILITY_LABEL[c]).join(" · ")}`
          : `${id}: key valid tapi tidak support apapun`,
      );
    } catch (e) {
      setToast(`${id}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
      setTimeout(() => setToast(null), 4000);
    }
  };

  return (
    <div className="border-b border-zinc-200 bg-white/70 backdrop-blur dark:border-white/5 dark:bg-zinc-950/50">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-5 py-2 text-[11px]">
        <span className="text-zinc-600 dark:text-zinc-500">API:</span>
        {connected.map((id) => {
          const c = creds[id]!;
          const caps = c.detectedCapabilities || {};
          const isBusy = busy === id;
          return (
            <div
              key={id}
              className="flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white py-0.5 pl-2 pr-1 shadow-sm dark:border-white/10 dark:bg-white/5 dark:shadow-none"
            >
              <span className="font-medium text-zinc-800 dark:text-zinc-200">
                {PROVIDERS.find((p) => p.id === id)?.label || id}
              </span>
              {(["text", "image", "tts"] as Capability[]).map((cap) => {
                const on = caps[cap]?.supported;
                return (
                  <span
                    key={cap}
                    className={`rounded px-1 py-px text-[9px] uppercase tracking-wide ${
                      on
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300"
                        : "bg-zinc-200 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-500"
                    }`}
                    title={
                      on
                        ? `${CAPABILITY_LABEL[cap]} didukung`
                        : `${CAPABILITY_LABEL[cap]} tidak tersedia / belum dites`
                    }
                  >
                    {CAPABILITY_LABEL[cap].slice(0, 3)}
                  </span>
                );
              })}
              <button
                type="button"
                onClick={() => testOne(id)}
                disabled={isBusy}
                className="ml-1 inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] text-zinc-700 hover:bg-zinc-200 disabled:opacity-50 dark:bg-white/10 dark:text-zinc-200 dark:hover:bg-white/20"
                title="Test ulang API ini"
              >
                {isBusy ? (
                  <Loader2 size={10} className="animate-spin" />
                ) : (
                  <RotateCcw size={10} />
                )}
                Test
              </button>
            </div>
          );
        })}
        <Link
          href="/settings"
          className="ml-auto inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-2 py-0.5 text-[10px] text-zinc-700 hover:bg-zinc-100 dark:border-white/10 dark:bg-white/5 dark:text-zinc-300 dark:hover:bg-white/10"
        >
          <Settings2 size={10} /> Kelola API
        </Link>
        {toast ? (
          <span className="w-full pt-1 text-[10px] text-zinc-600 dark:text-zinc-400">{toast}</span>
        ) : null}
      </div>
    </div>
  );
}

function Header({
  anyKey,
  providers,
  onOpenSetup,
}: {
  anyKey: boolean;
  providers: ProviderId[];
  onOpenSetup: () => void;
}) {
  return (
    <header className="sticky top-0 z-30 border-b border-zinc-200/80 bg-white/70 backdrop-blur-xl dark:border-white/5 dark:bg-black/40">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-5">
        <Link
          href="/"
          aria-label="DrisStudio AI — kembali ke halaman utama"
          className="flex min-w-0 items-center gap-2 rounded-lg -m-1 p-1 transition hover:bg-zinc-100 dark:hover:bg-white/5"
        >
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-fuchsia-500 to-indigo-500">
            <Sparkles size={16} className="text-white" />
          </div>
          <div className="min-w-0 leading-tight">
            <div className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              DrisStudio AI
            </div>
            <div className="-mt-0.5 hidden text-[10px] text-zinc-600 dark:text-zinc-500 sm:block">
              auto script · image · voice
            </div>
          </div>
        </Link>
        <div className="flex items-center gap-2">
          {anyKey ? (
            <Link
              href="/settings"
              className="flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs text-emerald-700 hover:bg-emerald-500/15 dark:border-emerald-500/20 dark:bg-emerald-500/5 dark:text-emerald-300 dark:hover:bg-emerald-500/10 sm:px-3"
              title="Kelola API keys, multi-key & routing"
            >
              <span className="h-2 w-2 rounded-full bg-emerald-500 dark:bg-emerald-400" />
              <span className="hidden sm:inline">
                {providers.length} provider · Kelola API →
              </span>
              <span className="sm:hidden">{providers.length} · API</span>
            </Link>
          ) : (
            <button
              type="button"
              onClick={onOpenSetup}
              className="flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-700 hover:bg-amber-500/15 dark:border-amber-500/30 dark:text-amber-200 dark:hover:bg-amber-500/15 sm:px-3"
            >
              <span className="h-2 w-2 rounded-full bg-amber-500 dark:bg-amber-400" />
              <span className="hidden sm:inline">Sambungkan API key</span>
              <span className="sm:hidden">Connect</span>
            </button>
          )}
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}

function Timeline({ steps }: { steps: Step[] }) {
  return (
    <aside className="rounded-2xl border border-white/10 bg-zinc-950/60 p-5">
      <h3 className="mb-3 text-sm font-medium text-zinc-200">Pipeline</h3>
      <ol className="space-y-3">
        {steps.map((s) => (
          <li key={s.id} className="flex items-start gap-3">
            <div
              className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs ${
                s.state === "done"
                  ? "bg-emerald-500/20 text-emerald-300"
                  : s.state === "running"
                    ? "bg-fuchsia-500/20 text-fuchsia-300"
                    : s.state === "error"
                      ? "bg-red-500/20 text-red-300"
                      : "bg-white/5 text-zinc-400"
              }`}
            >
              {s.state === "done" ? (
                <Check size={12} />
              ) : s.state === "running" ? (
                <Loader2 size={12} className="animate-spin" />
              ) : s.state === "error" ? (
                <X size={12} />
              ) : (
                "•"
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm text-zinc-200">{s.label}</div>
              {s.detail ? (
                <div className="truncate text-xs text-zinc-500" title={s.detail}>
                  {s.detail}
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    </aside>
  );
}

function Result({
  aspect,
  finalUrl,
  finalMime,
  assets,
  regenerating,
  onRegenImage,
  onRegenAudio,
  onRebuild,
  onDownloadZip,
  rebuilding,
}: {
  aspect: AspectRatio;
  finalUrl: string | null;
  finalMime: string;
  assets: SceneAsset[];
  regenerating: Record<number, "image" | "audio" | null>;
  onRegenImage: (i: number) => void;
  onRegenAudio: (i: number) => void;
  onRebuild: () => void;
  onDownloadZip: () => void;
  rebuilding: boolean;
}) {
  const aspectCls =
    aspect === "9:16"
      ? "aspect-[9/16] max-h-[70vh]"
      : aspect === "1:1"
        ? "aspect-square"
        : "aspect-video";

  return (
    <div className="space-y-5">
      <div className="overflow-hidden rounded-3xl border border-white/10 bg-black ring-accent">
        <div className={`mx-auto flex w-full items-center justify-center ${aspectCls} bg-black`}>
          {finalUrl ? (
            <video
              src={finalUrl}
              controls
              autoPlay
              playsInline
              className="h-full w-full object-contain"
            />
          ) : (
            <div className="flex flex-col items-center gap-3 text-zinc-500">
              <Play size={48} className="opacity-30" />
              <div className="text-xs">Video preview muncul di sini saat selesai</div>
            </div>
          )}
        </div>
      </div>

      {finalUrl && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          <a
            href={finalUrl}
            download="drisstudio.mp4"
            className="inline-flex items-center gap-1.5 rounded-lg bg-white px-4 py-2 text-sm font-medium text-zinc-900 hover:bg-zinc-200"
          >
            <Download size={14} /> Download MP4 {finalMime ? "" : ""}
          </a>
          <button
            type="button"
            onClick={onDownloadZip}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm hover:bg-white/10"
          >
            <FileArchive size={14} /> Download asset ZIP
          </button>
          <button
            type="button"
            onClick={onRebuild}
            disabled={rebuilding}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm hover:bg-white/10 disabled:opacity-50"
          >
            <Film size={14} /> Rebuild MP4
          </button>
        </div>
      )}

      {assets.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-sm text-zinc-400">
            <ArrowDown size={14} /> Scene breakdown — regenerate kalau kurang pas
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {assets.map((a, i) => (
              <SceneCard
                key={i}
                i={i}
                asset={a}
                regenerating={regenerating[i] ?? null}
                onRegenImage={() => onRegenImage(i)}
                onRegenAudio={() => onRegenAudio(i)}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function SceneCard({
  i,
  asset,
  regenerating,
  onRegenImage,
  onRegenAudio,
}: {
  i: number;
  asset: SceneAsset;
  regenerating: "image" | "audio" | null;
  onRegenImage: () => void;
  onRegenAudio: () => void;
}) {
  const imgSrc = asset.imageB64 ? `data:${asset.imageMime || "image/png"};base64,${asset.imageB64}` : null;
  const audioSrc = asset.audioB64 ? `data:${asset.audioMime || "audio/mpeg"};base64,${asset.audioB64}` : null;

  return (
    <div className="fade-in-up rounded-2xl border border-white/10 bg-zinc-950/60 p-3">
      <div className="relative overflow-hidden rounded-xl border border-white/5 bg-black">
        <div className="flex aspect-square items-center justify-center">
          {imgSrc ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={imgSrc} alt={`scene ${i + 1}`} className="h-full w-full object-cover" />
          ) : asset.status === "image" ? (
            <div className="flex flex-col items-center gap-2 text-xs text-zinc-500">
              <Loader2 size={20} className="animate-spin" />
              meng-generate gambar…
            </div>
          ) : (
            <ImageIcon size={32} className="text-zinc-700" />
          )}
        </div>
        <div className="absolute left-2 top-2 rounded-md bg-black/60 px-2 py-0.5 text-[10px] text-zinc-300">
          Scene {i + 1} · {asset.scene.duration_seconds}s
        </div>
      </div>

      <p className="mt-3 line-clamp-3 text-xs text-zinc-300">{asset.scene.narration}</p>

      <div className="mt-3 space-y-2">
        {audioSrc ? (
          <audio src={audioSrc} controls className="w-full" />
        ) : asset.status === "audio" ? (
          <div className="flex items-center gap-2 text-xs text-zinc-500">
            <Loader2 size={12} className="animate-spin" /> meng-generate suara…
          </div>
        ) : null}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onRegenImage}
            disabled={!!regenerating}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/10 disabled:opacity-40"
          >
            {regenerating === "image" ? (
              <Loader2 size={10} className="animate-spin" />
            ) : (
              <RotateCcw size={10} />
            )}
            Regen gambar
          </button>
          <button
            type="button"
            onClick={onRegenAudio}
            disabled={!!regenerating}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/10 disabled:opacity-40"
          >
            {regenerating === "audio" ? (
              <Loader2 size={10} className="animate-spin" />
            ) : (
              <Mic size={10} />
            )}
            Regen suara
          </button>
        </div>
        {asset.error ? (
          <div className="rounded-md bg-red-500/10 px-2 py-1 text-[11px] text-red-300">
            {asset.error}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function LabeledSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] uppercase tracking-wide text-zinc-600 dark:text-zinc-500">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-fuchsia-500 dark:border-white/10 dark:bg-black/40 dark:text-zinc-100"
      >
        {options.map((o) => (
          <option key={o.id} value={o.id} className="bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100">
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

const IDEAS = [
  "Cara kerja black hole buat anak SMP",
  "3 fakta unik tentang lumba-lumba",
  "Tips produktif buat mahasiswa rantau",
  "Sejarah singkat rempah Nusantara",
  "Kenapa tidur cukup bikin kulit glowing",
];

function MetadataPanel({
  metadata,
  busy,
  error,
  onRetry,
}: {
  metadata: Metadata | null;
  busy: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  const copy = (text: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(text);
    }
  };
  return (
    <section className="rounded-2xl border border-white/10 bg-zinc-950/60 p-5">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-medium text-zinc-200">Metadata upload</h3>
        {busy ? (
          <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400">
            <Loader2 size={12} className="animate-spin" /> membuat…
          </span>
        ) : (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/10"
          >
            <RotateCcw size={10} /> Regen
          </button>
        )}
      </div>

      {error ? (
        <div className="rounded-md bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</div>
      ) : null}

      {metadata ? (
        <div className="space-y-4">
          <MetadataField
            label="JUDUL"
            value={metadata.title}
            onCopy={() => copy(metadata.title)}
          />
          <MetadataField
            label="DESKRIPSI"
            value={metadata.description}
            multiline
            onCopy={() => copy(metadata.description)}
          />
          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="text-[11px] uppercase tracking-wide text-zinc-500">HASTAG</span>
              <button
                type="button"
                onClick={() => copy(metadata.hashtags.map((t) => `#${t}`).join(" "))}
                className="text-[11px] text-zinc-400 hover:text-zinc-200"
              >
                copy semua
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {metadata.hashtags.map((t) => (
                <span
                  key={t}
                  className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-zinc-300"
                >
                  #{t}
                </span>
              ))}
            </div>
          </div>
        </div>
      ) : busy ? (
        <div className="py-6 text-center text-xs text-zinc-500">
          Menyusun judul, deskripsi, dan hashtag…
        </div>
      ) : null}
    </section>
  );
}

function MetadataField({
  label,
  value,
  multiline,
  onCopy,
}: {
  label: string;
  value: string;
  multiline?: boolean;
  onCopy: () => void;
}) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[11px] uppercase tracking-wide text-zinc-500">{label}</span>
        <button
          type="button"
          onClick={onCopy}
          className="text-[11px] text-zinc-400 hover:text-zinc-200"
        >
          copy
        </button>
      </div>
      {multiline ? (
        <div className="whitespace-pre-wrap rounded-md border border-white/5 bg-black/40 p-3 text-xs text-zinc-200">
          {value}
        </div>
      ) : (
        <div className="rounded-md border border-white/5 bg-black/40 p-3 text-sm text-zinc-100">
          {value}
        </div>
      )}
    </div>
  );
}

function ExampleIdeas({ onPick }: { onPick: (s: string) => void }) {
  return (
    <div className="rounded-2xl border border-white/5 bg-white/[0.02] p-5">
      <div className="mb-2 text-xs uppercase tracking-wider text-zinc-500">Kehabisan ide?</div>
      <div className="flex flex-wrap gap-2">
        {IDEAS.map((idea) => (
          <button
            key={idea}
            onClick={() => onPick(idea)}
            className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-zinc-300 hover:bg-white/10"
          >
            {idea}
          </button>
        ))}
      </div>
    </div>
  );
}
