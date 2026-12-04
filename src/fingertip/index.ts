export {
  YOUDAO_SENTENCE_MAX_CHUNK,
  classifyLookupText,
  detectDirection,
  hasCjk,
  isYoudaoSentenceEligible,
  type LookupKind,
  type TranslationDirection,
} from "./classifier";
export { FINGERTIP_CONFLICT_PLUGIN_ID, FingertipController, type FingertipHost } from "./controller";
export { FingertipPopover, calculateBestPosition, type FingertipPopoverOptions } from "./popover";
export {
  translateSelection,
  type FingertipLookupResult,
  type TranslateSelectionOptions,
} from "./router";
export {
  SentenceEngineError,
  cleanTranslationOutput,
  parseBingAuth,
  resetBingSessionCache,
  translateGoogle,
  translateMicrosoft,
  translateTencent,
  translateWithActiveService,
  translateYoudaoSentence,
  type ActiveServiceContext,
  type EngineErrorCode,
  type SentenceTranslationResult,
} from "./sentence-engines";
export {
  escapeSsml,
  estimateCharIndexInChunk,
  fetchBingTtsAudio,
  getYoudaoAudioUrl,
  isPlaying,
  rateToMultiplier,
  resolveBingVoice,
  speakSmart,
  speakWithBingNeural,
  speakWithBrowser,
  speakWithYoudao,
  splitTextForBingTts,
  splitTextForBingTtsWithOffsets,
  stopAll,
  stopAudio,
  stopSpeech,
  type BingTtsOptions,
  type TtsProgressEvent,
  type TtsTextChunk,
} from "./tts";
export {
  FINGERTIP_DEFAULTS,
  FINGERTIP_MAX_SENTENCE_LENGTH,
  extractLegacyFingertipPatch,
  fingertipData,
  type FingertipAccent,
  type FingertipBingVoiceEnGb,
  type FingertipBingVoiceEnUs,
  type FingertipBingVoiceZh,
  type FingertipConfig,
  type FingertipPhoneticMode,
  type FingertipSentenceEngine,
  type FingertipTriggerMode,
  type FingertipTtsRate,
  type FingertipTtsService,
} from "./types";
export {
  translateYoudao,
  type YoudaoMeaning,
  type YoudaoPhonetics,
  type YoudaoTranslationResult,
} from "./youdao";
