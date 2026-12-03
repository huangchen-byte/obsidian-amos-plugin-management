import {
  FileSystemAdapter,
  Notice,
  normalizePath,
  type App,
  type Plugin,
  type PluginManifest,
} from "obsidian";
import {
  engineConfig,
  resolveApiKey,
  serviceTransport,
  type ServiceId,
  type ServiceProfile,
} from "../services";
import type { Transport } from "./core";
import { Catalog, type Pack } from "./catalog";
import { defaultClock, type Clock } from "./clock";
import { translatePluginJob, translateThemeJob } from "./job-runner";
import { detectInterfaceLanguage, type LanguageResult } from "./language";
import { LocalUi, collectUiLabels } from "./local-ui";
import { chatLabels, chatText, settingsLabels, settingsText } from "./settings-adapters";
import { readLegacyDesktopTranslations, vaultTranslationFiles, type TranslationFiles } from "./storage";
import { ThemeUi, extractTheme, styleSettingsId, themeId, type ThemeSource } from "./theme-settings";
import { viewOwner, type UiEntry } from "./ui-context";

export const CONFLICT_PLUGIN_IDS = ["chinese-ui-translator", "bilingual-assistant"] as const;
const TARGET_LANGUAGE = "简体中文";

interface HostInternals {
  customCss?: { theme?: string };
  setting?: {
    activeTab?: { id: string; containerEl: HTMLElement };
    modalEl?: HTMLElement;
    open?: () => void;
    close?: () => void;
    openTabById?: (id: string) => void;
  };
  plugins: {
    manifests: Record<string, PluginManifest & { dir?: string }>;
    enabledPlugins?: Set<string>;
    plugins?: Record<string, unknown>;
  };
}

export interface TranslatorHost {
  app: App;
  manifest: PluginManifest;
  getUiEnabled(): boolean;
  setUiEnabled(enabled: boolean): Promise<void>;
  getActiveService(): { id: ServiceId; profile: ServiceProfile };
  isBusy(): boolean;
  onTranslatorStateChange(): void;
}

export class UiTranslatorController {
  catalog!: Catalog;
  private files!: TranslationFiles;
  busyId = "";
  progress = "";
  conflictId: string | null = null;
  importedCount = 0;

  private job?: AbortController;
  private closed = false;
  private stopped = false;
  private docs = new Map<Document, MutationObserver>();
  private sessions = new Map<HTMLElement, { id: string; session: LocalUi }>();
  private hooks: (() => void)[] = [];
  private timer?: () => void;
  private clock: Clock = defaultClock;
  private catalogReady = false;
  private themeUi!: ThemeUi;
  private theme?: ThemeSource;
  private themeRevision = 0;
  private themeLoading = "";
  private languages = new Map<string, Promise<LanguageResult>>();
  private observedLabels = new Map<string, Set<string>>();
  private observedContexts = new Map<string, Map<string, UiEntry>>();

  constructor(private hostPlugin: Plugin & TranslatorHost) {}

  private get app() {
    return this.hostPlugin.app;
  }

  private get internals() {
    return this.app as unknown as HostInternals;
  }

  hasConflict(): boolean {
    return Boolean(this.conflictId);
  }

  detectConflict(): string | null {
    const enabled = this.internals.plugins?.enabledPlugins;
    if (!enabled) return null;
    for (const id of CONFLICT_PLUGIN_IDS) {
      if (id !== this.hostPlugin.manifest.id && enabled.has(id)) return id;
    }
    return null;
  }

  currentThemeName(): string {
    return this.internals.customCss?.theme || "";
  }

  async readTheme(): Promise<ThemeSource> {
    const name = this.currentThemeName();
    if (!name) throw new Error("当前使用默认主题，没有主题配置可汉化");
    if (name === "." || name === ".." || /[\\/:]/.test(name)) throw new Error("主题目录名称无效");
    const path = `${this.app.vault.configDir}/themes/${name}/theme.css`;
    const source = await this.app.vault.adapter.read(path);
    if (name !== this.currentThemeName()) throw new Error("当前主题已切换，请重试");
    return extractTheme(source, name, path);
  }

  private async loadTheme() {
    const revision = ++this.themeRevision;
    this.themeUi?.stop();
    this.theme = undefined;
    this.themeLoading = this.currentThemeName();
    try {
      const theme = await this.readTheme();
      if (!this.stopped && revision === this.themeRevision) this.theme = theme;
    } catch {
      // No supported theme: keep its original UI. The explicit action reports errors.
    }
    if (!this.stopped && revision === this.themeRevision) {
      this.refresh();
      this.hostPlugin.onTranslatorStateChange();
    }
  }

  private rememberSettings() {
    if (this.hasConflict()) return;
    const tab = this.internals.setting?.activeTab;
    if (
      this.closed ||
      !tab?.containerEl?.isConnected ||
      tab.id === this.hostPlugin.manifest.id ||
      tab.id === styleSettingsId
    ) {
      return;
    }
    const manifest = this.internals.plugins?.manifests?.[tab.id];
    if (!manifest) return;
    const key = tab.id + "@" + manifest.version;
    const saved = this.observedLabels.get(key) || new Set<string>();
    const session = this.sessions.get(tab.containerEl)?.session;
    const entries = this.observedContexts.get(key) || new Map<string, UiEntry>();
    const remember = (entry: UiEntry) => {
      if (entries.size < 3000) entries.set(JSON.stringify([entry.text, entry.role]), entry);
    };
    const collected = session
      ? session.collect(this.names(), remember)
      : collectUiLabels(tab.containerEl, this.names(), undefined, undefined, remember, settingsLabels(tab.id));
    for (const label of collected) {
      if (saved.size >= 3000) break;
      saved.add(label);
    }
    this.observedContexts.set(key, entries);
    this.observedLabels.set(key, saved);
  }

  manifests() {
    const all = Object.values(this.internals.plugins?.manifests || {});
    return all
      .filter(
        (m) =>
          m.id !== this.hostPlugin.manifest.id &&
          !CONFLICT_PLUGIN_IDS.includes(m.id as (typeof CONFLICT_PLUGIN_IDS)[number]),
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  names() {
    return new Set(this.manifests().flatMap((m) => [m.name, m.id]));
  }

  async englishPlugins() {
    const manifests = this.manifests();
    const names = this.names();
    const visible: typeof manifests = [];
    let chinese = 0;
    let unknown = 0;
    for (const manifest of manifests) {
      if (this.stopped) break;
      if (this.catalog.get(manifest.id, TARGET_LANGUAGE)) {
        visible.push(manifest);
        continue;
      }
      const key = manifest.id + "@" + manifest.version;
      let job = this.languages.get(key);
      if (!job) {
        job = (async () => {
          try {
            const source = await this.app.vault.adapter.read(
              `${manifest.dir || `${this.app.vault.configDir}/plugins/${manifest.id}`}/main.js`,
            );
            return await detectInterfaceLanguage(source, names);
          } catch {
            return { kind: "unknown" as const, english: 0, chinese: 0 };
          }
        })();
        this.languages.set(key, job);
      }
      const result = await job;
      if (result.kind === "english" || (result.kind === "unknown" && this.observedLabels.get(key)?.size)) {
        visible.push(manifest);
      } else if (result.kind === "chinese") {
        chinese++;
      } else {
        unknown++;
      }
    }
    return { visible, chinese, unknown };
  }

  async initStorage(legacyBaseDir?: string): Promise<void> {
    const { adapter, configDir } = this.app.vault;
    const pluginDir = normalizePath(
      this.hostPlugin.manifest.dir || `${configDir}/plugins/${this.hostPlugin.manifest.id}`,
    );
    this.files = vaultTranslationFiles(adapter, pluginDir);
    this.catalog = new Catalog(this.files);
    this.themeUi = new ThemeUi(this.catalog, this.clock);
    try {
      const existed = await this.catalog.load();
      this.catalogReady = true;
      if (!existed && adapter instanceof FileSystemAdapter) {
        const legacyRaw = await readLegacyDesktopTranslations(adapter.getBasePath(), legacyBaseDir);
        if (legacyRaw) {
          this.importedCount = await this.catalog.importRaw(legacyRaw);
        }
      }
    } catch {
      new Notice("界面汉化词典读取失败，已保留原文件并暂停写入");
    }
  }

  start(): void {
    this.conflictId = this.detectConflict();
    if (this.conflictId) {
      new Notice(
        `检测到「${this.conflictId}」仍在启用，已暂停 Amos Extension Manager 的界面汉化，以免重复改写界面。停用旧插件并重载后即可恢复。`,
        10000,
      );
      return;
    }
    this.watchLifecycle();
    void this.loadTheme();
    this.hostPlugin.registerEvent(
      this.app.workspace.on("css-change", () => {
        void this.loadTheme();
      }),
    );
    this.hostPlugin.registerEvent(this.app.workspace.on("layout-change", () => this.schedule()));
    this.hostPlugin.registerEvent(
      this.app.workspace.on("window-open", (_leaf, win) => {
        this.watch(win.document);
        this.schedule();
      }),
    );
    this.hostPlugin.registerEvent(
      this.app.workspace.on("window-close", (_leaf, win) => this.release(win.document)),
    );
    this.app.workspace.onLayoutReady(() => {
      if (!this.stopped && !this.hasConflict()) {
        this.watch(this.app.workspace.containerEl.ownerDocument);
        this.refresh();
      }
    });
  }

  private watchLifecycle() {
    const setting = this.internals.setting;
    if (!setting) return;
    // Wrapper must preserve the host method's dynamic this while retaining its plugin owner.
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- Preserve the host method dynamic receiver and plugin owner separately.
    const owner = this;
    for (const name of ["open", "close", "openTabById"] as const) {
      const original = setting[name];
      if (typeof original !== "function") continue;
      const wrapped = function (this: unknown, ...args: unknown[]) {
        owner.rememberSettings();
        if (name === "close") {
          owner.closed = true;
          const doc = setting.activeTab?.containerEl?.ownerDocument || setting.modalEl?.ownerDocument;
          if (doc && doc !== owner.app.workspace.containerEl.ownerDocument) owner.release(doc);
          else owner.stopSessions();
        }
        const result: unknown = Reflect.apply(original, this, args);
        if (name === "open") owner.closed = false;
        owner.schedule();
        return result;
      };
      (setting as Record<string, unknown>)[name] = wrapped;
      this.hooks.push(() => {
        if (setting[name] === wrapped) (setting as Record<string, unknown>)[name] = original;
      });
    }
  }

  watch(doc: Document) {
    if (this.stopped || this.hasConflict() || !doc?.body || this.docs.has(doc) || !doc.defaultView) return;
    const observer = new doc.defaultView.MutationObserver((records) => {
      const relevant = records.some((r) => {
        const el = r.target.nodeType === 1 ? (r.target as Element) : r.target.parentElement;
        if (el?.closest("[data-ba-ignore]")) return false;
        return [...r.addedNodes, ...r.removedNodes].some((n) => n.nodeType === 1);
      });
      if (relevant) this.schedule();
    });
    observer.observe(doc.body, { childList: true, subtree: true });
    this.docs.set(doc, observer);
  }

  release(doc: Document) {
    this.themeUi?.release(doc);
    for (const [root, record] of this.sessions) {
      if (root.ownerDocument === doc) {
        record.session.stop();
        this.sessions.delete(root);
      }
    }
    this.docs.get(doc)?.disconnect();
    this.docs.delete(doc);
  }

  schedule() {
    if (this.stopped || this.hasConflict() || this.timer) return;
    this.timer = this.clock.set(() => {
      this.timer = undefined;
      this.refresh();
    }, 100);
  }

  stopSessions() {
    this.themeUi?.stop();
    this.sessions.forEach((r) => r.session.stop());
    this.sessions.clear();
  }

  refresh() {
    if (this.stopped || this.hasConflict()) return;
    if (this.themeLoading !== this.currentThemeName()) void this.loadTheme();
    this.rememberSettings();
    const roots = new Map<HTMLElement, string>();
    const tab = this.internals.setting?.activeTab;
    if (!this.closed && tab?.containerEl?.isConnected) {
      this.watch(tab.containerEl.ownerDocument);
      if (tab.id !== this.hostPlugin.manifest.id && this.internals.plugins?.manifests?.[tab.id]) {
        roots.set(tab.containerEl, tab.id);
      }
    }
    const owners = new Map<HTMLElement, string>();
    const installed = new Set(this.manifests().map((m) => m.id));
    this.app.workspace.iterateAllLeaves((leaf) => {
      this.watch(leaf.view.containerEl.ownerDocument);
      const id = viewOwner(leaf.view, this.internals.plugins?.plugins || {}, installed);
      const root =
        leaf.view.containerEl.closest<HTMLElement>(".workspace-leaf-content[data-type]") ||
        leaf.view.containerEl.querySelector<HTMLElement>(".workspace-leaf-content[data-type]");
      if (id && root) owners.set(root, id);
    });
    for (const doc of this.docs.keys()) {
      doc.querySelectorAll<HTMLElement>(".menu:not(.suggestion-container)").forEach((root) => roots.set(root, ""));
      // Dialog ownership is unknown: use only unambiguous saved labels, as for menus.
      doc.querySelectorAll<HTMLElement>('.modal:not(.mod-settings),[role="dialog"]').forEach((root) => {
        if (
          root.querySelector(".vertical-tab-content-container") ||
          root.querySelector("[data-ba-ignore]") ||
          root.classList.contains("pzn-modal") ||
          [...roots.keys()].some((existing) => root.contains(existing) || existing.contains(root))
        ) {
          return;
        }
        roots.set(root, "");
      });
      // Only explicit controls in custom plugin views; never Markdown or file titles.
      const builtin = new Set([
        "markdown",
        "file-explorer",
        "search",
        "backlink",
        "outgoing-link",
        "tag",
        "outline",
        "canvas",
        "graph",
        "localgraph",
        "bookmarks",
        "empty",
        "pdf",
        "image",
        "audio",
        "video",
      ]);
      doc.querySelectorAll<HTMLElement>(".workspace-leaf-content[data-type]").forEach((root) => {
        if (!builtin.has(root.dataset.type || "")) roots.set(root, owners.get(root) || "");
      });
    }
    if (!this.hostPlugin.getUiEnabled()) roots.clear();
    for (const [root, id] of roots) {
      if (!id && [...roots].some(([parent, owner]) => owner && parent !== root && parent.contains(root))) {
        roots.delete(root);
      }
    }
    const names = this.names();
    for (const [root, record] of this.sessions) {
      if (!root.isConnected || !roots.has(root) || roots.get(root) !== record.id) {
        record.session.stop();
        this.sessions.delete(root);
      }
    }
    for (const [root, id] of roots) {
      if (!this.sessions.has(root)) {
        this.sessions.set(root, {
          id,
          session: new LocalUi(
            root,
            (text, role) => this.catalog.lookup(text, TARGET_LANGUAGE, id || undefined, names, installed, role),
            this.clock,
            root === tab?.containerEl ? settingsLabels(id) : chatLabels(id, root.dataset.type || ""),
            root === tab?.containerEl
              ? (text, el) =>
                  this.catalog.get(id, TARGET_LANGUAGE)?.enabled ? settingsText(id, text, el) : undefined
              : (text) =>
                  this.catalog.get(id, TARGET_LANGUAGE)?.enabled
                    ? chatText(id, root.dataset.type || "", text)
                    : undefined,
            id === styleSettingsId ? (el) => !el.closest(".style-settings-container,.style-settings-heading") : undefined,
          ),
        });
      }
    }
    this.themeUi?.refresh(
      [...roots].filter(([, id]) => id === styleSettingsId).map(([root]) => root),
      this.theme?.name === this.currentThemeName() ? this.theme : undefined,
      TARGET_LANGUAGE,
    );
  }

  async toggleUiEnabled(): Promise<boolean> {
    if (this.hasConflict()) {
      throw new Error(`请先停用「${this.conflictId}」后重载，再开启界面汉化`);
    }
    if (this.busyId || this.hostPlugin.isBusy()) throw new Error("请先等待当前任务完成");
    const next = !this.hostPlugin.getUiEnabled();
    await this.hostPlugin.setUiEnabled(next);
    this.stopSessions();
    this.refresh();
    return next;
  }

  async setEnabled(id: string, enabled: boolean) {
    if (this.hasConflict()) throw new Error(`请先停用「${this.conflictId}」后再操作`);
    if (!this.catalogReady) throw new Error("词典尚未正常加载");
    if (this.busyId || this.hostPlugin.isBusy()) throw new Error("请先等待当前汉化完成");
    const pack = this.catalog.get(id, TARGET_LANGUAGE);
    if (!pack) return;
    await this.catalog.save({ ...pack, enabled });
    this.stopSessions();
    this.refresh();
    this.hostPlugin.onTranslatorStateChange();
  }

  cancel() {
    this.job?.abort();
  }

  private resolveTransport(): {
    serviceId: ServiceId;
    config: ReturnType<typeof engineConfig>;
    transport: Transport;
  } {
    const { id, profile } = this.hostPlugin.getActiveService();
    const apiKey = resolveApiKey(id, profile, this.app.secretStorage, true);
    const config = engineConfig(id, profile, apiKey);
    return { serviceId: id, config, transport: serviceTransport(id, profile, apiKey) };
  }

  getPack(id: string): Pack | undefined {
    return this.catalog?.get(id, TARGET_LANGUAGE);
  }

  async translateTheme(onProgress: (s: string) => void = () => {}) {
    if (this.hasConflict()) throw new Error(`请先停用「${this.conflictId}」后再汉化`);
    if (this.busyId || this.hostPlugin.isBusy()) throw new Error("已有任务正在进行");
    if (!this.catalogReady) throw new Error("请先检查词典文件");
    const name = this.currentThemeName();
    if (!this.internals.plugins?.plugins?.[styleSettingsId]) {
      throw new Error("请先安装并启用 Style Settings");
    }
    if (!name) throw new Error("当前使用默认主题，没有主题配置可汉化");
    const { serviceId, config, transport } = this.resolveTransport();
    const abort = new AbortController();
    this.job = abort;
    this.busyId = themeId(name);
    this.hostPlugin.onTranslatorStateChange();
    const report = (s: string) => {
      this.progress = s;
      onProgress(s);
    };
    try {
      const result = await translateThemeJob({
        host: {
          app: this.app,
          files: this.files,
          catalog: this.catalog,
          clock: this.clock,
          signal: abort.signal,
          isStopped: () => this.stopped,
          report,
        },
        serviceId,
        config,
        transport,
        themeName: name,
        currentThemeName: () => this.currentThemeName(),
        readTheme: () => this.readTheme(),
        hasStyleSettings: Boolean(this.internals.plugins?.plugins?.[styleSettingsId]),
      });
      this.themeRevision++;
      this.theme = result.theme;
      this.themeLoading = name;
      this.stopSessions();
      this.refresh();
      return { total: result.total, translated: result.translated };
    } finally {
      this.busyId = "";
      this.job = undefined;
      this.hostPlugin.onTranslatorStateChange();
    }
  }

  async translatePlugin(id: string, onProgress: (s: string) => void = () => {}) {
    if (this.hasConflict()) throw new Error(`请先停用「${this.conflictId}」后再汉化`);
    if (this.busyId || this.hostPlugin.isBusy()) throw new Error("已有任务正在进行");
    if (!this.catalogReady) throw new Error("词典尚未正常加载");
    const manifest = this.internals.plugins?.manifests?.[id];
    if (!manifest || id === this.hostPlugin.manifest.id) throw new Error("未找到目标插件");
    const { serviceId, config, transport } = this.resolveTransport();
    if (!config.endpoint || !config.model) throw new Error("请先保存翻译服务地址和模型");
    const abort = new AbortController();
    this.job = abort;
    this.busyId = id;
    this.hostPlugin.onTranslatorStateChange();
    const report = (s: string) => {
      this.progress = s;
      onProgress(s);
    };
    try {
      const result = await translatePluginJob({
        host: {
          app: this.app,
          files: this.files,
          catalog: this.catalog,
          clock: this.clock,
          signal: abort.signal,
          isStopped: () => this.stopped,
          report,
        },
        pluginId: id,
        manifest,
        names: this.names(),
        observedLabels: this.observedLabels.get(id + "@" + manifest.version),
        observedContexts: this.observedContexts.get(id + "@" + manifest.version),
        rememberSettings: () => this.rememberSettings(),
        serviceId,
        config,
        transport,
      });
      this.stopSessions();
      this.refresh();
      return result;
    } finally {
      this.busyId = "";
      this.job = undefined;
      this.hostPlugin.onTranslatorStateChange();
    }
  }

  dispose() {
    this.stopped = true;
    this.job?.abort();
    this.timer?.();
    this.docs.forEach((o) => o.disconnect());
    this.docs.clear();
    this.stopSessions();
    this.hooks.forEach((f) => f());
    this.hooks = [];
  }
}
