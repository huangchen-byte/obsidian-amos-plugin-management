import { isRecord } from "../ui-translator/validation";

export type FingertipTriggerMode = "ctrl" | "auto";
export type FingertipTtsService = "youdao" | "bing" | "browser";
export type FingertipAccent = "us" | "uk";
export type FingertipPhoneticMode = "single" | "both";
export type FingertipSentenceEngine = "auto" | "youdao" | "microsoft" | "tencent" | "google" | "service";
export type FingertipBingVoiceEnUs = "en-US-AriaNeural" | "en-US-JennyNeural" | "en-US-GuyNeural";
export type FingertipBingVoiceEnGb = "en-GB-SoniaNeural" | "en-GB-RyanNeural";
export type FingertipBingVoiceZh =
  | "zh-CN-XiaoxiaoNeural"
  | "zh-CN-YunxiNeural"
  | "zh-CN-XiaoyiNeural"
  | "zh-CN-YunyangNeural"
  | "zh-CN-XiaochenNeural";
export type FingertipTtsRate = "-20%" | "-10%" | "+0%" | "+10%" | "+20%";

export const FINGERTIP_MAX_SENTENCE_LENGTH = 2000;

const SENTENCE_ENGINES = new Set<FingertipSentenceEngine>([
  "auto",
  "youdao",
  "microsoft",
  "tencent",
  "google",
  "service",
]);
const TTS_SERVICES = new Set<FingertipTtsService>(["youdao", "bing", "browser"]);
const EN_US_VOICES = new Set<FingertipBingVoiceEnUs>([
  "en-US-AriaNeural",
  "en-US-JennyNeural",
  "en-US-GuyNeural",
]);
const EN_GB_VOICES = new Set<FingertipBingVoiceEnGb>(["en-GB-SoniaNeural", "en-GB-RyanNeural"]);
const ZH_VOICES = new Set<FingertipBingVoiceZh>([
  "zh-CN-XiaoxiaoNeural",
  "zh-CN-YunxiNeural",
  "zh-CN-XiaoyiNeural",
  "zh-CN-YunyangNeural",
  "zh-CN-XiaochenNeural",
]);
const TTS_RATES = new Set<FingertipTtsRate>(["-20%", "-10%", "+0%", "+10%", "+20%"]);

export interface FingertipConfig {
  enabled: boolean;
  triggerMode: FingertipTriggerMode;
  sentenceEngine: FingertipSentenceEngine;
  ttsService: FingertipTtsService;
  bingVoiceEnUs: FingertipBingVoiceEnUs;
  bingVoiceEnGb: FingertipBingVoiceEnGb;
  bingVoiceZh: FingertipBingVoiceZh;
  ttsRate: FingertipTtsRate;
  autoPlayTTS: boolean;
  accent: FingertipAccent;
  showPhonetic: boolean;
  phoneticMode: FingertipPhoneticMode;
  showCategory: boolean;
  migratedLegacy?: boolean;
}

export const FINGERTIP_DEFAULTS: FingertipConfig = {
  enabled: true,
  triggerMode: "ctrl",
  sentenceEngine: "auto",
  ttsService: "youdao",
  bingVoiceEnUs: "en-US-AriaNeural",
  bingVoiceEnGb: "en-GB-SoniaNeural",
  bingVoiceZh: "zh-CN-XiaoxiaoNeural",
  ttsRate: "+0%",
  autoPlayTTS: false,
  accent: "us",
  showPhonetic: true,
  phoneticMode: "both",
  showCategory: true,
};

/**
 * Sanitizes raw persisted config into a valid FingertipConfig using strict allowlists.
 */
export function fingertipData(raw: unknown): FingertipConfig {
  if (!isRecord(raw)) return { ...FINGERTIP_DEFAULTS };
  const result: FingertipConfig = {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : FINGERTIP_DEFAULTS.enabled,
    triggerMode: raw.triggerMode === "ctrl" || raw.triggerMode === "auto" ? raw.triggerMode : FINGERTIP_DEFAULTS.triggerMode,
    sentenceEngine:
      typeof raw.sentenceEngine === "string" && SENTENCE_ENGINES.has(raw.sentenceEngine as FingertipSentenceEngine)
        ? (raw.sentenceEngine as FingertipSentenceEngine)
        : FINGERTIP_DEFAULTS.sentenceEngine,
    ttsService:
      typeof raw.ttsService === "string" && TTS_SERVICES.has(raw.ttsService as FingertipTtsService)
        ? (raw.ttsService as FingertipTtsService)
        : FINGERTIP_DEFAULTS.ttsService,
    bingVoiceEnUs:
      typeof raw.bingVoiceEnUs === "string" && EN_US_VOICES.has(raw.bingVoiceEnUs as FingertipBingVoiceEnUs)
        ? (raw.bingVoiceEnUs as FingertipBingVoiceEnUs)
        : FINGERTIP_DEFAULTS.bingVoiceEnUs,
    bingVoiceEnGb:
      typeof raw.bingVoiceEnGb === "string" && EN_GB_VOICES.has(raw.bingVoiceEnGb as FingertipBingVoiceEnGb)
        ? (raw.bingVoiceEnGb as FingertipBingVoiceEnGb)
        : FINGERTIP_DEFAULTS.bingVoiceEnGb,
    bingVoiceZh:
      typeof raw.bingVoiceZh === "string" && ZH_VOICES.has(raw.bingVoiceZh as FingertipBingVoiceZh)
        ? (raw.bingVoiceZh as FingertipBingVoiceZh)
        : FINGERTIP_DEFAULTS.bingVoiceZh,
    ttsRate:
      typeof raw.ttsRate === "string" && TTS_RATES.has(raw.ttsRate as FingertipTtsRate)
        ? (raw.ttsRate as FingertipTtsRate)
        : FINGERTIP_DEFAULTS.ttsRate,
    autoPlayTTS: typeof raw.autoPlayTTS === "boolean" ? raw.autoPlayTTS : FINGERTIP_DEFAULTS.autoPlayTTS,
    accent: raw.accent === "us" || raw.accent === "uk" ? raw.accent : FINGERTIP_DEFAULTS.accent,
    showPhonetic: typeof raw.showPhonetic === "boolean" ? raw.showPhonetic : FINGERTIP_DEFAULTS.showPhonetic,
    phoneticMode:
      raw.phoneticMode === "single" || raw.phoneticMode === "both" ? raw.phoneticMode : FINGERTIP_DEFAULTS.phoneticMode,
    showCategory: typeof raw.showCategory === "boolean" ? raw.showCategory : FINGERTIP_DEFAULTS.showCategory,
  };
  if (raw.migratedLegacy === true) {
    result.migratedLegacy = true;
  }
  return result;
}

/**
 * Extracts supported preference fields from a legacy fingertip-translation data.json object.
 */
export function extractLegacyFingertipPatch(raw: unknown): Partial<FingertipConfig> | null {
  if (!isRecord(raw)) return null;
  const patch: Partial<FingertipConfig> = {};
  if (raw.triggerMode === "ctrl" || raw.triggerMode === "auto") patch.triggerMode = raw.triggerMode;
  if (raw.ttsService === "youdao" || raw.ttsService === "browser") patch.ttsService = raw.ttsService;
  if (typeof raw.autoPlayTTS === "boolean") patch.autoPlayTTS = raw.autoPlayTTS;
  if (raw.accent === "us" || raw.accent === "uk") patch.accent = raw.accent;
  if (typeof raw.showPhonetic === "boolean") patch.showPhonetic = raw.showPhonetic;
  if (raw.phoneticMode === "single" || raw.phoneticMode === "both") patch.phoneticMode = raw.phoneticMode;
  if (typeof raw.showCategory === "boolean") patch.showCategory = raw.showCategory;
  return patch;
}
