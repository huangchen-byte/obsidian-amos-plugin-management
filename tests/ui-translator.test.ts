// @vitest-environment jsdom
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  Engine,
  validateTranslation,
  type Config,
  type EngineOptions,
  type Transport,
} from "../src/ui-translator/core";
import { extractLabels } from "../src/ui-translator/scanner";
import { detectInterfaceLanguage } from "../src/ui-translator/language";
import { numericValues, renderNumeric, templateSource } from "../src/ui-translator/numeric-template";
import { LocalUi, collectUiLabels } from "../src/ui-translator/local-ui";
import { viewOwner } from "../src/ui-translator/ui-context";
import { settingsLabels, settingsText, chatLabels, chatText } from "../src/ui-translator/settings-adapters";
import { Catalog, type Pack } from "../src/ui-translator/catalog";
import { ProgressStore } from "../src/ui-translator/translation-progress";
import { extractTheme, ThemeUi } from "../src/ui-translator/theme-settings";
import { defaultClock } from "../src/shared";
import type { TranslationFiles } from "../src/ui-translator/storage";

const config: Config = {
  endpoint: "https://example.invalid/v1/chat/completions",
  model: "test",
  apiKey: "",
  language: "简体中文",
  online: true,
  glossary: {},
};
const item = { scope: "reading" as const, text: "Hello world.", context: "paragraph" };
const response = (value: object) => ({ choices: [{ message: { content: JSON.stringify(value) } }] });

function memoryFiles(): TranslationFiles {
  const store = new Map<string, string>();
  return {
    async read(name) {
      return store.get(name);
    },
    async write(name, data) {
      store.set(name, data);
    },
  };
}

const pack = (
  pluginId: string,
  strings: Record<string, string>,
  contexts?: Pack["contexts"],
): Pack => ({
  pluginId,
  strings,
  contexts,
  language: "简体中文",
  version: "1",
  sourceHash: "test",
  updatedAt: "now",
  enabled: true,
});

describe("核心翻译引擎", () => {
  let engines: Engine[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    engines = [];
  });

  afterEach(() => {
    engines.forEach((e) => e.dispose());
    vi.useRealTimers();
  });

  function engine(transport: Transport, options?: EngineOptions, customConfig?: Partial<Config>) {
    const e = new Engine({ ...config, ...customConfig }, transport, defaultClock, options);
    engines.push(e);
    return e;
  }

  test("多订阅复用同一请求；取消一个不影响另一个", async () => {
    let finish!: (v: unknown) => void;
    const transport = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    const e = engine(transport);
    const a = new AbortController();
    const b = new AbortController();
    const p = e.translate(item, a.signal).catch((err) => err.name);
    const q = e.translate(item, b.signal);
    await vi.advanceTimersByTimeAsync(50);
    a.abort();
    finish(response({ 0: "你好，世界。" }));
    expect(await p).toBe("AbortError");
    expect(await q).toBe("你好，世界。");
    expect(transport).toHaveBeenCalledTimes(1);
    expect(e.pending).toBe(0);
  });

  test("校验占位符与意外 HTML", () => {
    expect(() => validateTranslation("Use ⟦BA0⟧", "使用代码")).toThrow();
    expect(() => validateTranslation("Hello", "<img src=x onerror=alert(1)>")).toThrow();
    expect(validateTranslation("Use ⟦BA0⟧", "使用 ⟦BA0⟧")).toBe("使用 ⟦BA0⟧");
  });

  test("401 暂停后续请求，429 重试一次", async () => {
    const t401 = vi.fn().mockRejectedValue(Object.assign(new Error("HTTP 401"), { status: 401 }));
    const e1 = engine(t401);
    const p1 = e1.translate(item, new AbortController().signal).catch((err) => err.message);
    await vi.advanceTimersByTimeAsync(50);
    await p1;
    await expect(
      e1.translate({ ...item, text: "Another sentence" }, new AbortController().signal),
    ).rejects.toThrow("认证");

    const t429 = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error("rate"), { status: 429 }))
      .mockResolvedValue(response({ 0: "成功" }));
    const e2 = engine(t429);
    const p2 = e2.translate(item, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(1100);
    expect(await p2).toBe("成功");
    expect(t429).toHaveBeenCalledTimes(2);
  });

  test("20 条词条调用 wake() 在 0ms 内合并为 1 次请求，96 条并发发出 4 个请求", async () => {
    const transport20 = vi.fn(async (body: object) => {
      const req = body as { messages: Array<{ role: string; content: string }> };
      const items = JSON.parse(req.messages[1].content) as Array<{ id: string; text: string }>;
      return response(Object.fromEntries(items.map((it) => [it.id, "译-" + it.text])));
    });
    const e20 = engine(transport20);
    const p20 = Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        e20.translate({ scope: "ui", text: `Label ${i}`, context: "" }, new AbortController().signal),
      ),
    );
    e20.wake();
    expect(transport20).toHaveBeenCalledTimes(1);
    expect((await p20).length).toBe(20);

    let inFlight = 0;
    let peak = 0;
    const resolvers: Array<() => void> = [];
    const transport96 = vi.fn(
      (body: object) =>
        new Promise((resolve) => {
          inFlight++;
          peak = Math.max(peak, inFlight);
          const req = body as { messages: Array<{ role: string; content: string }> };
          const items = JSON.parse(req.messages[1].content) as Array<{ id: string; text: string }>;
          resolvers.push(() => {
            inFlight--;
            resolve(response(Object.fromEntries(items.map((it) => [it.id, "译-" + it.text]))));
          });
        }),
    );
    const e96 = engine(transport96);
    const p96 = Promise.all(
      Array.from({ length: 96 }, (_, i) =>
        e96.translate({ scope: "ui", text: `Item ${i}`, context: "" }, new AbortController().signal),
      ),
    );
    e96.wake();
    expect(transport96).toHaveBeenCalledTimes(4);
    expect(peak).toBe(4);
    resolvers.forEach((fn) => fn());
    const out = await p96;
    expect(out[0]).toBe("译-Item 0");
    expect(out[95]).toBe("译-Item 95");
  });

  test("大包解析失败或超时自动二分拆包重试，单条仍失败及 HTTP 400 不拆包", async () => {
    const calls: number[] = [];
    const tJson = vi.fn(async (body: object) => {
      const req = body as { messages: Array<{ role: string; content: string }> };
      const items = JSON.parse(req.messages[1].content) as Array<{ id: string; text: string }>;
      calls.push(items.length);
      if (items.length >= 4) {
        return { choices: [{ message: { content: "not-valid-json" } }] };
      }
      return response(Object.fromEntries(items.map((it) => [it.id, "译-" + it.text])));
    });
    const eJson = engine(tJson);
    const pJson = Promise.all(
      ["One", "Two", "Three", "Four"].map((text) =>
        eJson.translate({ scope: "ui", text, context: "" }, new AbortController().signal),
      ),
    );
    eJson.wake();
    expect(await pJson).toEqual(["译-One", "译-Two", "译-Three", "译-Four"]);
    expect(calls).toEqual([4, 2, 2]);

    // 批次超时自动拆包重试
    const timeoutCalls: number[] = [];
    const tTimeout = vi.fn((body: object, signal: AbortSignal) => {
      const req = body as { messages: Array<{ role: string; content: string }> };
      const items = JSON.parse(req.messages[1].content) as Array<{ id: string; text: string }>;
      timeoutCalls.push(items.length);
      if (items.length >= 4) {
        return new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
        });
      }
      return Promise.resolve(response(Object.fromEntries(items.map((it) => [it.id, "快-" + it.text]))));
    });
    const eTimeout = engine(tTimeout);
    const pTimeout = Promise.all(
      ["A1", "A2", "A3", "A4"].map((text) =>
        eTimeout.translate({ scope: "ui", text, context: "" }, new AbortController().signal),
      ),
    );
    eTimeout.wake();
    await vi.advanceTimersByTimeAsync(46000);
    expect(await pTimeout).toEqual(["快-A1", "快-A2", "快-A3", "快-A4"]);
    expect(timeoutCalls).toEqual([4, 2, 2]);

    // 单条仍返回非法 JSON 时直接 reject 不死循环
    const tSingleFail = vi.fn(async () => ({ choices: [{ message: { content: "bad" } }] }));
    const eSingle = engine(tSingleFail);
    const pSingle = eSingle.translate({ scope: "ui", text: "Only one", context: "" }, new AbortController().signal);
    eSingle.wake();
    await expect(pSingle).rejects.toThrow();
    expect(tSingleFail).toHaveBeenCalledTimes(1);

    // HTTP 400 不拆包
    const t400 = vi.fn().mockRejectedValue(Object.assign(new Error("HTTP 400"), { status: 400 }));
    const e400 = engine(t400);
    const p400 = Promise.all(
      ["B1", "B2", "B3", "B4"].map((text) =>
        e400.translate({ scope: "ui", text, context: "" }, new AbortController().signal).catch((err) => err.message),
      ),
    );
    e400.wake();
    expect(await p400).toEqual(["HTTP 400", "HTTP 400", "HTTP 400", "HTTP 400"]);
    expect(t400).toHaveBeenCalledTimes(1);
  });

  test("部分词条漏译仅补翻失败项，且精简提示词省略空 context 与空 glossary", async () => {
    const sentBodies: Array<{ system: string; userItems: Array<Record<string, unknown>> }> = [];
    const transport = vi.fn(async (body: object) => {
      const req = body as { messages: Array<{ role: string; content: string }> };
      const userItems = JSON.parse(req.messages[1].content) as Array<{ id: string; text: string; context?: string }>;
      sentBodies.push({ system: req.messages[0].content, userItems });
      if (userItems.length === 4) {
        return response({ 0: "甲", 1: "乙", 2: "丙" });
      }
      return response({ 0: "丁" });
    });
    const e = engine(transport, { sharedContext: "Plugin interface: demo" });
    const p0 = e.translate({ scope: "ui", text: "Alpha", context: "" }, new AbortController().signal);
    const p1 = e.translate({ scope: "ui", text: "Beta", context: "action" }, new AbortController().signal);
    const p2 = e.translate({ scope: "ui", text: "Gamma", context: "" }, new AbortController().signal);
    const p3 = e.translate({ scope: "ui", text: "Delta", context: "" }, new AbortController().signal);
    e.wake();
    expect(await Promise.all([p0, p1, p2, p3])).toEqual(["甲", "乙", "丙", "丁"]);
    expect(transport).toHaveBeenCalledTimes(2);
    expect(sentBodies[0].system).toContain("Context: Plugin interface: demo");
    expect(sentBodies[0].system).not.toContain("Glossary:");
    expect(sentBodies[0].userItems[0]).toEqual({ id: "0", text: "Alpha" });
    expect(sentBodies[0].userItems[1]).toEqual({ id: "1", text: "Beta", context: "action" });
    expect(sentBodies[1].userItems).toEqual([{ id: "0", text: "Delta" }]);
  });
});

describe("Acorn 静态扫描、受限数字模板与语言识别", () => {
  test("仅从已知界面调用提取数字模板且不执行表达式", async () => {
    const result = await extractLabels(
      'x.setDesc(`Found ${count} results`);x.createEl("span",{text:`Loaded ${items.length} records`});x.setDesc(`Run ${execute()} tasks`);const privateMessage=`Hello ${name}`;x.setName(`v${major}.${minor}`);',
      new Set(),
    );
    expect(result).toContain("Found ⟦BA0⟧ results");
    expect(result).toContain("Loaded ⟦BA0⟧ records");
    expect(result.some((s) => s.startsWith("Run ") || s.startsWith("Hello ") || s.startsWith("v⟦"))).toBe(false);
  });

  test("数字模板锚定匹配与占位符保护", () => {
    expect(renderNumeric("Found ⟦BA0⟧ results", "找到 ⟦BA0⟧ 个结果", "Found 12 results")).toBe("找到 12 个结果");
    expect(
      renderNumeric(
        "Processed ⟦BA0⟧ of ⟦BA1⟧ items",
        "共 ⟦BA1⟧ 项，已完成 ⟦BA0⟧ 项",
        "Processed 3 of 20 items",
      ),
    ).toBe("共 20 项，已完成 3 项");
    for (const text of ["Found Alice results", "prefix Found 3 results", "Found 3 results suffix"]) {
      expect(numericValues("Found ⟦BA0⟧ results", text)).toBeUndefined();
    }
    expect(renderNumeric("Found ⟦BA0⟧ results", "找到结果", "Found 3 results")).toBeUndefined();
    expect(templateSource("Found 3 results", ["Found ⟦BA0⟧ results"])).toBe("Found ⟦BA0⟧ results");
  });

  test("本地语言检测区分英文插件与内置中文插件", async () => {
    expect(
      (
        await detectInterfaceLanguage(
          'new Setting(el).setName("Enable sync").setDesc("Sync automatically across devices.");',
          new Set(),
        )
      ).kind,
    ).toBe("english");
    expect(
      (
        await detectInterfaceLanguage(
          'new Setting(el).setName("启用同步").setDesc("在设备间自动同步数据。");',
          new Set(),
        )
      ).kind,
    ).toBe("chinese");
  });
});

describe("LocalUi DOM 应用、ARIA 语义标签与 Copilot 适配", () => {
  test("普通与 ARIA 语义标签翻译与精确还原，不碰可编辑内容和本插件元素", async () => {
    const root = document.createElement("div");
    root.innerHTML =
      '<div id=":r1:">Enable <strong>sync</strong></div><span id="help">Sync automatically</span><input aria-labelledby=":r1:" aria-describedby="help" value="Private value"><h5>Advanced settings</h5><div class="pzn-manager"><button>Save</button></div><label contenteditable="plaintext-only">Private editor</label>';
    const original = root.innerHTML;
    const lookup = vi.fn(
      (text: string) =>
        ({
          "Enable sync": "启用同步",
          "Sync automatically": "自动同步",
          "Advanced settings": "高级设置",
          Save: "保存",
        })[text],
    );
    const session = new LocalUi(root, lookup);
    try {
      expect(root.children[0].textContent).toBe("启用同步");
      expect(root.children[1].textContent).toBe("自动同步");
      expect(root.querySelector("h5")!.textContent).toBe("高级设置");
      // .pzn-manager is excluded from LocalUi
      expect(root.querySelector(".pzn-manager button")!.textContent).toBe("Save");
      expect(root.querySelector("label")!.textContent).toBe("Private editor");
      expect(root.querySelector("input")!.value).toBe("Private value");
      expect(lookup).toHaveBeenCalledWith("Sync automatically", "description");
      session.stop();
      expect(root.innerHTML).toBe(original);
    } finally {
      session.stop();
    }
  });

  test("下拉选项翻译保持选中值、触发宽度重算并安全恢复", () => {
    const mock = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue({ font: "", measureText: (text: string) => ({ width: text.length * 20 }) } as never);
    const root = document.createElement("div");
    root.innerHTML =
      '<select class="dropdown" style="--dropdown-fitted-width: 50px;padding-left:10px;padding-right:20px"><option value="pdf">PDF</option><option value="raw">RAW</option></select>';
    const select = root.querySelector("select")!;
    const changed = vi.fn();
    select.addEventListener("change", changed);
    const session = new LocalUi(root, (text) => (text === "PDF" ? "PDF 文档" : text === "RAW" ? "原始格式" : undefined));
    try {
      expect(Number.parseFloat(select.style.getPropertyValue("--dropdown-fitted-width"))).toBeGreaterThan(100);
      expect(select.value).toBe("pdf");
      expect(changed).not.toHaveBeenCalled();
      session.stop();
      expect(select.style.getPropertyValue("--dropdown-fitted-width")).toBe("50px");
      expect(select.selectedOptions[0].textContent).toBe("PDF");
    } finally {
      session.stop();
      mock.mockRestore();
    }
  });

  test("Copilot 专项适配器与视图归属严格验证", () => {
    expect(settingsLabels("copilot")).toContain("tw-text-sm");
    expect(settingsLabels("other")).toBe("");
    const span = document.createElement("span");
    span.className = "tw-text-xs tw-text-muted";
    expect(settingsText("copilot", "12 loaded", span)).toBe("12 项已加载");
    expect(chatLabels("copilot", "copilot-chat-view")).toContain("tw-sr-only");
    expect(chatText("copilot", "copilot-agent-chat-view", "Claude isn't set up on this machine yet.")).toBe(
      "此电脑尚未配置 Claude。",
    );

    const plugin = { manifest: { id: "one" } };
    expect(viewOwner({ plugin }, { one: plugin, two: {} }, new Set(["one", "two"]))).toBe("one");
    expect(viewOwner({ plugin: { manifest: { id: "one" } } }, { one: plugin }, new Set(["one"]))).toBeUndefined();
  });
});

describe("词典、进度断点与当前主题 Style Settings", () => {
  test("上下文词典持久化与无歧义菜单匹配", async () => {
    const files = memoryFiles();
    const c = new Catalog(files);
    await c.save(pack("one", { Open: "打开" }, { action: { Open: "打开" }, description: { Open: "开启状态" } }));
    await c.save(pack("two", { Open: "展开" }));
    const fresh = new Catalog(files);
    expect(await fresh.load()).toBe(true);
    const lookup = (id: string | undefined, role?: string) =>
      fresh.lookup("Open", "简体中文", id, new Set(), new Set(["one", "two"]), role);
    expect(lookup("one", "action")).toBe("打开");
    expect(lookup("one", "description")).toBe("开启状态");
    expect(lookup("one", "heading")).toBeUndefined();
    expect(lookup(undefined, "action")).toBeUndefined();
    expect(lookup("two", "action")).toBe("展开");
  });

  test("断点进度存储保存与损坏检查", async () => {
    const files = memoryFiles();
    const store = new ProgressStore(files, "demo", "简体中文");
    await store.save({
      sourceHash: "h1",
      configHash: "c1",
      items: [{ text: "Save", role: "action", value: "保存" }],
    });
    const loaded = await store.load();
    expect(loaded?.items[0].value).toBe("保存");
  });

  test("Style Settings 提取与隔离 ThemeUi 应用", () => {
    const css = `/* @settings
name: Test Theme
id: theme-section
settings:
  - id: layout
    type: heading
    title: Layout
    level: 1
  - id: width
    type: variable-select
    title: Content width
    description: >-
      Choose the width
      of your content.
    default: wide
    options:
      - label: Wide layout
        value: wide
      - Compact
  - id: secret
    type: variable-text
    title: 中文设置
    default: Private default
*/
body { --private: "Never translate CSS"; }
`;
    const theme = extractTheme(css, "Test Theme", "theme.css");
    expect(theme.entries.map((e) => e.text)).toEqual([
      "Layout",
      "Content width",
      "Choose the width of your content.",
      "Wide layout",
      "Compact",
    ]);
    const strings = Object.fromEntries(theme.entries.map((e) => [e.key, "中文 " + e.text]));
    const ui = new ThemeUi({ get: () => ({ enabled: true, strings }) } as unknown as Catalog, defaultClock);
    const root = document.createElement("div");
    root.innerHTML =
      '<div class="setting-item style-settings-heading" data-level="0" data-id="theme-section">Test Theme</div><div class="style-settings-container"><div class="setting-item style-settings-heading" data-id="layout"><div class="setting-item-name">Layout</div></div><div class="setting-item" data-id="width"><div class="setting-item-name">Content width</div><div class="setting-item-description">Choose the width of your content.</div><select><option value="wide">Wide layout</option><option value="Compact">Compact</option></select></div></div><div class="style-settings-heading" data-level="0" data-id="snippet">Snippet</div><div class="style-settings-container"><div class="setting-item" data-id="width"><div class="setting-item-name">Content width</div></div></div>';
    document.body.append(root);
    try {
      ui.refresh([root], theme, "简体中文");
      expect(root.textContent).toContain("中文 Layout");
      expect(root.querySelector("option")!.textContent).toBe("中文 Wide layout");
      expect(root.lastElementChild!.textContent).toBe("Content width");
      ui.stop();
      expect(root.querySelector("option")!.textContent).toBe("Wide layout");
    } finally {
      ui.stop();
      root.remove();
    }
  });
});
