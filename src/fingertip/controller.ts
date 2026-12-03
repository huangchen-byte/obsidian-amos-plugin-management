import { Notice, normalizePath, type App } from "obsidian";
import { FingertipPopover } from "./popover";
import { speakSmart, speakWithBrowser, stopAll } from "./tts";
import { extractLegacyFingertipPatch, type FingertipAccent, type FingertipConfig } from "./types";
import { translateYoudao } from "./youdao";

export const FINGERTIP_CONFLICT_PLUGIN_ID = "fingertip-translation";

interface HostInternals {
  plugins?: {
    enabledPlugins?: Set<string>;
  };
}

export interface FingertipHost {
  app: App;
  isStopped(): boolean;
  getFingertipConfig(): FingertipConfig;
  saveFingertipConfig(patch: Partial<FingertipConfig>): Promise<void>;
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

  constructor(private host: FingertipHost) {}

  private get app(): App {
    return this.host.app;
  }

  detectConflict(): string | null {
    const enabled = (this.app as unknown as HostInternals).plugins?.enabledPlugins;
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
        `检测到「${this.conflictId}」仍在启用，已暂停 Amos Extension Manager 的划词翻译，以免弹出重复悬浮窗。停用旧插件并重载后即可恢复。`,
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
      this.popover.hide();
      stopAll();
    }
  }

  playTTS(word: string, accent?: FingertipAccent, targetWin?: Window): void {
    const cfg = this.host.getFingertipConfig();
    const resolvedAccent = accent ?? cfg.accent;
    if (cfg.ttsService === "youdao") {
      speakSmart(word, resolvedAccent, targetWin);
    } else {
      speakWithBrowser(word, resolvedAccent, targetWin);
    }
  }

  dispose(): void {
    this.requestSeq++;
    for (const doc of [...this.docs.keys()]) {
      this.unwatchDocument(doc);
    }
    this.popover.hide();
    stopAll();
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
    const result = await translateYoudao(text);

    const cfg = this.host.getFingertipConfig();
    if (seq !== this.requestSeq || this.host.isStopped() || this.hasConflict() || !cfg.enabled) {
      return;
    }

    const speakLang = /[\u4e00-\u9fa5]/.test(text) ? "zh-CN" : "en";
    const targetWin = doc.defaultView ?? undefined;

    this.popover.show(doc, {
      text: result.translation || result.error || "翻译失败",
      originalText: text,
      speakLang,
      accent: cfg.accent,
      showPhonetic: cfg.showPhonetic,
      phoneticMode: cfg.phoneticMode,
      showCategory: cfg.showCategory,
      hasError: Boolean(result.error),
      x: rect.left + rect.width / 2,
      y: rect.top,
      meanings: result.meanings,
      phonetics: result.phonetics,
      categories: result.categories,
      phoneticSource: result.source,
      onPlayTTS: (word, accent) => this.playTTS(word, accent, targetWin),
    });

    if (cfg.autoPlayTTS && !result.error) {
      this.playTTS(text, cfg.accent, targetWin);
    }
  }
}
