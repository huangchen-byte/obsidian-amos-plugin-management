import { PluginSettingTab, Setting, type App, type SettingDefinitionItem } from "obsidian";
import { showHelpModal } from "../notes";
import {
  defaultProfile,
  inferProvider,
  providerFor,
  settingsSignature,
  type ServiceId,
  type ServiceProfile,
} from "../services";
import { element } from "../shared/dom";
import type { InstalledManifestInfo } from "../shared/types";
import { renderFingertipPanel } from "./fingertip-panel";
import { refreshNotesPanel, renderNotesPanel, type NotesPanelRefs } from "./notes-panel";
import { renderServicePanel } from "./service-panel";
import {
  createCard,
  createCollapsibleSection,
  createStatusCard,
  type SettingsMode,
  type SettingsPanelContext,
  type SettingsTabHost,
} from "./types";
import { renderUiPanel } from "./ui-panel";
import { renderWindowPanel } from "./window-panel";

interface SettingsRefs extends NotesPanelRefs {
  root: HTMLElement;
  heading: Setting;
  listButton: HTMLButtonElement;
  helpButton: HTMLButtonElement;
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
  messages = { translation: "", ai: "" };
  notesSummary = "";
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

  draftMatchesSaved(): boolean {
    return settingsSignature(this.getDraft()) === settingsSignature(this.owner.data.settings);
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        name: "",
        render: (setting) => {
          setting.settingEl.classList.add("pzn-settings-shell");
          const root = element(setting.settingEl.ownerDocument, "div", "pzn-settings");
          setting.settingEl.append(root);
          this.renderPage(root);
          return () => {
            if (this.refs?.root === root) {
              this.disconnectTabsObserver();
              this.refs = null;
            }
            root.remove();
          };
        },
      },
    ];
  }

  display(): void {
    this.renderPage(this.containerEl);
  }

  hide(): void {
    this.disconnectTabsObserver();
  }

  setMode(mode: SettingsMode): void {
    if (!["service", "ui", "notes", "fingertip", "window"].includes(mode)) return;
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

    const button = (parent: HTMLElement, text: string, callback: () => void, className = "") => {
      const el = element(doc, "button", className, text);
      el.type = "button";
      el.addEventListener("click", callback);
      parent.append(el);
      return el;
    };

    const header = element(doc, "header", "pzn-header");
    const heading = new Setting(header).setName("Amos Extension Manager").setHeading();
    heading.settingEl.classList.add("pzn-title");
    const headerActions = element(doc, "div", "pzn-header-actions");
    const listButton = button(headerActions, "查看插件列表 ↗", () => this.owner.openPluginList(), "pzn-text-button");
    const helpButton = button(headerActions, "帮助与额度说明", () => showHelpModal(this.owner), "pzn-text-button");
    header.append(headerActions);
    root.append(header);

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
    ];

    for (const [index, [mode, title]] of modes.entries()) {
      const tab = button(tabs, title, () => this.setMode(mode), "pzn-mode-tab");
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

    root.append(tabs, panels.service, panels.ui, panels.notes, panels.fingertip, panels.window);

    const ctx = this.panelContext();
    const serviceControls = renderServicePanel(panels.service, ctx, this);
    const settingsTab = this;
    const uiControls = renderUiPanel(panels.ui, ctx, {
      get uiQuery() {
        return settingsTab.uiQuery;
      },
      set uiQuery(v: string) {
        settingsTab.uiQuery = v;
      },
      isServiceBusy: () => settingsTab.serviceBusy,
    });
    const notesRefs = renderNotesPanel(panels.notes, ctx, (mode) => void this.runBatch(mode));
    const fingertipControls = renderFingertipPanel(panels.fingertip, ctx);
    renderWindowPanel(panels.window, ctx);

    this.refs = {
      root,
      heading,
      listButton,
      helpButton,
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
      (doc.defaultView as (Window & typeof globalThis) | null)?.ResizeObserver ??
      (typeof ResizeObserver === "function" ? ResizeObserver : null);
    if (ResizeObs) {
      this.tabsResizeObserver = new ResizeObs(() => this.centerActiveTab(false));
      this.tabsResizeObserver.observe(tabs);
    }
    this.owner
      .installedManifests()
      .then((manifests) => {
        if (this.refs?.root !== root) return;
        this.manifests = manifests;
        this.notesSummary = `已安装 ${manifests.length} 个插件 · 显示优先级：个人备注 > 生成缓存 > 内置资料，个人备注不会被自动覆盖。`;
        this.refreshUI();
      })
      .catch(() => {
        if (this.refs?.root !== root) return;
        this.notesSummary = "读取插件清单失败，请重新打开设置。";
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

    const overviews: Record<SettingsMode, string> = {
      service:
        "统一配置 AI 与机器翻译服务。AI 服务可用于「插件界面汉化」「插件译注」与「划词查译」整句翻译；DeepL / DeepLX 可用于「插件界面汉化」与「划词查译」整句翻译。",
      ui: "按需将英文插件界面和当前主题的 Style Settings 汉化为简体中文，词典保存在本机离线复用。",
      notes: this.notesSummary || "正在读取插件清单…",
      fingertip:
        "按住 Ctrl 或直接划选文本：英文单词与短语（48 字符内且不超过 3 词）调用有道词典，查无结果或长句/段落（2000 字符内）自动整句翻译。",
      window:
        "记住设置窗口尺寸，并调节内容区与左侧导航栏宽度。宽度档位即时生效；默认尺寸与重置记忆在重新打开设置窗口后生效。",
    };
    for (const [mode, lead] of Object.entries(r.leads) as Array<[SettingsMode, HTMLElement]>) {
      lead.textContent = overviews[mode];
    }

    refreshNotesPanel(r, p, this.manifests, this.messages, busy);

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
    this.messages[mode] = "准备读取插件资料…";
    this.refreshUI();
    try {
      if (mode === "ai" && !this.owner.isAIReady()) {
        throw new Error("尚未配置或验证 AI 服务，请先在「AI引擎配置」保存并测试。");
      }
      const result = await this.owner.generateBatch(mode, () => this.refreshUI());
      this.messages[mode] = `已处理 ${result.done} 个插件的名称与用途说明。`;
    } catch (error) {
      this.messages[mode] = (error as Error).message;
    } finally {
      this.refreshUI();
    }
  }
}
