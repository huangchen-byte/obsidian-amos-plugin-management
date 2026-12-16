import { Notice, Plugin, type App, type Modal, type PluginManifest } from "obsidian";
import { AquariumController, aquariumData, type AquariumConfig } from "./aquarium";
import { DataStore, parseData, type PluginData } from "./data";
import { FingertipController, fingertipData, type FingertipConfig } from "./fingertip";
import {
  GroupManager,
  PluginListEnhancer,
  applyGroupChange,
  applyGroupMove,
  managementData,
} from "./management";
import {
  NoteEditor,
  NotesGenerator,
  installedManifests,
  validText,
  type ActiveRun,
} from "./notes";
import { ReleaseNotesModal, ReleaseNotesStore, updateTargetOf, type ReleaseNotesMode } from "./release-notes";
import {
  SERVICES,
  assertOriginKeySafe,
  checkedSettings,
  fetchServiceModels as fetchModelsFromService,
  resolveApiKey,
  type ServiceId,
  type ServiceProfile,
} from "./services";
import { ChineseNotesSettings, type SettingsMode } from "./settings";
import {
  getAppPlugins,
  getAppSetting,
  getSettingDocument,
  isRecord,
  type InstalledManifestInfo,
  type ManagementConfig,
  type NoteEntry,
  type WindowConfig,
} from "./shared";
import { UiTranslatorController, type TranslatorHost } from "./ui-translator";
import { WindowChromeController } from "./window-chrome";

export default class PluginChineseNotes extends Plugin implements TranslatorHost {
  stopped = false;
  editors = new Set<Modal>();
  store!: DataStore;
  windowChrome!: WindowChromeController;
  notes!: NotesGenerator;
  listEnhancer!: PluginListEnhancer;
  releaseNotes!: ReleaseNotesStore;
  settingsTab!: ChineseNotesSettings;
  uiTranslator!: UiTranslatorController;
  fingertip!: FingertipController;
  aquarium!: AquariumController;
  private settingSyncTimers = new Set<number>();

  constructor(app: App, manifest: PluginManifest) {
    super(app, manifest);
    this.ensureComponents();
  }

  get data(): PluginData {
    return this.store.data;
  }

  set data(value: PluginData) {
    this.store.data = value;
  }

  get windowConfig(): WindowConfig {
    return this.windowChrome.config;
  }

  set windowConfig(value: WindowConfig) {
    this.windowChrome.config = value;
  }

  get activeRun(): ActiveRun | null {
    return this.notes.activeRun;
  }

  set activeRun(value: ActiveRun | null) {
    this.notes.activeRun = value;
  }

  private ensureComponents() {
    if (!this.store) {
      this.store = new DataStore({
        isStopped: () => this.stopped,
        saveData: (next) => this.saveData(next),
        onCommitted: () => {
          this.refreshAll();
          this.notifyUI();
        },
      });
    }
    if (!this.windowChrome) {
      this.windowChrome = new WindowChromeController(
        {
          app: this.app,
          getDocuments: () => this.listEnhancer?.documents.keys() ?? [],
          onSettingOpen: () => this.scheduleSettingSync(),
        },
        this.data.window,
      );
    }
    if (!this.releaseNotes) this.releaseNotes = new ReleaseNotesStore(this);
    if (!this.aquarium) {
      this.aquarium = new AquariumController({
        app: this.app,
        isStopped: () => this.stopped,
        getConfig: () => this.data.aquarium,
      });
    }
    if (!this.uiTranslator) this.uiTranslator = new UiTranslatorController(this);
    if (!this.fingertip) {
      this.fingertip = new FingertipController({
        app: this.app,
        isStopped: () => this.stopped,
        getFingertipConfig: () => this.data.fingertip,
        saveFingertipConfig: (patch) => this.saveFingertipConfig(patch),
        getActiveServiceContext: () => {
          const { id, profile } = this.getActiveService();
          try {
            const apiKey = resolveApiKey(id, profile, this.app.secretStorage, true);
            return { id, profile, apiKey };
          } catch (err) {
            return {
              id,
              profile,
              apiKey: "",
              configError: err instanceof Error ? err.message : String(err),
            };
          }
        },
      });
    }
    if (!this.notes) {
      this.notes = new NotesGenerator({
        app: this.app,
        getData: () => this.data,
        isStopped: () => this.stopped,
        isTranslatorBusy: () => Boolean(this.uiTranslator?.busyId),
        commit: (change) => this.commit(change),
        notifyUI: () => this.notifyUI(),
        onManifestsLoaded: (manifests) => {
          if (this.settingsTab) this.settingsTab.manifests = manifests;
        },
        installedManifests: () => this.installedManifests(),
      });
    }
    if (!this.listEnhancer) {
      this.listEnhancer = new PluginListEnhancer({
        app: this.app,
        getData: () => this.data,
        isStopped: () => this.stopped,
        installedManifests: () => this.installedManifests(),
        saveManagement: (change) => this.saveManagement(change),
        openGroupManager: () => this.openGroupManager(),
        openReleaseNotes: (id, mode) => this.openReleaseNotes(id, mode),
        openPluginSettings: (id) => this.openPluginSettings(id),
      });
    }
  }

  async onload(): Promise<void> {
    this.stopped = false;
    this.editors = new Set();
    this.ensureComponents();
    this.store.resetQueue();

    let hasSavedFingertip = false;
    try {
      const rawData = await this.loadData();
      hasSavedFingertip = isRecord(rawData) && isRecord(rawData.fingertip);
      this.data = parseData(rawData);
    } catch (error) {
      new Notice(`插件索引：${(error as Error).message}`, 10000);
      throw error;
    }

    this.windowChrome.setConfig(this.data.window);
    await this.uiTranslator.initStorage();
    await this.fingertip.initLegacyMigration(hasSavedFingertip);

    this.register(() => this.dispose());
    this.settingsTab = new ChineseNotesSettings(this.app, this);
    this.addSettingTab(this.settingsTab);

    this.windowChrome.applySettingsWindowMemory();
    this.windowChrome.apply(true);

    this.addCommand({
      id: "reset-settings-window-size",
      name: "重置设置窗口尺寸记忆",
      callback: () => this.resetSettingsWindowMemory(),
    });
    this.addCommand({
      id: "manage-translations",
      name: "管理插件汉化",
      callback: () => this.openSettings(false, "ui"),
    });
    this.addCommand({
      id: "toggle-ui",
      name: "暂停／恢复已保存汉化",
      callback: () => {
        void this.uiTranslator
          .toggleUiEnabled()
          .then((enabled) => {
            new Notice(enabled ? "界面汉化：已开启" : "界面汉化：已暂停");
          })
          .catch((e: unknown) => {
            new Notice(e instanceof Error ? e.message : String(e));
          });
      },
    });
    this.addCommand({
      id: "toggle-fingertip-translation",
      name: "开启／关闭划词查译",
      callback: () => {
        if (this.fingertip.hasConflict()) {
          new Notice(`请先停用旧版插件「${this.fingertip.conflictId}」并重载 Obsidian`);
          return;
        }
        const next = !this.data.fingertip.enabled;
        void this.saveFingertipConfig({ enabled: next })
          .then(() => {
            new Notice(next ? "划词查译：已开启" : "划词查译：已关闭");
          })
          .catch((e: unknown) => {
            new Notice(e instanceof Error ? e.message : String(e));
          });
      },
    });

    this.uiTranslator.start();
    this.fingertip.start();

    this.app.workspace.onLayoutReady(() => {
      if (this.stopped) return;
      this.watchDocument(this.app.workspace.containerEl.ownerDocument);
      this.app.workspace.iterateAllLeaves((leaf) => this.watchDocument(leaf.view.containerEl.ownerDocument));
      this.syncActiveDocument();
      this.windowChrome.apply(true);
      this.aquarium.sync();
    });

    // 空白标签页出现、被笔记替换或关闭时，挂载 / 销毁背景鲨鱼画布。
    this.registerEvent(this.app.workspace.on("layout-change", () => this.aquarium.sync()));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.aquarium.sync()));
    this.registerEvent(this.app.workspace.on("css-change", () => this.aquarium.refreshTheme()));

    // Settings can pop out without a WorkspaceWindow / window-open event.
    // Use the public activeDocument global to discover these focused windows.
    this.registerInterval(window.setInterval(() => this.syncActiveDocument(), 500));
    this.registerEvent(
      this.app.workspace.on("window-open", (_workspaceWindow, win) => {
        this.watchDocument(win.document);
        this.windowChrome.apply();
      }),
    );
    this.registerEvent(
      this.app.workspace.on("window-close", (_workspaceWindow, win) => {
        this.unwatchDocument(win.document);
      }),
    );
  }

  getUiEnabled(): boolean {
    return this.data?.uiEnabled !== false;
  }

  async setUiEnabled(enabled: boolean): Promise<void> {
    if (this.isBusy()) throw new Error("请先等待当前任务完成");
    await this.commit((data) => ({ ...data, uiEnabled: enabled }));
    this.uiTranslator?.stopSessions();
    this.uiTranslator?.refresh();
  }

  getActiveService(): { id: ServiceId; profile: ServiceProfile } {
    const id = this.data.settings.provider || "deepseek";
    const profile = { ...this.data.settings, provider: id };
    return { id, profile };
  }

  isBusy(): boolean {
    return Boolean(this.notes?.activeRun) || Boolean(this.uiTranslator?.busyId);
  }

  onTranslatorStateChange(): void {
    this.notifyUI();
  }

  private scheduleSettingSync(): void {
    if (this.stopped) return;
    this.syncActiveDocument();
    if (typeof window === "undefined") return;
    for (const delay of [0, 32]) {
      const timer = window.setTimeout(() => {
        this.settingSyncTimers.delete(timer);
        if (!this.stopped) this.syncActiveDocument();
      }, delay);
      this.settingSyncTimers.add(timer);
    }
  }

  syncActiveDocument(): void {
    if (this.stopped) return;
    if (typeof activeDocument !== "undefined") {
      this.watchDocument(activeDocument);
      this.uiTranslator?.watch(activeDocument);
    }
    const settingDoc = getSettingDocument(this.app);
    if (settingDoc) {
      this.watchDocument(settingDoc);
      this.uiTranslator?.watch(settingDoc);
    }
    for (const doc of this.listEnhancer.documents.keys()) {
      if (doc.defaultView?.closed) this.unwatchDocument(doc);
    }
    this.windowChrome.apply();
  }

  applyWindowChrome(force = false): void {
    this.windowChrome.apply(force);
  }

  resetSettingsWindowMemory(): void {
    this.windowChrome.resetSettingsWindowMemory();
  }

  rememberedWindowSize(): { width: number; height: number } {
    return this.windowChrome.rememberedWindowSize();
  }

  saveWindowConfig(patch: Partial<WindowConfig>): Promise<void> {
    const next = this.windowChrome.setConfig(patch);
    return this.commit((data) => ({ ...data, window: { ...next } }));
  }

  async saveFingertipConfig(patch: Partial<FingertipConfig>): Promise<void> {
    await this.commit((data) => ({
      ...data,
      fingertip: fingertipData({ ...data.fingertip, ...patch }),
    }));
    this.fingertip?.syncEnabled();
  }

  /** 拖动滑块时的即时预览：只更新内存与画面，不写盘。 */
  previewAquariumConfig(patch: Partial<AquariumConfig>): void {
    this.data = { ...this.data, aquarium: aquariumData({ ...this.data.aquarium, ...patch }) };
    this.aquarium.refresh();
  }

  async saveAquariumConfig(patch: Partial<AquariumConfig>): Promise<void> {
    await this.commit((data) => ({ ...data, aquarium: aquariumData({ ...data.aquarium, ...patch }) }));
    this.aquarium?.refresh();
  }

  commit(change: (data: PluginData) => PluginData): Promise<void> {
    return this.store.commit(change);
  }

  saveNote(id: string, note: NoteEntry | null): Promise<void> {
    if (note === null && this.notes.activeRun?.currentId === id) this.cancelTask();
    return this.commit((data) => {
      const entries = Object.assign(Object.create(null), data.entries);
      if (note === null) delete entries[id];
      else entries[id] = { alias: validText(note.alias, "alias"), description: validText(note.description, "description") };
      const cache = Object.assign(Object.create(null), data.cache);
      if (note === null) delete cache[id];
      return { ...data, entries, cache };
    });
  }

  notifyUI(): void {
    this.settingsTab?.refreshUI();
  }

  isAIReady(): boolean {
    return this.notes.isAIReady();
  }

  openSettings(configure = false, targetMode?: SettingsMode): void {
    const settings = getAppSetting(this.app);
    if (typeof settings?.open !== "function" || typeof settings.openTabById !== "function") {
      new Notice("请从设置中打开“Amos Extension Manager”");
      return;
    }
    if (targetMode) this.settingsTab?.setMode(targetMode);
    settings.open();
    settings.openTabById(this.manifest.id);
    if (targetMode) this.settingsTab?.setMode(targetMode);
    if (configure) this.settingsTab?.openConfiguration();
  }

  openPluginSettings(id: string): void {
    const settings = getAppSetting(this.app);
    if (typeof settings?.openTabById !== "function") {
      new Notice("当前 Obsidian 版本不支持直接打开插件设置页");
      return;
    }
    try {
      settings.open?.();
      settings.openTabById(id);
    } catch {
      new Notice(`无法打开 ${id} 的设置页`);
    }
  }

  openReleaseNotes(id: string, mode: ReleaseNotesMode = "update"): void {
    const target = updateTargetOf(this.app, id);
    const manifests = getAppPlugins(this.app)?.manifests;
    const manifest = manifests?.[id];
    const name = manifest?.name || id;
    const installedVersion = this.listEnhancer.managementCatalog?.get(id)?.version || manifest?.version || "";
    if (target?.repo) this.releaseNotes.rememberRepo(id, target.repo);
    if (mode === "history") {
      new ReleaseNotesModal(this, {
        id,
        name,
        repo: target?.repo,
        installedVersion,
        authorUrl: manifest?.authorUrl,
        mode: "history",
      }).open();
      return;
    }
    if (!target) {
      new Notice("暂未拿到该插件的仓库信息，请先点「检查更新」，或到 GitHub 直接查看");
      return;
    }
    if (!target.version) {
      new Notice("暂不知道该更新到哪个版本，请先点「检查更新」");
      return;
    }
    new ReleaseNotesModal(this, { id, name, repo: target.repo, version: target.version, installedVersion }).open();
  }

  openNoteEditor(id: string, originalName: string): void {
    const existing = [...this.editors].find((editor) => editor instanceof NoteEditor && editor.pluginId === id);
    if (existing) return;
    const editor = new NoteEditor(this, id, originalName);
    this.editors.add(editor);
    editor.open();
  }

  private openGroupManager(): void {
    if ([...this.editors].some((editor) => editor instanceof GroupManager)) return;
    const editor = new GroupManager(this);
    this.editors.add(editor);
    editor.open();
  }

  async saveServiceProfile(id: ServiceId, profile: ServiceProfile): Promise<void> {
    if (this.isBusy()) throw new Error("已有任务正在进行，请稍候");
    const checked = checkedSettings({ ...profile, provider: id });
    if (SERVICES[id].kind === "ai" && !checked.endpoint) {
      throw new Error("请填写完整的服务地址。");
    }
    const previous = this.data.profiles[id] ?? (this.data.settings.provider === id ? this.data.settings : undefined);
    assertOriginKeySafe(previous, checked);
    await this.commit((data) => ({
      ...data,
      settings: checked,
      connection: null,
      profiles: Object.assign(Object.create(null), data.profiles, { [id]: { ...checked } }),
    }));
  }

  fetchServiceModels(id: ServiceId, profile: ServiceProfile): Promise<string[]> {
    if (this.stopped) return Promise.reject(new Error("插件已卸载"));
    return fetchModelsFromService(id, profile, this.app.secretStorage);
  }

  testServiceConnection(id: ServiceId, profile: ServiceProfile): Promise<string> {
    return this.notes.testServiceConnection(id, profile);
  }

  noteSource(id: string): string {
    return this.notes.noteSource(id);
  }

  cancelTask(): void {
    this.notes?.cancelTask();
  }

  installedManifests(): Promise<InstalledManifestInfo[]> {
    return installedManifests(this.app);
  }

  generateOne(id: string, mode: "translation" | "ai") {
    return this.notes.generateOne(id, mode);
  }

  generateBatch(mode: "translation" | "ai", progress: (text: string) => void = () => {}) {
    return this.notes.generateBatch(mode, progress);
  }

  saveManagement(change: (current: ManagementConfig) => ManagementConfig): Promise<void> {
    return this.commit((data) => {
      const previous = data.management;
      let next = change(previous);
      if (next !== previous && next.hideDisabled !== previous.hideDisabled && next.statusFilter === previous.statusFilter) {
        next = { ...next, statusFilter: next.hideDisabled ? "enabled" : "all" };
      }
      return { ...data, management: managementData(next) };
    });
  }

  changeGroup(id: string | null, name: string | null): Promise<void> {
    return this.saveManagement((current) => applyGroupChange(current, id, name));
  }

  moveGroup(id: string, delta: number): Promise<void> {
    return this.saveManagement((current) => applyGroupMove(current, id, delta));
  }

  watchDocument(doc: Document): void {
    this.listEnhancer.watchDocument(doc);
    this.fingertip?.watchDocument(doc);
  }

  unwatchDocument(doc: Document): void {
    this.listEnhancer.unwatchDocument(doc);
    this.fingertip?.unwatchDocument(doc);
  }

  refreshAll(): void {
    this.listEnhancer?.refreshAll();
  }

  dispose(): void {
    this.stopped = true;
    if (typeof window !== "undefined") {
      for (const timer of this.settingSyncTimers) window.clearTimeout(timer);
    }
    this.settingSyncTimers.clear();
    this.cancelTask();
    this.uiTranslator?.dispose();
    this.fingertip?.dispose();
    this.aquarium?.dispose();
    for (const editor of [...this.editors]) editor.close();
    this.listEnhancer?.dispose();
    this.windowChrome?.dispose();
  }
}
