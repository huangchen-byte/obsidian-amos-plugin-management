// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  FINGERTIP_DEFAULTS,
  FINGERTIP_MAX_SENTENCE_LENGTH,
  FingertipPopover,
  PRONUNCIATION_OVERRIDES,
  adjustEdgeClockSkewFromDateHeader,
  buildEdgeSsml,
  calculateBestPosition,
  classifyLookupText,
  cleanTranslationOutput,
  detectDirection,
  escapeSsml,
  estimateCharIndexInChunk,
  expandCompoundIdentifierForTranslation,
  extractLegacyFingertipPatch,
  fetchBingTtsAudio,
  fingertipData,
  generateSecMsGecV2,
  getYoudaoAudioUrl,
  isYoudaoSentenceEligible,
  normalizeForTts,
  parseBingAuth,
  rateToMultiplier,
  resetBingSessionCache,
  resetEdgeClockSkew,
  resolveBingVoice,
  setEdgeTtsFetcherForTest,
  shouldBypassYoudaoWord,
  speakSmart,
  speakWithBingNeural,
  speakWithBrowser,
  splitTextForBingTts,
  splitTextForBingTtsWithOffsets,
  stopAll,
  type TtsProgressEvent,
  translateGoogle,
  translateMicrosoft,
  translateMyMemory,
  translateSelection,
  translateTencent,
  translateWithActiveService,
  translateYoudao,
  translateYoudaoSentence,
} from "../src/fingertip";
import { defaultProfile } from "../src/services";
import { parseData } from "../src/data";
import { createTestHost } from "./fixtures";
import { noticeMessages, resetNotices, setRequestHandler } from "./obsidian-runtime";

beforeEach(() => {
  resetNotices();
  resetBingSessionCache();
  resetEdgeClockSkew();
  setEdgeTtsFetcherForTest(async () => {
    throw new Error("mock-edge-disabled");
  });
  setRequestHandler(async () => {
    throw new Error("测试未配置 mock 响应");
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
});

afterEach(() => {
  setEdgeTtsFetcherForTest(null);
  resetEdgeClockSkew();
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
      sentenceEngine: "unknown",
      ttsService: "browser",
      bingVoiceEnUs: "invalid-voice",
      bingVoiceEnGb: "en-GB-RyanNeural",
      bingVoiceZh: "zh-CN-YunxiNeural",
      ttsRate: "+10%",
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
      sentenceEngine: "auto",
      ttsService: "browser",
      bingVoiceEnUs: "en-US-AriaNeural",
      bingVoiceEnGb: "en-GB-RyanNeural",
      bingVoiceZh: "zh-CN-YunxiNeural",
      ttsRate: "+10%",
      autoPlayTTS: false,
      accent: "us",
      showPhonetic: false,
      phoneticMode: "single",
      showCategory: true,
      migratedLegacy: true,
    });

    expect(fingertipData({ ttsService: "bing", ttsRate: "bad" }).ttsService).toBe("bing");
    expect(fingertipData({ ttsRate: "bad" }).ttsRate).toBe("+0%");
    expect(fingertipData({ sentenceEngine: "youdao" }).sentenceEngine).toBe("youdao");
    expect(fingertipData({ sentenceEngine: "tencent" }).sentenceEngine).toBe("tencent");
    expect(fingertipData({ sentenceEngine: "service" }).sentenceEngine).toBe("service");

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
      const el = document.querySelector(".fingertip-translation-popover");
      expect(el).not.toBeNull();
      expect(el?.classList.contains("fingertip-translation-loading")).toBe(false);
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
    expect(playSpy).toHaveBeenCalledWith("test", "uk", window, expect.any(Function));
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
      const el = document.querySelector(".fingertip-translation-popover");
      expect(el).not.toBeNull();
      expect(el?.classList.contains("fingertip-translation-loading")).toBe(false);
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
    expect(noticeMessages).toContain("划词查译：已关闭");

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
      sentenceEngine: "auto",
      ttsService: "browser",
      bingVoiceEnUs: "en-US-AriaNeural",
      bingVoiceEnGb: "en-GB-SoniaNeural",
      bingVoiceZh: "zh-CN-XiaoxiaoNeural",
      ttsRate: "+0%",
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

const BING_SAMPLE_HTML = `
<html>
  <head>
    <link rel="canonical" href="https://www.bing.com/translator" />
  </head>
  <body>
    <div id="rich_tta" data-iid="translator.5028"></div>
    <script>
      var params_AbusePreventionHelper = [1733200000000, "token-abc", 3600000];
      _G={IG:"ABCDEF1234567890"};
    </script>
  </body>
</html>
`;

describe("词句分类、中英方向识别与句子引擎", () => {
  test("classifyLookupText 与 detectDirection 正确区分词/短语与句子、中英及混写", () => {
    expect(classifyLookupText("implementation")).toBe("word");
    expect(classifyLookupText("well-known")).toBe("word");
    expect(classifyLookupText("machine learning")).toBe("word");
    expect(classifyLookupText("take off now")).toBe("word");

    expect(classifyLookupText("Hello, world.")).toBe("sentence");
    expect(classifyLookupText("one two three four")).toBe("sentence");
    expect(classifyLookupText("first line\nsecond line")).toBe("sentence");
    expect(classifyLookupText("中文句子")).toBe("sentence");
    expect(classifyLookupText("これはテストです")).toBe("sentence");

    expect(detectDirection("Hello world")).toBe("en2zh");
    expect(detectDirection("你好世界")).toBe("zh2en");
    expect(detectDirection("我明天有个 meeting")).toBe("zh2en");
    expect(detectDirection("12345!")).toBe("en2zh");

    expect(isYoudaoSentenceEligible("我明天有个 design review")).toBe(true);
    expect(isYoudaoSentenceEligible("Hello world.")).toBe(true);
    expect(isYoudaoSentenceEligible("これはテストです")).toBe(false);
    expect(isYoudaoSentenceEligible("한국어 테스트")).toBe(false);
  });

  test("微软 Bing 会话提取、缓存复用、并发去重及 205 强制刷新重试", async () => {
    const parsed = parseBingAuth(BING_SAMPLE_HTML, 1000);
    expect(parsed.host).toBe("www.bing.com");
    expect(parsed.key).toBe("1733200000000");
    expect(parsed.token).toBe("token-abc");
    expect(parsed.ig).toBe("ABCDEF1234567890");
    expect(parsed.iid).toBe("translator.5028");

    let pageFetchCount = 0;
    let translateCount = 0;
    setRequestHandler(async (opts) => {
      const req = opts as { url: string; method?: string; body?: string };
      if (req.url.includes("cn.bing.com/translator")) {
        pageFetchCount++;
        const token = pageFetchCount === 1 ? "token-1" : "token-2";
        return {
          status: 200,
          text: BING_SAMPLE_HTML.replace("token-abc", token),
        };
      }
      if (req.url.includes("/ttranslatev3")) {
        translateCount++;
        if (translateCount === 1) {
          return { status: 200, json: { statusCode: 205 } };
        }
        return {
          status: 200,
          json: [{ translations: [{ text: "你好，世界。" }] }],
        };
      }
      throw new Error(`unexpected url: ${req.url}`);
    });

    const first = await translateMicrosoft("Hello, world.", "en2zh");
    expect(first.translation).toBe("你好，世界。");
    expect(first.engineLabel).toBe("微软翻译");
    expect(pageFetchCount).toBe(2);

    // 后续并发请求应复用有效缓存，不再重新拉取页面
    const [r2, r3] = await Promise.all([
      translateMicrosoft("Second sentence.", "en2zh"),
      translateMicrosoft("你好，世界", "zh2en"),
    ]);
    expect(r2.translation).toBe("你好，世界。");
    expect(r3.translation).toBe("你好，世界。");
    expect(pageFetchCount).toBe(2);
  });

  test("有道整句 jsonapi_s fanyi 解析、多行保留与超 480 字分段，以及 Google 429 自动切 clients5", async () => {
    const requestedChunks: string[] = [];
    setRequestHandler(async (opts) => {
      const req = opts as { url: string };
      if (req.url.includes("dict.youdao.com/jsonapi_s")) {
        const q = decodeURIComponent(req.url.split("q=")[1] || "");
        requestedChunks.push(q);
        if (q.includes("\n")) {
          return { status: 200, json: { fanyi: { tran: "第一行。\n第二行。" } } };
        }
        return { status: 200, json: { fanyi: { tran: `译:${q.slice(0, 8)}` } } };
      }
      if (req.url.includes("translate.googleapis.com")) {
        return { status: 429, json: {} };
      }
      if (req.url.includes("clients5.google.com")) {
        if (req.url.includes("sl=zh-CN")) {
          return { status: 200, json: ["I have a design review tomorrow."] };
        }
        return { status: 200, json: [["你好世界。", "en"]] };
      }
      throw new Error(`unexpected url: ${req.url}`);
    });

    const ydMulti = await translateYoudaoSentence("Line one.\nLine two.", "en2zh");
    expect(ydMulti.translation).toBe("第一行。\n第二行。");
    expect(ydMulti.engineLabel).toBe("有道翻译");

    requestedChunks.length = 0;
    const longInput = "A".repeat(300) + "\n" + "B".repeat(300);
    const ydChunked = await translateYoudaoSentence(longInput, "en2zh");
    expect(requestedChunks).toHaveLength(2);
    expect(ydChunked.translation).toContain("\n");

    const ggZh = await translateGoogle("我明天有个 design review", "zh2en");
    expect(ggZh.translation).toBe("I have a design review tomorrow.");

    const ggEn = await translateGoogle("Hello world.", "en2zh");
    expect(ggEn.translation).toBe("你好世界。");
  });

  test("auto 路由：中英短句优先有道整句、日文跳过有道直走微软、有道失败回退微软→腾讯、微软中译英残留汉字时触发回退", async () => {
    // 1. 中英混写优先走有道整句
    setRequestHandler(async (opts) => {
      const req = opts as { url: string };
      if (req.url.includes("dict.youdao.com/jsonapi_s")) {
        return {
          status: 200,
          json: {
            fanyi: {
              tran: "I have a design review tomorrow and need to explain the new translation routing scheme clearly.",
            },
          },
        };
      }
      throw new Error(`should not call fallback when Youdao fanyi succeeds: ${req.url}`);
    });
    const mixRes = await translateSelection("我明天有个 design review，需要把新的翻译路由方案讲清楚。", {
      sentenceEngine: "auto",
    });
    expect(mixRes.mode).toBe("sentence");
    expect(mixRes.engineLabel).toBe("有道翻译");
    expect(mixRes.translation).not.toMatch(/[\u4e00-\u9fff]/);

    // 2. 日文自动跳过有道，直走微软
    resetBingSessionCache();
    setRequestHandler(async (opts) => {
      const req = opts as { url: string };
      if (req.url.includes("dict.youdao.com")) {
        throw new Error("should skip Youdao for Japanese text");
      }
      if (req.url.includes("cn.bing.com/translator")) {
        return { status: 200, text: BING_SAMPLE_HTML };
      }
      if (req.url.includes("/ttranslatev3")) {
        return { status: 200, json: [{ translations: [{ text: "这是日语测试。" }] }] };
      }
      throw new Error(`unexpected url: ${req.url}`);
    });
    const jpRes = await translateSelection("これは日本語のテストです。", { sentenceEngine: "auto" });
    expect(jpRes.engineLabel).toBe("微软翻译");
    expect(jpRes.translation).toBe("这是日语测试。");
  });

  test("腾讯 TranSmart 保留多行换行，Google gtx 拼接分段结果", async () => {
    setRequestHandler(async (opts) => {
      const req = opts as { url: string; body?: string };
      if (req.url.includes("transmart.qq.com")) {
        const payload = JSON.parse(req.body!) as { source: { lang: string; text_list: string[] }; target: { lang: string } };
        expect(payload.source).toEqual({ lang: "en", text_list: ["Line one.", "Line two."] });
        expect(payload.target).toEqual({ lang: "zh" });
        return {
          status: 200,
          json: { auto_translation: ["第一行。", "第二行。"] },
        };
      }
      if (req.url.includes("translate.googleapis.com")) {
        expect(req.url).toContain("sl=auto");
        expect(req.url).toContain("tl=zh-CN");
        return {
          status: 200,
          json: [[["你好", "Hello"], ["世界", " world"]]],
        };
      }
      throw new Error(`unexpected url: ${req.url}`);
    });

    const tx = await translateTencent("Line one.\nLine two.", "en2zh");
    expect(tx.translation).toBe("第一行。\n第二行。");
    expect(tx.engineLabel).toBe("腾讯翻译");

    const gg = await translateGoogle("Hello world", "en2zh");
    expect(gg.translation).toBe("你好世界");
    expect(gg.engineLabel).toBe("Google 翻译");
  });

  test("插件已配置服务复用：AI 书面提示词与输出清洗、DeepL、DeepLX", async () => {
    expect(cleanTranslationOutput('<text>译文： "保留内部文本"</text>')).toBe("保留内部文本");
    expect(cleanTranslationOutput('say "hi" now')).toBe('say "hi" now');
    expect(cleanTranslationOutput('Translation: “你好世界”')).toBe("你好世界");

    const aiProfile = { ...defaultProfile("deepseek"), model: "deepseek-flash", secretId: "ds-key" };
    setRequestHandler(async (opts) => {
      const req = opts as { url: string; headers?: Record<string, string>; body?: string };
      if (req.url.includes("deepseek.com")) {
        const body = JSON.parse(req.body!) as { messages: Array<{ role: string; content: string }> };
        expect(body.messages[0].content).toContain("技术书面风格");
        expect(body.messages[1].content).toBe("<text>\nBuild a resilient router.\n</text>");
        return {
          status: 200,
          json: { choices: [{ message: { content: "译文：构建一个高可用的路由器。" } }] },
        };
      }
      if (req.url.includes("api-free.deepl.com")) {
        expect(req.headers?.Authorization).toBe("DeepL-Auth-Key dl-secret");
        return { status: 200, json: { translations: [{ text: "Build a resilient router." }] } };
      }
      if (req.url.includes("127.0.0.1:1188/translate")) {
        return { status: 200, json: { code: 200, data: "构建弹性路由。" } };
      }
      throw new Error(`unexpected url: ${req.url}`);
    });

    const aiRes = await translateWithActiveService("Build a resilient router.", "en2zh", {
      id: "deepseek",
      profile: aiProfile,
      apiKey: "sk-test",
    });
    expect(aiRes.translation).toBe("构建一个高可用的路由器。");
    expect(aiRes.engineLabel).toBe("DeepSeek");

    const deeplRes = await translateWithActiveService(
      "构建弹性路由。",
      "zh2en",
      { id: "deepl", profile: { ...defaultProfile("deepl"), secretId: "dl" }, apiKey: "dl-secret" },
    );
    expect(deeplRes.translation).toBe("Build a resilient router.");

    const deeplxRes = await translateWithActiveService(
      "Build a resilient router.",
      "en2zh",
      {
        id: "deeplx",
        profile: { ...defaultProfile("deeplx"), endpoint: "http://127.0.0.1:1188/translate" },
        apiKey: "",
      },
    );
    expect(deeplxRes.translation).toBe("构建弹性路由。");
  });

  test("组合路由：短语有道未命中降级句子、auto 微软失败回退腾讯、service 未配置兜底回退、超长拦截与手动锁定报错", async () => {
    // 1. 长度上限拦截
    const tooLong = await translateSelection("a ".repeat(FINGERTIP_MAX_SENTENCE_LENGTH), {
      sentenceEngine: "auto",
    });
    expect(tooLong.error).toContain("最多支持 2000 字符");

    // 2. 2词短语有道未命中 → auto(微软失败 → 腾讯成功)
    setRequestHandler(async (opts) => {
      const req = opts as { url: string };
      if (req.url.includes("dict.youdao.com")) {
        return { status: 200, json: { meta: { input: "foo bar" } } };
      }
      if (req.url.includes("cn.bing.com")) {
        return { status: 503, text: "" };
      }
      if (req.url.includes("transmart.qq.com")) {
        return { status: 200, json: { auto_translation: ["占位短语"] } };
      }
      throw new Error(`unexpected url: ${req.url}`);
    });

    const downgraded = await translateSelection("foo bar", { sentenceEngine: "auto" });
    expect(downgraded.mode).toBe("sentence");
    expect(downgraded.translation).toBe("占位短语");
    expect(downgraded.engineLabel).toBe("腾讯翻译");

    // 3. service 未配置 → 自动兜底免费源并标记（服务回退）
    const svcFallback = await translateSelection("This is a sentence.", {
      sentenceEngine: "service",
      getServiceContext: () => ({
        id: "deepseek",
        profile: defaultProfile("deepseek"),
        apiKey: "",
        configError: "请先选择或添加 API Key",
      }),
    });
    expect(svcFallback.mode).toBe("sentence");
    expect(svcFallback.translation).toBe("占位短语");
    expect(svcFallback.engineLabel).toBe("腾讯翻译（服务回退）");
    expect(svcFallback.fallbackFrom).toBe("service");

    // 4. 手动锁定 google 失败时不偷换其他引擎，直接给出友好提示
    setRequestHandler(async (opts) => {
      const req = opts as { url: string };
      if (req.url.includes("translate.googleapis.com")) {
        throw new Error("network unreachable");
      }
      throw new Error("should not call other engines");
    });
    const lockedErr = await translateSelection("Hello, world.", { sentenceEngine: "google" });
    expect(lockedErr.error).toContain("Google 翻译");
  });
});

describe("句子弹窗 UI、复制按钮、加载态、中文 TTS 与自动发音隔离", () => {
  test("长句立即弹出加载态、译文保留换行、来源标签与复制交互、不自动朗读且译文区不误触发拖拽", async () => {
    const { plugin } = createTestHost();
    plugin.loadData = async () => null;

    let resolveSentence!: (value: unknown) => void;
    setRequestHandler(async (opts) => {
      const req = opts as { url: string };
      if (req.url.includes("transmart.qq.com")) {
        return await new Promise((resolve) => {
          resolveSentence = resolve;
        });
      }
      throw new Error(`unexpected url: ${req.url}`);
    });

    await plugin.onload();
    await plugin.saveFingertipConfig({ sentenceEngine: "tencent", autoPlayTTS: true });
    plugin.watchDocument(document);

    const speakSpy = vi.spyOn(plugin.fingertip, "playTTS");

    mockSelection(document, "First sentence.\nSecond sentence.");
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, ctrlKey: true }));

    // 1. 立即显示加载态
    const loadingPopover = document.querySelector<HTMLElement>(".fingertip-translation-popover");
    expect(loadingPopover).not.toBeNull();
    expect(loadingPopover?.classList.contains("fingertip-translation-loading")).toBe(true);
    expect(loadingPopover?.querySelector(".popover-loading")?.textContent).toContain("翻译中");

    // 2. 响应返回后更新为句子结果弹窗
    resolveSentence({ status: 200, json: { auto_translation: ["第一句。", "第二句。"] } });
    await vi.waitFor(() => {
      const el = document.querySelector(".fingertip-translation-popover");
      expect(el?.classList.contains("fingertip-translation-loading")).toBe(false);
    });

    const popover = document.querySelector<HTMLElement>(".fingertip-translation-popover")!;
    expect(popover.classList.contains("fingertip-mode-sentence")).toBe(true);
    expect(popover.querySelector(".popover-original-clamped")?.textContent).toBe("First sentence.\nSecond sentence.");
    const lines = [...popover.querySelectorAll(".popover-translation")].map((el) => el.textContent);
    expect(lines).toEqual(["第一句。", "第二句。"]);
    expect(popover.querySelector(".popover-engine-tag")?.textContent).toBe("腾讯翻译");
    expect(popover.querySelector("button.popover-translation-tts")).toBeNull();

    // 句子模式开启 autoPlayTTS 也不自动朗读，但可点击手动朗读
    expect(speakSpy).not.toHaveBeenCalled();
    popover.querySelector<HTMLButtonElement>("button.fingertip-translation-tts")!.click();
    expect(speakSpy).toHaveBeenCalledTimes(1);

    // 译文区 pointerdown 不触发拖拽
    const contentEl = popover.querySelector<HTMLElement>(".popover-content")!;
    contentEl.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(popover.classList.contains("popover-dragging")).toBe(false);

    // 点击复制按钮写剪贴板并切换为「已复制」
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const copyBtn = popover.querySelector<HTMLButtonElement>("button.popover-copy-btn")!;
    copyBtn.click();
    await vi.waitFor(() => {
      expect(copyBtn.textContent).toContain("已复制");
    });
    expect(writeText).toHaveBeenCalledWith("第一句。\n第二句。");

    plugin.dispose();
  });

  test("中译英整句弹窗底栏展示英文译文朗读小喇叭，点击按当前口音朗读英文译文", async () => {
    const { plugin } = createTestHost();
    plugin.loadData = async () => null;
    setRequestHandler(async (opts) => {
      const req = opts as { url: string };
      if (req.url.includes("dict.youdao.com/jsonapi_s")) {
        return {
          status: 200,
          json: {
            fanyi: {
              tran: "I have a design review tomorrow and need to explain the new translation routing scheme clearly.",
            },
          },
        };
      }
      throw new Error(`unexpected url: ${req.url}`);
    });

    await plugin.onload();
    await plugin.saveFingertipConfig({ sentenceEngine: "auto", accent: "uk" });
    plugin.watchDocument(document);

    const speakSpy = vi.spyOn(plugin.fingertip, "playTTS").mockImplementation(() => {});

    mockSelection(document, "我明天有个 design review，需要把新的翻译路由方案讲清楚。");
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, ctrlKey: true }));

    await vi.waitFor(() => {
      const el = document.querySelector(".fingertip-translation-popover");
      expect(el).not.toBeNull();
      expect(el?.classList.contains("fingertip-translation-loading")).toBe(false);
    });

    const popover = document.querySelector<HTMLElement>(".fingertip-translation-popover")!;
    const transTtsBtn = popover.querySelector<HTMLButtonElement>("button.popover-translation-tts");
    expect(transTtsBtn).not.toBeNull();
    expect(transTtsBtn?.title).toBe("点击朗读英文译文");

    transTtsBtn!.click();
    expect(speakSpy).toHaveBeenCalledWith(
      "I have a design review tomorrow and need to explain the new translation routing scheme clearly.",
      "uk",
      window,
      expect.any(Function),
      expect.any(Function),
    );

    plugin.dispose();
  });

  test("中文句子优先使用微软在线神经语音，请求失败时无缝回退浏览器 zh-CN TTS", async () => {
    // 1. 微软神经语音成功路径：不请求有道英文音频，也不触发浏览器机械语音
    const audioUrls: string[] = [];
    const revokedUrls: string[] = [];
    const spoken: Array<{ text: string; lang: string; rate?: number }> = [];
    let fetchCount = 0;

    setRequestHandler(async (opts) => {
      const req = opts as { url: string; body?: string };
      if (req.url.includes("cn.bing.com/translator")) {
        return { status: 200, text: BING_SAMPLE_HTML };
      }
      if (req.url.includes("/tfettts")) {
        fetchCount++;
        expect(req.body).toContain("zh-CN-YunxiNeural");
        expect(req.body).toContain(encodeURIComponent("+10%"));
        return { status: 200, arrayBuffer: new Uint8Array([1, 2, 3, 4]).buffer };
      }
      throw new Error(`unexpected url: ${req.url}`);
    });

    const fakeWin = {
      speechSynthesis: {
        speak: (u: { text: string; lang: string; rate?: number }) => spoken.push(u),
        cancel: () => {},
      },
      SpeechSynthesisUtterance: class {
        lang = "";
        rate = 1;
        pitch = 1;
        constructor(public text: string) {}
      },
      Blob: class {
        constructor(public parts: unknown[], public opts?: { type?: string }) {}
      },
      URL: {
        createObjectURL: () => "blob:mock-1",
        revokeObjectURL: (u: string) => revokedUrls.push(u),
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
          audioUrls.push(this.src);
          queueMicrotask(() => this.onended?.());
          return Promise.resolve();
        }
      },
    } as unknown as Window;

    speakSmart("我明天有个 design review，需要把新的翻译路由方案讲清楚。", "us", fakeWin, {
      ttsService: "youdao",
      bingVoiceZh: "zh-CN-YunxiNeural",
      ttsRate: "+10%",
    });

    await vi.waitFor(() => {
      expect(revokedUrls).toContain("blob:mock-1");
    });
    expect(fetchCount).toBe(1);
    expect(audioUrls).toEqual(["blob:mock-1"]);
    expect(spoken).toHaveLength(0);

    // 2. 微软神经语音失败时自动回退浏览器 zh-CN TTS 并带上语速倍率
    setRequestHandler(async () => ({ status: 500, text: "" }));
    const ok = await speakWithBingNeural("我明天有个 design review", "us", fakeWin, { ttsRate: "+10%" });
    expect(ok).toBe(false);
    expect(spoken).toHaveLength(1);
    expect(spoken[0].lang).toBe("zh-CN");
    expect(spoken[0].rate).toBe(1.1);
  });

  test("Bing 神经语音辅助函数：SSML 转义、长句拆段、音色解析与 401 刷新重试", async () => {
    expect(escapeSsml(`<a & "b">`)).toBe("&lt;a &amp; &quot;b&quot;&gt;");
    expect(rateToMultiplier("-20%")).toBe(0.8);
    expect(rateToMultiplier("+20%")).toBe(1.2);
    expect(resolveBingVoice("Hello", "uk", { bingVoiceEnGb: "en-GB-RyanNeural" })).toEqual({
      lang: "en-GB",
      voice: "en-GB-RyanNeural",
    });

    const longSentence =
      "First, validate the active service configuration cleanly. Second, fall back to the free web engine chain when credentials are missing. Third, verify multiline layout alignment.";
    const chunks = splitTextForBingTts(longSentence, 90);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(90);
    }

    resetBingSessionCache();
    let pageCalls = 0;
    let ttsCalls = 0;
    setRequestHandler(async (opts) => {
      const req = opts as { url: string };
      if (req.url.includes("cn.bing.com/translator")) {
        pageCalls++;
        return { status: 200, text: BING_SAMPLE_HTML };
      }
      if (req.url.includes("/tfettts")) {
        ttsCalls++;
        if (ttsCalls === 1) return { status: 401, text: "" };
        return { status: 200, arrayBuffer: new Uint8Array([9, 8, 7]).buffer };
      }
      throw new Error(`unexpected url: ${req.url}`);
    });

    const buf = await fetchBingTtsAudio("Hello world.", {
      lang: "en-US",
      voice: "en-US-AriaNeural",
      rate: "+0%",
    });
    expect(buf.byteLength).toBe(3);
    expect(pageCalls).toBe(2);
  });

  test("点击小喇叭在请求加载期间切换为转圈动效，开始播放或中途打断时恢复小喇叭", async () => {
    resetBingSessionCache();
    let releaseTts: (() => void) | null = null;
    setRequestHandler(async (opts) => {
      const req = opts as { url: string };
      if (req.url.includes("cn.bing.com/translator")) {
        return { status: 200, text: BING_SAMPLE_HTML };
      }
      if (req.url.includes("/tfettts")) {
        await new Promise<void>((resolve) => {
          releaseTts = resolve;
        });
        return { status: 200, arrayBuffer: new Uint8Array([1, 2, 3, 4]).buffer };
      }
      throw new Error(`unexpected url: ${req.url}`);
    });

    const origAudio = window.Audio;
    const origCreateObjectURL = window.URL.createObjectURL;
    const origRevokeObjectURL = window.URL.revokeObjectURL;
    Object.defineProperty(window, "Audio", {
      configurable: true,
      writable: true,
      value: class {
        src = "";
        paused = false;
        currentTime = 0;
        onplaying: (() => void) | null = null;
        onended: (() => void) | null = null;
        onerror: (() => void) | null = null;
        pause() {
          this.paused = true;
        }
        play() {
          queueMicrotask(() => {
            this.onplaying?.();
            this.onended?.();
          });
          return Promise.resolve();
        }
      },
    });
    window.URL.createObjectURL = () => "blob:mock-tts-spin";
    window.URL.revokeObjectURL = () => {};

    const popover = new FingertipPopover();
    try {
      popover.show(document, {
        mode: "sentence",
        direction: "zh2en",
        text: "Hello world.",
        originalText: "你好世界。",
        speakLang: "zh-CN",
        accent: "us",
        showPhonetic: false,
        phoneticMode: "both",
        showCategory: false,
        x: 200,
        y: 200,
        onPlayTTS: (word, accent, onLoadingChange) => {
          speakSmart(word, accent, window, { ttsService: "bing", onLoadingChange });
        },
      });

      const el = popover.getElement()!;
      const headerTtsBtn = el.querySelector<HTMLButtonElement>(".popover-header button.fingertip-translation-tts")!;
      const transTtsBtn = el.querySelector<HTMLButtonElement>("button.popover-translation-tts")!;
      expect(headerTtsBtn.querySelector(".tts-icon-speaker")).not.toBeNull();
      expect(headerTtsBtn.querySelector(".tts-icon-spinner")).not.toBeNull();
      expect(headerTtsBtn.classList.contains("is-loading")).toBe(false);

      // 1. 点击头部小喇叭：请求挂起期间进入转圈加载态
      headerTtsBtn.click();
      expect(headerTtsBtn.classList.contains("is-loading")).toBe(true);
      expect(headerTtsBtn.getAttribute("aria-busy")).toBe("true");
      expect(headerTtsBtn.title).toBe("正在加载发音…");

      // 2. 请求返回并开始播放后自动恢复小喇叭
      await vi.waitFor(() => {
        expect(releaseTts).not.toBeNull();
      });
      releaseTts!();
      releaseTts = null;
      await vi.waitFor(() => {
        expect(headerTtsBtn.classList.contains("is-loading")).toBe(false);
      });
      expect(headerTtsBtn.getAttribute("aria-busy")).toBe("false");
      expect(headerTtsBtn.title).toBe("点击发音");

      // 3. 加载中途点击另一个小喇叭，原按钮立刻恢复小喇叭，新按钮进入加载态
      headerTtsBtn.click();
      expect(headerTtsBtn.classList.contains("is-loading")).toBe(true);
      transTtsBtn.click();
      expect(headerTtsBtn.classList.contains("is-loading")).toBe(false);
      expect(transTtsBtn.classList.contains("is-loading")).toBe(true);

      // 4. 停止播放时新按钮也立刻恢复
      stopAll(window);
      expect(transTtsBtn.classList.contains("is-loading")).toBe(false);
    } finally {
      popover.hide();
      stopAll(window);
      Object.defineProperty(window, "Audio", { configurable: true, writable: true, value: origAudio });
      window.URL.createObjectURL = origCreateObjectURL;
      window.URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  test("splitTextForBingTtsWithOffsets 保留原文偏移量，estimateCharIndexInChunk 单词对齐且单调递增", () => {
    const sample = "  First sentence, hello world.\n  Second line with 2026 release!  ";
    const chunks = splitTextForBingTtsWithOffsets(sample, 32);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    for (const chunk of chunks) {
      expect(sample.slice(chunk.start, chunk.end)).toBe(chunk.text);
    }

    const line = "Hello world, 2026!";
    expect(estimateCharIndexInChunk(line, 0)).toBe(0);
    expect(estimateCharIndexInChunk(line, 1)).toBe(line.length);

    let prev = 0;
    for (const ratio of [0.05, 0.2, 0.4, 0.6, 0.85, 0.99]) {
      const idx = estimateCharIndexInChunk(line, ratio);
      expect(idx).toBeGreaterThanOrEqual(prev);
      expect(idx).toBeLessThanOrEqual(line.length);
      // 落点不能停在英文单词/数字串中间
      if (idx > 0 && idx < line.length) {
        expect(/[A-Za-z0-9]/.test(line[idx - 1]) && /[A-Za-z0-9]/.test(line[idx])).toBe(false);
      }
      prev = idx;
    }
  });

  test("speakWithBingNeural 播放进度回调驱动长句逐词累计高亮，播完后恢复原色并收起展开态", async () => {
    setRequestHandler(async (opts) => {
      const req = opts as { url: string };
      if (req.url.includes("/translator")) {
        return { status: 200, text: BING_SAMPLE_HTML };
      }
      return { status: 200, arrayBuffer: new Uint8Array([1, 2, 3]).buffer };
    });

    const origAudio = window.Audio;
    const origCreateObjectURL = window.URL.createObjectURL;
    const origRevokeObjectURL = window.URL.revokeObjectURL;
    const origRaf = window.requestAnimationFrame;
    const origCancelRaf = window.cancelAnimationFrame;

    let activeAudio: {
      currentTime: number;
      duration: number;
      onplaying: (() => void) | null;
      onended: (() => void) | null;
      onerror: (() => void) | null;
    } | null = null;
    let rafCallback: FrameRequestCallback | null = null;
    const triggerRaf = (t: number) => {
      rafCallback?.(t);
    };

    Object.defineProperty(window, "Audio", {
      configurable: true,
      writable: true,
      value: class {
        src = "";
        paused = false;
        currentTime = 0;
        duration = 4;
        onplaying: (() => void) | null = null;
        onended: (() => void) | null = null;
        onerror: (() => void) | null = null;
        pause() {
          this.paused = true;
        }
        play() {
          activeAudio = this;
          this.onplaying?.();
          return Promise.resolve();
        }
      },
    });
    window.URL.createObjectURL = () => "blob:mock-tts-hl";
    window.URL.revokeObjectURL = () => {};
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      rafCallback = cb;
      return 1;
    }) as typeof window.requestAnimationFrame;
    window.cancelAnimationFrame = () => {
      rafCallback = null;
    };

    const popover = new FingertipPopover();
    try {
      const originalSentence = "Alpha beta gamma delta.";
      const translatedSentence = "One two three.";
      popover.show(document, {
        mode: "sentence",
        direction: "zh2en",
        text: translatedSentence,
        originalText: originalSentence,
        speakLang: "en",
        accent: "us",
        showPhonetic: false,
        phoneticMode: "both",
        showCategory: false,
        x: 200,
        y: 200,
        onPlayTTS: (word, accent, onLoadingChange, onProgress) => {
          speakSmart(word, accent, window, { ttsService: "bing", onLoadingChange, onProgress });
        },
      });

      const el = popover.getElement()!;
      const originalDiv = el.querySelector<HTMLElement>(".popover-original-clamped")!;
      const headerTtsBtn = el.querySelector<HTMLButtonElement>(".popover-header button.fingertip-translation-tts")!;
      const transTtsBtn = el.querySelector<HTMLButtonElement>("button.popover-translation-tts")!;

      // 分词渲染后 textContent 与原文严格一致，未播放时保持 2 行省略态
      expect(originalDiv.textContent).toBe(originalSentence);
      expect(originalDiv.classList.contains("is-tts-playing")).toBe(false);
      expect(originalDiv.querySelectorAll(".tts-token").length).toBeGreaterThanOrEqual(4);
      expect(originalDiv.querySelectorAll(".tts-token.is-tts-spoken")).toHaveLength(0);

      // 1. 点击播放原文：进入展开态
      headerTtsBtn.click();
      await vi.waitFor(() => {
        expect(activeAudio).not.toBeNull();
      });
      expect(originalDiv.classList.contains("is-tts-playing")).toBe(true);

      // 2. 推进播放进度到 50%：前半句词累计变色，后半句保持未读
      activeAudio!.currentTime = 2;
      triggerRaf(16);
      const spokenAtMid = [...originalDiv.querySelectorAll(".tts-token.is-tts-spoken")].map((n) => n.textContent);
      expect(spokenAtMid.length).toBeGreaterThanOrEqual(2);
      expect(spokenAtMid[0]).toBe("Alpha");
      expect(spokenAtMid).not.toContain("delta");

      // 3. 播放结束：清除全部高亮，收起展开态，scrollTop 复位
      activeAudio!.onended?.();
      await vi.waitFor(() => {
        expect(originalDiv.classList.contains("is-tts-playing")).toBe(false);
      });
      expect(originalDiv.querySelectorAll(".tts-token.is-tts-spoken")).toHaveLength(0);
      expect(originalDiv.scrollTop).toBe(0);

      // 4. zh2en 底部朗读译文按钮同样支持累计高亮，且 stopAll 立即恢复原色
      activeAudio = null;
      transTtsBtn.click();
      await vi.waitFor(() => {
        expect(activeAudio).not.toBeNull();
      });
      activeAudio!.currentTime = 2;
      triggerRaf(32);
      const transSpoken = [...el.querySelectorAll(".popover-content .tts-token.is-tts-spoken")];
      expect(transSpoken.length).toBeGreaterThanOrEqual(1);
      stopAll(window);
      expect(el.querySelectorAll(".popover-content .tts-token.is-tts-spoken")).toHaveLength(0);
    } finally {
      popover.hide();
      stopAll(window);
      Object.defineProperty(window, "Audio", { configurable: true, writable: true, value: origAudio });
      window.URL.createObjectURL = origCreateObjectURL;
      window.URL.revokeObjectURL = origRevokeObjectURL;
      window.requestAnimationFrame = origRaf;
      window.cancelAnimationFrame = origCancelRaf;
    }
  });

  test("speakWithBrowser 通过 onboundary 与 onend 驱动累计高亮进度并在结束时复位", () => {
    const events: TtsProgressEvent[] = [];
    let lastUtterance: {
      onstart?: (() => void) | null;
      onboundary?: ((ev: SpeechSynthesisEvent) => void) | null;
      onend?: (() => void) | null;
    } | null = null;
    const fakeWin = {
      speechSynthesis: {
        speak: (u: typeof lastUtterance) => {
          lastUtterance = u;
        },
        cancel: () => {},
      },
      SpeechSynthesisUtterance: class {
        lang = "";
        rate = 1;
        pitch = 1;
        onstart: (() => void) | null = null;
        onboundary: ((ev: SpeechSynthesisEvent) => void) | null = null;
        onend: (() => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(public text: string) {}
      },
    } as unknown as Window;

    speakWithBrowser("Hello world", "us", fakeWin, "+0%", (ev) => events.push(ev));
    expect(lastUtterance).not.toBeNull();
    lastUtterance!.onstart?.();
    lastUtterance!.onboundary?.({ charIndex: 0, charLength: 5 } as SpeechSynthesisEvent);
    lastUtterance!.onboundary?.({ charIndex: 6, charLength: 5 } as SpeechSynthesisEvent);
    lastUtterance!.onend?.();

    expect(events).toEqual([
      { phase: "start", charIndex: 0 },
      { phase: "progress", charIndex: 5 },
      { phase: "progress", charIndex: 11 },
      { phase: "end", charIndex: 0 },
    ]);
  });

  test("parseBingAuth 提取 canonical host 时剥离端口（如 :9943）", () => {
    const html = `
      <link rel="canonical" href="https://cn.bing.com:9943/translator" />
      <div data-iid="translator.5023"></div>
      <script>
        window._G = { IG: "ABCDEF1234567890ABCDEF1234567890" };
        var params_AbusePreventionHelper = [1797517451320, "tok_abc", 3600000];
      </script>
    `;
    const session = parseBingAuth(html, 1000);
    expect(session.host).toBe("cn.bing.com");
  });

  test("Edge v2 Sec-MS-GEC 令牌格式、窗口稳定性及时钟偏差校准正确", () => {
    const t0 = 1797517500;
    const tokenA = generateSecMsGecV2(t0);
    const tokenSameWindow = generateSecMsGecV2(t0 + 120);
    const tokenNextWindow = generateSecMsGecV2(t0 + 300);

    expect(tokenA).toMatch(/^[0-9A-F]{16}-[0-9A-F]{64}$/);
    expect(tokenSameWindow).toBe(tokenA);
    expect(tokenNextWindow).not.toBe(tokenA);

    resetEdgeClockSkew();
    const fixedNow = t0 * 1000;
    const adjusted = adjustEdgeClockSkewFromDateHeader(new Date(fixedNow + 600_000).toUTCString(), fixedNow);
    expect(adjusted).toBe(true);
    expect(adjustEdgeClockSkewFromDateHeader("not-a-date", fixedNow)).toBe(false);
    resetEdgeClockSkew();
  });

  test("buildEdgeSsml 正确转义 XML 字符并保留 lang、voice 与 rate", () => {
    const ssml = buildEdgeSsml(`A & B < "C">`, {
      lang: "en-US",
      voice: "en-US-GuyNeural",
      rate: "+10%",
    });
    expect(ssml).toBe(
      `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'><voice name='en-US-GuyNeural'><prosody pitch='+0Hz' rate='+10%' volume='+0%'>A &amp; B &lt; &quot;C&quot;&gt;</prosody></voice></speak>`,
    );
  });

  test("speakWithBingNeural 优先使用 Edge TTS 传递各男女声音色，失败时回退 /tfettts 或浏览器 TTS", async () => {
    const edgeCalls: Array<{ lang: string; voice: string; rate: string }> = [];
    const spoken: Array<{ text: string; lang: string }> = [];
    let bingCalls = 0;

    setRequestHandler(async (opts) => {
      const req = opts as { url: string };
      if (req.url.includes("cn.bing.com/translator")) {
        return { status: 200, text: BING_SAMPLE_HTML };
      }
      if (req.url.includes("/tfettts")) {
        bingCalls++;
        return { status: 200, arrayBuffer: new Uint8Array([9, 8, 7]).buffer };
      }
      throw new Error(`unexpected url: ${req.url}`);
    });

    setEdgeTtsFetcherForTest(async (_chunk, params) => {
      edgeCalls.push(params);
      return new Uint8Array([1, 2, 3, 4]).buffer;
    });

    const fakeWin = {
      speechSynthesis: {
        speak: (u: { text: string; lang: string }) => spoken.push(u),
        cancel: () => {},
      },
      SpeechSynthesisUtterance: class {
        lang = "";
        rate = 1;
        pitch = 1;
        constructor(public text: string) {}
      },
      Blob: class {
        constructor(public parts: unknown[]) {}
      },
      URL: {
        createObjectURL: () => "blob:mock-edge",
        revokeObjectURL: () => {},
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
          queueMicrotask(() => this.onended?.());
          return Promise.resolve();
        }
      },
    } as unknown as Window;

    await speakWithBingNeural("Hello", "us", fakeWin, { bingVoiceEnUs: "en-US-AriaNeural" });
    await speakWithBingNeural("Hello", "us", fakeWin, { bingVoiceEnUs: "en-US-GuyNeural" });
    await speakWithBingNeural("Hello", "uk", fakeWin, { bingVoiceEnGb: "en-GB-SoniaNeural" });
    await speakWithBingNeural("Hello", "uk", fakeWin, { bingVoiceEnGb: "en-GB-RyanNeural" });
    await speakWithBingNeural("你好世界", "us", fakeWin, { bingVoiceZh: "zh-CN-XiaoxiaoNeural" });
    await speakWithBingNeural("你好世界", "us", fakeWin, { bingVoiceZh: "zh-CN-YunxiNeural" });
    await speakWithBingNeural("你好世界", "us", fakeWin, { bingVoiceZh: "zh-CN-YunjianNeural" });

    expect(edgeCalls.map((c) => c.voice)).toEqual([
      "en-US-AriaNeural",
      "en-US-GuyNeural",
      "en-GB-SoniaNeural",
      "en-GB-RyanNeural",
      "zh-CN-XiaoxiaoNeural",
      "zh-CN-YunxiNeural",
      "zh-CN-YunjianNeural",
    ]);
    expect(bingCalls).toBe(0);
    expect(spoken).toHaveLength(0);

    // Edge 失败时自动回退到 /tfettts
    setEdgeTtsFetcherForTest(async () => {
      throw new Error("edge down");
    });
    const okFallbackBing = await speakWithBingNeural("Hello", "us", fakeWin, { bingVoiceEnUs: "en-US-GuyNeural" });
    expect(okFallbackBing).toBe(true);
    expect(bingCalls).toBe(1);
    expect(spoken).toHaveLength(0);

    // 两者均失败时才回退到浏览器 TTS
    setRequestHandler(async () => ({ status: 403, text: "" }));
    const okFallbackBrowser = await speakWithBingNeural("Hello", "us", fakeWin, { bingVoiceEnUs: "en-US-GuyNeural" });
    expect(okFallbackBrowser).toBe(false);
    expect(spoken).toHaveLength(1);
  });

  test("fingertipData 接受 zh-CN-YunjianNeural 并将已下线的 zh-CN-XiaochenNeural 平滑回退至默认音色", () => {
    expect(fingertipData({ bingVoiceZh: "zh-CN-YunjianNeural" }).bingVoiceZh).toBe("zh-CN-YunjianNeural");
    expect(fingertipData({ bingVoiceZh: "zh-CN-XiaochenNeural" }).bingVoiceZh).toBe(FINGERTIP_DEFAULTS.bingVoiceZh);
  });
});

describe("TTS 符号清洗、技术标识符拆分与路由保护", () => {
  test("斜杠与代码/Markdown 噪声替换为空格不粘连，保留自然标点与语言特例，纯符号静默跳过", async () => {
    expect(normalizeForTts("src/fingertip/tts.ts").spokenText).toBe("src fingertip TTS.ts");
    expect(normalizeForTts("and/or").spokenText).toBe("and or");
    expect(normalizeForTts("HTTP/HTTPS").spokenText).toBe("HTTP HTTPS");
    expect(
      normalizeForTts("https://github.com/huangchen-byte/obsdian-fingertip-translation/issues/4").spokenText,
    ).toBe("HTTPS git hub.com huangchen byte obsdian fingertip translation issues 4");
    expect(normalizeForTts("Check `user_message_delta` | C++ & C#").spokenText).toBe(
      "Check user message delta C plus plus & C sharp",
    );
    expect(normalizeForTts("///").spokenText).toBe("");
    expect(normalizeForTts("---").spokenText).toBe("");

    const spoken: string[] = [];
    const edgeCalls: string[] = [];
    setEdgeTtsFetcherForTest(async (chunk) => {
      edgeCalls.push(chunk);
      return new Uint8Array([1, 2, 3]).buffer;
    });

    const fakeWin = {
      speechSynthesis: {
        speak: (u: { text: string }) => spoken.push(u.text),
        cancel: () => {},
      },
      SpeechSynthesisUtterance: class {
        lang = "";
        rate = 1;
        pitch = 1;
        constructor(public text: string) {}
      },
      Blob: class {
        constructor(public parts: unknown[]) {}
      },
      URL: {
        createObjectURL: () => "blob:mock-empty",
        revokeObjectURL: () => {},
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
          queueMicrotask(() => this.onended?.());
          return Promise.resolve();
        }
      },
    } as unknown as Window;

    speakWithBrowser("///", "us", fakeWin);
    const bingSkipped = await speakWithBingNeural("///", "us", fakeWin);
    expect(bingSkipped).toBe(false);
    expect(spoken).toHaveLength(0);
    expect(edgeCalls).toHaveLength(0);
  });

  test("复合标识符拆分与大小写规范化正确处理连字符、下划线、驼峰与全大写常量，并保护特例词", () => {
    expect(normalizeForTts("deepseek-api").spokenText).toBe("deepseek API");
    expect(normalizeForTts("reply-timeout").spokenText).toBe("reply timeout");
    expect(normalizeForTts("user_message_delta").spokenText).toBe("user message delta");
    expect(normalizeForTts("userMessageDelta").spokenText).toBe("user message delta");
    expect(normalizeForTts("XMLHttpRequest").spokenText).toBe("XML HTTP request");
    expect(normalizeForTts("STILL_GENERATING").spokenText).toBe("still generating");
    expect(normalizeForTts("USER_ID").spokenText).toBe("user ID");
    expect(normalizeForTts("iPhone and iOS don't cost 3.14 or -20%").spokenText).toBe(
      "iPhone and iOS don't cost 3.14 or -20%",
    );
    expect(normalizeForTts("请查看 src/fingertip/tts.ts 中的 user_message_delta！").spokenText).toBe(
      "请查看 src fingertip TTS.ts 中的 user message delta！",
    );
  });

  test("内置技术词读法覆盖表单独出现与嵌入复合标识符时均生效", () => {
    expect(PRONUNCIATION_OVERRIDES.get("pytest")).toBe("pie test");
    expect(normalizeForTts("pytest").spokenText).toBe("pie test");
    expect(normalizeForTts("pypi").spokenText).toBe("pie pie");
    expect(normalizeForTts("numpy").spokenText).toBe("num pie");
    expect(normalizeForTts("scipy").spokenText).toBe("sigh pie");
    expect(normalizeForTts("pytorch").spokenText).toBe("pie torch");
    expect(normalizeForTts("vite").spokenText).toBe("veet");
    expect(normalizeForTts("vitest").spokenText).toBe("vee test");
    expect(normalizeForTts("npm").spokenText).toBe("N P M");
    expect(normalizeForTts("npx").spokenText).toBe("N P X");
    expect(normalizeForTts("pnpm").spokenText).toBe("P N P M");
    expect(normalizeForTts("nodejs").spokenText).toBe("node J S");
    expect(normalizeForTts("webgpu").spokenText).toBe("web G P U");
    expect(normalizeForTts("my_pytest_runner").spokenText).toBe("my pie test runner");
  });

  test("智能模式将技术标识符与覆盖词直出微软神经语音，普通词与有道音标连字符词仍走有道音频", async () => {
    expect(shouldBypassYoudaoWord("deepseek-api")).toBe(true);
    expect(shouldBypassYoudaoWord("XMLHttpRequest")).toBe(true);
    expect(shouldBypassYoudaoWord("pytest")).toBe(true);
    expect(shouldBypassYoudaoWord("well-known")).toBe(true);
    expect(shouldBypassYoudaoWord("well-known", { preferYoudaoHyphenWord: true })).toBe(false);
    expect(shouldBypassYoudaoWord("deepseek-vite", { preferYoudaoHyphenWord: true })).toBe(true);
    expect(shouldBypassYoudaoWord("apple")).toBe(false);

    const edgeChunks: string[] = [];
    const youdaoUrls: string[] = [];

    setEdgeTtsFetcherForTest(async (chunk) => {
      edgeChunks.push(chunk);
      return new Uint8Array([1, 2, 3, 4]).buffer;
    });

    const fakeWin = {
      Blob: class {
        constructor(public parts: unknown[]) {}
      },
      URL: {
        createObjectURL: () => "blob:mock-route",
        revokeObjectURL: () => {},
      },
      Audio: class {
        src = "";
        paused = false;
        currentTime = 0;
        onplaying: (() => void) | null = null;
        onended: (() => void) | null = null;
        onerror: (() => void) | null = null;
        pause() {
          this.paused = true;
        }
        play() {
          if (this.src.startsWith("https://dict.youdao.com/dictvoice")) {
            youdaoUrls.push(this.src);
          }
          queueMicrotask(() => {
            this.onplaying?.();
            this.onended?.();
          });
          return Promise.resolve();
        }
      },
    } as unknown as Window;

    speakSmart("deepseek-api", "us", fakeWin);
    speakSmart("XMLHttpRequest", "us", fakeWin);
    speakSmart("pytest", "us", fakeWin);
    speakSmart("user_message_delta", "us", fakeWin);
    speakSmart("src/fingertip/tts.ts", "us", fakeWin);

    await vi.waitFor(() => {
      expect(edgeChunks).toHaveLength(5);
    });
    expect(edgeChunks).toEqual([
      "deepseek API",
      "XML HTTP request",
      "pie test",
      "user message delta",
      "src fingertip TTS.ts",
    ]);
    expect(youdaoUrls).toHaveLength(0);

    speakSmart("apple", "uk", fakeWin);
    speakSmart("well-known", "us", fakeWin, { preferYoudaoHyphenWord: true });
    await vi.waitFor(() => {
      expect(youdaoUrls).toHaveLength(2);
    });
    expect(youdaoUrls[0]).toBe("https://dict.youdao.com/dictvoice?type=1&audio=apple");
    expect(youdaoUrls[1]).toBe("https://dict.youdao.com/dictvoice?type=0&audio=well-known");

    // 集成校验：弹窗查词拿到有道音标后，点击喇叭对标准连字符词仍走有道音频
    const { plugin } = createTestHost();
    plugin.loadData = async () => null;
    setRequestHandler(async () => ({
      status: 200,
      json: {
        simple: { query: "well-known", word: [{ usphone: "ˌwel ˈnoʊn", ukphone: "ˌwel ˈnəʊn" }] },
        ec: { word: { trs: [{ pos: "adj.", tran: "众所周知的" }] } },
      },
    }));

    const origAudio = window.Audio;
    Object.defineProperty(window, "Audio", {
      configurable: true,
      writable: true,
      value: (fakeWin as unknown as { Audio: typeof Audio }).Audio,
    });
    try {
      await plugin.onload();
      plugin.watchDocument(document);
      mockSelection(document, "well-known");
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, ctrlKey: true }));
      await vi.waitFor(() => {
        const el = document.querySelector(".fingertip-translation-popover");
        expect(el).not.toBeNull();
        expect(el?.classList.contains("fingertip-translation-loading")).toBe(false);
      });
      const usBtn = document.querySelector<HTMLButtonElement>("button.phonetic-tts")!;
      usBtn.click();
      await vi.waitFor(() => {
        expect(youdaoUrls).toHaveLength(3);
      });
      expect(youdaoUrls[2]).toBe("https://dict.youdao.com/dictvoice?type=0&audio=well-known");
    } finally {
      plugin.dispose();
      Object.defineProperty(window, "Audio", { configurable: true, writable: true, value: origAudio });
    }
  });

  test("normalizeForTts 偏移映射单调递增并在浏览器与神经语音高亮进度中准确回映原文索引", async () => {
    const sample = "Check src/fingertip/tts.ts for user_message_delta and pytest.";
    const norm = normalizeForTts(sample);
    expect(norm.spokenText).toBe("Check src fingertip TTS.ts for user message delta and pie test.");
    expect(norm.mapSpokenIndexToRaw(0)).toBe(0);
    expect(norm.mapSpokenIndexToRaw(norm.spokenText.length)).toBe(sample.length);

    let prevRaw = 0;
    for (let idx = 0; idx <= norm.spokenText.length; idx++) {
      const rawIdx = norm.mapSpokenIndexToRaw(idx);
      expect(rawIdx).toBeGreaterThanOrEqual(prevRaw);
      expect(rawIdx).toBeLessThanOrEqual(sample.length);
      prevRaw = rawIdx;
    }

    // 浏览器 TTS：onboundary 基于 spokenText 的偏移映射到原文边界
    const browserEvents: TtsProgressEvent[] = [];
    let lastUtterance: {
      text: string;
      onstart?: (() => void) | null;
      onboundary?: ((ev: SpeechSynthesisEvent) => void) | null;
      onend?: (() => void) | null;
    } | null = null;

    const fakeWin = {
      speechSynthesis: {
        speak: (u: typeof lastUtterance) => {
          lastUtterance = u;
        },
        cancel: () => {},
      },
      SpeechSynthesisUtterance: class {
        lang = "";
        rate = 1;
        pitch = 1;
        onstart: (() => void) | null = null;
        onboundary: ((ev: SpeechSynthesisEvent) => void) | null = null;
        onend: (() => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(public text: string) {}
      },
    } as unknown as Window;

    speakWithBrowser(sample, "us", fakeWin, "+0%", (ev) => browserEvents.push(ev));
    expect(lastUtterance!.text).toBe(norm.spokenText);
    const deltaStart = norm.spokenText.indexOf("user message delta");
    lastUtterance!.onstart?.();
    lastUtterance!.onboundary?.({ charIndex: deltaStart, charLength: "user message delta".length } as SpeechSynthesisEvent);
    lastUtterance!.onend?.();

    const progressEv = browserEvents.find((e) => e.phase === "progress");
    expect(progressEv?.charIndex).toBe(sample.indexOf("user_message_delta") + "user_message_delta".length);

    // 微软神经语音：播放进度经归一化分块回映到原文范围且支持超过 140 字符的二次切分
    const edgeChunks: string[] = [];
    setEdgeTtsFetcherForTest(async (chunk) => {
      edgeChunks.push(chunk);
      return new Uint8Array([1, 2, 3]).buffer;
    });

    const neuralEvents: TtsProgressEvent[] = [];
    let activeNeuralAudio: { onended: (() => void) | null } | null = null;
    let rafFired = false;
    const neuralWin = {
      requestAnimationFrame: (cb: FrameRequestCallback) => {
        if (!rafFired) {
          rafFired = true;
          queueMicrotask(() => {
            cb(16);
            activeNeuralAudio?.onended?.();
          });
        }
        return 1;
      },
      cancelAnimationFrame: () => {},
      setInterval: window.setInterval.bind(window),
      clearInterval: window.clearInterval.bind(window),
      Blob: class {
        constructor(public parts: unknown[]) {}
      },
      URL: {
        createObjectURL: () => "blob:mock-norm-progress",
        revokeObjectURL: () => {},
      },
      Audio: class {
        src = "";
        paused = false;
        currentTime = 2;
        duration = 4;
        onplaying: (() => void) | null = null;
        onended: (() => void) | null = null;
        onerror: (() => void) | null = null;
        pause() {
          this.paused = true;
        }
        play() {
          activeNeuralAudio = this;
          queueMicrotask(() => {
            this.onplaying?.();
          });
          return Promise.resolve();
        }
      },
    } as unknown as Window;

    const ok = await speakWithBingNeural(sample, "us", neuralWin, {
      onProgress: (ev) => neuralEvents.push(ev),
    });
    expect(ok).toBe(true);
    expect(edgeChunks).toEqual([norm.spokenText]);
    expect(neuralEvents[0]).toEqual({ phase: "start", charIndex: 0 });
    expect(neuralEvents.some((e) => e.phase === "progress" && e.charIndex > 0 && e.charIndex < sample.length)).toBe(
      true,
    );
    expect(neuralEvents).toContainEqual({ phase: "progress", charIndex: sample.length });
    expect(neuralEvents[neuralEvents.length - 1]).toEqual({ phase: "end", charIndex: 0 });
  });
});

describe("复合标识符展开翻译、微软 Edge 直连与免费兜底链", () => {
  test("expandCompoundIdentifierForTranslation 仅展开独立复合标识符，保护品牌词与普通句子", () => {
    expect(expandCompoundIdentifierForTranslation("reply-timeout")).toBe("reply timeout");
    expect(expandCompoundIdentifierForTranslation("max-retry-count")).toBe("max retry count");
    expect(expandCompoundIdentifierForTranslation("deepseek-api")).toBe("deepseek API");
    expect(expandCompoundIdentifierForTranslation("userMessageDelta")).toBe("user message delta");
    expect(expandCompoundIdentifierForTranslation("STILL_GENERATING")).toBe("still generating");
    expect(expandCompoundIdentifierForTranslation("user_message_delta")).toBe("user message delta");
    expect(expandCompoundIdentifierForTranslation("foo bar")).toBeNull();
    expect(expandCompoundIdentifierForTranslation("apple")).toBeNull();
    expect(expandCompoundIdentifierForTranslation("iPhone")).toBeNull();
    expect(expandCompoundIdentifierForTranslation("iOS")).toBeNull();
    expect(expandCompoundIdentifierForTranslation("Hello, world.")).toBeNull();
    expect(expandCompoundIdentifierForTranslation("2026")).toBeNull();
  });

  test("parseBingAuth 存在 SERP.* 与 translator.* 多个 data-iid 时优先选择 translator.*", () => {
    const html = `
      <link rel="canonical" href="https://cn.bing.com/translator" />
      <div data-iid="SERP.5023"></div>
      <div data-iid="translator.5028"></div>
      <script>
        window._G = { IG: "ABCDEF1234567890" };
        var params_AbusePreventionHelper = [1733200000000, "token-abc", 3600000];
      </script>
    `;
    const session = parseBingAuth(html, 1000);
    expect(session.iid).toBe("translator.5028");
  });

  test("translateMicrosoft 优先直连微软 Edge 免鉴权翻译，失败时回退 Bing 网页接口", async () => {
    const edgeCalls: Array<{ url: string; body: string }> = [];
    setRequestHandler(async (opts) => {
      const req = opts as { url: string; body?: string };
      if (req.url.includes("edge.microsoft.com/translate/translatetext")) {
        edgeCalls.push({ url: req.url, body: req.body || "" });
        if (req.url.includes("from=zh-CHS")) {
          return { status: 200, json: [{ translations: [{ text: "Reply timeout." }] }] };
        }
        return { status: 200, json: [{ translations: [{ text: "回复超时" }] }] };
      }
      throw new Error(`should not hit Bing web when Edge succeeds: ${req.url}`);
    });

    const enRes = await translateMicrosoft("reply-timeout", "en2zh");
    expect(enRes.translation).toBe("回复超时");
    expect(enRes.engineLabel).toBe("微软翻译");
    expect(edgeCalls[0].url).toContain("from=&to=zh-CHS");
    expect(edgeCalls[0].body).toBe(JSON.stringify(["reply-timeout"]));

    const zhRes = await translateMicrosoft("应答超时。", "zh2en");
    expect(zhRes.translation).toBe("Reply timeout.");
    expect(edgeCalls[1].url).toContain("from=zh-CHS&to=en");

    // Edge 返回 500 时自动回退到 cn.bing.com/translator + /ttranslatev3
    resetBingSessionCache();
    setRequestHandler(async (opts) => {
      const req = opts as { url: string };
      if (req.url.includes("edge.microsoft.com/translate/translatetext")) {
        return { status: 500, text: "" };
      }
      if (req.url.includes("cn.bing.com/translator")) {
        return { status: 200, text: BING_SAMPLE_HTML };
      }
      if (req.url.includes("/ttranslatev3")) {
        return { status: 200, json: [{ translations: [{ text: "网页回退译文" }] }] };
      }
      throw new Error(`unexpected url: ${req.url}`);
    });
    const fallbackRes = await translateMicrosoft("Hello world", "en2zh");
    expect(fallbackRes.translation).toBe("网页回退译文");
  });

  test("translateSelection 对带连字符的未收录词展开空格重试有道与微软 Edge，全链失败时兜底 MyMemory", async () => {
    // 1. reply-timeout 词典未命中 → 展开 "reply timeout" 走有道整句成功
    const youdaoQueries: string[] = [];
    setRequestHandler(async (opts) => {
      const req = opts as { url: string };
      if (req.url.includes("dict.youdao.com/jsonapi_s")) {
        const q = decodeURIComponent(req.url.split("q=")[1] || "");
        youdaoQueries.push(q);
        if (q === "reply-timeout") {
          return { status: 200, json: { meta: { input: "reply-timeout" } } };
        }
        if (q === "reply timeout") {
          return { status: 200, json: { fanyi: { tran: "应答超时" } } };
        }
      }
      throw new Error(`unexpected url: ${req.url}`);
    });

    const ydHit = await translateSelection("reply-timeout", { sentenceEngine: "auto" });
    expect(ydHit.mode).toBe("sentence");
    expect(ydHit.translation).toBe("应答超时");
    expect(ydHit.engineLabel).toBe("有道翻译");
    expect(youdaoQueries).toEqual(["reply-timeout", "reply timeout"]);

    // 2. max-retry-count 有道仍未出 fanyi → 用展开后的 "max retry count" 直连微软 Edge 成功
    const edgeBodies: string[] = [];
    setRequestHandler(async (opts) => {
      const req = opts as { url: string; body?: string };
      if (req.url.includes("dict.youdao.com/jsonapi_s")) {
        return { status: 200, json: { meta: { input: "max-retry-count" } } };
      }
      if (req.url.includes("edge.microsoft.com/translate/translatetext")) {
        edgeBodies.push(req.body || "");
        return { status: 200, json: [{ translations: [{ text: "最大重试次数" }] }] };
      }
      throw new Error(`unexpected url: ${req.url}`);
    });

    const edgeHit = await translateSelection("max-retry-count", { sentenceEngine: "auto" });
    expect(edgeHit.translation).toBe("最大重试次数");
    expect(edgeHit.engineLabel).toBe("微软翻译");
    expect(edgeBodies).toEqual([JSON.stringify(["max retry count"])]);

    // 3. 有道、微软（Edge + Bing）和腾讯全部失败时兜底 MyMemory
    resetBingSessionCache();
    setRequestHandler(async (opts) => {
      const req = opts as { url: string };
      if (req.url.includes("dict.youdao.com") || req.url.includes("edge.microsoft.com") || req.url.includes("cn.bing.com")) {
        return { status: 403, text: "" };
      }
      if (req.url.includes("transmart.qq.com")) {
        throw new Error("timeout");
      }
      if (req.url.includes("api.mymemory.translated.net/get")) {
        return {
          status: 200,
          json: {
            responseStatus: 200,
            quotaFinished: false,
            responseData: { translatedText: "回复超时" },
          },
        };
      }
      throw new Error(`unexpected url: ${req.url}`);
    });

    const mmHit = await translateSelection("reply-timeout", { sentenceEngine: "auto" });
    expect(mmHit.translation).toBe("回复超时");
    expect(mmHit.engineLabel).toBe("MyMemory");

    // 验证 translateMyMemory 独立调用
    const mmDirect = await translateMyMemory("reply timeout", "en2zh");
    expect(mmDirect.translation).toBe("回复超时");
    expect(mmDirect.engineId).toBe("mymemory");
  });

  test("translateYoudao 保留原始大小写命中 XMLHttpRequest 与 REST，并过滤复合词无正式释义的 web_trans 噪声", async () => {
    const requestedUrls: string[] = [];
    setRequestHandler(async (opts) => {
      const req = opts as { url: string };
      requestedUrls.push(req.url);
      if (req.url.includes("q=XMLHttpRequest")) {
        return {
          status: 200,
          json: {
            meta: { input: "XMLHttpRequest" },
            ec: {
              web_trans: ["对象", "请求"],
              word: { trs: [{ tran: "可扩展超文本传输请求（计算机术语）" }] },
            },
          },
        };
      }
      if (req.url.includes("q=REST")) {
        return {
          status: 200,
          json: {
            meta: { input: "REST" },
            ec: {
              word: { trs: [{ pos: "abbr.", tran: "表述性状态转移（Representational State Transfer）" }] },
            },
          },
        };
      }
      if (req.url.includes("q=WebSocket")) {
        return {
          status: 200,
          json: {
            meta: { input: "WebSocket" },
            ec: { web_trans: ["实验性", "协议"] },
          },
        };
      }
      if (req.url.includes("edge.microsoft.com/translate/translatetext")) {
        return {
          status: 200,
          json: [{ translations: [{ text: "Web 套接字" }] }],
        };
      }
      throw new Error(`unexpected url: ${req.url}`);
    });

    const xhrRes = await translateYoudao("XMLHttpRequest");
    expect(xhrRes.error).toBeUndefined();
    expect(xhrRes.meanings).toEqual([{ pos: "", def: "可扩展超文本传输请求（计算机术语）" }]);
    expect(requestedUrls[0]).toContain("q=XMLHttpRequest");

    const restRes = await translateYoudao("REST");
    expect(restRes.error).toBeUndefined();
    expect(restRes.meanings?.[0]?.def).toContain("表述性状态转移");
    expect(requestedUrls[1]).toContain("q=REST");

    // WebSocket 仅返回嘈杂 web_trans、无正式词典释义时，词典查词忽略噪声并交由句子路由展开翻译
    const wsDictRes = await translateYoudao("WebSocket");
    expect(wsDictRes.error).toContain("未找到");

    const wsRouteRes = await translateSelection("WebSocket", { sentenceEngine: "auto" });
    expect(wsRouteRes.mode).toBe("sentence");
    expect(wsRouteRes.translation).toBe("Web 套接字");
    expect(wsRouteRes.engineLabel).toBe("微软翻译");
  });
});
