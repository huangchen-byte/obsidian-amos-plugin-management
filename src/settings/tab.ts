import { PluginSettingTab, type App, type SettingDefinitionItem } from "obsidian";
import { analyzePluginNote } from "../notes";
import {
  defaultProfile,
  inferProvider,
  providerFor,
  type ServiceId,
  type ServiceProfile,
} from "../services";
import { createButton, element, type InstalledManifestInfo } from "../shared";
import { renderAquariumPanel } from "./aquarium-panel";
import {
  createCard,
  createCollapsibleCard,
  createCollapsibleSection,
  createStatusCard,
} from "./components";
import { renderFingertipPanel } from "./fingertip-panel";
import {
  refreshNotesPanel,
  renderNotesPanel,
  type NotesFilterMode,
  type NotesPanelRefs,
} from "./notes-panel";
import { renderServicePanel } from "./service-panel";
import type { SettingsMode, SettingsPanelContext, SettingsTabHost } from "./types";
import { renderUiPanel, type UiFilterMode } from "./ui-panel";
import { renderWindowPanel } from "./window-panel";

interface SettingsRefs extends NotesPanelRefs {
  root: HTMLElement;
  tabs: HTMLElement;
  leads: Record<SettingsMode, HTMLElement>;
  panels: Record<SettingsMode, HTMLElement>;
  tabButtons: Record<SettingsMode, HTMLButtonElement>;
  serviceSummary?: HTMLElement;
  renderService?: () => void;
  renderUiTheme?: () => void;
  renderUiPlugins?: () => void;
  renderFingertip?: () => void;
}

export class ChineseNotesSettings extends PluginSettingTab {
  owner: SettingsTabHost;
  currentProvider: ServiceId;
  drafts = new Map<ServiceId, ServiceProfile>();
  models = new Map<ServiceId, string[]>();
  manual = new Set<ServiceId>();
  opened = new Map<string, boolean>();
  uiQuery = "";
  uiFilter: UiFilterMode = "auto";
  notesQuery = "";
  notesFilter: NotesFilterMode = "auto";
  notesMessage = "";
  notesError = false;
  manifests: InstalledManifestInfo[] | null = null;
  mode: SettingsMode = "service";
  serviceBusy = false;
  serviceFeedback = "";
  refs: SettingsRefs | null = null;
  private tabsResizeObserver: ResizeObserver | null = null;

  constructor(app: App, plugin: SettingsTabHost) {
    super(app, plugin);
    this.owner = plugin;
    this.currentProvider = plugin.data.settings.provider || inferProvider(plugin.data.settings.endpoint);
    for (const [id, value] of Object.entries(plugin.data.profiles || {})) {
      if (value) this.drafts.set(id as ServiceId, { ...value });
    }
    if (plugin.data.settings.endpoint || plugin.data.settings.secretId) {
      this.drafts.set(this.currentProvider, { ...plugin.data.settings });
    }
  }

  getDraft(id: ServiceId = this.currentProvider): ServiceProfile {
    if (!this.drafts.has(id)) {
      const saved = this.owner.data.profiles?.[id];
      const base = saved ? { ...saved } : defaultProfile(id);
      this.drafts.set(id, base);
    }
    return this.drafts.get(id)!;
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        name: "",
        render: (setting) => {
          setting.settingEl.classList.add("pzn-settings-shell");
          const settingGroup = setting.settingEl.closest?.(".setting-group");
          const settingItems = setting.settingEl.closest?.(".setting-items");
          settingGroup?.classList.add("pzn-settings-group");
          settingItems?.classList.add("pzn-settings-items");
          const root = element(setting.settingEl.ownerDocument, "div", "pzn-settings");
          setting.settingEl.append(root);
          this.renderPage(root);
          return () => {
            if (this.refs?.root === root) {
              this.disconnectTabsObserver();
              this.refs = null;
            }
            settingGroup?.classList.remove("pzn-settings-group");
            settingItems?.classList.remove("pzn-settings-items");
            root.remove();
          };
        },
      },
    ];
  }

  hide(): void {
    this.disconnectTabsObserver();
  }

  setMode(mode: SettingsMode): void {
    if (!["service", "ui", "notes", "fingertip", "window", "aquarium"].includes(mode)) return;
    this.mode = mode;
    this.refreshUI();
    this.centerActiveTab(true);
  }

  private disconnectTabsObserver(): void {
    this.tabsResizeObserver?.disconnect();
    this.tabsResizeObserver = null;
  }

  /**
   * Keeps the active mode tab horizontally visible and centered inside narrow scroll containers.
   */
  private centerActiveTab(smooth = false): void {
    const r = this.refs;
    if (!r?.root.isConnected) return;
    const tabs = r.tabs;
    const activeTab = r.tabButtons[this.mode];
    if (!tabs || !activeTab) return;
    const maxScroll = Math.max(0, tabs.scrollWidth - tabs.clientWidth);
    if (maxScroll <= 1) {
      if (tabs.scrollLeft !== 0) tabs.scrollLeft = 0;
      return;
    }
    const tabsRect = tabs.getBoundingClientRect();
    const btnRect = activeTab.getBoundingClientRect();
    const rawTarget =
      tabsRect.width > 0 && btnRect.width > 0
        ? tabs.scrollLeft + (btnRect.left - tabsRect.left) - (tabsRect.width - btnRect.width) / 2
        : activeTab.offsetLeft - (tabs.clientWidth - activeTab.offsetWidth) / 2;
    const targetLeft = Math.min(maxScroll, Math.max(0, Math.round(rawTarget)));
    if (smooth && typeof tabs.scrollTo === "function") {
      tabs.scrollTo({ left: targetLeft, behavior: "smooth" });
    } else {
      tabs.scrollLeft = targetLeft;
    }
  }

  openConfiguration(): void {
    if (!this.refs) return;
    this.setMode("service");
    this.refs.panels.service.querySelector("select")?.focus();
  }

  private panelContext(): SettingsPanelContext {
    return {
      owner: this.owner,
      section: (el, id, title, description, initial = false) =>
        createCollapsibleSection(el, this.opened, id, title, description, initial),
      card: (el, title, description = "") => createCard(el, title, description),
      collapsibleCard: (el, id, title, description = "", initial = true) =>
        createCollapsibleCard(el, this.opened, id, title, description, initial),
      statusCard: (el) => createStatusCard(el),
      refreshUI: () => this.refreshUI(),
    };
  }

  renderPage(root: HTMLElement): void {
    this.disconnectTabsObserver();
    const doc = root.ownerDocument;
    root.replaceChildren();
    root.dataset.baIgnore = "";
    root.classList.add("pzn-settings");

    const tabs = element(doc, "div", "pzn-mode-tabs");
    tabs.setAttribute("role", "tablist");
    const panels = {} as Record<SettingsMode, HTMLElement>;
    const tabButtons = {} as Record<SettingsMode, HTMLButtonElement>;
    const leads = {} as Record<SettingsMode, HTMLElement>;
    const modes: Array<[SettingsMode, string]> = [
      ["service", "AI引擎配置"],
      ["ui", "插件界面汉化"],
      ["notes", "插件译注"],
      ["fingertip", "划词查译"],
      ["window", "设置窗口布局"],
      ["aquarium", "背景鲨鱼"],
    ];

    for (const [index, [mode, title]] of modes.entries()) {
      const tab = createButton(doc, title, () => this.setMode(mode), "pzn-mode-tab");
      tabs.append(tab);
      tab.id = `pzn-tab-${mode}`;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", `pzn-panel-${mode}`);
      tab.addEventListener("keydown", (event) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? modes.length - 1
              : event.key === "ArrowLeft"
                ? (index - 1 + modes.length) % modes.length
                : (index + 1) % modes.length;
        this.setMode(modes[next][0]);
        tabButtons[modes[next][0]].focus();
      });
      const panel = element(doc, "section", "pzn-mode-panel");
      panel.id = `pzn-panel-${mode}`;
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", tab.id);
      const lead = element(doc, "p", "pzn-panel-lead", "");
      panel.append(lead);
      panels[mode] = panel;
      tabButtons[mode] = tab;
      leads[mode] = lead;
    }

    root.append(tabs, panels.service, panels.ui, panels.notes, panels.fingertip, panels.window, panels.aquarium);

    const ctx = this.panelContext();
    const serviceControls = renderServicePanel(panels.service, ctx, this);
    const uiState = {
      uiQuery: this.uiQuery,
      uiFilter: this.uiFilter,
      isServiceBusy: () => this.serviceBusy,
    };
    Object.defineProperties(uiState, {
      uiQuery: {
        get: () => this.uiQuery,
        set: (v: string) => {
          this.uiQuery = v;
        },
        enumerable: true,
      },
      uiFilter: {
        get: () => this.uiFilter,
        set: (v: UiFilterMode) => {
          this.uiFilter = v;
        },
        enumerable: true,
      },
    });
    const uiControls = renderUiPanel(panels.ui, ctx, uiState);
    const notesState = {
      query: this.notesQuery,
      filter: this.notesFilter,
      message: this.notesMessage,
    };
    Object.defineProperties(notesState, {
      query: {
        get: () => this.notesQuery,
        set: (v: string) => {
          this.notesQuery = v;
        },
        enumerable: true,
      },
      filter: {
        get: () => this.notesFilter,
        set: (v: NotesFilterMode) => {
          this.notesFilter = v;
        },
        enumerable: true,
      },
      message: {
        get: () => this.notesMessage,
        set: (v: string) => {
          this.notesMessage = v;
        },
        enumerable: true,
      },
    });
    const notesRefs = renderNotesPanel(panels.notes, ctx, notesState, {
      onRunBatch: (mode) => void this.runBatch(mode),
      onRunOne: (id, name, mode) => void this.runOneNote(id, name, mode),
      onFilterOrQueryChange: () => this.refreshUI(),
    });
    const fingertipControls = renderFingertipPanel(panels.fingertip, ctx);
    renderWindowPanel(panels.window, ctx);
    renderAquariumPanel(panels.aquarium, ctx);

    this.refs = {
      root,
      tabs,
      leads,
      panels,
      tabButtons,
      ...notesRefs,
      serviceSummary: serviceControls.summary,
      renderService: serviceControls.render,
      renderUiTheme: uiControls.renderTheme,
      renderUiPlugins: uiControls.renderPlugins,
      renderFingertip: fingertipControls.render,
    };

    this.refreshUI();
    this.centerActiveTab(false);
    const ResizeObs =
      doc.defaultView?.ResizeObserver ?? (typeof ResizeObserver === "function" ? ResizeObserver : null);
    if (ResizeObs) {
      this.tabsResizeObserver = new ResizeObs(() => this.centerActiveTab(false));
      this.tabsResizeObserver.observe(tabs);
    }
    this.notesError = false;
    this.owner
      .installedManifests()
      .then((manifests) => {
        if (this.refs?.root !== root) return;
        this.manifests = manifests;
        this.notesError = false;
        this.refreshUI();
      })
      .catch(() => {
        if (this.refs?.root !== root) return;
        this.notesError = true;
        this.refreshUI();
      });
  }

  refreshUI(): void {
    const r = this.refs;
    if (!r?.root.isConnected) return;
    const p = this.owner;
    const busy = Boolean(p.activeRun) || this.serviceBusy || Boolean(p.uiTranslator?.busyId);

    for (const [mode, panel] of Object.entries(r.panels) as Array<[SettingsMode, HTMLElement]>) {
      panel.hidden = this.mode !== mode;
      const tab = r.tabButtons[mode];
      tab.setAttribute("aria-selected", String(this.mode === mode));
      tab.tabIndex = this.mode === mode ? 0 : -1;
    }

    const notesLead = this.notesError
      ? "读取插件清单失败，请重新打开设置。"
      : !this.manifests
        ? "正在读取插件清单…"
        : (() => {
            const missing = this.manifests.filter((m) => analyzePluginNote(p.data, m).needsNote).length;
            const covered = this.manifests.length - missing;
            return `已安装 ${this.manifests.length} 个插件（待补全 ${missing} 个 · 已有中文译注 ${covered} 个）· 显示优先级：个人备注 > 生成缓存 > 内置资料 > 原生中文，个人备注不会被自动覆盖。`;
          })();

    const overviews: Record<SettingsMode, string> = {
      service:
        "统一配置 AI 与机器翻译服务。AI 服务可用于「插件界面汉化」「插件译注」与「划词查译」整句翻译；DeepL / DeepLX 可用于「插件界面汉化」与「划词查译」整句翻译。",
      ui: "按需将英文插件界面和当前主题的 Style Settings 汉化为简体中文，词典保存在本机离线复用。",
      notes: notesLead,
      fingertip:
        "按住 Ctrl 或直接划选文本：英文单词与短语（48 字符内且不超过 3 词）调用有道词典，查无结果或长句/段落（2000 字符内）自动整句翻译。",
      window:
        "记住设置窗口尺寸，并调节内容区与左侧导航栏宽度。宽度档位即时生效；默认尺寸与重置记忆在重新打开设置窗口后生效。",
      aquarium: "在界面背后游动的 ASCII 鲨鱼。改动即时生效，不需要刷新页面。",
    };
    for (const [mode, lead] of Object.entries(r.leads) as Array<[SettingsMode, HTMLElement]>) {
      lead.textContent = overviews[mode];
    }

    refreshNotesPanel(
      r,
      p,
      this.manifests,
      {
        query: this.notesQuery,
        filter: this.notesFilter,
        message: this.notesMessage,
      },
      busy,
      {
        onRunOne: (id, name, mode) => void this.runOneNote(id, name, mode),
      },
    );

    if (r.serviceSummary) {
      const activeServiceDef = providerFor(p.data.settings.provider || "deepseek");
      r.serviceSummary.textContent = `当前生效：${activeServiceDef.name}`;
      r.serviceSummary.hidden = false;
    }
    r.renderUiTheme?.();
    r.renderUiPlugins?.();
    r.renderFingertip?.();
  }

  async runBatch(mode: "translation" | "ai"): Promise<void> {
    this.notesMessage = "准备读取插件资料…";
    this.refreshUI();
    try {
      if (mode === "ai" && !this.owner.isAIReady()) {
        throw new Error("尚未配置或验证 AI 服务，请先在「AI引擎配置」保存并测试。");
      }
      const result = await this.owner.generateBatch(mode, () => this.refreshUI());
      this.notesMessage = `已处理 ${result.done} 个插件的名称与用途说明。`;
    } catch (error) {
      this.notesMessage = (error as Error).message;
    } finally {
      this.refreshUI();
    }
  }

  async runOneNote(id: string, name: string, mode: "translation" | "ai"): Promise<void> {
    this.notesMessage = `正在处理「${name}」的中文译注…`;
    this.refreshUI();
    try {
      if (mode === "ai" && !this.owner.isAIReady()) {
        throw new Error("尚未配置或验证 AI 服务，请先在「AI引擎配置」保存并测试。");
      }
      await this.owner.generateOne(id, mode);
      this.notesMessage = `已更新「${name}」的中文译注。`;
    } catch (error) {
      this.notesMessage = (error as Error).message;
    } finally {
      this.refreshUI();
    }
  }
}
