export type TranslationDirection = "en2zh" | "zh2en";
export type LookupKind = "word" | "sentence";

export const YOUDAO_SENTENCE_MAX_CHUNK = 500;

const CJK_TEST_RE = /[\u3400-\u9fff\uf900-\ufaff]/;
const CJK_GLOBAL_RE = /[\u3400-\u9fff\uf900-\ufaff]/g;
const LATIN_GLOBAL_RE = /[A-Za-z]/g;
const NON_ZH_EN_SCRIPT_RE =
  /[\u3040-\u30ff\uac00-\ud7af\u1100-\u11ff\u0400-\u04ff\u0600-\u06ff\u0370-\u03ff\u0e00-\u0e7f]/;
const ENGLISH_WORD_OR_PHRASE_RE =
  /^[A-Za-z]+(?:[-'][A-Za-z]+)*(?:\s+[A-Za-z]+(?:[-'][A-Za-z]+)*){0,2}$/;

/**
 * Checks whether the text contains CJK ideographs.
 */
export function hasCjk(text: string): boolean {
  return CJK_TEST_RE.test(text);
}

/**
 * Detects translation direction between Chinese and English using CJK/Latin weight heuristics.
 */
export function detectDirection(text: string): TranslationDirection {
  const cjk = text.match(CJK_GLOBAL_RE)?.length ?? 0;
  const latin = text.match(LATIN_GLOBAL_RE)?.length ?? 0;
  if (cjk > 0 && cjk * 5 >= latin) {
    return "zh2en";
  }
  return "en2zh";
}

/**
 * Classifies whether selected text should try Youdao word/phrase lookup or route straight to sentence translation.
 */
export function classifyLookupText(text: string): LookupKind {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 48) {
    return "sentence";
  }
  return ENGLISH_WORD_OR_PHRASE_RE.test(trimmed) ? "word" : "sentence";
}

/**
 * Checks whether text is primarily Chinese/English (so Youdao jsonapi_s sentence mode handles it reliably).
 */
export function isYoudaoSentenceEligible(text: string): boolean {
  if (NON_ZH_EN_SCRIPT_RE.test(text)) {
    return false;
  }
  return hasCjk(text) || /[A-Za-z]/.test(text);
}
