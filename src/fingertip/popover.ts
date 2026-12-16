import {
  appendHighlightTokens,
  appendPhoneticItem,
  createCopyIcon,
  createTtsButton,
  createTtsHighlighter,
  type HighlightToken,
  type TtsHighlighter,
} from "./popover-highlighter";
import type { TtsProgressEvent } from "./tts-chunker";
import type { FingertipAccent, FingertipPhoneticMode } from "./types";
import type { YoudaoMeaning, YoudaoPhonetics } from "./youdao";

export interface FingertipPopoverOptions {
  mode?: "word" | "sentence";
  direction?: "en2zh" | "zh2en";
  loading?: boolean;
  text: string;
  originalText?: string;
  speakLang?: string;
  accent: FingertipAccent;
  showPhonetic: boolean;
  phoneticMode: FingertipPhoneticMode;
  showCategory: boolean;
  hasError?: boolean;
  engineLabel?: string;
  isFallback?: boolean;
  x: number;
  y: number;
  meanings?: YoudaoMeaning[];
  phonetics?: YoudaoPhonetics;
  categories?: string[];
  phoneticSource?: "plus" | "webpage";
  onPlayTTS: (
    word: string,
    accent: FingertipAccent,
    onLoadingChange?: (loading: boolean) => void,
    onProgress?: (event: TtsProgressEvent) => void,
  ) => void;
  onCopy?: (text: string) => Promise<void> | void;
}

/**
 * Computes a viewport-clamped floating position above or below the selection anchor.
 */
export function calculateBestPosition(
  viewport: { w: number; h: number },
  popupSize: { w: number; h: number },
  clickPos: { x: number; y: number },
  offsetY = 10,
): { x: number; y: number } {
  let x = clickPos.x - popupSize.w / 2;
  let y = clickPos.y - popupSize.h - offsetY;

  if (x < 10) x = 10;
  if (x + popupSize.w > viewport.w - 10) {
    x = Math.max(10, viewport.w - popupSize.w - 10);
  }
  if (y < 10) {
    y = clickPos.y + 24;
  }

  return { x, y };
}

/**
 * Manages the floating translation popover DOM, positioning, dragging, and cleanup.
 */
export class FingertipPopover {
  private popover: HTMLElement | null = null;
  private cleanups: Array<() => void> = [];

  isOpen(): boolean {
    return this.popover !== null;
  }

  getElement(): HTMLElement | null {
    return this.popover;
  }

  show(doc: Document, options: FingertipPopoverOptions): void {
    this.hide();

    const win = doc.defaultView ?? window;
    const isSentence = options.mode === "sentence";
    const isLoading = Boolean(options.loading);
    const popover = doc.createElement("div");
    popover.className = "fingertip-translation-popover";
    popover.dataset.baIgnore = "";
    if (isSentence) {
      popover.classList.add("fingertip-mode-sentence");
    }
    if (isLoading) {
      popover.classList.add("fingertip-translation-loading");
    }
    if (options.hasError) {
      popover.classList.add("fingertip-translation-error");
    }

    const phoneticEntries: Array<{ accent: FingertipAccent; text: string }> = [];
    if (!isLoading && !isSentence && options.showPhonetic && options.phonetics) {
      if (options.phoneticMode === "both") {
        if (options.phonetics.us) phoneticEntries.push({ accent: "us", text: options.phonetics.us });
        if (options.phonetics.uk) phoneticEntries.push({ accent: "uk", text: options.phonetics.uk });
      } else {
        const text = options.accent === "us" ? options.phonetics.us : options.phonetics.uk;
        if (text) phoneticEntries.push({ accent: options.accent, text });
      }
    }

    const ensureWithinViewport = () => {
      if (this.popover !== popover || !popover.isConnected) return;
      const rect = popover.getBoundingClientRect();
      if (rect.height <= 0 || win.innerHeight <= 0) return;
      if (rect.bottom > win.innerHeight - 10) {
        const nextTop = Math.max(10, win.innerHeight - rect.height - 10);
        popover.style.top = `${nextTop}px`;
      }
    };

    let originalHighlighter: TtsHighlighter | null = null;
    const headerDiv = doc.createElement("div");
    headerDiv.className = "popover-header";
    if (options.originalText) {
      const originalDiv = doc.createElement("div");
      originalDiv.className = isSentence ? "popover-original popover-original-clamped" : "popover-original";
      if (isSentence) {
        const tokens: HighlightToken[] = [];
        appendHighlightTokens(doc, originalDiv, options.originalText, 0, tokens);
        originalHighlighter = createTtsHighlighter(originalDiv, tokens, ensureWithinViewport);
        this.cleanups.push(() => originalHighlighter?.reset());
        originalDiv.title = options.originalText;
      } else {
        originalDiv.textContent = options.originalText;
      }
      headerDiv.appendChild(originalDiv);
    }

    if (!isLoading && options.originalText && options.speakLang && phoneticEntries.length === 0) {
      headerDiv.appendChild(
        createTtsButton(doc, "fingertip-translation-tts", 16, "点击发音", (setLoading) =>
          options.onPlayTTS(
            options.originalText!,
            options.accent,
            setLoading,
            originalHighlighter?.applyProgress,
          ),
        ),
      );
    }
    popover.appendChild(headerDiv);

    if (!isLoading && !isSentence && phoneticEntries.length > 0 && options.originalText) {
      const phoneticDiv = doc.createElement("div");
      phoneticDiv.className = "popover-phonetic";
      if (options.phoneticMode === "both") {
        const lineDiv = doc.createElement("div");
        lineDiv.className = "phonetic-line";
        for (const entry of phoneticEntries) {
          appendPhoneticItem(
            doc,
            lineDiv,
            "span",
            "phonetic-item",
            entry.text,
            entry.accent,
            options.phoneticSource,
            (setLoading) => options.onPlayTTS(options.originalText!, entry.accent, setLoading),
          );
        }
        phoneticDiv.appendChild(lineDiv);
      } else {
        const entry = phoneticEntries[0];
        appendPhoneticItem(
          doc,
          phoneticDiv,
          "div",
          "phonetic-line",
          entry.text,
          entry.accent,
          options.phoneticSource,
          (setLoading) => options.onPlayTTS(options.originalText!, entry.accent, setLoading),
        );
      }
      popover.appendChild(phoneticDiv);
    }

    if (!isLoading && !isSentence && options.showCategory && options.categories && options.categories.length > 0) {
      const categoryDiv = doc.createElement("div");
      categoryDiv.className = "popover-categories";
      for (const cat of options.categories) {
        const tag = doc.createElement("span");
        tag.className = "category-tag";
        tag.textContent = cat;
        tag.dataset["level"] = cat;
        categoryDiv.appendChild(tag);
      }
      popover.appendChild(categoryDiv);
    }

    let translationHighlighter: TtsHighlighter | null = null;
    const contentDiv = doc.createElement("div");
    contentDiv.className = "popover-content";
    if (isLoading) {
      const loadingDiv = doc.createElement("div");
      loadingDiv.className = "popover-loading";
      const dot = doc.createElement("span");
      dot.className = "popover-loading-dot";
      const label = doc.createElement("span");
      label.textContent = options.text || "翻译中…";
      loadingDiv.append(dot, label);
      contentDiv.appendChild(loadingDiv);
    } else if (options.meanings && options.meanings.length > 0) {
      for (const m of options.meanings) {
        const transDiv = doc.createElement("div");
        transDiv.className = "popover-translation";
        if (m.pos) {
          const posSpan = doc.createElement("span");
          posSpan.className = "pos";
          posSpan.textContent = `${m.pos} `;
          transDiv.appendChild(posSpan);
          transDiv.appendChild(doc.createTextNode(m.def));
        } else {
          transDiv.textContent = m.def;
        }
        contentDiv.appendChild(transDiv);
      }
    } else if (isSentence) {
      const highlightTranslation = options.direction === "zh2en" && !options.hasError;
      const transTokens: HighlightToken[] = [];
      const lineRe = /[^\r\n]+/g;
      let lineMatch: RegExpExecArray | null;
      while ((lineMatch = lineRe.exec(options.text)) !== null) {
        const rawLine = lineMatch[0];
        let lStart = 0;
        let lEnd = rawLine.length;
        while (lStart < lEnd && /\s/.test(rawLine[lStart])) lStart++;
        while (lEnd > lStart && /\s/.test(rawLine[lEnd - 1])) lEnd--;
        if (lStart >= lEnd) continue;
        const trimmed = rawLine.slice(lStart, lEnd);
        const transDiv = doc.createElement("div");
        transDiv.className = "popover-translation";
        if (highlightTranslation) {
          appendHighlightTokens(doc, transDiv, trimmed, lineMatch.index + lStart, transTokens);
        } else {
          transDiv.textContent = trimmed;
        }
        contentDiv.appendChild(transDiv);
      }
      if (highlightTranslation && transTokens.length > 0) {
        translationHighlighter = createTtsHighlighter(contentDiv, transTokens);
        this.cleanups.push(() => translationHighlighter?.reset());
      }
    } else {
      for (const trans of options.text.split(/\s{2,}/)) {
        const transDiv = doc.createElement("div");
        transDiv.className = "popover-translation";
        transDiv.textContent = trans.trim();
        contentDiv.appendChild(transDiv);
      }
    }
    popover.appendChild(contentDiv);

    if (!isLoading && isSentence && !options.hasError && options.text) {
      const footerDiv = doc.createElement("div");
      footerDiv.className = "popover-footer";

      const engineTag = doc.createElement("span");
      engineTag.className = options.isFallback ? "popover-engine-tag is-fallback" : "popover-engine-tag";
      engineTag.textContent = options.engineLabel || "整句翻译";

      const copyBtn = doc.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "popover-copy-btn";
      copyBtn.title = "复制译文";
      const copyLabel = doc.createElement("span");
      copyLabel.textContent = "复制";
      copyBtn.append(createCopyIcon(doc), copyLabel);

      let copyResetTimer: number | null = null;
      this.cleanups.push(() => {
        if (copyResetTimer !== null) {
          win.clearTimeout(copyResetTimer);
          copyResetTimer = null;
        }
      });

      copyBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        try {
          if (options.onCopy) {
            await options.onCopy(options.text);
          } else if (win.navigator?.clipboard?.writeText) {
            await win.navigator.clipboard.writeText(options.text);
          }
        } catch {
          // Clipboard permissions may fail in restricted contexts; still give non-blocking UI feedback.
        }
        copyBtn.classList.add("is-copied");
        copyLabel.textContent = "已复制";
        if (copyResetTimer !== null) {
          win.clearTimeout(copyResetTimer);
        }
        copyResetTimer = win.setTimeout(() => {
          copyResetTimer = null;
          copyBtn.classList.remove("is-copied");
          copyLabel.textContent = "复制";
        }, 1500);
      });

      const actionsDiv = doc.createElement("div");
      actionsDiv.className = "popover-footer-actions";
      if (options.direction === "zh2en") {
        actionsDiv.appendChild(
          createTtsButton(
            doc,
            "fingertip-translation-tts popover-translation-tts",
            14,
            "点击朗读英文译文",
            (setLoading) =>
              options.onPlayTTS(
                options.text,
                options.accent,
                setLoading,
                translationHighlighter?.applyProgress,
              ),
          ),
        );
      }
      actionsDiv.appendChild(copyBtn);

      footerDiv.append(engineTag, actionsDiv);
      popover.appendChild(footerDiv);
    }

    doc.body.appendChild(popover);
    this.popover = popover;
    this.attachDragging(doc, popover);
    this.schedulePosition(win, popover, options.x, options.y);
    this.scheduleOutsideDismiss(doc, win, popover);
  }

  hide(): void {
    for (const cleanup of this.cleanups.splice(0)) {
      cleanup();
    }
    if (this.popover) {
      this.popover.remove();
      this.popover = null;
    }
  }

  private schedulePosition(win: Window, popover: HTMLElement, x: number, y: number): void {
    const position = () => {
      if (this.popover !== popover || !popover.isConnected) return;
      const rect = popover.getBoundingClientRect();
      const pos = calculateBestPosition(
        { w: win.innerWidth, h: win.innerHeight },
        { w: rect.width, h: rect.height },
        { x, y },
      );
      popover.style.left = `${pos.x}px`;
      popover.style.top = `${pos.y}px`;
    };

    if (typeof win.requestAnimationFrame === "function") {
      const rafId = win.requestAnimationFrame(position);
      this.cleanups.push(() => win.cancelAnimationFrame?.(rafId));
    } else {
      const timer = win.setTimeout(position, 0);
      this.cleanups.push(() => win.clearTimeout(timer));
    }
  }

  private scheduleOutsideDismiss(doc: Document, win: Window, popover: HTMLElement): void {
    let attached = false;
    const onMouseDown = (e: MouseEvent) => {
      if (this.popover !== popover) return;
      if (popover.contains(e.target as Node | null)) return;
      this.hide();
    };
    const timer = win.setTimeout(() => {
      if (this.popover !== popover) return;
      attached = true;
      doc.addEventListener("mousedown", onMouseDown);
    }, 10);

    this.cleanups.push(() => {
      win.clearTimeout(timer);
      if (attached) {
        doc.removeEventListener("mousedown", onMouseDown);
      }
    });
  }

  private attachDragging(doc: Document, popover: HTMLElement): void {
    let isDragging = false;
    let startX = 0;
    let startY = 0;
    let initialLeft = 0;
    let initialTop = 0;

    const onPointerMove = (e: PointerEvent) => {
      if (!isDragging) return;
      popover.style.left = `${initialLeft + (e.clientX - startX)}px`;
      popover.style.top = `${initialTop + (e.clientY - startY)}px`;
    };

    const detachDrag = () => {
      isDragging = false;
      doc.removeEventListener("pointermove", onPointerMove);
      doc.removeEventListener("pointerup", onPointerUp);
      popover.classList.remove("popover-dragging");
    };

    const onPointerUp = () => detachDrag();

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("button")) return;
      if (popover.classList.contains("fingertip-mode-sentence") && target?.closest(".popover-content")) return;
      if (target?.closest(".popover-original.is-tts-playing")) return;
      isDragging = true;
      startX = e.clientX;
      startY = e.clientY;
      initialLeft = popover.offsetLeft;
      initialTop = popover.offsetTop;
      popover.classList.add("popover-dragging");
      doc.addEventListener("pointermove", onPointerMove);
      doc.addEventListener("pointerup", onPointerUp);
    };

    const onSelectStart = (e: Event) => {
      if (isDragging) e.preventDefault();
    };

    popover.addEventListener("pointerdown", onPointerDown);
    popover.addEventListener("selectstart", onSelectStart);
    this.cleanups.push(() => {
      detachDrag();
      popover.removeEventListener("pointerdown", onPointerDown);
      popover.removeEventListener("selectstart", onSelectStart);
    });
  }
}
