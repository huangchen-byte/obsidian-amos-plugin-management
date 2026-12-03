import type { FingertipAccent } from "./types";

let currentAudio: HTMLAudioElement | null = null;
let lastSpeechWin: Window | undefined;

function resolveWin(targetWin?: Window): Window | undefined {
  if (targetWin) return targetWin;
  return typeof window !== "undefined" ? window : undefined;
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
export function speakWithBrowser(text: string, accent: FingertipAccent = "us", targetWin?: Window): void {
  stopSpeech(targetWin);
  stopAudio();

  const win = resolveWin(targetWin);
  const synthesis = win?.speechSynthesis;
  const Utterance = (win as (Window & { SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance }) | undefined)
    ?.SpeechSynthesisUtterance ?? (typeof SpeechSynthesisUtterance !== "undefined" ? SpeechSynthesisUtterance : undefined);
  if (!synthesis || !Utterance) {
    return;
  }

  lastSpeechWin = win;
  const utterance = new Utterance(text);
  utterance.lang = accent === "uk" ? "en-GB" : "en-US";
  utterance.rate = 0.9;
  utterance.pitch = 1;
  synthesis.speak(utterance);
}

/**
 * Plays Youdao pronunciation audio and falls back to browser TTS on load/play errors.
 */
export function speakSmart(word: string, accent: FingertipAccent = "us", targetWin?: Window): void {
  stopAudio();
  stopSpeech(targetWin);

  const AudioCtor =
    (resolveWin(targetWin) as (Window & { Audio?: typeof Audio }) | undefined)?.Audio ??
    (typeof Audio !== "undefined" ? Audio : undefined);
  if (!AudioCtor) {
    speakWithBrowser(word, accent, targetWin);
    return;
  }

  const audio = new AudioCtor();
  audio.src = getYoudaoAudioUrl(word, accent);
  currentAudio = audio;

  const fallback = () => {
    if (currentAudio !== audio) return;
    currentAudio = null;
    speakWithBrowser(word, accent, targetWin);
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
export function speakWithYoudao(word: string, accent: FingertipAccent = "us", targetWin?: Window): void {
  speakSmart(word, accent, targetWin);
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
 * Stops the active HTMLAudioElement without triggering error/ended fallback callbacks.
 */
export function stopAudio(): void {
  if (!currentAudio) return;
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
