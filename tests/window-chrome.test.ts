// @vitest-environment jsdom
import { describe, expect, test } from "vitest";
import { SETTINGS_MEMORY_KEY, WINDOW_VARS_STYLE_ID, WindowChromeController, windowData } from "../src/window-chrome";
import { createTestHost } from "./fixtures";
import { noticeMessages, resetNotices } from "./obsidian-runtime";

describe("设置窗口配置归一化与 WindowChromeController", () => {
  test("windowData 归一化越界值与非法的宽度/导航模式", () => {
    expect(windowData(null)).toEqual({
      defaultWidth: 1200,
      defaultHeight: 850,
      contentWidth: "full",
      navMode: "custom",
      navWidthPx: 260,
    });
    const custom = windowData({
      defaultWidth: "980",
      defaultHeight: 1e9,
      contentWidth: "weird",
      navMode: "follow",
      navWidthPx: 999,
    });
    expect(custom.defaultWidth).toBe(980);
    expect(custom.defaultHeight).toBe(4320);
    expect(custom.contentWidth).toBe("full");
    expect(custom.navMode).toBe("follow");
    expect(custom.navWidthPx).toBe(420);
  });

  test("apply / setConfig / clear / dispose 正确管理 body class 与 CSS 变量 style", () => {
    const { app } = createTestHost();
    const extraDoc = document.implementation.createHTMLDocument("popout");
    const controller = new WindowChromeController({
      app: app as never,
      getDocuments: () => [document, extraDoc],
    });

    try {
      controller.apply(true);
      expect(document.body.classList.contains("amos-settings-width-full")).toBe(true);
      expect(document.body.classList.contains("amos-settings-nav-custom")).toBe(true);
      expect(document.getElementById(WINDOW_VARS_STYLE_ID)?.textContent).toBe(":root { --amos-settings-nav-width: 260px; }");
      expect(extraDoc.body.classList.contains("amos-settings-width-full")).toBe(true);
      expect(extraDoc.getElementById(WINDOW_VARS_STYLE_ID)?.textContent).toBe(
        ":root { --amos-settings-nav-width: 260px; }",
      );

      controller.setConfig({ contentWidth: "default", navMode: "official" });
      expect(document.body.classList.contains("amos-settings-width-full")).toBe(false);
      expect(document.body.classList.contains("amos-settings-nav-custom")).toBe(false);
      expect(document.getElementById(WINDOW_VARS_STYLE_ID)).toBeNull();
      expect(extraDoc.getElementById(WINDOW_VARS_STYLE_ID)).toBeNull();

      controller.setConfig({ contentWidth: "follow", navMode: "custom", navWidthPx: 320 });
      expect(document.body.classList.contains("amos-settings-width-follow")).toBe(true);
      expect(document.getElementById(WINDOW_VARS_STYLE_ID)?.textContent).toBe(":root { --amos-settings-nav-width: 320px; }");

      controller.applySettingsWindowMemory();
      expect(app.setting.popoutStorageKey).toBe(SETTINGS_MEMORY_KEY);

      controller.dispose();
      expect(app.setting.popoutStorageKey).toBeNull();
      expect(document.body.classList.contains("amos-settings-width-follow")).toBe(false);
      expect(document.getElementById(WINDOW_VARS_STYLE_ID)).toBeNull();
    } finally {
      controller.dispose();
    }
  });

  test("尺寸记忆读写、越界钳位与重置提示", () => {
    resetNotices();
    const { app, localStorageMap } = createTestHost();
    const controller = new WindowChromeController({
      app: app as never,
      getDocuments: () => [],
    });

    controller.applySettingsWindowMemory();
    expect(localStorageMap.get(SETTINGS_MEMORY_KEY)).toEqual({ width: 1200, height: 850 });

    localStorageMap.set(SETTINGS_MEMORY_KEY, { width: 100, height: 1500 });
    expect(controller.rememberedWindowSize()).toEqual({ width: 400, height: 1500 });

    controller.resetSettingsWindowMemory();
    expect(localStorageMap.get(SETTINGS_MEMORY_KEY)).toEqual({ width: 1200, height: 850 });
    expect(noticeMessages.some((m) => m.includes("已重置"))).toBe(true);
  });

  test("popout 存在同 ID 重复 style 节点时 apply 去重为 1 个且 clear 全部清理", () => {
    const { app } = createTestHost();
    const extraDoc = document.implementation.createHTMLDocument("popout-dup");
    const dup1 = extraDoc.createElement("style");
    dup1.id = WINDOW_VARS_STYLE_ID;
    dup1.textContent = ":root { --amos-settings-nav-width: 220px; }";
    const dup2 = extraDoc.createElement("style");
    dup2.id = WINDOW_VARS_STYLE_ID;
    dup2.textContent = ":root { --amos-settings-nav-width: 240px; }";
    extraDoc.head.append(dup1, dup2);

    const controller = new WindowChromeController({
      app: app as never,
      getDocuments: () => [extraDoc],
    });

    try {
      controller.apply(true);
      const afterApply = extraDoc.querySelectorAll(`#${WINDOW_VARS_STYLE_ID}`);
      expect(afterApply).toHaveLength(1);
      expect(afterApply[0].textContent).toBe(":root { --amos-settings-nav-width: 260px; }");

      const cloned = extraDoc.createElement("style");
      cloned.id = WINDOW_VARS_STYLE_ID;
      cloned.textContent = ":root { --amos-settings-nav-width: 260px; }";
      extraDoc.head.append(cloned);
      expect(extraDoc.querySelectorAll(`#${WINDOW_VARS_STYLE_ID}`)).toHaveLength(2);

      controller.clear();
      expect(extraDoc.querySelectorAll(`#${WINDOW_VARS_STYLE_ID}`)).toHaveLength(0);
    } finally {
      controller.dispose();
    }
  });
});
