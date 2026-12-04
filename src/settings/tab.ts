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
  createCollapsibleSection,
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
  summary: HTMLElement;
  panels: Record<SettingsMode, HTMLElement>;
  tabButtons: Record<SettingsMode, HTMLButtonElement>;
  footer: HTMLElement;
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
            if (this.refs?.root === root) this.refs = null;
            root.remove();
          };
        },
      },
    ];
  }

  display(): void {
    this.renderPage(this.containerEl);
  }

  setMode(mode: SettingsMode): void {
    if (!["service", "ui", "notes", "fingertip", "window"].includes(mode)) return;
    this.mode = mode;
    this.refreshUI();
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
      refreshUI: () => this.refreshUI(),
    };
  }

  renderPage(root: HTMLElement): void {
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
    const heading = new Setting(header).setName("AI引擎配置").setHeading();
    heading.settingEl.classList.add("pzn-title");
    const listButton = button(header, "查看插件列表 ↗", () => this.owner.openPluginList(), "pzn-text-button");
    const summary = element(doc, "p", "pzn-overview", "");
    root.append(header, summary);

    const tabs = element(doc, "div", "pzn-mode-tabs");
    tabs.setAttribute("role", "tablist");
    const panels = {} as Record<SettingsMode, HTMLElement>;
    const tabButtons = {} as Record<SettingsMode, HTMLButtonElement>;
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
      panels[mode] = panel;
      tabButtons[mode] = tab;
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
    const notesRefs = renderNotesPanel(panels.notes, this.owner, (mode) => void this.runBatch(mode));
    const fingertipControls = renderFingertipPanel(panels.fingertip, ctx);
    renderWindowPanel(panels.window, this.owner);

    const footer = element(doc, "footer", "pzn-footer");
    button(footer, "帮助与额度说明", () => showHelpModal(this.owner), "pzn-text-button");
    root.append(footer);

    this.refs = {
      root,
      heading,
      listButton,
      summary,
      panels,
      tabButtons,
      ...notesRefs,
      footer,
      serviceSummary: serviceControls.summary,
      renderService: serviceControls.render,
      renderUiTheme: uiControls.renderTheme,
      renderUiPlugins: uiControls.renderPlugins,
      renderFingertip: fingertipControls.render,
    };

    this.refreshUI();
    this.owner
      .installedManifests()
      .then((manifests) => {
        if (this.refs?.root !== root) return;
        this.manifests = manifests;
        this.notesSummary = `已安装 ${manifests.length} 个插件 · 名称与说明优先使用内置资料`;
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

    const titles: Record<SettingsMode, string> = {
      service: "AI引擎配置",
      ui: "插件界面汉化",
      notes: "插件译注",
      fingertip: "划词查译",
      window: "设置窗口布局",
    };
    const overviews: Record<SettingsMode, string> = {
      service: "统一配置 AI 与机器翻译服务。AI 服务同时用于界面汉化与插件简介生成，DeepL / DeepLX 仅用于界面汉化。",
      ui: "按需将英文插件界面和当前主题的 Style Settings 汉化为简体中文，词典保存在本机离线复用。",
      notes: this.notesSummary || "正在读取插件清单…",
      fingertip: "按住 Ctrl 或直接划选文本：单词调用有道词典（音标、考试标签与发音），句子或段落自动整句翻译。",
      window: "记住窗口尺寸，调节内容区与左栏宽度；改动即时生效。",
    };
    r.heading.setName(titles[this.mode]);
    r.listButton.hidden = this.mode !== "notes";
    r.footer.hidden = this.mode !== "notes";
    r.summary.textContent = overviews[this.mode];

    refreshNotesPanel(r, p, this.manifests, this.messages, busy);

    if (r.serviceSummary) {
      const activeServiceDef = providerFor(p.data.settings.provider || "deepseek");
      r.serviceSummary.textContent = `当前服务：${activeServiceDef.name}`;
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
