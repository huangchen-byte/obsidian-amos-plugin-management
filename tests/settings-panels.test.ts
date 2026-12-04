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
  test("默认落地为「AI引擎配置」，5 个页签顺序正确，键盘导航与声明式清理正常", () => {
    const { app, plugin } = createTestHost();
    const tab = new ChineseNotesSettings(app as never, plugin);
    const root = document.createElement("div");
    document.body.append(root);
    try {
      tab.renderPage(root);
      expect(tab.mode).toBe("service");
      expect(root.dataset.baIgnore).toBe("");
      const tabButtons = [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
      expect(tabButtons.map((b) => b.textContent)).toEqual(["AI引擎配置", "插件界面汉化", "插件译注", "划词查译", "设置窗口布局"]);
      expect(tabButtons[0].getAttribute("aria-selected")).toBe("true");
      expect(root.querySelector<HTMLElement>("#pzn-panel-service")!.hidden).toBe(false);
      expect(root.querySelector<HTMLElement>("#pzn-panel-ui")!.hidden).toBe(true);

      tabButtons[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
      expect(tab.mode).toBe("window");
      tabButtons[4].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      expect(tab.mode).toBe("service");
      tabButtons[0].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
      expect(tab.mode).toBe("window");
      tabButtons[4].dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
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

  test("manage-translations 命令直接打开设置并切到「界面汉化」页签", async () => {
    const { plugin, commands, activeSettingTabCalls, openSpy } = createTestHost();
    plugin.loadData = async () => null;
    await plugin.onload();
    const cmd = commands.find((c) => c.id === "manage-translations");
    expect(cmd).toBeDefined();
    cmd!.callback();
    expect(activeSettingTabCalls).toEqual(["plugin-zh-notes"]);
    expect(plugin.settingsTab.mode).toBe("ui");
    expect(commands.some((c) => c.id === "toggle-ui")).toBe(true);
    expect(openSpy).toHaveBeenCalled();
    plugin.dispose();
  });
});

describe("5 个设置页签各自独立的交互验证", () => {
  test("翻译服务页签：草稿按服务商隔离、拉取模型、手动输入与保存测试", async () => {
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

  test("界面汉化页签：冲突警告横幅、按钮 DOM 稳定性与词典开关切换", async () => {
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
      ".obsidian/plugins/plugin-zh-notes/ui-translations.json",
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

      const findBtn = (label: string) =>
        [...root.querySelectorAll<HTMLButtonElement>("#pzn-panel-ui .ba-plugin-list button")].find(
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
      enableBtn!.click();
      await vi.waitFor(() => {
        expect(plugin.uiTranslator.getPack("demo-plugin")?.enabled).toBe(true);
      });
    } finally {
      root.remove();
      plugin.dispose();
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

  test("插件简介页签：机器学习服务切换禁用 AI 按钮，额度条显示今日用量，可发起批量补全", async () => {
    const { app, plugin } = createTestHost();
    plugin.data.usage = { date: new Date().toISOString().slice(0, 10), chars: 1200 };
    plugin.installedManifests = async () => [
      { id: "alpha", name: "Alpha", description: "English desc", version: "1.0", path: ".obsidian/plugins/alpha/manifest.json" },
    ];
    const tab = new ChineseNotesSettings(app as never, plugin);
    const root = document.createElement("div");
    document.body.append(root);
    try {
      tab.renderPage(root);
      tab.setMode("notes");
      await vi.waitFor(() => {
        expect(tab.manifests).toHaveLength(1);
      });

      const panel = root.querySelector<HTMLElement>("#pzn-panel-notes")!;
      const aiBtn = panel.querySelector<HTMLButtonElement>(".pzn-ai-step button.pzn-primary")!;
      const freeBtn = panel.querySelector<HTMLButtonElement>(".pzn-free-card button.pzn-primary")!;
      expect(aiBtn.disabled).toBe(true);
      expect(freeBtn.hidden).toBe(false);
      expect(panel.querySelector(".pzn-quota-header")!.textContent).toContain("1,200 / 4,500");

      const batchSpy = vi.spyOn(plugin, "generateBatch").mockResolvedValue({ done: 1, total: 1 });
      freeBtn.click();
      await vi.waitFor(() => {
        expect(batchSpy).toHaveBeenCalledWith("translation", expect.any(Function));
        expect(panel.querySelector(".pzn-free-card .pzn-result-status")!.textContent).toContain("已处理 1 个插件");
      });
    } finally {
      root.remove();
    }
  });

  test("设置窗口页签：尺寸修改、重置记忆、左栏滑块实时预览与模式禁用", async () => {
    const { app, plugin } = createTestHost();
    const tab = new ChineseNotesSettings(app as never, plugin);
    const root = document.createElement("div");
    document.body.append(root);
    try {
      tab.renderPage(root);
      tab.setMode("window");
      const panel = root.querySelector<HTMLElement>("#pzn-panel-window")!;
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
      expect(panel.querySelector(".pzn-window-actions .pzn-muted")!.textContent).toContain("1200 × 850");
    } finally {
      root.remove();
      plugin.dispose();
    }
  });

  test("划词翻译页签：总开关、触发与音标联动、导入提示与冲突横幅", async () => {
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

      const findControl = <T extends HTMLElement>(name: string) => {
        const item = [...panel.querySelectorAll(".setting-item")].find(
          (el) => el.querySelector(".setting-item-name")?.textContent === name,
        )!;
        return item.querySelector<T>("input, select")!;
      };

      const masterToggle = findControl<HTMLInputElement>("启用划词翻译");
      expect(masterToggle.checked).toBe(true);
      masterToggle.checked = false;
      masterToggle.dispatchEvent(new Event("change"));
      await vi.waitFor(() => {
        expect(plugin.data.fingertip.enabled).toBe(false);
      });

      const triggerSelect = findControl<HTMLSelectElement>("划词触发方式");
      triggerSelect.value = "auto";
      triggerSelect.dispatchEvent(new Event("change"));
      await vi.waitFor(() => {
        expect(plugin.data.fingertip.triggerMode).toBe("auto");
      });

      const showPhoneticToggle = findControl<HTMLInputElement>("显示音标");
      const phoneticModeSelect = findControl<HTMLSelectElement>("音标显示模式");
      expect(phoneticModeSelect.disabled).toBe(false);
      showPhoneticToggle.checked = false;
      showPhoneticToggle.dispatchEvent(new Event("change"));
      await vi.waitFor(() => {
        expect(plugin.data.fingertip.showPhonetic).toBe(false);
        expect(findControl<HTMLSelectElement>("音标显示模式").disabled).toBe(true);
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
      const masterToggle2 = panel2.querySelector<HTMLInputElement>(".ba-settings-status input[type='checkbox']")!;
      expect(masterToggle2.disabled).toBe(true);
    } finally {
      root2.remove();
      conflictHost.plugin.dispose();
    }
  });
});
