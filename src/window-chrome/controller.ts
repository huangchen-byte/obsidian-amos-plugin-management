import { Notice, type App } from "obsidian";
import { record, type WindowConfig } from "../shared/types";
import {
  CONTENT_WIDTH_CLASSES,
  NAV_MODE_CLASSES,
  NAV_WIDTH_MAX,
  NAV_WIDTH_MIN,
  SETTINGS_MEMORY_KEY,
  WINDOW_DEFAULTS,
  applyNavWidthVar,
  clampNumber,
  clearChromeClasses,
  windowData,
} from "./config";

export interface WindowChromeHost {
  app: App;
  getDocuments(): Iterable<Document>;
}

interface PopoutWindowRecord {
  win?: { closed?: boolean };
}

interface SettingWindowInternals {
  popoutStorageKey?: string | null;
  popout?: PopoutWindowRecord | null;
  open?: (...args: unknown[]) => unknown;
  close?: (...args: unknown[]) => unknown;
  getPopoutWindow?: () => { closed?: boolean } | null;
  isInPopoutWindow?: () => boolean;
}

/**
 * Manages Obsidian settings popout window size memory and layout chrome classes/CSS vars.
 */
export class WindowChromeController {
  config: WindowConfig;
  private chromeApplied: { signature: string; docs: Document[] } | null = null;
  private pendingResetRestore = false;
  private disposed = false;
  private settingHooks: Array<() => void> = [];

  constructor(
    private host: WindowChromeHost,
    initialConfig?: unknown,
  ) {
    this.config = windowData(initialConfig);
  }

  allWindows(): Window[] {
    const wins: Window[] = typeof window === "undefined" ? [] : [window];
    const seen = new Set(wins);
    const walk = (node: unknown) => {
      if (!node || typeof node !== "object") return;
      const rec = node as { win?: Window; children?: unknown[] };
      if (rec.win && !seen.has(rec.win)) {
        seen.add(rec.win);
        wins.push(rec.win);
      }
      if (Array.isArray(rec.children)) for (const child of rec.children) walk(child);
    };
    try {
      walk((this.host.app.workspace as unknown as { floatingSplit?: unknown })?.floatingSplit);
    } catch {
      // Ignore host internal layout changes.
    }
    return wins;
  }

  windowDocuments(): Document[] {
    const docs = new Set<Document>();
    for (const doc of this.host.getDocuments()) if (!doc.defaultView?.closed) docs.add(doc);
    for (const win of this.allWindows()) if (win.document) docs.add(win.document);
    return [...docs];
  }

  apply(force = false): void {
    const config = this.config;
    const signature = `${config.contentWidth}|${config.navMode}|${config.navWidthPx}`;
    const docs = this.windowDocuments();
    const applied = this.chromeApplied;
    if (
      !force &&
      applied &&
      applied.signature === signature &&
      applied.docs.length === docs.length &&
      docs.every((doc) => applied.docs.includes(doc))
    ) {
      return;
    }
    const widthClass = CONTENT_WIDTH_CLASSES[config.contentWidth] || null;
    const navClass = NAV_MODE_CLASSES[config.navMode] || null;
    const navPx =
      config.navMode === "custom"
        ? clampNumber(config.navWidthPx, NAV_WIDTH_MIN, NAV_WIDTH_MAX, WINDOW_DEFAULTS.navWidthPx)
        : null;
    for (const doc of docs) {
      clearChromeClasses(doc.body);
      if (doc.body) {
        if (widthClass) doc.body.classList.add(widthClass);
        if (navClass) doc.body.classList.add(navClass);
      }
      applyNavWidthVar(doc, navPx);
    }
    this.chromeApplied = { signature, docs };
  }

  clear(): void {
    for (const doc of this.windowDocuments()) {
      clearChromeClasses(doc.body);
      applyNavWidthVar(doc, null);
    }
    this.chromeApplied = null;
  }

  private getSettingInternals(): SettingWindowInternals | null {
    return (this.host.app as unknown as { setting?: SettingWindowInternals }).setting ?? null;
  }

  private isSettingsPopoutOpen(setting: SettingWindowInternals): boolean {
    if (typeof setting.getPopoutWindow === "function") return Boolean(setting.getPopoutWindow());
    if (setting.popout) return !setting.popout.win?.closed;
    if (typeof setting.isInPopoutWindow === "function") return Boolean(setting.isInPopoutWindow());
    return false;
  }

  private restoreStorageKeyIfPending(setting: SettingWindowInternals): void {
    if (!this.pendingResetRestore || this.disposed) return;
    if (this.isSettingsPopoutOpen(setting)) return;
    this.pendingResetRestore = false;
    if (setting.popoutStorageKey === null || setting.popoutStorageKey === undefined) {
      setting.popoutStorageKey = SETTINGS_MEMORY_KEY;
    }
  }

  private installSettingHooks(setting: SettingWindowInternals): void {
    if (this.settingHooks.length > 0) return;
    // Wrapper preserves Obsidian's dynamic `this` while tracking reset state on controller.
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- Need controller reference inside host method wrapper.
    const owner = this;
    for (const name of ["open", "close"] as const) {
      const original = setting[name];
      if (typeof original !== "function") continue;
      const hadOwn = Object.prototype.hasOwnProperty.call(setting, name);
      const wrapped = function (this: unknown, ...args: unknown[]) {
        if (name === "open") {
          owner.restoreStorageKeyIfPending(setting);
          return Reflect.apply(original, this, args);
        }
        try {
          return Reflect.apply(original, this, args);
        } finally {
          owner.restoreStorageKeyIfPending(setting);
        }
      };
      setting[name] = wrapped;
      this.settingHooks.push(() => {
        if (setting[name] === wrapped) {
          if (hadOwn) setting[name] = original;
          else delete setting[name];
        }
      });
    }
  }

  applySettingsWindowMemory(): void {
    this.disposed = false;
    const setting = this.getSettingInternals();
    if (!setting) return;
    this.installSettingHooks(setting);
    if (!this.pendingResetRestore) setting.popoutStorageKey = SETTINGS_MEMORY_KEY;
    if (!this.host.app.loadLocalStorage(SETTINGS_MEMORY_KEY)) {
      this.host.app.saveLocalStorage(SETTINGS_MEMORY_KEY, {
        width: this.config.defaultWidth,
        height: this.config.defaultHeight,
      });
    }
  }

  resetSettingsWindowMemory(): void {
    this.host.app.saveLocalStorage(SETTINGS_MEMORY_KEY, {
      width: this.config.defaultWidth,
      height: this.config.defaultHeight,
    });
    const setting = this.getSettingInternals();
    if (setting && this.isSettingsPopoutOpen(setting) && setting.popoutStorageKey === SETTINGS_MEMORY_KEY) {
      this.installSettingHooks(setting);
      setting.popoutStorageKey = null;
      this.pendingResetRestore = true;
    }
    new Notice("设置窗口尺寸记忆已重置，重新打开设置窗口生效");
  }

  rememberedWindowSize(): { width: number; height: number } {
    const stored = this.host.app.loadLocalStorage(SETTINGS_MEMORY_KEY);
    const width = record(stored)
      ? clampNumber(stored.width, 400, 7680, this.config.defaultWidth)
      : this.config.defaultWidth;
    const height = record(stored)
      ? clampNumber(stored.height, 300, 4320, this.config.defaultHeight)
      : this.config.defaultHeight;
    return { width, height };
  }

  setConfig(patch: Partial<WindowConfig>): WindowConfig {
    this.config = windowData({ ...this.config, ...patch });
    this.apply(true);
    return this.config;
  }

  dispose(): void {
    this.disposed = true;
    this.pendingResetRestore = false;
    for (const restore of this.settingHooks.splice(0)) restore();
    const setting = this.getSettingInternals();
    if (setting?.popoutStorageKey === SETTINGS_MEMORY_KEY) setting.popoutStorageKey = null;
    this.clear();
  }
}
