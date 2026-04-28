export type Capability = "text" | "image" | "tts";

export type ProviderId =
  | "openai"
  | "anthropic"
  | "gemini"
  | "groq"
  | "deepseek"
  | "openrouter"
  | "elevenlabs"
  | "replicate"
  | "minimax"
  | "xai"
  | "mistral"
  | "together"
  | "fal"
  | "custom";

export type ProviderMeta = {
  id: ProviderId;
  label: string;
  description: string;
  defaultCapabilities: Capability[];
  requiresBaseUrl?: boolean;
  requiresGroupId?: boolean;
  docsUrl?: string;
};

export const PROVIDERS: ProviderMeta[] = [
  {
    id: "openai",
    label: "OpenAI",
    description: "GPT (script), gpt-image-1 / DALL-E (image), gpt-4o-mini-tts (voice).",
    defaultCapabilities: ["text", "image", "tts"],
    docsUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    description: "Claude — script generation only.",
    defaultCapabilities: ["text"],
    docsUrl: "https://console.anthropic.com/settings/keys",
  },
  {
    id: "gemini",
    label: "Google Gemini",
    description: "Gemini — script, image (gemini-2.5-flash-image), and TTS.",
    defaultCapabilities: ["text", "image", "tts"],
    docsUrl: "https://aistudio.google.com/app/apikey",
  },
  {
    id: "groq",
    label: "Groq",
    description: "Very fast open-source LLM inference (script only).",
    defaultCapabilities: ["text"],
    docsUrl: "https://console.groq.com/keys",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    description: "DeepSeek chat models (script only).",
    defaultCapabilities: ["text"],
    docsUrl: "https://platform.deepseek.com/api_keys",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    description: "Hundreds of models through one API key (script only).",
    defaultCapabilities: ["text"],
    docsUrl: "https://openrouter.ai/keys",
  },
  {
    id: "elevenlabs",
    label: "ElevenLabs",
    description: "Natural-sounding TTS with multi-language voices.",
    defaultCapabilities: ["tts"],
    docsUrl: "https://elevenlabs.io/app/settings/api-keys",
  },
  {
    id: "replicate",
    label: "Replicate",
    description: "Flux, SDXL, and other image models (image only).",
    defaultCapabilities: ["image"],
    docsUrl: "https://replicate.com/account/api-tokens",
  },
  {
    id: "minimax",
    label: "MiniMax",
    description:
      "MiniMax native API — script (MiniMax-M2.7), image (image-01), TTS (speech-2.8-hd). Default: api.minimax.io; isi Group ID hanya jika pakai host lama api.minimaxi.chat.",
    defaultCapabilities: ["text", "image", "tts"],
    requiresGroupId: true,
    docsUrl: "https://platform.minimax.io/user-center/basic-information/interface-key",
  },
  {
    id: "xai",
    label: "xAI (Grok)",
    description: "Grok models from xAI — script generation only (OpenAI-compatible).",
    defaultCapabilities: ["text"],
    docsUrl: "https://console.x.ai/",
  },
  {
    id: "mistral",
    label: "Mistral",
    description:
      "Mistral Small/Medium/Large + Codestral (script only, OpenAI-compatible).",
    defaultCapabilities: ["text"],
    docsUrl: "https://console.mistral.ai/api-keys",
  },
  {
    id: "together",
    label: "Together AI",
    description:
      "Llama, Qwen, DeepSeek, Mixtral (script) + FLUX / SDXL (image). OpenAI-compatible.",
    defaultCapabilities: ["text", "image"],
    docsUrl: "https://api.together.xyz/settings/api-keys",
  },
  {
    id: "fal",
    label: "fal.ai",
    description:
      "Flux (schnell / dev / pro), SDXL, Ideogram, Recraft — image generation only.",
    defaultCapabilities: ["image"],
    docsUrl: "https://fal.ai/dashboard/keys",
  },
  {
    id: "custom",
    label: "Custom (OpenAI-compatible)",
    description:
      "Any OpenAI-compatible endpoint (self-hosted, vLLM, LM Studio, etc.). Specify base URL + capabilities.",
    defaultCapabilities: ["text"],
    requiresBaseUrl: true,
  },
];

export const CAPABILITY_LABEL: Record<Capability, string> = {
  text: "Script",
  image: "Image",
  tts: "Voice-over",
};

/**
 * Whether a given provider (with its saved credentials) can service a
 * capability. Prefers the probe-detected result from ``Check API`` and falls
 * back to the provider's declared default capabilities if the user has not
 * run the probe yet.
 */
export function providerSupportsCapability(
  provider: ProviderMeta,
  creds: {
    apiKey?: string;
    capabilities?: Capability[];
    detectedCapabilities?: Partial<Record<Capability, { supported: boolean }>>;
  } | undefined,
  cap: Capability,
): boolean {
  const hasCred = !!creds?.apiKey;
  if (!hasCred) return false;
  const detected = creds?.detectedCapabilities?.[cap];
  if (detected) return detected.supported;
  const declared = creds?.capabilities ?? provider.defaultCapabilities;
  return declared.includes(cap);
}
