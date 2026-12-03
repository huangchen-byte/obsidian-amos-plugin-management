// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  FINGERTIP_DEFAULTS,
  calculateBestPosition,
  extractLegacyFingertipPatch,
  fingertipData,
  getYoudaoAudioUrl,
  speakSmart,
  stopAll,
  translateYoudao,
} from "../src/fingertip";
import { parseData } from "../src/shared";
import { createTestHost } from "./fixtures";
import { noticeMessages, resetNotices, setRequestHandler } from "./obsidian-runtime";

beforeEach(() => {
  resetNotices();
  setRequestHandler(async () => {
    throw new Error("测试未配置 mock 响应");
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
});

afterEach(() => {
  stopAll();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function mockSelection(doc: Document, text: string, rect = { left: 100, top: 200, width: 40, height: 18 }): void {
  const win = doc.defaultView!;
  const fakeRange = {
    getBoundingClientRect: () => ({
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      x: rect.left,
      y: rect.top,
      toJSON: () => ({}),
    }),
  };
  vi.spyOn(win, "getSelection").mockReturnValue({
    toString: () => text,
    rangeCount: text ? 1 : 0,
    getRangeAt: () => fakeRange as unknown as Range,
  } as unknown as Selection);
}

describe("配置清洗与旧插件设置提取", () => {
  test("fingertipData 对非法字段回退默认值，parseData 兼容旧版 data.json", () => {
    const sanitized = fingertipData({
      enabled: false,
      triggerMode: "invalid",
      ttsService: "browser",
      autoPlayTTS: "yes",
      accent: "jp",
      showPhonetic: false,
      phoneticMode: "single",
      showCategory: 123,
      migratedLegacy: true,
    });
    expect(sanitized).toEqual({
      enabled: false,
      triggerMode: "ctrl",
      ttsService: "browser",
      autoPlayTTS: false,
      accent: "us",
      showPhonetic: false,
      phoneticMode: "single",
      showCategory: true,
      migratedLegacy: true,
    });

    const fromV1 = parseData({ schemaVersion: 1, entries: {} });
    expect(fromV1.fingertip).toEqual(FINGERTIP_DEFAULTS);

    expect(extractLegacyFingertipPatch(null)).toBeNull();
    expect(extractLegacyFingertipPatch({ triggerMode: "auto", accent: "uk", ignored: 1 })).toEqual({
      triggerMode: "auto",
      accent: "uk",
    });
  });
});

describe("有道词典查词（Plus 接口与网页回退）", () => {
  test("Plus API 正常解析音标、词性与考试类别标签", async () => {
    setRequestHandler(async (opts) => {
      const req = opts as { url: string };
      expect(req.url).toContain("https://dict.youdao.com/jsonapi_s");
      return {
        status: 200,
        json: {
          simple: { query: "apple", word: [{ usphone: "ˈæpl", ukphone: "ˈæpl" }] },
          ec: {
            exam_type: ["中考", "高考"],
            word: { trs: [{ pos: "n.", tran: "苹果" }] },
          },
          individual: { level: "CET4" },
        },
      };
    });

    const result = await translateYoudao("Apple");
    expect(result.error).toBeUndefined();
    expect(result.source).toBe("plus");
    expect(result.phonetics).toEqual({ us: "ˈæpl", uk: "ˈæpl" });
    expect(result.meanings).toEqual([{ pos: "n.", def: "苹果" }]);
    expect(result.categories).toEqual(["中考", "高考", "CET4"]);
  });

  test("Plus API 返回无效或非 JSON 时自动回退到 /w/ 网页解析", async () => {
    setRequestHandler(async (opts) => {
      const req = opts as { url: string };
      if (req.url.includes("/jsonapi_s")) {
        return {
          status: 200,
          get json() {
            throw new SyntaxError("Unexpected token <");
          },
        };
      }
      return {
        status: 200,
        text: `
          <html><body>
            <span class="phonetic">[kæt]</span>
            <span class="phonetic">[kæt]</span>
            <div id="phrsListTab"><ul><li>n. 猫</li><li>复数 cats</li></ul></div>
            <span class="rank">CET4 高考</span>
          </body></html>
        `,
      };
    });

    const result = await translateYoudao("cat");
    expect(result.error).toBeUndefined();
    expect(result.source).toBe("webpage");
    expect(result.phonetics).toEqual({ uk: "[kæt]", us: "[kæt]" });
    expect(result.meanings).toEqual([{ pos: "n.", def: "猫" }]);
    expect(result.categories).toEqual(["CET4", "高考"]);
  });

  test("空文本、超长文本与网络异常返回友好错误", async () => {
    expect((await translateYoudao("   ")).error).toBe("翻译内容不能为空");
    expect((await translateYoudao("a".repeat(201))).error).toBe("文本过长");

    setRequestHandler(async () => ({ status: 500, json: {} }));
    const errRes = await translateYoudao("hello");
    expect(errRes.error).toContain("未找到");
  });
});

describe("TTS 发音与智能定位", () => {
  test("getYoudaoAudioUrl 区分美式与英式，speakSmart 失败回退浏览器 TTS，stopAll 不误触发回退", async () => {
    expect(getYoudaoAudioUrl("hello world", "us")).toBe(
      "https://dict.youdao.com/dictvoice?type=0&audio=hello%20world",
    );
    expect(getYoudaoAudioUrl("hello", "uk")).toBe(
      "https://dict.youdao.com/dictvoice?type=1&audio=hello",
    );

    const spoken: Array<{ text: string; lang: string }> = [];
    const cancelled: number[] = [];
    const fakeWin = {
      speechSynthesis: {
        speak: (u: { text: string; lang: string }) => spoken.push(u),
        cancel: () => cancelled.push(1),
      },
      SpeechSynthesisUtterance: class {
        lang = "";
        rate = 1;
        pitch = 1;
        constructor(public text: string) {}
      },
      Audio: class {
        src = "";
        paused = false;
        currentTime = 0;
        onended: (() => void) | null = null;
        onerror: (() => void) | null = null;
        pause() {
          this.paused = true;
        }
        play() {
          return Promise.reject(new Error("autoplay blocked"));
        }
      },
    } as unknown as Window;

    speakSmart("apple", "uk", fakeWin);
    await vi.waitFor(() => {
      expect(spoken).toHaveLength(1);
    });
    expect(spoken[0].text).toBe("apple");
    expect(spoken[0].lang).toBe("en-GB");

    const playingWin = {
      speechSynthesis: fakeWin.speechSynthesis,
      SpeechSynthesisUtterance: (fakeWin as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance,
      Audio: class {
        src = "";
        paused = false;
        currentTime = 0;
        onended: (() => void) | null = null;
        onerror: (() => void) | null = null;
        pause() {
          this.paused = true;
          this.onerror?.();
        }
        play() {
          return Promise.resolve();
        }
      },
    } as unknown as Window;

    speakSmart("banana", "us", playingWin);
    stopAll(playingWin);
    expect(spoken).toHaveLength(1);
    expect(cancelled.length).toBeGreaterThanOrEqual(2);
  });

  test("calculateBestPosition 在左右与顶部越界时自动夹紧或翻折到下方", () => {
    expect(calculateBestPosition({ w: 800, h: 600 }, { w: 200, h: 100 }, { x: 20, y: 50 })).toEqual({
      x: 10,
      y: 74,
    });
    expect(calculateBestPosition({ w: 800, h: 600 }, { w: 200, h: 100 }, { x: 780, y: 300 })).toEqual({
      x: 590,
      y: 190,
    });
  });
});

describe("划词翻译控制器集成（触发模式、弹窗交互、冲突保护与旧配置迁移）", () => {
  test("ctrl/auto 触发、排除弹窗自身、音标点击发音不篡改设置、Escape 与外部点击关闭", async () => {
    const { plugin } = createTestHost();
    let persisted = { ...plugin.data };
    plugin.loadData = async () => persisted;
    plugin.saveData = async (next) => {
      persisted = next as typeof persisted;
    };

    setRequestHandler(async () => ({
      status: 200,
      json: {
        simple: { query: "test", word: [{ usphone: "test", ukphone: "test" }] },
        ec: { exam_type: ["CET4"], word: { trs: [{ pos: "n.", tran: "测试" }] } },
      },
    }));

    await plugin.onload();
    plugin.watchDocument(document);

    mockSelection(document, "test");
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, ctrlKey: false }));
    await new Promise((r) => setTimeout(r, 20));
    expect(document.querySelector(".fingertip-translation-popover")).toBeNull();

    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, ctrlKey: true }));
    await vi.waitFor(() => {
      expect(document.querySelector(".fingertip-translation-popover")).not.toBeNull();
    });

    const popover = document.querySelector<HTMLElement>(".fingertip-translation-popover")!;
    expect(popover.dataset.baIgnore).toBe("");
    expect(popover.querySelector(".popover-original")?.textContent).toBe("test");
    expect(popover.querySelectorAll(".phonetic-item")).toHaveLength(2);
    expect(popover.querySelector(".category-tag")?.textContent).toBe("CET4");
    expect(popover.querySelector(".popover-translation .pos")?.textContent).toBe("n. ");

    const playSpy = vi.spyOn(plugin.fingertip, "playTTS");
    const ukBtn = popover.querySelectorAll<HTMLButtonElement>("button.phonetic-tts")[1];
    ukBtn.click();
    expect(playSpy).toHaveBeenCalledWith("test", "uk", window);
    expect(plugin.data.fingertip.accent).toBe("us");

    // 弹窗内部选区 mouseup 不应触发重新查词
    const prevCount = playSpy.mock.calls.length;
    popover.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, ctrlKey: true }));
    expect(playSpy).toHaveBeenCalledTimes(prevCount);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector(".fingertip-translation-popover")).toBeNull();

    // 切换为直接划选模式并测试点击外部关闭
    await plugin.saveFingertipConfig({ triggerMode: "auto" });
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, ctrlKey: false }));
    await vi.waitFor(() => {
      expect(document.querySelector(".fingertip-translation-popover")).not.toBeNull();
    });
    await new Promise((r) => setTimeout(r, 25));
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(document.querySelector(".fingertip-translation-popover")).toBeNull();

    plugin.dispose();
  });

  test("总开关命令可切换状态，关闭后不再触发划词", async () => {
    const { plugin, commands } = createTestHost();
    plugin.loadData = async () => null;
    await plugin.onload();
    plugin.watchDocument(document);

    const toggleCmd = commands.find((c) => c.id === "toggle-fingertip-translation");
    expect(toggleCmd).toBeDefined();
    toggleCmd!.callback();
    await vi.waitFor(() => {
      expect(plugin.data.fingertip.enabled).toBe(false);
    });
    expect(noticeMessages).toContain("划词翻译：已关闭");

    mockSelection(document, "apple");
    const reqSpy = vi.fn(async () => ({ status: 200, json: {} }));
    setRequestHandler(reqSpy);
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, ctrlKey: true }));
    await new Promise((r) => setTimeout(r, 20));
    expect(reqSpy).not.toHaveBeenCalled();

    plugin.dispose();
  });

  test("检测到旧插件 fingertip-translation 启用时暂停划词并弹出提示", async () => {
    const { plugin } = createTestHost({ enabledPlugins: ["fingertip-translation"] });
    plugin.loadData = async () => null;
    await plugin.onload();
    plugin.watchDocument(document);

    expect(plugin.fingertip.hasConflict()).toBe(true);
    expect(noticeMessages.some((m) => m.includes("fingertip-translation"))).toBe(true);

    const reqSpy = vi.fn(async () => ({ status: 200, json: {} }));
    setRequestHandler(reqSpy);
    mockSelection(document, "apple");
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, ctrlKey: true }));
    await new Promise((r) => setTimeout(r, 20));
    expect(reqSpy).not.toHaveBeenCalled();

    plugin.dispose();
  });

  test("首次启动自动从旧插件 data.json 迁移设置，且不覆盖已有 fingertip 配置", async () => {
    const { plugin, files } = createTestHost();
    files.set(
      ".obsidian/plugins/fingertip-translation/data.json",
      JSON.stringify({
        triggerMode: "auto",
        ttsService: "browser",
        autoPlayTTS: true,
        accent: "uk",
        showPhonetic: false,
        phoneticMode: "single",
        showCategory: false,
        translationService: "bing",
      }),
    );
    let saved: unknown = null;
    plugin.loadData = async () => null;
    plugin.saveData = async (next) => {
      saved = next;
    };

    await plugin.onload();
    expect(plugin.fingertip.importedLegacy).toBe(true);
    expect(plugin.data.fingertip).toEqual({
      enabled: true,
      triggerMode: "auto",
      ttsService: "browser",
      autoPlayTTS: true,
      accent: "uk",
      showPhonetic: false,
      phoneticMode: "single",
      showCategory: false,
      migratedLegacy: true,
    });
    expect(saved).not.toBeNull();
    plugin.dispose();

    // 已有 fingertip 配置时不得被旧插件文件覆盖
    const host2 = createTestHost();
    host2.files.set(
      ".obsidian/plugins/fingertip-translation/data.json",
      JSON.stringify({ triggerMode: "auto", accent: "uk" }),
    );
    const baseData = parseData(null);
    host2.plugin.loadData = async () => ({
      ...baseData,
      fingertip: { ...FINGERTIP_DEFAULTS, triggerMode: "ctrl", accent: "us" },
    });
    await host2.plugin.onload();
    expect(host2.plugin.fingertip.importedLegacy).toBe(false);
    expect(host2.plugin.data.fingertip.triggerMode).toBe("ctrl");
    expect(host2.plugin.data.fingertip.accent).toBe("us");
    host2.plugin.dispose();
  });
});
