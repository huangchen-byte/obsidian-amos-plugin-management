import { Notice, normalizePath, type App } from "obsidian";
import { getAppPlugins } from "../shared";
import { classifyLookupText, hasCjk } from "./classifier";
import { FingertipPopover } from "./popover";
import { translateSelection } from "./router";
import type { ActiveServiceContext } from "./sentence-engines";
import { speakSmart, speakWithBrowser, stopAll, type TtsProgressEvent } from "./tts";
import { extractLegacyFingertipPatch, type FingertipAccent, type FingertipConfig } from "./types";

export const FINGERTIP_CONFLICT_PLUGIN_ID = "fingertip-translation";

export interface FingertipHost {
  app: App;
  isStopped(): boolean;
  getFingertipConfig(): FingertipConfig;
  saveFingertipConfig(patch: Partial<FingertipConfig>): Promise<void>;
  getActiveServiceContext?: () => ActiveServiceContext | null;
}

interface DocumentListeners {
  mouseUp: (evt: MouseEvent) => void;
  keyDown: (evt: KeyboardEvent) => void;
}

/**
 * Coordinates multi-window selection lookup, TTS playback, conflict guards, and legacy migration.
 */
export class FingertipController {
  conflictId: string | null = null;
  importedLegacy = false;
  popover = new FingertipPopover();
  private docs = new Map<Document, DocumentListeners>();
  private requestSeq = 0;
  private activeAbort: AbortController | null = null;
  private lastDictPhoneticWord: string | null = null;

  constructor(private host: FingertipHost) {}

  private get app(): App {
    return this.host.app;
  }

  detectConflict(): string | null {
    const enabled = getAppPlugins(this.app)?.enabledPlugins;
    if (!enabled) return null;
    return enabled.has(FINGERTIP_CONFLICT_PLUGIN_ID) ? FINGERTIP_CONFLICT_PLUGIN_ID : null;
  }

  hasConflict(): boolean {
    return Boolean(this.conflictId);
  }

  /**
   * Imports legacy fingertip-translation settings once if the host has no saved fingertip config.
   */
  async initLegacyMigration(hasPersistedConfig: boolean): Promise<boolean> {
    const current = this.host.getFingertipConfig();
    if (hasPersistedConfig || current.migratedLegacy) {
      return false;
    }

    const legacyPath = normalizePath(
      `${this.app.vault.configDir}/plugins/${FINGERTIP_CONFLICT_PLUGIN_ID}/data.json`,
    );
    try {
      if (!(await this.app.vault.adapter.exists(legacyPath))) {
        return false;
      }
      const raw = await this.app.vault.adapter.read(legacyPath);
      const patch = extractLegacyFingertipPatch(JSON.parse(raw));
      if (!patch) {
        return false;
      }
      await this.host.saveFingertipConfig({
        ...patch,
        enabled: true,
        migratedLegacy: true,
      });
      this.importedLegacy = true;
      return true;
    } catch {
      return false;
    }
  }

  start(): void {
    this.conflictId = this.detectConflict();
    if (this.conflictId) {
      new Notice(
        `检测到「${this.conflictId}」仍在启用，已暂停 Amos Extension Manager 的划词查译，以免弹出重复悬浮窗。停用旧插件并重载后即可恢复。`,
        10000,
      );
    }
  }

  watchDocument(doc: Document): void {
    if (this.docs.has(doc)) return;

    const mouseUp = (evt: MouseEvent) => {
      this.handleMouseUp(doc, evt);
    };
    const keyDown = (evt: KeyboardEvent) => {
      if (evt.key === "Escape") {
        this.requestSeq++;
        this.cancelActiveRequest();
        this.lastDictPhoneticWord = null;
        this.popover.hide();
      }
    };

    doc.addEventListener("mouseup", mouseUp);
    doc.addEventListener("keydown", keyDown);
    this.docs.set(doc, { mouseUp, keyDown });
  }

  unwatchDocument(doc: Document): void {
    const listeners = this.docs.get(doc);
    if (!listeners) return;
    doc.removeEventListener("mouseup", listeners.mouseUp);
    doc.removeEventListener("keydown", listeners.keyDown);
    this.docs.delete(doc);
    if (this.popover.getElement()?.ownerDocument === doc) {
      this.popover.hide();
    }
  }

  syncEnabled(): void {
    const cfg = this.host.getFingertipConfig();
    if (!cfg.enabled || this.hasConflict()) {
      this.requestSeq++;
      this.cancelActiveRequest();
      this.lastDictPhoneticWord = null;
      this.popover.hide();
      stopAll();
    }
  }

  playTTS(
    word: string,
    accent?: FingertipAccent,
    targetWin?: Window,
    onLoadingChange?: (loading: boolean) => void,
    onProgress?: (event: TtsProgressEvent) => void,
  ): void {
    const cfg = this.host.getFingertipConfig();
    const resolvedAccent = accent ?? cfg.accent;
    if (cfg.ttsService === "browser") {
      speakWithBrowser(word, resolvedAccent, targetWin, cfg.ttsRate, onProgress);
    } else {
      speakSmart(word, resolvedAccent, targetWin, {
        ttsService: cfg.ttsService,
        bingVoiceEnUs: cfg.bingVoiceEnUs,
        bingVoiceEnGb: cfg.bingVoiceEnGb,
        bingVoiceZh: cfg.bingVoiceZh,
        ttsRate: cfg.ttsRate,
        preferYoudaoHyphenWord:
          this.lastDictPhoneticWord !== null && word.trim().toLowerCase() === this.lastDictPhoneticWord,
        onLoadingChange,
        onProgress,
      });
    }
  }

  dispose(): void {
    this.requestSeq++;
    this.cancelActiveRequest();
    this.lastDictPhoneticWord = null;
    for (const doc of [...this.docs.keys()]) {
      this.unwatchDocument(doc);
    }
    this.popover.hide();
    stopAll();
  }

  private cancelActiveRequest(): void {
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
  }

  private handleMouseUp(doc: Document, evt: MouseEvent): void {
    if (this.host.isStopped() || this.hasConflict()) return;
    const cfg = this.host.getFingertipConfig();
    if (!cfg.enabled) return;

    const target = evt.target as HTMLElement | null;
    if (target?.closest?.(".fingertip-translation-popover")) {
      return;
    }

    const win = doc.defaultView ?? (typeof window !== "undefined" ? window : undefined);
    const selection = win?.getSelection?.();
    const selectedText = selection?.toString().trim();
    if (!selectedText) return;

    if (cfg.triggerMode === "ctrl" && !evt.ctrlKey) {
      return;
    }

    if (!selection || selection.rangeCount === 0) return;
    const rect = selection.getRangeAt(0).getBoundingClientRect();
    void this.translateAndShow(doc, selectedText, rect);
  }

  private async translateAndShow(doc: Document, text: string, rect: DOMRect): Promise<void> {
    const seq = ++this.requestSeq;
    this.cancelActiveRequest();
    this.lastDictPhoneticWord = null;
    const abortCtrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    this.activeAbort = abortCtrl;

    const initialCfg = this.host.getFingertipConfig();
    const initialMode = classifyLookupText(text);
    const speakLang = hasCjk(text) ? "zh-CN" : "en";
    const targetWin = doc.defaultView ?? undefined;
    const anchorX = rect.left + rect.width / 2;
    const anchorY = rect.top;

    this.popover.show(doc, {
      mode: initialMode,
      loading: true,
      text: "翻译中…",
      originalText: text,
      accent: initialCfg.accent,
      showPhonetic: false,
      phoneticMode: initialCfg.phoneticMode,
      showCategory: false,
      x: anchorX,
      y: anchorY,
      onPlayTTS: (word, accent, onLoadingChange, onProgress) =>
        onProgress
          ? this.playTTS(word, accent, targetWin, onLoadingChange, onProgress)
          : this.playTTS(word, accent, targetWin, onLoadingChange),
    });

    const result = await translateSelection(text, {
      sentenceEngine: initialCfg.sentenceEngine,
      signal: abortCtrl?.signal,
      getServiceContext: this.host.getActiveServiceContext,
    });

    if (this.activeAbort === abortCtrl) {
      this.activeAbort = null;
    }

    const cfg = this.host.getFingertipConfig();
    if (seq !== this.requestSeq || result.cancelled || this.host.isStopped() || this.hasConflict() || !cfg.enabled) {
      if (this.host.isStopped() || this.hasConflict() || !cfg.enabled) {
        this.popover.hide();
      }
      return;
    }

    this.lastDictPhoneticWord =
      !result.error && result.mode === "word" && Boolean(result.phonetics?.us || result.phonetics?.uk)
        ? text.trim().toLowerCase()
        : null;

    this.popover.show(doc, {
      mode: result.mode,
      direction: result.direction,
      text: result.translation || result.error || "翻译失败",
      originalText: text,
      speakLang,
      accent: cfg.accent,
      showPhonetic: cfg.showPhonetic,
      phoneticMode: cfg.phoneticMode,
      showCategory: cfg.showCategory,
      hasError: Boolean(result.error),
      engineLabel: result.engineLabel,
      isFallback: Boolean(result.fallbackFrom),
      x: anchorX,
      y: anchorY,
      meanings: result.meanings,
      phonetics: result.phonetics,
      categories: result.categories,
      phoneticSource: result.phoneticSource,
      onPlayTTS: (word, accent, onLoadingChange, onProgress) =>
        onProgress
          ? this.playTTS(word, accent, targetWin, onLoadingChange, onProgress)
          : this.playTTS(word, accent, targetWin, onLoadingChange),
    });

    if (cfg.autoPlayTTS && !result.error && result.mode === "word") {
      this.playTTS(text, cfg.accent, targetWin);
    }
  }
}
