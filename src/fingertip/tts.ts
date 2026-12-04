import { requestUrl } from "obsidian";
import { defaultClock } from "../ui-translator/clock";
import { classifyLookupText, hasCjk } from "./classifier";
import { BING_EDGE_UA, getBingSession } from "./sentence-engines";
import {
  FINGERTIP_DEFAULTS,
  type FingertipAccent,
  type FingertipBingVoiceEnGb,
  type FingertipBingVoiceEnUs,
  type FingertipBingVoiceZh,
  type FingertipTtsRate,
  type FingertipTtsService,
} from "./types";

const BING_TTS_MAX_CHARS = 140;

export interface BingTtsOptions {
  ttsService?: FingertipTtsService;
  bingVoiceEnUs?: FingertipBingVoiceEnUs;
  bingVoiceEnGb?: FingertipBingVoiceEnGb;
  bingVoiceZh?: FingertipBingVoiceZh;
  ttsRate?: FingertipTtsRate;
}

let currentAudio: HTMLAudioElement | null = null;
let currentObjectUrl: string | null = null;
let lastSpeechWin: Window | undefined;
let playbackSeq = 0;

function resolveWin(targetWin?: Window): Window | undefined {
  if (targetWin) return targetWin;
  return typeof window !== "undefined" ? window : undefined;
}

function revokeCurrentUrl(targetWin?: Window): void {
  if (!currentObjectUrl) return;
  const urlToRevoke = currentObjectUrl;
  currentObjectUrl = null;
  const urlApi =
    (resolveWin(targetWin) as (Window & { URL?: typeof URL }) | undefined)?.URL ??
    (typeof URL !== "undefined" ? URL : undefined);
  try {
    urlApi?.revokeObjectURL?.(urlToRevoke);
  } catch {
    // Ignore revoke errors in test or closed-window contexts.
  }
}

/**
 * Escapes XML special characters before embedding text inside SSML.
 */
export function escapeSsml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Converts percentage rate strings ("-20%" .. "+20%") into Web Speech API multipliers (0.8 .. 1.2).
 */
export function rateToMultiplier(rate?: FingertipTtsRate): number {
  switch (rate) {
    case "-20%":
      return 0.8;
    case "-10%":
      return 0.9;
    case "+10%":
      return 1.1;
    case "+20%":
      return 1.2;
    default:
      return 1.0;
  }
}

/**
 * Splits long text on line breaks and natural punctuation boundaries into chunks safe for Bing /tfettts.
 */
export function splitTextForBingTts(text: string, maxChars = BING_TTS_MAX_CHARS): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxChars) return [trimmed];

  const chunks: string[] = [];
  const pushHard = (segment: string) => {
    let rest = segment.trim();
    while (rest.length > maxChars) {
      let cut = rest.lastIndexOf(" ", maxChars);
      if (cut < Math.floor(maxChars * 0.5)) {
        cut = maxChars;
      }
      const part = rest.slice(0, cut).trim();
      if (part) chunks.push(part);
      rest = rest.slice(cut).trim();
    }
    if (rest) chunks.push(rest);
  };

  for (const rawLine of trimmed.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.length <= maxChars) {
      chunks.push(line);
      continue;
    }
    const pieces = line.match(/[^.!?。！？;；,，:：]+[.!?。！？;；,，:：]?/g) ?? [line];
    let current = "";
    for (const rawPiece of pieces) {
      const piece = rawPiece.trim();
      if (!piece) continue;
      if (piece.length > maxChars) {
        if (current) {
          chunks.push(current);
          current = "";
        }
        pushHard(piece);
        continue;
      }
      const sep = current && /[A-Za-z0-9]$/.test(current) && /^[A-Za-z0-9]/.test(piece) ? " " : "";
      const candidate = current ? `${current}${sep}${piece}` : piece;
      if (candidate.length <= maxChars) {
        current = candidate;
      } else {
        chunks.push(current);
        current = piece;
      }
    }
    if (current) chunks.push(current);
  }

  return chunks;
}

/**
 * Resolves the Bing Neural TTS language tag and voice name for a text and accent.
 */
export function resolveBingVoice(
  text: string,
  accent: FingertipAccent = "us",
  options?: BingTtsOptions,
): { lang: string; voice: string } {
  if (hasCjk(text)) {
    return {
      lang: "zh-CN",
      voice: options?.bingVoiceZh ?? FINGERTIP_DEFAULTS.bingVoiceZh,
    };
  }
  if (accent === "uk") {
    return {
      lang: "en-GB",
      voice: options?.bingVoiceEnGb ?? FINGERTIP_DEFAULTS.bingVoiceEnGb,
    };
  }
  return {
    lang: "en-US",
    voice: options?.bingVoiceEnUs ?? FINGERTIP_DEFAULTS.bingVoiceEnUs,
  };
}

/**
 * Fetches MP3 audio bytes from Bing Translator's neural TTS endpoint with 401 session refresh and transient retry.
 */
export async function fetchBingTtsAudio(
  chunk: string,
  params: { lang: string; voice: string; rate: FingertipTtsRate },
): Promise<ArrayBuffer> {
  const once = async (forceRefresh: boolean, retryOn5xx: boolean): Promise<ArrayBuffer> => {
    const session = await getBingSession(forceRefresh);
    const ssml = `<speak version='1.0' xml:lang='${params.lang}'><voice xml:lang='${params.lang}' name='${params.voice}'><prosody rate='${params.rate}'>${escapeSsml(chunk)}</prosody></voice></speak>`;
    const body = new URLSearchParams({
      ssml,
      token: session.token,
      key: session.key,
    }).toString();

    const url = `https://${session.host}/tfettts?isVertical=1&IG=${encodeURIComponent(session.ig)}&IID=${encodeURIComponent(session.iid)}`;
    const res = await requestUrl({
      url,
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": BING_EDGE_UA,
        Referer: `https://${session.host}/translator`,
      },
      body,
      throw: false,
    });

    if (res.status === 401 && !forceRefresh) {
      return once(true, retryOn5xx);
    }
    if ((res.status === 500 || res.status === 502 || res.status === 503) && retryOn5xx) {
      await new Promise<void>((resolve) => {
        defaultClock.set(resolve, 350);
      });
      return once(forceRefresh, false);
    }
    if (res.status !== 200 || !res.arrayBuffer || res.arrayBuffer.byteLength === 0) {
      throw new Error(`Bing TTS failed: HTTP ${res.status}`);
    }
    return res.arrayBuffer;
  };

  return once(false, true);
}

/**
 * Builds the Youdao pronunciation audio URL for a given word and accent.
 */
export function getYoudaoAudioUrl(word: string, accent: FingertipAccent = "us"): string {
  const typeCode = accent === "us" ? 0 : 1;
  return `https://dict.youdao.com/dictvoice?type=${typeCode}&audio=${encodeURIComponent(word)}`;
}

/**
 * Speaks text using the browser Web Speech API when available.
 */
export function speakWithBrowser(
  text: string,
  accent: FingertipAccent = "us",
  targetWin?: Window,
  rate?: FingertipTtsRate,
): void {
  stopSpeech(targetWin);
  stopAudio();

  const win = resolveWin(targetWin);
  const synthesis = win?.speechSynthesis;
  const Utterance =
    (win as (Window & { SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance }) | undefined)
      ?.SpeechSynthesisUtterance ??
    (typeof SpeechSynthesisUtterance !== "undefined" ? SpeechSynthesisUtterance : undefined);
  if (!synthesis || !Utterance) {
    return;
  }

  lastSpeechWin = win;
  const utterance = new Utterance(text);
  utterance.lang = hasCjk(text) ? "zh-CN" : accent === "uk" ? "en-GB" : "en-US";
  utterance.rate = rate ? rateToMultiplier(rate) : 0.9;
  utterance.pitch = 1;
  synthesis.speak(utterance);
}

/**
 * Plays an Audio element with a given src and resolves when playback ends or rejects on error.
 */
function playAudioSource(
  AudioCtor: typeof Audio,
  src: string,
  seq: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (seq !== playbackSeq) {
      resolve();
      return;
    }
    const audio = new AudioCtor();
    audio.src = src;
    currentAudio = audio;

    let settled = false;
    const finish = (err?: unknown) => {
      if (settled) return;
      settled = true;
      audio.onended = null;
      audio.onerror = null;
      if (currentAudio === audio) {
        currentAudio = null;
      }
      if (err) reject(err);
      else resolve();
    };

    audio.onended = () => finish();
    audio.onerror = () => finish(new Error("Audio playback error"));

    try {
      Promise.resolve(audio.play()).catch(finish);
    } catch (err) {
      finish(err);
    }
  });
}

/**
 * Synthesizes and plays text sequentially using Bing Neural TTS, falling back to browser TTS if unavailable.
 */
export async function speakWithBingNeural(
  text: string,
  accent: FingertipAccent = "us",
  targetWin?: Window,
  options?: BingTtsOptions,
): Promise<boolean> {
  stopAudio();
  stopSpeech(targetWin);
  const seq = ++playbackSeq;

  const win = resolveWin(targetWin);
  const AudioCtor =
    (win as (Window & { Audio?: typeof Audio }) | undefined)?.Audio ??
    (typeof Audio !== "undefined" ? Audio : undefined);
  const BlobCtor =
    (win as (Window & { Blob?: typeof Blob }) | undefined)?.Blob ??
    (typeof Blob !== "undefined" ? Blob : undefined);
  const urlApi =
    (win as (Window & { URL?: typeof URL }) | undefined)?.URL ??
    (typeof URL !== "undefined" ? URL : undefined);

  if (!AudioCtor || !BlobCtor || typeof urlApi?.createObjectURL !== "function") {
    speakWithBrowser(text, accent, targetWin, options?.ttsRate);
    return false;
  }

  const chunks = splitTextForBingTts(text);
  if (chunks.length === 0) return false;

  const { lang, voice } = resolveBingVoice(text, accent, options);
  const rate = options?.ttsRate ?? FINGERTIP_DEFAULTS.ttsRate;

  for (let i = 0; i < chunks.length; i++) {
    if (seq !== playbackSeq) return false;
    try {
      const buffer = await fetchBingTtsAudio(chunks[i], { lang, voice, rate });
      if (seq !== playbackSeq) return false;

      const blob = new BlobCtor([buffer], { type: "audio/mpeg" });
      const objectUrl = urlApi.createObjectURL(blob);
      currentObjectUrl = objectUrl;

      try {
        await playAudioSource(AudioCtor, objectUrl, seq);
      } finally {
        if (currentObjectUrl === objectUrl) {
          revokeCurrentUrl(targetWin);
        } else {
          try {
            urlApi.revokeObjectURL?.(objectUrl);
          } catch {
            // Ignore cleanup errors.
          }
        }
      }
    } catch {
      if (seq !== playbackSeq) return false;
      if (i === 0) {
        speakWithBrowser(text, accent, targetWin, options?.ttsRate);
      }
      return false;
    }
  }

  return seq === playbackSeq;
}

/**
 * Plays word pronunciation via Youdao audio and sentence/CJK via Bing Neural TTS, with browser TTS fallback.
 */
export function speakSmart(
  word: string,
  accent: FingertipAccent = "us",
  targetWin?: Window,
  options?: BingTtsOptions,
): void {
  const service = options?.ttsService ?? "youdao";
  if (service === "browser") {
    speakWithBrowser(word, accent, targetWin, options?.ttsRate);
    return;
  }
  if (service === "bing") {
    void speakWithBingNeural(word, accent, targetWin, options);
    return;
  }

  const trimmed = word.trim();
  const useYoudaoWord = !hasCjk(trimmed) && classifyLookupText(trimmed) === "word" && trimmed.length <= 36;
  if (!useYoudaoWord) {
    void speakWithBingNeural(trimmed, accent, targetWin, options);
    return;
  }

  stopAudio();
  stopSpeech(targetWin);
  const seq = ++playbackSeq;

  const AudioCtor =
    (resolveWin(targetWin) as (Window & { Audio?: typeof Audio }) | undefined)?.Audio ??
    (typeof Audio !== "undefined" ? Audio : undefined);
  if (!AudioCtor) {
    speakWithBrowser(word, accent, targetWin, options?.ttsRate);
    return;
  }

  const audio = new AudioCtor();
  audio.src = getYoudaoAudioUrl(trimmed, accent);
  currentAudio = audio;

  const fallback = () => {
    if (seq !== playbackSeq || currentAudio !== audio) return;
    currentAudio = null;
    void speakWithBingNeural(trimmed, accent, targetWin, options);
  };

  audio.onended = () => {
    if (currentAudio === audio) {
      currentAudio = null;
    }
  };
  audio.onerror = fallback;

  try {
    Promise.resolve(audio.play()).catch(fallback);
  } catch {
    fallback();
  }
}

/**
 * Plays Youdao audio directly via speakSmart.
 */
export function speakWithYoudao(
  word: string,
  accent: FingertipAccent = "us",
  targetWin?: Window,
  options?: BingTtsOptions,
): void {
  speakSmart(word, accent, targetWin, options);
}

/**
 * Cancels Web Speech API playback on the target or last active window.
 */
export function stopSpeech(targetWin?: Window): void {
  const targets = new Set<Window>();
  const resolved = resolveWin(targetWin);
  if (resolved) targets.add(resolved);
  if (lastSpeechWin) targets.add(lastSpeechWin);
  for (const win of targets) {
    try {
      win.speechSynthesis?.cancel();
    } catch {
      // Ignore closed/cross-window errors.
    }
  }
  if (!targetWin || targetWin === lastSpeechWin) {
    lastSpeechWin = undefined;
  }
}

/**
 * Stops the active HTMLAudioElement and cancels any pending sequential neural TTS queue.
 */
export function stopAudio(): void {
  playbackSeq++;
  if (currentAudio) {
    const audio = currentAudio;
    currentAudio = null;
    audio.onended = null;
    audio.onerror = null;
    try {
      audio.pause();
      audio.currentTime = 0;
    } catch {
      // Ignore media element state errors in detached environments.
    }
  }
  revokeCurrentUrl();
}

/**
 * Stops all active audio and speech synthesis playback.
 */
export function stopAll(targetWin?: Window): void {
  stopAudio();
  stopSpeech(targetWin);
}

/**
 * Reports whether an audio element is currently playing.
 */
export function isPlaying(): boolean {
  return currentAudio !== null && !currentAudio.paused;
}
