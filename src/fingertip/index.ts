export { FINGERTIP_CONFLICT_PLUGIN_ID, FingertipController, type FingertipHost } from "./controller";
export { FingertipPopover, calculateBestPosition, type FingertipPopoverOptions } from "./popover";
export {
  getYoudaoAudioUrl,
  isPlaying,
  speakSmart,
  speakWithBrowser,
  speakWithYoudao,
  stopAll,
  stopAudio,
  stopSpeech,
} from "./tts";
export {
  FINGERTIP_DEFAULTS,
  extractLegacyFingertipPatch,
  fingertipData,
  type FingertipAccent,
  type FingertipConfig,
  type FingertipPhoneticMode,
  type FingertipTriggerMode,
  type FingertipTtsService,
} from "./types";
export {
  translateYoudao,
  type YoudaoMeaning,
  type YoudaoPhonetics,
  type YoudaoTranslationResult,
} from "./youdao";
