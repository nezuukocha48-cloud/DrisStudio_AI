import type { Capability, ProviderId } from "./providers";

// Three-way resolution so Docker builds can opt into same-origin calls:
//   - unset               → dev fallback, talk to local FastAPI
//   - explicit empty ""   → same-origin (Caddy / nginx proxies /api → backend)
//   - any URL             → absolute backend URL (dev vs prod, separate host)
const _apiBaseRaw = process.env.NEXT_PUBLIC_API_BASE;
export const API_BASE =
  _apiBaseRaw === undefined
    ? "http://localhost:8000"
    : _apiBaseRaw.replace(/\/$/, "");

export type CapabilityInfo = {
  supported: boolean;
  models: string[];
  voices: string[];
  note: string | null;
};

export type CheckApiResponse = {
  ok: boolean;
  provider: ProviderId;
  capabilities: Partial<Record<Capability, CapabilityInfo>>;
  error: string | null;
};

export type Scene = {
  scene_number: number;
  narration: string;
  image_prompt: string;
  duration_seconds: number;
};

export type Script = {
  title: string;
  language: string;
  scenes: Scene[];
};

export type ProviderConfig = {
  provider: ProviderId;
  api_key: string;
  base_url?: string;
  model?: string;
  capabilities?: Capability[];
  extra?: Record<string, string>;
};

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) {
    const text = await r.text();
    throw new Error(`${r.status}: ${text}`);
  }
  return (await r.json()) as T;
}

export function checkApi(body: {
  provider: ProviderId;
  api_key: string;
  base_url?: string;
  capabilities_hint?: Capability[];
  extra?: Record<string, string>;
  /** Custom provider only: actively probe each endpoint (text / image / TTS)
   *  with a tiny real request so the UI can auto-tick the capability boxes. */
  auto_detect?: boolean;
}): Promise<CheckApiResponse> {
  return postJson<CheckApiResponse>("/api/check-api", body);
}

export function generateScript(body: {
  provider: ProviderConfig;
  topic: string;
  language?: string;
  style?: string;
  num_scenes?: number;
  extra_instructions?: string;
}): Promise<Script> {
  return postJson<Script>("/api/generate/script", body);
}

export function generateSceneNarration(body: {
  provider: ProviderConfig;
  topic: string;
  language?: string;
  style?: string;
  scene_index: number;
  total_scenes: number;
  image_prompt?: string;
  duration_seconds?: number;
  current_narration?: string;
  extra_instructions?: string;
}): Promise<{ narration: string }> {
  return postJson<{ narration: string }>("/api/generate/scene-narration", body);
}

export type AspectRatio = "9:16" | "16:9" | "1:1" | "4:3" | "3:4";

export function generateImage(body: {
  provider: ProviderConfig;
  prompt: string;
  aspect_ratio?: AspectRatio;
}): Promise<{ mime_type: string; data_base64: string }> {
  return postJson("/api/generate/image", body);
}

export type Metadata = {
  title: string;
  description: string;
  hashtags: string[];
};

export function generateMetadata(body: {
  provider: ProviderConfig;
  topic: string;
  script_summary?: string;
  language?: string;
}): Promise<Metadata> {
  return postJson<Metadata>("/api/generate/metadata", body);
}

export function generateTts(body: {
  provider: ProviderConfig;
  text: string;
  voice?: string;
  language?: string;
}): Promise<{ mime_type: string; data_base64: string }> {
  return postJson("/api/generate/tts", body);
}

export type ComposeSceneInput = {
  /** Empty string when the scene uses a stock video instead of an AI image. */
  image_base64: string;
  image_mime: string;
  audio_base64: string;
  audio_mime: string;
  duration_seconds?: number;
  /** Used by the `auto` subtitle mode to generate per-scene captions. */
  narration?: string;
  /** Direct URL to a stock video clip. When present, compose downloads and
   *  loops it to duration instead of rendering the still image. */
  stock_video_url?: string;
};

export type SubtitleMode = "off" | "auto" | "manual" | "custom";

export type SubtitleStyle = {
  font?: string;
  font_size?: number;
  primary_color?: string;
  outline_color?: string;
  back_color?: string;
  outline?: number;
  shadow?: number;
  alignment?: number;
  margin_v?: number;
  bold?: boolean;
  italic?: boolean;
};

export type SubtitleConfig = {
  mode: SubtitleMode;
  manual_texts?: string[];
  srt_content?: string;
  style?: SubtitleStyle;
};

export type BgmConfig = {
  audio_base64: string;
  audio_mime: string;
  volume?: number;
  ducking?: boolean;
  duck_reduction_db?: number;
  fade_in_seconds?: number;
  fade_out_seconds?: number;
};

// ----- BGM library (royalty-free, CC0 tracks bundled with the backend) -----

export type BgmLibraryTrack = {
  id: string;
  mood: string;
  title: string;
  author: string;
  license: string;
  file: string;
};

export type BgmLibraryMood = {
  id: string;
  label: string;
  description: string;
};

export type BgmLibraryManifest = {
  version: number;
  moods: BgmLibraryMood[];
  category_mood_map: Record<string, string[]>;
  tracks: BgmLibraryTrack[];
};

export async function fetchBgmLibrary(): Promise<BgmLibraryManifest> {
  const r = await fetch(`${API_BASE}/api/bgm-library/manifest`);
  if (!r.ok) throw new Error(`${r.status}: ${await r.text()}`);
  return (await r.json()) as BgmLibraryManifest;
}

export function bgmTrackUrl(trackId: string): string {
  return `${API_BASE}/api/bgm-library/tracks/${encodeURIComponent(trackId)}`;
}

// ----- Stock video search (Pexels / Pixabay / Archive.org / Wikimedia / NASA) -----

export type StockSource =
  | "pexels"
  | "pixabay"
  | "archive_org"
  | "wikimedia"
  | "nasa";

export type StockOrientation = "portrait" | "landscape" | "square" | "any";

export type StockVideoClip = {
  source: StockSource;
  id: string;
  title: string;
  author: string;
  download_url: string;
  thumb_url: string;
  preview_url: string;
  width: number;
  height: number;
  duration_seconds: number;
  source_page_url: string;
};

export type StockSourceStatus = {
  source: StockSource;
  available: boolean;
  ok: boolean;
  count: number;
  note: string | null;
};

export type StockVideoSourceKeys = {
  pexels?: string;
  pixabay?: string;
};

export type StockVideoSelection = "auto" | StockSource;

export function searchStockVideos(body: {
  query: {
    query: string;
    orientation?: StockOrientation;
    per_page?: number;
    min_duration?: number;
  };
  selection?: StockVideoSelection;
  keys?: StockVideoSourceKeys;
}): Promise<{ clips: StockVideoClip[]; sources: StockSourceStatus[] }> {
  return postJson("/api/stock-video/search", body);
}

export function stockVideoAvailability(
  keys: StockVideoSourceKeys,
): Promise<{ sources: StockSourceStatus[] }> {
  return postJson("/api/stock-video/availability", keys);
}

// ----- Viral Mode (news / trending search) -----

export type ViralSource =
  | "google_news_id"
  | "google_news_en"
  | "detik"
  | "kompas"
  | "cnn_id"
  | "tempo"
  | "liputan6"
  | "tribun"
  | "antara"
  | "reddit";

export type ViralSourceMeta = {
  id: ViralSource;
  label: string;
  /** `id` for Indonesian media, `global` for Google News EN + Reddit. The UI
   *  groups chips with a "Indonesia" / "Global" section header. */
  region: "id" | "global";
  kind: "rss" | "json";
};

export type ViralArticle = {
  source: ViralSource;
  id: string;
  title: string;
  url: string;
  summary: string;
  published_at: string;
  author: string;
  thumb_url: string;
  source_label: string;
  extra: Record<string, string | number>;
};

export type ViralSourceStatus = {
  source: ViralSource;
  available: boolean;
  ok: boolean;
  count: number;
  note: string | null;
};

export type ViralArticleBody = {
  source_url: string;
  title: string;
  body: string;
  byline: string;
  published_at: string;
};

export async function fetchViralSources(): Promise<{ sources: ViralSourceMeta[] }> {
  const r = await fetch(`${API_BASE}/api/viral/sources`);
  if (!r.ok) throw new Error(`${r.status}: ${await r.text()}`);
  return (await r.json()) as { sources: ViralSourceMeta[] };
}

export function searchViral(body: {
  query?: string;
  topic?: string;
  per_page?: number;
  sources?: ViralSource[];
}): Promise<{ articles: ViralArticle[]; sources: ViralSourceStatus[] }> {
  return postJson("/api/viral/search", body);
}

export function fetchViralArticle(url: string): Promise<ViralArticleBody> {
  return postJson("/api/viral/article", { url });
}

export function generateViralScript(body: {
  provider: ProviderConfig;
  article_title: string;
  article_body: string;
  source_url?: string;
  source_label?: string;
  language?: string;
  style?: string;
  num_scenes?: number;
  extra_instructions?: string;
}): Promise<Script> {
  return postJson<Script>("/api/generate/viral-script", body);
}

/** Fetch a library track and return its raw bytes encoded as base64 (no data: prefix). */
export async function fetchBgmTrackBase64(trackId: string): Promise<string> {
  const r = await fetch(bgmTrackUrl(trackId));
  if (!r.ok) throw new Error(`${r.status}: ${await r.text()}`);
  const buf = await r.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function composeMp4(body: {
  scenes: ComposeSceneInput[];
  aspect_ratio?: AspectRatio;
  fps?: number;
  bgm?: BgmConfig;
  subtitles?: SubtitleConfig;
}): Promise<Blob> {
  const r = await fetch(`${API_BASE}/api/compose/mp4`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${r.status}: ${await r.text()}`);
  return r.blob();
}

export async function composeZip(body: {
  scenes: ComposeSceneInput[];
  bgm?: BgmConfig;
}): Promise<Blob> {
  const r = await fetch(`${API_BASE}/api/compose/zip`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${r.status}: ${await r.text()}`);
  return r.blob();
}

// ---------- Pro Mode project CRUD -------------------------------------------

export type ProjectSummary = {
  id: string;
  title: string;
  topic: string | null;
  category: string | null;
  language: string | null;
  style: string | null;
  aspect_ratio: AspectRatio | null;
  num_scenes: number;
  step: number;
  created_at: string;
  updated_at: string;
  scene_preview: Array<{ has_image: boolean; has_audio: boolean }>;
};

export async function listProjects(): Promise<{ projects: ProjectSummary[] }> {
  const r = await fetch(`${API_BASE}/api/projects`);
  if (!r.ok) throw new Error(`${r.status}: ${await r.text()}`);
  return r.json();
}

export async function createProject<T extends Record<string, unknown>>(data: T): Promise<T & {
  id: string;
  created_at: string;
  updated_at: string;
}> {
  return postJson("/api/projects", { data });
}

export async function getProject<T = unknown>(id: string): Promise<T> {
  const r = await fetch(`${API_BASE}/api/projects/${encodeURIComponent(id)}`);
  if (!r.ok) throw new Error(`${r.status}: ${await r.text()}`);
  return r.json() as Promise<T>;
}

export async function updateProject<T extends Record<string, unknown>>(
  id: string,
  data: T,
): Promise<T & { id: string; created_at: string; updated_at: string }> {
  const r = await fetch(`${API_BASE}/api/projects/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data }),
  });
  if (!r.ok) throw new Error(`${r.status}: ${await r.text()}`);
  return r.json();
}

export async function deleteProject(id: string): Promise<void> {
  const r = await fetch(`${API_BASE}/api/projects/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!r.ok) throw new Error(`${r.status}: ${await r.text()}`);
}
