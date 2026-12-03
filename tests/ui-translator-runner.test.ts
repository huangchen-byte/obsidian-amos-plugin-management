// @vitest-environment jsdom
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { defaultProfile } from "../src/services";
import { UiTranslatorController } from "../src/ui-translator/controller";
import { sha256Hex } from "../src/ui-translator/hash";
import { themeId } from "../src/ui-translator/theme-settings";
import { createTestHost } from "./fixtures";
import { setRequestHandler } from "./obsidian-runtime";

beforeEach(() => {
  setRequestHandler(async () => {
    throw new Error("测试未配置网络响应");
  });
});

describe("UiTranslatorController 迁移导入、冲突保护与批处理任务", () => {
  test("首次加载若本目录无词典，只读导入库外 ObsidianBilingualAssistant 已有桌面词典", async () => {
    const tempBase = fs.mkdtempSync(path.join(os.tmpdir(), "pzn-legacy-import-"));
    try {
      const legacyDir = path.join(tempBase, "ObsidianBilingualAssistant", sha256Hex("/test-vault").slice(0, 20));
      fs.mkdirSync(legacyDir, { recursive: true });
      const legacyFile = path.join(legacyDir, "translations.json");
      const sampleCatalog = [
        {
          pluginId: "demo-plugin",
          version: "1.0.0",
          sourceHash: "abc",
          language: "简体中文",
          enabled: true,
          updatedAt: "2026-01-01T00:00:00.000Z",
          strings: { Settings: "设置" },
        },
      ];
      fs.writeFileSync(legacyFile, JSON.stringify(sampleCatalog), "utf8");

      const { plugin, files } = createTestHost();
      await plugin.uiTranslator.initStorage(tempBase);
      expect(plugin.uiTranslator.importedCount).toBe(1);
      expect(plugin.uiTranslator.getPack("demo-plugin")?.strings.Settings).toBe("设置");
      expect(files.has(".obsidian/plugins/plugin-zh-notes/ui-translations.json")).toBe(true);
      expect(JSON.parse(fs.readFileSync(legacyFile, "utf8"))).toEqual(sampleCatalog);
    } finally {
      fs.rmSync(tempBase, { recursive: true, force: true });
    }
  });

  test("translatePlugin 完成词条扫描、断点续译、取消保护与代码篡改检测", async () => {
    const { plugin, files, secrets } = createTestHost({
      manifests: {
        "demo-plugin": {
          id: "demo-plugin",
          name: "Demo Plugin",
          description: "English",
          version: "1.0.0",
          dir: ".obsidian/plugins/demo-plugin",
        },
      },
    });
    files.set(
      ".obsidian/plugins/demo-plugin/main.js",
      'new Setting(el).setName("Enable sync").setDesc("Sync automatically across devices.");',
    );
    secrets.set("k1", "sk-test");
    plugin.data.settings = {
      ...defaultProfile("openai"),
      model: "gpt-4.1-mini",
      secretId: "k1",
    };

    const controller = new UiTranslatorController(plugin);
    await controller.initStorage();

    // First attempt fails after writing checkpoint (status 400 is not retried by Engine)
    let callCount = 0;
    setRequestHandler(async (opts) => {
      callCount++;
      if (callCount === 1) {
        return {
          status: 400,
          json: {},
        };
      }
      const req = JSON.parse((opts as { body: string }).body) as { messages: Array<{ role: string; content: string }> };
      const items = JSON.parse(req.messages.find((m) => m.role === "user")!.content) as Array<{ id: string; text: string }>;
      const mapped = Object.fromEntries(
        items.map((item) => [
          item.id,
          item.text === "Enable sync" ? "启用同步" : "在设备间自动同步。",
        ]),
      );
      return {
        status: 200,
        json: { choices: [{ message: { content: JSON.stringify(mapped) } }] },
      };
    });

    await expect(controller.translatePlugin("demo-plugin")).rejects.toThrow(/HTTP 400/);
    expect(controller.busyId).toBe("");

    // Second attempt succeeds and saves pack
    const res = await controller.translatePlugin("demo-plugin");
    expect(res.total).toBe(2);
    expect(controller.getPack("demo-plugin")?.strings["Enable sync"]).toBe("启用同步");

    // Source modification during run aborts cleanly
    files.set(
      ".obsidian/plugins/demo-plugin/main.js",
      'new Setting(el).setName("Changed label").setDesc("Updated desc.");',
    );
    setRequestHandler(async (opts) => {
      files.set(".obsidian/plugins/demo-plugin/main.js", 'new Setting(el).setName("Tampered").setDesc("Tampered");');
      const req = JSON.parse((opts as { body: string }).body) as { messages: Array<{ role: string; content: string }> };
      const items = JSON.parse(req.messages.find((m) => m.role === "user")!.content) as Array<{ id: string }>;
      return {
        status: 200,
        json: { choices: [{ message: { content: JSON.stringify(Object.fromEntries(items.map((i) => [i.id, "已改"]))) } }] },
      };
    });
    await expect(controller.translatePlugin("demo-plugin")).rejects.toThrow(/发生变化/);

    // Explicit cancel() aborts pending plugin translation cleanly
    files.set(
      ".obsidian/plugins/demo-plugin/main.js",
      'new Setting(el).setName("Cancelable label").setDesc("Cancelable desc.");',
    );
    let resolvePending!: () => void;
    setRequestHandler(
      () =>
        new Promise((resolve) => {
          resolvePending = () => resolve({ status: 200, json: { choices: [{ message: { content: "{}" } }] } });
        }),
    );
    const pending = controller.translatePlugin("demo-plugin");
    while (!resolvePending) await new Promise((r) => setImmediate(r));
    controller.cancel();
    resolvePending();
    await expect(pending).rejects.toThrow(/已取消/);
    expect(controller.busyId).toBe("");
  });

  test("translateTheme 校验 Style Settings 依赖、执行主题汉化并在切换主题时中止", async () => {
    const { plugin, files, secrets, app } = createTestHost({
      theme: "Minimal",
      plugins: {},
    });
    secrets.set("k1", "sk-test");
    plugin.data.settings = {
      ...defaultProfile("openai"),
      model: "gpt-4.1-mini",
      secretId: "k1",
    };

    const controller = new UiTranslatorController(plugin);
    await controller.initStorage();

    await expect(controller.translateTheme()).rejects.toThrow(/Style Settings/);

    (app.plugins.plugins as Record<string, unknown>)["obsidian-style-settings"] = {};
    files.set(
      ".obsidian/themes/Minimal/theme.css",
      `/* @settings
name: Minimal
id: minimal-theme
settings:
  - id: accent
    type: variable-text
    title: Accent Color
*/`,
    );

    setRequestHandler(async (opts) => {
      const req = JSON.parse((opts as { body: string }).body) as { messages: Array<{ role: string; content: string }> };
      const items = JSON.parse(req.messages.find((m) => m.role === "user")!.content) as Array<{ id: string }>;
      return {
        status: 200,
        json: { choices: [{ message: { content: JSON.stringify(Object.fromEntries(items.map((i) => [i.id, "强调色"]))) } }] },
      };
    });

    const progress: string[] = [];
    const res = await controller.translateTheme((s) => progress.push(s));
    expect(res).toEqual({ total: 1, translated: 1 });
    expect(controller.getPack(themeId("Minimal"))?.strings).toEqual({
      '["minimal-theme","accent","title","Accent Color"]': "强调色",
    });
    expect(progress.at(-1)).toContain("已保存 1 条");

    // Theme switched mid-flight triggers error
    files.set(
      ".obsidian/themes/Minimal/theme.css",
      `/* @settings
name: Minimal
id: minimal-theme
settings:
  - id: accent2
    type: variable-text
    title: Secondary Color
*/`,
    );
    setRequestHandler(async (opts) => {
      app.customCss.theme = "OtherTheme";
      const req = JSON.parse((opts as { body: string }).body) as { messages: Array<{ role: string; content: string }> };
      const items = JSON.parse(req.messages.find((m) => m.role === "user")!.content) as Array<{ id: string }>;
      return {
        status: 200,
        json: { choices: [{ message: { content: JSON.stringify(Object.fromEntries(items.map((i) => [i.id, "辅助色"]))) } }] },
      };
    });
    await expect(controller.translateTheme()).rejects.toThrow(/已切换/);
    controller.dispose();
  });
});
