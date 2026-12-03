import { isRecord } from "../ui-translator/validation";

export type FingertipTriggerMode = "ctrl" | "auto";
export type FingertipTtsService = "youdao" | "browser";
export type FingertipAccent = "us" | "uk";
export type FingertipPhoneticMode = "single" | "both";

export interface FingertipConfig {
  enabled: boolean;
  triggerMode: FingertipTriggerMode;
  ttsService: FingertipTtsService;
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
  ttsService: "youdao",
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
    ttsService: raw.ttsService === "youdao" || raw.ttsService === "browser" ? raw.ttsService : FINGERTIP_DEFAULTS.ttsService,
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
