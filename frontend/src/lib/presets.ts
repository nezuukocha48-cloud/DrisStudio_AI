/**
 * Shared studio presets (categories, narrators, styles, aspects, durations).
 *
 * Extracted out of ``src/app/page.tsx`` so that both Quick mode (one-click)
 * and Pro mode (multi-step wizard) can share a single source of truth.
 */
import type { AspectRatio } from "@/lib/api";

export type CategoryId =
  | "agama"
  | "kesehatan"
  | "horor"
  | "dracin"
  | "misteri"
  | "animasi"
  | "islami"
  | "sport"
  | "sains";

export type CategoryPreset = {
  id: CategoryId;
  label: string;
  sub: string;
  style: string;
  extra: string;
  sample: string;
  emoji: string;
};

export const CATEGORIES: CategoryPreset[] = [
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

export const STYLES = [
  { id: "cinematic", label: "Sinematik" },
  { id: "educational", label: "Edukasi" },
  { id: "storytelling", label: "Cerita" },
  { id: "vlog", label: "Vlog santai" },
  { id: "news", label: "Berita" },
];

export const LANGS = [
  { id: "id", label: "Bahasa Indonesia" },
  { id: "en", label: "English" },
  { id: "es", label: "Español" },
  { id: "ja", label: "日本語" },
];

export const DURATIONS: { id: string; label: string; scenes: number }[] = [
  { id: "short", label: "~30 detik (5 scene)", scenes: 5 },
  { id: "1m", label: "~1 menit (8 scene)", scenes: 8 },
  { id: "3m", label: "~3 menit (12 scene)", scenes: 12 },
  { id: "5m", label: "~5 menit (16 scene)", scenes: 16 },
  { id: "10m", label: "~10 menit (20 scene)", scenes: 20 },
];

export const ASPECTS: { id: AspectRatio; label: string; sub: string }[] = [
  { id: "9:16", label: "Potret", sub: "9:16" },
  { id: "16:9", label: "Lanskap", sub: "16:9" },
  { id: "1:1", label: "Kotak", sub: "1:1" },
  { id: "4:3", label: "Klasik", sub: "4:3" },
  { id: "3:4", label: "Vertikal", sub: "3:4" },
];

export type NarratorGroup = "pria" | "wanita";
export type NarratorPreset = {
  id: string;
  group: NarratorGroup;
  label: string;
  hint: string;
  minimaxVoiceId: string;
};

export const NARRATORS: NarratorPreset[] = [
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

export function resolveMinimaxVoice(narratorId: string): string | undefined {
  const n = NARRATORS.find((x) => x.id === narratorId);
  if (!n || n.id === "auto" || !n.minimaxVoiceId) return undefined;
  return n.minimaxVoiceId;
}
