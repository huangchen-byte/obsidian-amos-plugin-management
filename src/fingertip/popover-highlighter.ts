import type { TtsProgressEvent } from "./tts-chunker";
import type { FingertipAccent } from "./types";

const SPEAKER_ICON_PATH =
  "M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z";

export interface HighlightToken {
  el: HTMLSpanElement;
  start: number;
  end: number;
}

export interface TtsHighlighter {
  applyProgress: (event: TtsProgressEvent) => void;
  reset: () => void;
}

const TTS_TOKEN_RE =
  /([A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*|[\u3400-\u9fff\uf900-\ufaff]|\s+|[^\sA-Za-z0-9\u3400-\u9fff\uf900-\ufaff])/g;

function createSpeakerIcon(doc: Document, size: number): SVGElement {
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "tts-icon-speaker");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "currentColor");
  const path = doc.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", SPEAKER_ICON_PATH);
  svg.appendChild(path);
  return svg;
}

function createSpinnerIcon(doc: Document, size: number): SVGElement {
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "tts-icon-spinner");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.4");
  svg.setAttribute("stroke-linecap", "round");

  const track = doc.createElementNS("http://www.w3.org/2000/svg", "circle");
  track.setAttribute("cx", "12");
  track.setAttribute("cy", "12");
  track.setAttribute("r", "8.5");
  track.setAttribute("stroke-opacity", "0.22");

  const arc = doc.createElementNS("http://www.w3.org/2000/svg", "path");
  arc.setAttribute("d", "M12 3.5a8.5 8.5 0 0 1 8.5 8.5");

  svg.append(track, arc);
  return svg;
}

export function createCopyIcon(doc: Document): SVGElement {
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "13");
  svg.setAttribute("height", "13");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");

  const rect = doc.createElementNS("http://www.w3.org/2000/svg", "rect");
  rect.setAttribute("x", "9");
  rect.setAttribute("y", "9");
  rect.setAttribute("width", "13");
  rect.setAttribute("height", "13");
  rect.setAttribute("rx", "2");
  rect.setAttribute("ry", "2");

  const path = doc.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1");

  svg.append(rect, path);
  return svg;
}

export function appendHighlightTokens(
  doc: Document,
  target: HTMLElement,
  text: string,
  baseOffset: number,
  tokens: HighlightToken[],
): void {
  TTS_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TTS_TOKEN_RE.exec(text)) !== null) {
    const part = match[0];
    if (/^\s+$/.test(part)) {
      target.appendChild(doc.createTextNode(part));
      continue;
    }
    const span = doc.createElement("span");
    span.className = "tts-token";
    span.textContent = part;
    target.appendChild(span);
    tokens.push({
      el: span,
      start: baseOffset + match.index,
      end: baseOffset + match.index + part.length,
    });
  }
}

export function createTtsHighlighter(
  scrollContainer: HTMLElement,
  tokens: HighlightToken[],
  onExpand?: () => void,
): TtsHighlighter {
  let lastActiveEl: HTMLSpanElement | null = null;
  let playing = false;

  const clearSpoken = () => {
    for (const token of tokens) {
      token.el.classList.remove("is-tts-spoken");
    }
    lastActiveEl = null;
  };

  const reset = () => {
    clearSpoken();
    if (playing) {
      playing = false;
      scrollContainer.classList.remove("is-tts-playing");
      scrollContainer.scrollTop = 0;
    }
  };

  const scrollTokenIntoView = (el: HTMLSpanElement) => {
    if (scrollContainer.scrollHeight <= scrollContainer.clientHeight + 2) return;
    const containerRect = scrollContainer.getBoundingClientRect();
    const tokenRect = el.getBoundingClientRect();
    if (containerRect.height <= 0 || tokenRect.height <= 0) return;
    if (tokenRect.top < containerRect.top + 2 || tokenRect.bottom > containerRect.bottom - 2) {
      if (typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ block: "nearest", behavior: "smooth" });
      } else {
        scrollContainer.scrollTop = Math.max(0, el.offsetTop - scrollContainer.clientHeight / 2);
      }
    }
  };

  const applyProgress = (event: TtsProgressEvent) => {
    if (!scrollContainer.isConnected) return;
    if (event.phase === "end") {
      reset();
      return;
    }
    if (!playing) {
      playing = true;
      scrollContainer.classList.add("is-tts-playing");
      onExpand?.();
    }
    if (event.phase === "start") {
      clearSpoken();
      return;
    }

    let latestEl: HTMLSpanElement | null = null;
    for (const token of tokens) {
      const spoken = token.start < event.charIndex;
      token.el.classList.toggle("is-tts-spoken", spoken);
      if (spoken) {
        latestEl = token.el;
      }
    }
    if (latestEl && latestEl !== lastActiveEl) {
      lastActiveEl = latestEl;
      scrollTokenIntoView(latestEl);
    }
  };

  return { applyProgress, reset };
}

export function createTtsButton(
  doc: Document,
  className: string,
  size: number,
  title: string,
  onClick: (setLoading: (loading: boolean) => void) => void,
): HTMLButtonElement {
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.className = className;
  btn.title = title;
  btn.setAttribute("aria-label", title);
  btn.setAttribute("aria-busy", "false");
  btn.append(createSpeakerIcon(doc, size), createSpinnerIcon(doc, size));

  const setLoading = (loading: boolean) => {
    if (!btn.isConnected) return;
    btn.classList.toggle("is-loading", loading);
    btn.setAttribute("aria-busy", loading ? "true" : "false");
    const label = loading ? "正在加载发音…" : title;
    btn.title = label;
    btn.setAttribute("aria-label", label);
  };

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick(setLoading);
  });
  return btn;
}

export function appendPhoneticItem(
  doc: Document,
  parent: HTMLElement,
  tagName: "div" | "span",
  className: string,
  text: string,
  accent: FingertipAccent,
  phoneticSource: "plus" | "webpage" | undefined,
  onSpeak: (setLoading: (loading: boolean) => void) => void,
): void {
  const container = doc.createElement(tagName);
  container.className = className;

  const accentSpan = doc.createElement("span");
  accentSpan.className = "phonetic-accent";
  accentSpan.textContent = accent === "us" ? "美" : "英";

  const textSpan = doc.createElement("span");
  textSpan.className = phoneticSource === "webpage" ? "phonetic-text plain" : "phonetic-text";
  textSpan.textContent = text;

  const ttsBtn = createTtsButton(
    doc,
    "fingertip-translation-tts phonetic-tts",
    14,
    `点击播放${accent === "us" ? "美" : "英"}式发音`,
    onSpeak,
  );

  container.append(accentSpan, textSpan, ttsBtn);
  parent.appendChild(container);
}
