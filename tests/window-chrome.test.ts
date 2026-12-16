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

  test("打开独立设置窗口时重置为默认：关闭不被覆盖，重开生效，再次拖动关闭仍记忆新尺寸", () => {
    resetNotices();
    const { app, localStorageMap } = createTestHost();

    class MockPopoutSetting {
      popoutStorageKey: string | null = null;
      popout: { win: { screenX: number; screenY: number; outerWidth: number; outerHeight: number; closed: boolean } } | null =
        null;

      getPopoutWindow() {
        return this.popout && !this.popout.win.closed ? this.popout.win : null;
      }

      open() {
        if (this.popout && !this.popout.win.closed) return;
        const stored = this.popoutStorageKey
          ? (app.loadLocalStorage(this.popoutStorageKey) as { x?: number; y?: number; width?: number; height?: number } | null)
          : null;
        this.popout = {
          win: {
            screenX: stored?.x ?? 0,
            screenY: stored?.y ?? 0,
            outerWidth: stored?.width ?? 900,
            outerHeight: stored?.height ?? 700,
            closed: false,
          },
        };
      }

      close() {
        const popout = this.popout;
        if (popout) {
          const { win } = popout;
          if (this.popoutStorageKey && !win.closed) {
            app.saveLocalStorage(this.popoutStorageKey, {
              x: win.screenX,
              y: win.screenY,
              width: win.outerWidth,
              height: win.outerHeight,
            });
          }
          win.closed = true;
        }
        this.popout = null;
      }
    }

    const setting = new MockPopoutSetting();
    const rawClose = setting.close.bind(setting);
    (app as unknown as { setting: MockPopoutSetting }).setting = setting;

    const controller = new WindowChromeController({
      app: app as never,
      getDocuments: () => [],
    });

    try {
      controller.applySettingsWindowMemory();

      // 场景 1：打开 popout（模拟历史尺寸 1470x865），在窗口打开时重置，关闭后重开
      localStorageMap.set(SETTINGS_MEMORY_KEY, { x: 16, y: 246, width: 1470, height: 865 });
      setting.open();
      expect(setting.popout?.win.outerWidth).toBe(1470);
      expect(setting.popout?.win.outerHeight).toBe(865);

      controller.resetSettingsWindowMemory();
      expect(localStorageMap.get(SETTINGS_MEMORY_KEY)).toEqual({ width: 1200, height: 850 });
      expect(setting.popoutStorageKey).toBeNull();

      setting.close();
      expect(localStorageMap.get(SETTINGS_MEMORY_KEY)).toEqual({ width: 1200, height: 850 });
      expect(setting.popoutStorageKey).toBe(SETTINGS_MEMORY_KEY);

      setting.open();
      expect(setting.popout?.win.outerWidth).toBe(1200);
      expect(setting.popout?.win.outerHeight).toBe(850);

      setting.popout!.win.outerWidth = 1360;
      setting.popout!.win.outerHeight = 900;
      setting.close();
      expect(localStorageMap.get(SETTINGS_MEMORY_KEY)).toEqual({ x: 0, y: 0, width: 1360, height: 900 });

      // 场景 2：通过初始化时预绑定的 rawClose（绕过 setting.close 包装）关闭
      setting.open();
      controller.resetSettingsWindowMemory();
      rawClose();
      expect(localStorageMap.get(SETTINGS_MEMORY_KEY)).toEqual({ width: 1200, height: 850 });
      expect(setting.popoutStorageKey).toBeNull();

      setting.open();
      expect(setting.popoutStorageKey).toBe(SETTINGS_MEMORY_KEY);
      expect(setting.popout?.win.outerWidth).toBe(1200);
      expect(setting.popout?.win.outerHeight).toBe(850);

      // 场景 3：重置后窗口仍未关闭期间再次调用 open()，不得提前恢复 popoutStorageKey
      controller.resetSettingsWindowMemory();
      setting.open();
      expect(setting.popoutStorageKey).toBeNull();
      setting.close();
      expect(localStorageMap.get(SETTINGS_MEMORY_KEY)).toEqual({ width: 1200, height: 850 });
      expect(setting.popoutStorageKey).toBe(SETTINGS_MEMORY_KEY);

      // 场景 4：窗口未打开时重置，不清空 popoutStorageKey，下次打开拖动后正常保存
      controller.resetSettingsWindowMemory();
      expect(setting.popoutStorageKey).toBe(SETTINGS_MEMORY_KEY);
      setting.open();
      setting.popout!.win.outerWidth = 1280;
      setting.popout!.win.outerHeight = 880;
      setting.close();
      expect(localStorageMap.get(SETTINGS_MEMORY_KEY)).toEqual({ x: 0, y: 0, width: 1280, height: 880 });

      // 场景 5：dispose 恢复原型方法并清理 popoutStorageKey
      controller.dispose();
      expect(Object.prototype.hasOwnProperty.call(setting, "open")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(setting, "close")).toBe(false);
      expect(setting.popoutStorageKey).toBeNull();
    } finally {
      controller.dispose();
    }
  });

  test("setting.open 触发 onSettingOpen 回调，且回调异常不阻断设置打开", () => {
    const { app } = createTestHost();
    let calls = 0;
    let shouldThrow = false;
    const setting = {
      popoutStorageKey: null as string | null,
      open(value: string) {
        return `opened:${value}`;
      },
      close() {},
    };
    (app as unknown as { setting: typeof setting }).setting = setting;

    const controller = new WindowChromeController({
      app: app as never,
      getDocuments: () => [],
      onSettingOpen: () => {
        calls += 1;
        if (shouldThrow) throw new Error("sync failure");
      },
    });

    try {
      controller.applySettingsWindowMemory();
      expect(setting.open("general")).toBe("opened:general");
      expect(calls).toBe(1);

      shouldThrow = true;
      expect(setting.open("community-plugins")).toBe("opened:community-plugins");
      expect(calls).toBe(2);
    } finally {
      controller.dispose();
    }
  });
});
