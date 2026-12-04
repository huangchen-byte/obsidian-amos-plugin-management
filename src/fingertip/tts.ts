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

export interface TtsTextChunk {
  text: string;
  start: number;
  end: number;
}

export interface TtsProgressEvent {
  phase: "start" | "progress" | "end";
  charIndex: number;
}

export interface BingTtsOptions {
  ttsService?: FingertipTtsService;
  bingVoiceEnUs?: FingertipBingVoiceEnUs;
  bingVoiceEnGb?: FingertipBingVoiceEnGb;
  bingVoiceZh?: FingertipBingVoiceZh;
  ttsRate?: FingertipTtsRate;
  onLoadingChange?: (loading: boolean) => void;
  onProgress?: (event: TtsProgressEvent) => void;
}

let currentAudio: HTMLAudioElement | null = null;
let currentObjectUrl: string | null = null;
let lastSpeechWin: Window | undefined;
let playbackSeq = 0;
let activeLoadingDone: (() => void) | null = null;
let activeProgressDone: (() => void) | null = null;
let activeTickerStop: (() => void) | null = null;

function clearLoadingState(): void {
  const done = activeLoadingDone;
  activeLoadingDone = null;
  done?.();
}

function clearProgressState(): void {
  const stopTicker = activeTickerStop;
  activeTickerStop = null;
  stopTicker?.();
  const done = activeProgressDone;
  activeProgressDone = null;
  done?.();
}

interface ProgressController {
  emitStart: () => void;
  emitProgress: (charIndex: number) => void;
  finish: () => void;
}

function beginProgressState(onProgress?: (event: TtsProgressEvent) => void): ProgressController {
  clearProgressState();
  if (!onProgress) {
    return {
      emitStart: () => {},
      emitProgress: () => {},
      finish: () => {},
    };
  }
  let active = true;
  let started = false;
  const finish = () => {
    if (!active) return;
    active = false;
    if (activeProgressDone === finish) {
      activeProgressDone = null;
    }
    const stopTicker = activeTickerStop;
    activeTickerStop = null;
    stopTicker?.();
    onProgress({ phase: "end", charIndex: 0 });
  };
  activeProgressDone = finish;
  return {
    emitStart: () => {
      if (!active || started) return;
      started = true;
      onProgress({ phase: "start", charIndex: 0 });
    },
    emitProgress: (charIndex: number) => {
      if (!active) return;
      if (!started) {
        started = true;
        onProgress({ phase: "start", charIndex: 0 });
      }
      onProgress({ phase: "progress", charIndex });
    },
    finish,
  };
}

function beginLoadingState(onLoadingChange?: (loading: boolean) => void): () => void {
  clearLoadingState();
  if (!onLoadingChange) return () => {};
  let active = true;
  const finish = () => {
    if (!active) return;
    active = false;
    if (activeLoadingDone === finish) {
      activeLoadingDone = null;
    }
    onLoadingChange(false);
  };
  activeLoadingDone = finish;
  onLoadingChange(true);
  return finish;
}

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
 * Splits long text on line breaks and natural punctuation boundaries into chunks safe for Bing /tfettts,
 * preserving each chunk's [start, end) character offsets in the original text.
 */
export function splitTextForBingTtsWithOffsets(text: string, maxChars = BING_TTS_MAX_CHARS): TtsTextChunk[] {
  const leadMatch = text.match(/^\s*/);
  const trailMatch = text.match(/\s*$/);
  const trimStart = leadMatch ? leadMatch[0].length : 0;
  const trimEnd = text.length - (trailMatch ? trailMatch[0].length : 0);
  if (trimStart >= trimEnd) return [];

  const trimmed = text.slice(trimStart, trimEnd);
  if (trimmed.length <= maxChars) {
    return [{ text: trimmed, start: trimStart, end: trimEnd }];
  }

  const chunks: TtsTextChunk[] = [];
  const pushHard = (segment: string, baseOffset: number) => {
    let localStart = 0;
    let localEnd = segment.length;
    while (localStart < localEnd && /\s/.test(segment[localStart])) localStart++;
    while (localEnd > localStart && /\s/.test(segment[localEnd - 1])) localEnd--;

    while (localEnd - localStart > maxChars) {
      const slice = segment.slice(localStart, localEnd);
      let cut = slice.lastIndexOf(" ", maxChars);
      if (cut < Math.floor(maxChars * 0.5)) {
        cut = maxChars;
      }
      let partEnd = localStart + cut;
      while (partEnd > localStart && /\s/.test(segment[partEnd - 1])) partEnd--;
      if (partEnd > localStart) {
        chunks.push({
          text: segment.slice(localStart, partEnd),
          start: baseOffset + localStart,
          end: baseOffset + partEnd,
        });
      }
      localStart = localStart + cut;
      while (localStart < localEnd && /\s/.test(segment[localStart])) localStart++;
    }
    if (localEnd > localStart) {
      chunks.push({
        text: segment.slice(localStart, localEnd),
        start: baseOffset + localStart,
        end: baseOffset + localEnd,
      });
    }
  };

  const lineRe = /[^\r\n]+/g;
  let lineMatch: RegExpExecArray | null;
  while ((lineMatch = lineRe.exec(text)) !== null) {
    const rawLine = lineMatch[0];
    const rawLineStart = lineMatch.index;
    let lStart = 0;
    let lEnd = rawLine.length;
    while (lStart < lEnd && /\s/.test(rawLine[lStart])) lStart++;
    while (lEnd > lStart && /\s/.test(rawLine[lEnd - 1])) lEnd--;
    if (lStart >= lEnd) continue;

    const line = rawLine.slice(lStart, lEnd);
    const lineAbsStart = rawLineStart + lStart;
    if (line.length <= maxChars) {
      chunks.push({ text: line, start: lineAbsStart, end: rawLineStart + lEnd });
      continue;
    }

    const pieceRe = /[^.!?。！？;；,，:：]+[.!?。！？;；,，:：]?/g;
    const rawPieces: Array<{ text: string; start: number; end: number }> = [];
    let pm: RegExpExecArray | null;
    while ((pm = pieceRe.exec(line)) !== null) {
      const rp = pm[0];
      let pStart = 0;
      let pEnd = rp.length;
      while (pStart < pEnd && /\s/.test(rp[pStart])) pStart++;
      while (pEnd > pStart && /\s/.test(rp[pEnd - 1])) pEnd--;
      if (pEnd > pStart) {
        rawPieces.push({
          text: rp.slice(pStart, pEnd),
          start: lineAbsStart + pm.index + pStart,
          end: lineAbsStart + pm.index + pEnd,
        });
      }
    }
    if (rawPieces.length === 0) {
      rawPieces.push({ text: line, start: lineAbsStart, end: rawLineStart + lEnd });
    }

    let current = "";
    let currentStart = 0;
    let currentEnd = 0;
    for (const piece of rawPieces) {
      if (piece.text.length > maxChars) {
        if (current) {
          chunks.push({ text: current, start: currentStart, end: currentEnd });
          current = "";
        }
        pushHard(piece.text, piece.start);
        continue;
      }
      const sep = current && /[A-Za-z0-9]$/.test(current) && /^[A-Za-z0-9]/.test(piece.text) ? " " : "";
      const candidate = current ? `${current}${sep}${piece.text}` : piece.text;
      if (candidate.length <= maxChars) {
        if (!current) {
          currentStart = piece.start;
        }
        current = candidate;
        currentEnd = piece.end;
      } else {
        chunks.push({ text: current, start: currentStart, end: currentEnd });
        current = piece.text;
        currentStart = piece.start;
        currentEnd = piece.end;
      }
    }
    if (current) {
      chunks.push({ text: current, start: currentStart, end: currentEnd });
    }
  }

  return chunks;
}

/**
 * Splits long text on line breaks and natural punctuation boundaries into chunks safe for Bing /tfettts.
 */
export function splitTextForBingTts(text: string, maxChars = BING_TTS_MAX_CHARS): string[] {
  return splitTextForBingTtsWithOffsets(text, maxChars).map((chunk) => chunk.text);
}

function getCharSpeakWeight(ch: string): number {
  if (/\s/.test(ch)) return 0.15;
  if (/[.!?。！？]/.test(ch)) return 3.2;
  if (/[,;:，；、：]/.test(ch)) return 2.0;
  if (/[0-9]/.test(ch)) return 1.8;
  if (/[\u3400-\u9fff\uf900-\ufaff]/.test(ch)) return 2.2;
  if (/[A-Za-z]/.test(ch)) return 1.0;
  return 0.4;
}

/**
 * Estimates the cumulative spoken character index within a TTS chunk given playback ratio in [0, 1],
 * aligning Latin/numeric words to word boundaries so words highlight cleanly as whole units.
 */
export function estimateCharIndexInChunk(chunkText: string, ratio: number): number {
  if (!chunkText || ratio <= 0) return 0;
  if (ratio >= 1) return chunkText.length;

  let totalWeight = 0;
  const weights = new Array<number>(chunkText.length);
  for (let i = 0; i < chunkText.length; i++) {
    const w = getCharSpeakWeight(chunkText[i]);
    weights[i] = w;
    totalWeight += w;
  }
  if (totalWeight <= 0) return chunkText.length;

  const target = ratio * totalWeight;
  let cum = 0;
  let idx = chunkText.length;
  for (let i = 0; i < chunkText.length; i++) {
    cum += weights[i];
    if (cum >= target) {
      idx = i + 1;
      break;
    }
  }

  if (idx < chunkText.length && /[A-Za-z0-9]/.test(chunkText[idx - 1])) {
    while (idx < chunkText.length && /[A-Za-z0-9]/.test(chunkText[idx])) {
      idx++;
    }
    if (idx + 1 < chunkText.length && /['’-]/.test(chunkText[idx]) && /[A-Za-z0-9]/.test(chunkText[idx + 1])) {
      idx++;
      while (idx < chunkText.length && /[A-Za-z0-9]/.test(chunkText[idx])) {
        idx++;
      }
    }
  }

  return Math.min(chunkText.length, idx);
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
  onProgress?: (event: TtsProgressEvent) => void,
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
  const progress = beginProgressState(onProgress);
  const utterance = new Utterance(text);
  utterance.lang = hasCjk(text) ? "zh-CN" : accent === "uk" ? "en-GB" : "en-US";
  utterance.rate = rate ? rateToMultiplier(rate) : 0.9;
  utterance.pitch = 1;
  if (onProgress) {
    utterance.onstart = () => progress.emitStart();
    utterance.onboundary = (event: SpeechSynthesisEvent) => {
      const charIndex = typeof event.charIndex === "number" ? event.charIndex : 0;
      const charLength = typeof event.charLength === "number" && event.charLength > 0 ? event.charLength : 1;
      progress.emitProgress(Math.min(text.length, charIndex + charLength));
    };
    utterance.onend = () => progress.finish();
    utterance.onerror = () => progress.finish();
  }
  synthesis.speak(utterance);
}

/**
 * Plays an Audio element with a given src and resolves when playback ends or rejects on error.
 */
function playAudioSource(
  AudioCtor: typeof Audio,
  src: string,
  seq: number,
  onStarted?: () => void,
  win?: Window,
  onAudioProgress?: (ratio: number) => void,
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
    let tickerStarted = false;
    let rafId: number | null = null;
    let intervalId: ReturnType<typeof setInterval> | null = null;

    const stopTicker = () => {
      if (rafId !== null) {
        win?.cancelAnimationFrame?.(rafId);
        rafId = null;
      }
      if (intervalId !== null) {
        clearInterval(intervalId);
        intervalId = null;
      }
      if (activeTickerStop === stopTicker) {
        activeTickerStop = null;
      }
    };

    const tick = () => {
      if (settled || seq !== playbackSeq || currentAudio !== audio) {
        stopTicker();
        return;
      }
      const duration = audio.duration;
      if (Number.isFinite(duration) && duration > 0) {
        const ratio = Math.min(1, Math.max(0, audio.currentTime / duration));
        onAudioProgress?.(ratio);
      }
      if (typeof win?.requestAnimationFrame === "function") {
        rafId = win.requestAnimationFrame(tick);
      }
    };

    const startTicker = () => {
      if (tickerStarted || !onAudioProgress || settled || seq !== playbackSeq) return;
      tickerStarted = true;
      activeTickerStop = stopTicker;
      if (typeof win?.requestAnimationFrame === "function") {
        rafId = win.requestAnimationFrame(tick);
      } else {
        intervalId = setInterval(tick, 50);
      }
    };

    const handleStarted = () => {
      onStarted?.();
      startTicker();
    };

    const finish = (err?: unknown) => {
      if (settled) return;
      settled = true;
      stopTicker();
      audio.onplaying = null;
      audio.onended = null;
      audio.onerror = null;
      if (currentAudio === audio) {
        currentAudio = null;
      }
      if (err) reject(err);
      else resolve();
    };

    audio.onplaying = handleStarted;
    audio.onended = () => finish();
    audio.onerror = () => finish(new Error("Audio playback error"));

    try {
      Promise.resolve(audio.play()).then(handleStarted, finish);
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
    speakWithBrowser(text, accent, targetWin, options?.ttsRate, options?.onProgress);
    return false;
  }

  const chunks = splitTextForBingTtsWithOffsets(text);
  if (chunks.length === 0) return false;

  const { lang, voice } = resolveBingVoice(text, accent, options);
  const rate = options?.ttsRate ?? FINGERTIP_DEFAULTS.ttsRate;
  const finishLoading = beginLoadingState(options?.onLoadingChange);
  const progress = beginProgressState(options?.onProgress);
  let fellBackToBrowser = false;

  try {
    for (let i = 0; i < chunks.length; i++) {
      if (seq !== playbackSeq) return false;
      const chunk = chunks[i];
      try {
        const buffer = await fetchBingTtsAudio(chunk.text, { lang, voice, rate });
        if (seq !== playbackSeq) return false;

        const blob = new BlobCtor([buffer], { type: "audio/mpeg" });
        const objectUrl = urlApi.createObjectURL(blob);
        currentObjectUrl = objectUrl;

        try {
          await playAudioSource(
            AudioCtor,
            objectUrl,
            seq,
            () => {
              finishLoading();
              progress.emitStart();
              if (i === 0) {
                progress.emitProgress(chunk.start);
              }
            },
            win,
            options?.onProgress
              ? (ratio) => {
                  const localIdx = estimateCharIndexInChunk(chunk.text, ratio);
                  progress.emitProgress(Math.min(chunk.end, chunk.start + localIdx));
                }
              : undefined,
          );
          if (seq === playbackSeq) {
            progress.emitProgress(chunk.end);
          }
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
        finishLoading();
        if (seq !== playbackSeq) return false;
        if (i === 0) {
          progress.finish();
          fellBackToBrowser = true;
          speakWithBrowser(text, accent, targetWin, options?.ttsRate, options?.onProgress);
        }
        return false;
      }
    }

    return seq === playbackSeq;
  } finally {
    finishLoading();
    if (!fellBackToBrowser) {
      progress.finish();
    }
  }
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
    speakWithBrowser(word, accent, targetWin, options?.ttsRate, options?.onProgress);
    return;
  }
  if (service === "bing") {
    void speakWithBingNeural(word, accent, targetWin, options);
    return;
  }

  const trimmed = word.trim();
  const useYoudaoWord = !hasCjk(trimmed) && classifyLookupText(trimmed) === "word" && trimmed.length <= 36;
  if (!useYoudaoWord) {
    void speakWithBingNeural(word, accent, targetWin, options);
    return;
  }

  stopAudio();
  stopSpeech(targetWin);
  const seq = ++playbackSeq;

  const AudioCtor =
    (resolveWin(targetWin) as (Window & { Audio?: typeof Audio }) | undefined)?.Audio ??
    (typeof Audio !== "undefined" ? Audio : undefined);
  if (!AudioCtor) {
    speakWithBrowser(word, accent, targetWin, options?.ttsRate, options?.onProgress);
    return;
  }

  const finishLoading = beginLoadingState(options?.onLoadingChange);
  const audio = new AudioCtor();
  audio.src = getYoudaoAudioUrl(trimmed, accent);
  currentAudio = audio;

  const fallback = () => {
    if (seq !== playbackSeq || currentAudio !== audio) {
      finishLoading();
      return;
    }
    currentAudio = null;
    void speakWithBingNeural(trimmed, accent, targetWin, options);
  };

  audio.onplaying = () => finishLoading();
  audio.onended = () => {
    finishLoading();
    if (currentAudio === audio) {
      currentAudio = null;
    }
  };
  audio.onerror = fallback;

  try {
    Promise.resolve(audio.play()).then(() => finishLoading(), fallback);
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
  clearProgressState();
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
  clearLoadingState();
  clearProgressState();
  if (currentAudio) {
    const audio = currentAudio;
    currentAudio = null;
    audio.onplaying = null;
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
