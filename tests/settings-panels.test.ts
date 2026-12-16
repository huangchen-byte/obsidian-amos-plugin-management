// @vitest-environment jsdom
import { beforeEach, describe, expect, test, vi } from "vitest";
import { PROVIDERS } from "../src/services";
import { ChineseNotesSettings } from "../src/settings";
import { createTestHost } from "./fixtures";
import { noticeMessages, resetNotices, setRequestHandler } from "./obsidian-runtime";

beforeEach(() => {
  resetNotices();
  setRequestHandler(async () => {
    throw new Error("测试未配置 mock 响应");
  });
});

describe("设置页外壳、命令与声明式清理", () => {
  test("固定顶栏与 6 个页签顺序正确，键盘导航与声明式清理正常", () => {
    const { app, plugin } = createTestHost();
    const tab = new ChineseNotesSettings(app as never, plugin);
    const root = document.createElement("div");
    document.body.append(root);
    try {
      tab.renderPage(root);
      expect(tab.mode).toBe("service");
      expect(root.dataset.baIgnore).toBe("");
      expect(root.querySelector(".pzn-header .pzn-title .setting-item-name")?.textContent).toBe(
        "Amos Extension Manager",
      );
      expect(root.querySelector(".pzn-header-actions")).toBeNull();
      expect(root.querySelector(".pzn-header")?.textContent).not.toContain("查看插件列表");
      expect(root.querySelector(".pzn-header")?.textContent).not.toContain("帮助与额度说明");

      const tabButtons = [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
      expect(tabButtons.map((b) => b.textContent)).toEqual([
        "AI引擎配置",
        "插件界面汉化",
        "插件译注",
        "划词查译",
        "设置窗口布局",
        "背景鲨鱼",
      ]);
      expect(tabButtons[0].getAttribute("aria-selected")).toBe("true");
      expect(root.querySelector<HTMLElement>("#pzn-panel-service")!.hidden).toBe(false);
      expect(root.querySelector<HTMLElement>("#pzn-panel-service .pzn-panel-lead")!.textContent).toContain("划词查译");
      expect(root.querySelector<HTMLElement>("#pzn-panel-ui")!.hidden).toBe(true);

      tabButtons[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
      expect(tab.mode).toBe("aquarium");
      expect(root.querySelector(".pzn-header .pzn-title .setting-item-name")?.textContent).toBe(
        "Amos Extension Manager",
      );
      tabButtons[5].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      expect(tab.mode).toBe("service");
      tabButtons[0].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
      expect(tab.mode).toBe("aquarium");
      tabButtons[5].dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
      expect(tab.mode).toBe("service");
    } finally {
      root.remove();
    }

    // Declarative SettingDefinitionItem render + cleanup
    let removed = 0;
    const tab2 = new ChineseNotesSettings(app as never, plugin);
    tab2.renderPage = (r) => {
      tab2.refs = { root: r } as never;
    };
    const setting = {
      settingEl: {
        classList: { add() {} },
        append() {},
        ownerDocument: {
          createElement() {
            return {
              remove() {
                removed++;
              },
            };
          },
        },
      },
    };
    for (const def of tab2.getSettingDefinitions()) {
      const d = def as { render?: (s: unknown) => (() => void) | undefined };
      const cleanup = d.render?.(setting);
      expect(cleanup === undefined || typeof cleanup === "function").toBe(true);
      cleanup?.();
    }
    expect(removed).toBe(1);
    expect(tab2.refs).toBeNull();
  });

  test("窄容器下切换页签自动将激活页签横向滚动居中并做边界钳制", () => {
    const { app, plugin } = createTestHost();
    const tab = new ChineseNotesSettings(app as never, plugin);
    const root = document.createElement("div");
    document.body.append(root);
    try {
      tab.renderPage(root);
      const tabs = root.querySelector<HTMLElement>(".pzn-mode-tabs")!;
      let currentScrollLeft = 0;
      const scrollCalls: Array<{ left?: number; behavior?: string }> = [];
      Object.defineProperty(tabs, "clientWidth", { configurable: true, value: 304 });
      Object.defineProperty(tabs, "scrollWidth", { configurable: true, value: 520 });
      Object.defineProperty(tabs, "scrollLeft", {
        configurable: true,
        get: () => currentScrollLeft,
        set: (v: number) => {
          currentScrollLeft = v;
        },
      });
      tabs.scrollTo = ((opts?: ScrollToOptions | number) => {
        if (opts && typeof opts === "object") {
          scrollCalls.push({ left: opts.left, behavior: opts.behavior });
          if (typeof opts.left === "number") currentScrollLeft = opts.left;
        }
      }) as typeof tabs.scrollTo;

      const layouts: Array<[number, number]> = [
        [4, 92],
        [100, 108],
        [212, 84],
        [300, 88],
        [392, 108],
        [500, 108],
      ];
      const buttons = [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
      buttons.forEach((btn, idx) => {
        const [left, width] = layouts[idx];
        Object.defineProperty(btn, "offsetLeft", { configurable: true, value: left });
        Object.defineProperty(btn, "offsetWidth", { configurable: true, value: width });
      });

      tab.setMode("fingertip");
      expect(scrollCalls.at(-1)).toEqual({ left: 192, behavior: "smooth" });
      expect(currentScrollLeft).toBe(192);

      tab.setMode("window");
      expect(scrollCalls.at(-1)).toEqual({ left: 216, behavior: "smooth" });
      expect(currentScrollLeft).toBe(216);

      tab.setMode("service");
      expect(scrollCalls.at(-1)).toEqual({ left: 0, behavior: "smooth" });
      expect(currentScrollLeft).toBe(0);
    } finally {
      tab.hide();
      root.remove();
    }
  });

  test("manage-translations 命令直接打开设置并切到「插件界面汉化」页签", async () => {
    const { plugin, commands, activeSettingTabCalls, openSpy } = createTestHost();
    plugin.loadData = async () => null;
    await plugin.onload();
    const cmd = commands.find((c) => c.id === "manage-translations");
    expect(cmd).toBeDefined();
    cmd!.callback();
    expect(activeSettingTabCalls).toEqual(["amos-extension-manager"]);
    expect(plugin.settingsTab.mode).toBe("ui");
    expect(commands.some((c) => c.id === "toggle-ui")).toBe(true);
    expect(openSpy).toHaveBeenCalled();
    plugin.dispose();
  });
});

describe("5 个设置页签各自独立的交互验证", () => {
  test("AI引擎配置页签：草稿隔离、高级选项折叠、密钥引导按需展开、拉取模型与保存测试", async () => {
    const { app, plugin, secrets } = createTestHost();
    plugin.data.settings = {
      provider: "deepseek",
      endpoint: PROVIDERS[0].endpoint,
      model: "deepseek-flash",
      secretId: "deepseek-key",
      plan: "free",
    };
    secrets.set("deepseek-key", "sk-ds");
    const tab = new ChineseNotesSettings(app as never, plugin);
    tab.currentProvider = "qwen";
    expect(tab.getDraft().secretId).toBe("");
    expect(tab.getDraft().model).toBe("qwen-plus");
    tab.currentProvider = "deepseek";
    expect(tab.getDraft().secretId).toBe("deepseek-key");

    const root = document.createElement("div");
    document.body.append(root);
    try {
      tab.renderPage(root);
      const panel = root.querySelector<HTMLElement>("#pzn-panel-service")!;
      expect(panel.querySelector(".pzn-card .pzn-card-title")?.textContent).toBe("服务配置");

      // 已配置密钥时，首次配置密钥引导默认收起；预置服务地址收入「高级选项」折叠区
      const guideDetails = panel.querySelector<HTMLDetailsElement>(".pzn-guide-host details")!;
      expect(guideDetails.open).toBe(false);
      const advancedDetails = panel.querySelector<HTMLDetailsElement>(".pzn-service-form details")!;
      expect(advancedDetails.querySelector(".ba-section-title")?.textContent).toBe("高级选项");
      expect(advancedDetails.open).toBe(false);

      // 切换至未配密钥的通义千问，引导自动展开；切换至 Ollama 自动收起
      const providerSelect = panel.querySelector<HTMLSelectElement>("select.dropdown")!;
      providerSelect.value = "qwen";
      providerSelect.dispatchEvent(new Event("change"));
      expect(panel.querySelector<HTMLDetailsElement>(".pzn-guide-host details")!.open).toBe(true);

      const providerSelect2 = panel.querySelector<HTMLSelectElement>("select.dropdown")!;
      providerSelect2.value = "ollama";
      providerSelect2.dispatchEvent(new Event("change"));
      expect(panel.querySelector<HTMLDetailsElement>(".pzn-guide-host details")!.open).toBe(false);

      // 切回 deepseek 验证获取模型与保存测试
      const providerSelect3 = panel.querySelector<HTMLSelectElement>("select.dropdown")!;
      providerSelect3.value = "deepseek";
      providerSelect3.dispatchEvent(new Event("change"));

      setRequestHandler(async (opts) => {
        const req = opts as { url: string; method: string };
        if (req.url.endsWith("/models")) {
          return { status: 200, json: { data: [{ id: "deepseek-r1" }] } };
        }
        return { status: 200, json: { choices: [{ message: { content: '{"alias":"测试","description":"连接正常。"}' } }] } };
      });

      const fetchBtn = [...panel.querySelectorAll("button")].find((b) => b.textContent === "获取模型")!;
      fetchBtn.click();
      await vi.waitFor(() => {
        expect(panel.querySelector(".ba-service-feedback")!.textContent).toContain("已获取 1 个模型");
      });

      const saveTestBtn = [...panel.querySelectorAll("button")].find((b) => b.textContent === "保存并测试")!;
      saveTestBtn.click();
      await vi.waitFor(() => {
        expect(panel.querySelector(".ba-service-feedback")!.textContent).toContain("测试成功：连接正常。");
      });
      expect(plugin.isAIReady()).toBe(true);
    } finally {
      root.remove();
    }
  });

  test("插件界面汉化页签：可折叠卡片网格、筛选搜索、按钮 DOM 稳定性、进度条与词典开关切换", async () => {
    const { app, plugin, files } = createTestHost({
      manifests: {
        "demo-plugin": {
          id: "demo-plugin",
          name: "Demo Plugin",
          description: "English settings UI",
          version: "1.0.0",
          dir: ".obsidian/plugins/demo-plugin",
        },
      },
    });
    files.set(
      ".obsidian/plugins/amos-extension-manager/ui-translations.json",
      JSON.stringify([
        {
          pluginId: "demo-plugin",
          version: "1.0.0",
          sourceHash: "abc",
          language: "简体中文",
          enabled: true,
          updatedAt: "2026-01-01T00:00:00.000Z",
          strings: { Settings: "设置" },
        },
      ]),
    );
    plugin.loadData = async () => null;
    await plugin.onload();

    const root = document.createElement("div");
    document.body.append(root);
    try {
      plugin.settingsTab.renderPage(root);
      plugin.settingsTab.setMode("ui");

      const uiPanel = root.querySelector<HTMLElement>("#pzn-panel-ui")!;
      expect(uiPanel.querySelector(".pzn-status-card .setting-item-name")?.textContent).toBe("启用已保存的界面汉化");
      expect([...uiPanel.querySelectorAll(".pzn-card .pzn-card-title")].map((el) => el.textContent)).toEqual([
        "当前主题汉化",
        "插件汉化",
      ]);

      const uiCard = uiPanel.querySelector<HTMLDetailsElement>("details.pzn-card-collapsible.pzn-ui-list-card")!;
      expect(uiCard).not.toBeNull();
      expect(uiCard.open).toBe(true);
      expect(uiCard.querySelector<HTMLButtonElement>('[data-filter="all"]')?.getAttribute("aria-pressed")).toBe("true");
      expect(uiCard.querySelector(".pzn-ui-grid .pzn-ui-tile .pzn-note-badge")?.textContent).toBe("中文已启用");
      expect(uiCard.querySelector(".pzn-ui-grid .pzn-ui-tile .pzn-note-tile-desc")?.textContent).toBe("已保存 1 条词条");

      const findBtn = (label: string) =>
        [...root.querySelectorAll<HTMLButtonElement>("#pzn-panel-ui .pzn-ui-grid button")].find(
          (b) => b.textContent?.trim() === label,
        );
      const retryBefore = findBtn("补翻新增");
      const toggleBefore = findBtn("恢复英文");
      expect(retryBefore).toBeDefined();
      expect(toggleBefore).toBeDefined();

      const spy = vi.spyOn(plugin, "onTranslatorStateChange");
      plugin.uiTranslator.refresh();
      expect(spy).not.toHaveBeenCalled();
      expect(findBtn("补翻新增")).toBe(retryBefore);
      expect(findBtn("恢复英文")).toBe(toggleBefore);

      toggleBefore!.click();
      await vi.waitFor(() => {
        expect(plugin.uiTranslator.getPack("demo-plugin")?.enabled).toBe(false);
      });
      const enableBtn = findBtn("启用中文");
      expect(enableBtn).toBeDefined();
      expect(uiCard.querySelector(".pzn-ui-grid .pzn-ui-tile .pzn-note-badge")?.textContent).toBe("已恢复英文");
      enableBtn!.click();
      await vi.waitFor(() => {
        expect(plugin.uiTranslator.getPack("demo-plugin")?.enabled).toBe(true);
      });

      // 点击标题折叠后，切换页签再切回保持收起，键盘 ArrowRight/ArrowLeft 也可控制展开收起
      const summary = uiCard.querySelector<HTMLElement>("summary.pzn-card-head")!;
      summary.click();
      expect(uiCard.open).toBe(false);
      plugin.settingsTab.setMode("notes");
      plugin.settingsTab.setMode("ui");
      expect(uiCard.open).toBe(false);
      summary.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      expect(uiCard.open).toBe(true);
      summary.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
      expect(uiCard.open).toBe(false);
    } finally {
      root.remove();
      plugin.dispose();
    }

    // 混合未汉化英文插件与已汉化版本变化插件：默认聚焦「未汉化」、支持中文别名搜索与进度条取消
    const mixedHost = createTestHost({
      manifests: {
        "english-one": {
          id: "english-one",
          name: "English One",
          description: "Pure English plugin",
          version: "1.2.0",
          dir: ".obsidian/plugins/english-one",
        },
        "demo-plugin": {
          id: "demo-plugin",
          name: "Demo Plugin",
          description: "English settings UI",
          version: "2.0.0",
          dir: ".obsidian/plugins/demo-plugin",
        },
      },
    });
    mixedHost.files.set(
      ".obsidian/plugins/english-one/main.js",
      'new Setting(el).setName("Enable feature").setDesc("Configure the workspace behavior");',
    );
    mixedHost.files.set(
      ".obsidian/plugins/amos-extension-manager/ui-translations.json",
      JSON.stringify([
        {
          pluginId: "demo-plugin",
          version: "1.0.0",
          sourceHash: "abc",
          language: "简体中文",
          enabled: true,
          updatedAt: "2026-01-01T00:00:00.000Z",
          strings: { Settings: "设置" },
        },
      ]),
    );
    mixedHost.plugin.loadData = async () => null;
    await mixedHost.plugin.onload();
    mixedHost.plugin.data.entries["demo-plugin"] = { alias: "演示插件", description: "测试用途" };

    const rootMixed = document.createElement("div");
    document.body.append(rootMixed);
    try {
      mixedHost.plugin.settingsTab.renderPage(rootMixed);
      mixedHost.plugin.settingsTab.setMode("ui");
      const uiCard = rootMixed.querySelector<HTMLDetailsElement>(".pzn-ui-list-card")!;
      await vi.waitFor(() => {
        expect(uiCard.querySelector(".pzn-notes-summary")?.textContent).toContain("未汉化 1 个；已汉化 1 个");
      });

      const uiTiles = () => [...uiCard.querySelectorAll<HTMLElement>(".pzn-ui-grid .pzn-ui-tile")];
      expect(uiCard.querySelector<HTMLButtonElement>('[data-filter="untranslated"]')?.getAttribute("aria-pressed")).toBe("true");
      expect(uiTiles().map((el) => el.dataset.pluginId)).toEqual(["english-one"]);

      uiCard.querySelector<HTMLButtonElement>('[data-filter="translated"]')!.click();
      expect(uiTiles().map((el) => el.dataset.pluginId)).toEqual(["demo-plugin"]);
      expect(uiTiles()[0].querySelector(".pzn-note-tile-alias")?.textContent).toBe("演示插件");
      expect(uiTiles()[0].querySelector(".pzn-note-tile-hint")?.textContent).toBe("插件版本变化，可补翻");

      uiCard.querySelector<HTMLButtonElement>('[data-filter="all"]')!.click();
      expect(uiTiles().map((el) => el.dataset.pluginId)).toEqual(["english-one", "demo-plugin"]);

      const searchInput = uiCard.querySelector<HTMLInputElement>(".pzn-notes-search")!;
      searchInput.value = "演示插件";
      searchInput.dispatchEvent(new Event("input"));
      expect(uiTiles().map((el) => el.dataset.pluginId)).toEqual(["demo-plugin"]);

      mixedHost.plugin.uiTranslator.busyId = "demo-plugin";
      mixedHost.plugin.uiTranslator.progress = "正在翻译 1/2…";
      mixedHost.plugin.settingsTab.refs?.renderUiPlugins?.();
      const taskBar = uiCard.querySelector<HTMLElement>(".pzn-task")!;
      expect(taskBar.hidden).toBe(false);
      expect(taskBar.textContent).toContain("正在翻译 1/2…");
      const cancelSpy = vi.spyOn(mixedHost.plugin.uiTranslator, "cancel").mockImplementation(() => {});
      taskBar.querySelector<HTMLButtonElement>("button")!.click();
      expect(cancelSpy).toHaveBeenCalledTimes(1);
    } finally {
      rootMixed.remove();
      mixedHost.plugin.dispose();
    }

    // Conflict banner test
    const conflictHost = createTestHost({ enabledPlugins: ["chinese-ui-translator"] });
    conflictHost.plugin.loadData = async () => null;
    await conflictHost.plugin.onload();
    expect(conflictHost.plugin.uiTranslator.hasConflict()).toBe(true);
    expect(noticeMessages.some((m) => m.includes("chinese-ui-translator"))).toBe(true);
    const root2 = document.createElement("div");
    document.body.append(root2);
    try {
      conflictHost.plugin.settingsTab.renderPage(root2);
      conflictHost.plugin.settingsTab.setMode("ui");
      expect(root2.querySelector(".ba-conflict-banner")?.textContent).toContain("chinese-ui-translator");
      await expect(conflictHost.plugin.uiTranslator.toggleUiEnabled()).rejects.toThrow(/停用/);
    } finally {
      root2.remove();
      conflictHost.plugin.dispose();
    }
  });

  test("插件译注页签：精准统计缺失、支持多列筛选搜索、单插件操作与全覆盖态", async () => {
    const { app, plugin } = createTestHost();
    plugin.data.settings = {
      provider: "deepl",
      endpoint: "https://api-free.deepl.com/v2/translate",
      model: "",
      secretId: "deepl-key",
      plan: "free",
    };
    plugin.data.usage = { date: new Date().toISOString().slice(0, 10), chars: 1200 };
    plugin.data.entries.myNote = { alias: "我的工具", description: "个人记录的用途说明。" };
    plugin.installedManifests = async () => [
      { id: "alpha", name: "Alpha", description: "English desc", version: "1.0", path: ".obsidian/plugins/alpha/manifest.json" },
      { id: "dataview", name: "Dataview", description: "Query Obsidian vault.", version: "0.5", path: ".obsidian/plugins/dataview/manifest.json" },
      { id: "native-zh", name: "NativeHelper", description: "提供 Obsidian 中文增强功能。", version: "1.0", path: ".obsidian/plugins/native-zh/manifest.json" },
      { id: "myNote", name: "My Note", description: "English", version: "1.0", path: ".obsidian/plugins/myNote/manifest.json" },
    ];
    const tab = new ChineseNotesSettings(app as never, plugin);
    const root = document.createElement("div");
    document.body.append(root);
    try {
      tab.renderPage(root);
      tab.setMode("notes");
      await vi.waitFor(() => {
        expect(tab.manifests).toHaveLength(4);
      });

      const panel = root.querySelector<HTMLElement>("#pzn-panel-notes")!;
      expect(panel.querySelector(".pzn-panel-lead")!.textContent).toContain("待补全 1 个 · 已有中文译注 3 个");

      const batchCard = panel.querySelector<HTMLElement>(".pzn-notes-batch-card")!;
      const listCard = panel.querySelector<HTMLDetailsElement>("details.pzn-card-collapsible.pzn-notes-list-card")!;
      expect(listCard.open).toBe(true);
      const aiBtn = batchCard.querySelector<HTMLButtonElement>("button.mod-cta")!;
      const freeBtn = [...batchCard.querySelectorAll<HTMLButtonElement>(".setting-item button")].find((b) =>
        b.textContent?.includes("免费补全缺失"),
      )!;
      expect(aiBtn.disabled).toBe(true);
      expect(aiBtn.textContent).toBe("AI 补全缺失（1 个）");
      expect(batchCard.querySelector(".setting-item-description")!.textContent).toContain("划词整句翻译");
      expect(freeBtn.hidden).toBe(false);
      expect(freeBtn.textContent).toBe("免费补全缺失（1 个）");
      expect(batchCard.querySelector(".pzn-quota-header")!.textContent).toContain("1,200 / 4,500");

      // 来源统计摘要精确列出各来源
      const summary = listCard.querySelector<HTMLElement>(".pzn-notes-summary")!.textContent!;
      expect(summary).toContain("待补全 1 个；已有译注 3 个（个人备注 1 · 内置资料 1 · 原生中文 1）");

      // 存在缺失时默认聚焦“待补全”，仅展示 alpha 一张卡片
      const gridTiles = () => [...listCard.querySelectorAll<HTMLElement>(".pzn-notes-grid .pzn-note-tile")];
      expect(gridTiles().map((el) => el.dataset.pluginId)).toEqual(["alpha"]);
      expect(listCard.querySelector<HTMLButtonElement>('[data-filter="missing"]')?.getAttribute("aria-pressed")).toBe("true");

      // 切到“已有译注”展示 3 个插件
      listCard.querySelector<HTMLButtonElement>('[data-filter="covered"]')!.click();
      expect(gridTiles().map((el) => el.dataset.pluginId)).toEqual(["dataview", "myNote", "native-zh"]);

      // 切到“全部”并用搜索框过滤中文别名/名称
      listCard.querySelector<HTMLButtonElement>('[data-filter="all"]')!.click();
      expect(gridTiles()).toHaveLength(4);
      const searchInput = listCard.querySelector<HTMLInputElement>(".pzn-notes-search")!;
      searchInput.value = "数据查询";
      searchInput.dispatchEvent(new Event("input"));
      expect(gridTiles().map((el) => el.dataset.pluginId)).toEqual(["dataview"]);

      // 清空搜索、切回待补全并测试单插件按钮与批量按钮
      searchInput.value = "";
      searchInput.dispatchEvent(new Event("input"));
      listCard.querySelector<HTMLButtonElement>('[data-filter="missing"]')!.click();

      const editSpy = vi.spyOn(plugin, "openNoteEditor").mockImplementation(() => {});
      const oneSpy = vi.spyOn(plugin, "generateOne").mockResolvedValue({
        alias: "阿尔法",
        description: "中文说明。",
        kind: "translation",
        fingerprint: "",
        source: "",
        createdAt: 1,
        model: "",
        warning: "",
      });

      const alphaTile = gridTiles()[0];
      const tileButtons = [...alphaTile.querySelectorAll<HTMLButtonElement>("button")];
      tileButtons.find((b) => b.textContent === "编辑")!.click();
      expect(editSpy).toHaveBeenCalledWith("alpha", "Alpha");
      expect(tileButtons.find((b) => b.textContent === "AI 生成")!.disabled).toBe(true);

      tileButtons.find((b) => b.textContent === "免费补全")!.click();
      await vi.waitFor(() => {
        expect(oneSpy).toHaveBeenCalledWith("alpha", "translation");
      });

      const batchSpy = vi.spyOn(plugin, "generateBatch").mockResolvedValue({ done: 1, total: 1 });
      freeBtn.click();
      await vi.waitFor(() => {
        expect(batchSpy).toHaveBeenCalledWith("translation", expect.any(Function));
        expect(batchCard.querySelector(".setting-item-description")!.textContent).toContain("已处理 1 个插件");
      });

      // 底部“使用说明”默认收起
      const helpDetails = panel.querySelector<HTMLDetailsElement>("details.ba-settings-section")!;
      expect(helpDetails.open).toBe(false);
      expect(helpDetails.textContent).toContain("4,500 字符");

      // “插件译注清单”点击标题可折叠，且切换页签后记忆状态，不影响“使用说明”
      const listSummaryEl = listCard.querySelector<HTMLElement>("summary.pzn-card-head")!;
      listSummaryEl.click();
      expect(listCard.open).toBe(false);
      tab.setMode("ui");
      tab.setMode("notes");
      expect(listCard.open).toBe(false);
      listSummaryEl.click();
      expect(listCard.open).toBe(true);
    } finally {
      root.remove();
    }

    // 所有插件均已有中文译注时：自动展示全部、批量按钮禁用且提示无需补全
    const host2 = createTestHost();
    host2.plugin.installedManifests = async () => [
      { id: "dataview", name: "Dataview", description: "Query notes", version: "0.5", path: ".obsidian/plugins/dataview/manifest.json" },
    ];
    const tab2 = new ChineseNotesSettings(host2.app as never, host2.plugin);
    const root2 = document.createElement("div");
    document.body.append(root2);
    try {
      tab2.renderPage(root2);
      tab2.setMode("notes");
      await vi.waitFor(() => {
        expect(tab2.manifests).toHaveLength(1);
      });
      const panel2 = root2.querySelector<HTMLElement>("#pzn-panel-notes")!;
      expect(panel2.querySelector(".pzn-notes-batch-card .setting-item-description")!.textContent).toContain(
        "均已有中文译注，无需批量补全",
      );
      expect(panel2.querySelector<HTMLButtonElement>(".pzn-notes-batch-card button.mod-cta")!.disabled).toBe(true);
      expect(panel2.querySelector<HTMLButtonElement>('[data-filter="all"]')?.getAttribute("aria-pressed")).toBe("true");
      expect(panel2.querySelectorAll(".pzn-notes-grid .pzn-note-tile")).toHaveLength(1);
    } finally {
      root2.remove();
    }
  });

  test("设置窗口布局页签：原生 Setting 行修改、重置记忆、左栏滑块实时预览与模式禁用", async () => {
    const { app, plugin } = createTestHost();
    const tab = new ChineseNotesSettings(app as never, plugin);
    const root = document.createElement("div");
    document.body.append(root);
    try {
      tab.renderPage(root);
      tab.setMode("window");
      const panel = root.querySelector<HTMLElement>("#pzn-panel-window")!;
      expect([...panel.querySelectorAll(".pzn-card .pzn-card-title")].map((el) => el.textContent)).toEqual([
        "窗口尺寸记忆",
        "内容与导航宽度",
      ]);
      expect(panel.querySelector(".pzn-card-note")?.textContent).toContain("CSS 片段");

      const range = panel.querySelector<HTMLInputElement>("input.pzn-slider")!;
      const sliderVal = panel.querySelector<HTMLElement>(".pzn-slider-value")!;

      range.value = "315";
      range.dispatchEvent(new Event("input"));
      expect(sliderVal.textContent).toBe("315px");
      expect(range.style.getPropertyValue("--pzn-slider-fill")).toBe("50%");

      range.dispatchEvent(new Event("change"));
      await vi.waitFor(() => {
        expect(plugin.windowConfig.navWidthPx).toBe(315);
      });

      const navSelect = panel.querySelectorAll<HTMLSelectElement>("select.dropdown")[1];
      navSelect.value = "official";
      navSelect.dispatchEvent(new Event("change"));
      expect(range.disabled).toBe(true);

      const resetBtn = [...panel.querySelectorAll("button")].find((b) => b.textContent === "重置为默认")!;
      resetBtn.click();
      expect(panel.querySelector(".pzn-window-memory .setting-item-description")!.textContent).toContain("1200 × 850");
    } finally {
      root.remove();
      plugin.dispose();
    }
  });

  test("划词查译页签：总开关联动禁用、引擎动态说明、TTS 子区按需隐藏与冲突横幅", async () => {
    const { app, plugin } = createTestHost();
    plugin.fingertip.importedLegacy = true;
    const tab = new ChineseNotesSettings(app as never, plugin);
    const root = document.createElement("div");
    document.body.append(root);
    try {
      tab.renderPage(root);
      tab.setMode("fingertip");
      const panel = root.querySelector<HTMLElement>("#pzn-panel-fingertip")!;
      expect(panel.textContent).toContain("已自动导入原 fingertip-translation 设置");

      const findRow = (name: string) =>
        [...panel.querySelectorAll<HTMLElement>(".setting-item")].find(
          (el) => el.querySelector(".setting-item-name")?.textContent === name,
        )!;
      const findControl = <T extends HTMLElement>(name: string) =>
        findRow(name).querySelector<T>("input, select")!;

      const triggerSelect = findControl<HTMLSelectElement>("划词触发方式");
      triggerSelect.value = "auto";
      triggerSelect.dispatchEvent(new Event("change"));
      await vi.waitFor(() => {
        expect(plugin.data.fingertip.triggerMode).toBe("auto");
      });

      // 切换句子翻译源，验证非自动模式不再误显“自动模式”
      const engineSelect = findControl<HTMLSelectElement>("句子翻译源");
      engineSelect.value = "google";
      engineSelect.dispatchEvent(new Event("change"));
      await vi.waitFor(() => {
        expect(findRow("句子翻译源").querySelector(".setting-item-description")!.textContent).toContain("固定使用 Google 翻译");
      });

      // 切换 TTS 为本机系统 TTS 时隐藏神经音色子区
      const ttsSelect = findControl<HTMLSelectElement>("发音来源");
      ttsSelect.value = "browser";
      ttsSelect.dispatchEvent(new Event("change"));
      await vi.waitFor(() => {
        expect(panel.querySelector<HTMLElement>(".pzn-sub-group")!.hidden).toBe(true);
      });

      const showPhoneticToggle = findControl<HTMLInputElement>("显示音标");
      expect(findControl<HTMLSelectElement>("音标显示模式").disabled).toBe(false);
      showPhoneticToggle.checked = false;
      showPhoneticToggle.dispatchEvent(new Event("change"));
      await vi.waitFor(() => {
        expect(plugin.data.fingertip.showPhonetic).toBe(false);
        expect(findControl<HTMLSelectElement>("音标显示模式").disabled).toBe(true);
      });

      // 关闭总开关后，下方卡片及全部控件联动禁用
      const masterToggle = findControl<HTMLInputElement>("启用划词查译");
      expect(masterToggle.checked).toBe(true);
      masterToggle.checked = false;
      masterToggle.dispatchEvent(new Event("change"));
      await vi.waitFor(() => {
        expect(plugin.data.fingertip.enabled).toBe(false);
        expect(findControl<HTMLSelectElement>("划词触发方式").disabled).toBe(true);
        expect(panel.querySelector<HTMLElement>(".pzn-card")?.dataset.disabled).toBe("true");
      });
    } finally {
      root.remove();
      plugin.dispose();
    }

    const conflictHost = createTestHost({ enabledPlugins: ["fingertip-translation"] });
    conflictHost.plugin.loadData = async () => null;
    await conflictHost.plugin.onload();
    const root2 = document.createElement("div");
    document.body.append(root2);
    try {
      conflictHost.plugin.settingsTab.renderPage(root2);
      conflictHost.plugin.settingsTab.setMode("fingertip");
      const panel2 = root2.querySelector<HTMLElement>("#pzn-panel-fingertip")!;
      expect(panel2.querySelector(".ba-conflict-banner")?.textContent).toContain("fingertip-translation");
      const masterToggle2 = panel2.querySelector<HTMLInputElement>(".pzn-status-card input[type='checkbox']")!;
      expect(masterToggle2.disabled).toBe(true);
    } finally {
      root2.remove();
      conflictHost.plugin.dispose();
    }
  });
});
