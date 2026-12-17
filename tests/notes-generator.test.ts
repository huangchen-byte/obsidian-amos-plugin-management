import { createHash } from "node:crypto";
import { beforeEach, describe, expect, test } from "vitest";
import { BUILTINS } from "../src/builtins";
import {
  aiNote,
  analyzePluginNote,
  chunks,
  displayAlias,
  displayDescription,
  fingerprint,
  getNote,
  installedManifests,
  isChineseDescription,
  needsAIAnalysis,
  needsTranslation,
} from "../src/notes";
import { defaultProfile, settingsSignature } from "../src/services";
import { parseData } from "../src/data";
import { createTestHost } from "./fixtures";
import { setRequestHandler } from "./obsidian-runtime";

const fixtureManifest = {
  id: "calendar",
  name: "Calendar",
  description: "View dates.",
  version: "1.0",
  path: ".obsidian/plugins/calendar/manifest.json",
};

beforeEach(() => {
  setRequestHandler(async () => {
    throw new Error("测试未配置网络响应");
  });
});

describe("离线预置资料、展示清洗与清单扫描", () => {
  test("新安装可使用预置，未知插件为空，备注优先级为个人 > 缓存 > 预置", async () => {
    const { plugin } = createTestHost();
    expect(getNote(plugin.data, "dataview").alias).toBe("笔记数据查询");
    expect(getNote(plugin.data, "unknown").description).toBe("");

    plugin.data.cache.dataview = {
      alias: "AI 别名",
      description: "生成说明",
      kind: "ai",
      fingerprint: "",
      source: "",
      createdAt: 1,
      model: "",
      warning: "",
    };
    expect(getNote(plugin.data, "dataview").alias).toBe("AI 别名");
    await plugin.saveNote("dataview", { alias: "手动别名", description: "手动说明" });
    expect(getNote(plugin.data, "dataview").alias).toBe("手动别名");
    await plugin.saveNote("dataview", null);
    expect(plugin.data.cache.dataview).toBeUndefined();
    expect(getNote(plugin.data, "dataview").alias).toBe("笔记数据查询");

    await plugin.saveNote("dataview", { alias: "", description: "我的备注" });
    expect(getNote(plugin.data, "dataview").alias).toBe("");
    await plugin.saveNote("other", { alias: "其他", description: "保留" });
    await plugin.saveNote("dataview", null);
    expect(getNote(plugin.data, "dataview").alias).toBe("笔记数据查询");
    expect(getNote(plugin.data, "other").description).toBe("保留");
  });

  test("扩充的离线资料具有中文别名和说明，长度合法且没有已知翻译错误残留", () => {
    expect(BUILTINS.size).toBe(10314);
    for (const [id, [alias, description]] of BUILTINS) {
      expect(id.trim() && alias.trim() && description.trim()).toBeTruthy();
      expect(alias.length).toBeLessThanOrEqual(80);
      expect(description.length).toBeLessThanOrEqual(800);
      expect(alias).toMatch(/[\u3400-\u9fff]/);
      expect(description).toMatch(/[\u3400-\u9fff]/);
      expect(alias + description).not.toMatch(
        /MYMEMORY WARNING|QUERY LENGTH|translation failed|降价|乳胶|保管库|保险库|法学硕士|[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/i,
      );
      expect(description).not.toMatch(/该插件尚未经 Obsidian 团队人工审核/);
    }
  });

  test("已核对的错译条目与官方快照覆盖集合精确匹配", () => {
    const data = parseData(null);
    expect(getNote(data, "obsidian42-brat").alias).toBe("插件测试版安装");
    expect(getNote(data, "markdown-prettifier").alias).toBe("Markdown 格式整理");
    expect(getNote(data, "obsidian-leaflet-plugin").alias).toBe("Leaflet 交互地图");
    expect(getNote(data, "auto-journal").alias).toBe("日记自动补建");
    expect(getNote(data, "midi-logger").description).toMatch(/音符/);
    expect(getNote(data, "tegaki").description).toMatch(/发送至外部API/);
    expect(getNote(data, "granite").description).toBe("辅助强化目标管理并改进笔记。");
    expect(getNote(data, "granola-sync-plus").alias).toBe("Granola AI 会议笔记同步");
    expect(getNote(data, "zoyclip").description).toMatch(/9:16 竖屏短视频/);
    expect(getNote(data, "blinks").description).toMatch(/块链接/);
    expect(getNote(data, "amos-extension-manager").alias).toBe("Amos 扩展管理");

    const retained = new Set([
      "ai-knowledge-hub", "almagest", "amos-extension-manager", "authors-toolbox", "auto-anki", "bases-kanban", "bases-pill-colors",
      "bastion", "bindery", "busqueda-sin-tildes", "claudian", "dada-todo-list", "data-files-editor",
      "file-master", "floating-sticky-notes", "folder-focus", "glasscockpit", "graph-colour-spawn",
      "graph-spawn", "graphnosis", "gyazo", "hermes-studio", "i18n", "image-workflow", "inkflow",
      "lan-vault-sync", "maguilanote", "markitdown-flow", "md-journal", "md-to-hwpx", "mindflow",
      "module-box", "name-dialogue", "neogdsync", "nextcloud-sync", "note-tidy", "notewright",
      "notioneer", "nox-sync", "np-rf-analysis", "obmind", "outlook-drop-importer", "painter", "pkmer",
      "plugin-manager-cn", "prism-studio", "rchery", "run-in-background", "section-variants", "slexkit",
      "smart-done-mover", "speakpen-sync", "stickyflow", "study-time-statistics", "task-manager-bases-view",
      "tasknotes-views", "team-relay-sync", "thinker", "thinker-tomatodo", "thinkers", "ticktick-bridge",
      "vault-chat-agent",
    ]);
    const ids = [...BUILTINS.keys()].filter((id) => !retained.has(id)).sort();
    expect(ids).toHaveLength(10252);
    expect(createHash("sha256").update(ids.join("\n")).digest("hex")).toBe(
      "010e1092d820e3181081998d43c97545aec6e68f8b7864b3f48770fc494ff3a2",
    );
  });

  test("别名/说明展示清洗与 installedManifests 文件时间读取", async () => {
    expect(displayAlias("Notebook Navigator: 双栏文件浏览器", "Notebook Navigator")).toBe("双栏文件浏览器");
    expect(displayAlias("Notebook Navigator", "Notebook Navigator")).toBe("");
    expect(displayAlias("FooBar 中文助手", "Foo")).toBe("FooBar 中文助手");
    expect(displayDescription("提供编辑工具。除此之外，没有更多功能细节可供说明。")).toBe("提供编辑工具。");

    const app = {
      vault: {
        configDir: ".obsidian",
        adapter: {
          exists: async () => true,
          list: async () => ({ folders: [".obsidian/plugins/a", ".obsidian/plugins/b", ".obsidian/plugins/c"] }),
          read: async (filePath: string) => JSON.stringify({ id: filePath.split("/")[2], name: "Example" }),
          stat: async (filePath: string) => {
            if (filePath.endsWith("/a")) return { type: "folder", ctime: 123, mtime: 999 };
            if (filePath === ".obsidian/plugins/c/manifest.json") return { type: "file", mtime: 4000 };
            if (filePath === ".obsidian/plugins/c/main.js") return { type: "file", mtime: 5000 };
            if (filePath.endsWith("/c")) return { type: "folder", ctime: 111, mtime: 100 };
            throw new Error("不可用");
          },
        },
      },
    };
    const manifests = await installedManifests(app as never);
    expect(manifests).toHaveLength(3);
    expect(manifests[0].mtime).toBe(999);
    expect(manifests[1].ctime).toBeNull();
    expect(manifests[2].mtime).toBe(5000);
  });
});

describe("AI 连接验证、免费额度保护与简介生成", () => {
  test("isAIReady 与 testServiceConnection：AI 与 DeepL 分离，并发修改配置触发竞态中止", async () => {
    const { plugin, secrets } = createTestHost();
    plugin.data.settings = { ...defaultProfile("custom"), endpoint: "http://127.0.0.1:8787/chat/completions", model: "test-model" };
    plugin.data.connection = { signature: JSON.stringify(["http://127.0.0.1:8787/chat/completions", "test-model", ""]), checkedAt: Date.now() };
    expect(plugin.isAIReady()).toBe(true);

    plugin.data.settings = { ...defaultProfile("deepl"), secretId: "deepl-secret" };
    plugin.data.connection = { signature: "x", checkedAt: Date.now() };
    expect(plugin.isAIReady()).toBe(false);
    expect(() => plugin.notes.startRun("ai")).toThrow(/机器翻译/);

    // Machine service testServiceConnection succeeds without mutating AI connection
    secrets.set("deepl-secret", "deepl-key");
    setRequestHandler(async () => ({
      status: 200,
      json: { translations: [{ text: "连接正常。" }] },
    }));
    await expect(plugin.testServiceConnection("deepl", plugin.data.settings)).resolves.toBe("连接正常。");

    // AI connection test + concurrent modification race check
    await plugin.saveServiceProfile("custom", {
      provider: "custom",
      endpoint: "http://127.0.0.1:8787/v1",
      model: "test-model",
      secretId: "",
      plan: "free",
    });
    expect(plugin.isAIReady()).toBe(false);
    plugin.notes.http = async () =>
      ({ json: { choices: [{ message: { content: '{"alias":"连接","description":"连接正常。"}' } }] } }) as never;
    await plugin.testServiceConnection("custom", plugin.data.settings);
    expect(plugin.isAIReady()).toBe(true);
    plugin.data = parseData(JSON.parse(JSON.stringify(plugin.data)));
    expect(plugin.isAIReady()).toBe(true);
    expect(plugin.data.connection?.signature).toBe(settingsSignature(plugin.data.settings));

    let resume!: () => void;
    plugin.notes.http = async () =>
      new Promise((resolve) => {
        resume = () =>
          resolve({ json: { choices: [{ message: { content: '{"alias":"连接","description":"连接正常。"}' } }] } } as never);
      });
    const pending = plugin.testServiceConnection("custom", plugin.data.settings);
    while (!resume) await new Promise((resolve) => setImmediate(resolve));
    await plugin.commit((d) => ({ ...d, settings: { ...d.settings, model: "new" }, connection: null }));
    resume();
    await expect(pending).rejects.toThrow(/变更/);
    expect(plugin.isAIReady()).toBe(false);
  });

  test("请求异常脱敏、分段、JSON 校验与免费翻译额度保护", async () => {
    const { plugin } = createTestHost();
    const run = { cancelled: false, mode: "translation" as const, kind: "notes-free", settings: plugin.data.settings };
    setRequestHandler(async () => ({ status: 401, json: { error: { message: "invalid secret-value" } } }));
    await expect(plugin.notes.http({ url: "https://example.com" }, run)).rejects.toThrow(/API Key/);

    setRequestHandler(async () => ({ status: 429, json: { error: { code: "insufficient_quota" } } }));
    await expect(plugin.notes.http({ url: "https://example.com" }, run)).rejects.toThrow(/余额或额度/);

    setRequestHandler(async () => {
      throw new Error("secret-content-in-provider-error");
    });
    await expect(plugin.notes.http({ url: "https://example.com" }, run)).rejects.toThrow(/网络请求失败/);

    expect(needsTranslation(plugin.data, { id: "zh-plugin", name: "", description: "这是一个 AI 笔记编辑工具。" })).toBe(false);
    expect(needsTranslation(plugin.data, { id: "en-plugin", name: "", description: "Edit notes." })).toBe(true);

    const source = "插件🙂abc".repeat(120);
    const parts = chunks(source);
    expect(parts.join("")).toBe(source);
    for (const part of parts) expect(Buffer.byteLength(part, "utf8")).toBeLessThanOrEqual(450);

    expect(aiNote('```json\n{"alias":"日历","description":"查看日期。"}\n```').alias).toBe("日历");
    for (const bad of ["普通回答", '{"alias":"x","description":"English only"}', '{"alias":null,"description":"中文"}']) {
      expect(() => aiNote(bad)).toThrow();
    }

    let calls = 0;
    plugin.notes.http = async () => {
      calls++;
      return { json: { responseStatus: 200, responseData: { translatedText: "创建模板" } } } as never;
    };
    plugin.data.usage = { date: new Date().toISOString().slice(0, 10), chars: 4499 };
    await expect(plugin.notes.translate("abc", run)).rejects.toThrow(/预算/);
    expect(calls).toBe(0);
    expect(plugin.data.usage.chars).toBe(4499);
  });

  test("生成竞态保护、取消、版本变更、批量补全与 AI 说明生成", async () => {
    const { plugin, files } = createTestHost();
    files.set(fixtureManifest.path, JSON.stringify(fixtureManifest));
    plugin.installedManifests = async () => [fixtureManifest];
    plugin.data.cache.calendar = {
      alias: "日历",
      description: "",
      kind: "translation",
      fingerprint: "",
      source: "",
      createdAt: 1,
      model: "",
      warning: "",
    };
    let resume!: () => void;
    plugin.notes.translate = async (text) => {
      if (text === fixtureManifest.description) await new Promise<void>((resolve) => { resume = resolve; });
      return "查看日期";
    };
    const pending = plugin.generateOne("calendar", "translation");
    while (!resume) await new Promise((resolve) => setImmediate(resolve));
    await plugin.saveNote("calendar", { alias: "我的日历", description: "个人说明" });
    resume();
    await pending;
    expect(getNote(plugin.data, "calendar").description).toBe("个人说明");

    const h2 = createTestHost();
    h2.files.set(fixtureManifest.path, JSON.stringify(fixtureManifest));
    h2.plugin.installedManifests = async () => [fixtureManifest];
    h2.plugin.data.cache.calendar = { ...plugin.data.cache.calendar, description: "" };
    let resume2!: () => void;
    h2.plugin.notes.http = async () =>
      new Promise((resolve) => {
        resume2 = () => resolve({ json: { responseStatus: 200, responseData: { translatedText: "查看日期" } } } as never);
      });
    const pending2 = h2.plugin.generateOne("calendar", "translation");
    while (!resume2) await new Promise((resolve) => setImmediate(resolve));
    h2.plugin.cancelTask();
    resume2();
    await expect(pending2).rejects.toThrow(/停止/);
    expect(h2.plugin.activeRun).toBeNull();

    const h3 = createTestHost();
    h3.files.set(fixtureManifest.path, JSON.stringify({ ...fixtureManifest, version: "2.0" }));
    h3.plugin.notes.translate = async () => "日历说明";
    await expect(
      h3.plugin.notes.generate(fixtureManifest, "translation", {
        cancelled: false,
        mode: "translation",
        kind: "notes-free",
        settings: h3.plugin.data.settings,
      }),
    ).rejects.toThrow(/更新或移除/);

    const h4 = createTestHost();
    h4.plugin.data.entries.manual = { alias: "我的", description: "个人" };
    h4.plugin.data.cache.cached = {
      alias: "缓存插件",
      description: "缓存",
      kind: "translation",
      fingerprint: "",
      source: "",
      createdAt: 1,
      model: "",
      warning: "",
    };
    h4.plugin.installedManifests = async () =>
      ["manual", "dataview", "cached", "unknown"].map((id) => ({ ...fixtureManifest, id }));
    const generated: string[] = [];
    h4.plugin.notes.generate = async (manifest) => {
      generated.push(manifest.id);
      return {} as never;
    };
    const batchRes = await h4.plugin.generateBatch("translation");
    expect(generated).toEqual(["unknown"]);
    expect(batchRes.done).toBe(1);

    const h5 = createTestHost();
    h5.files.set(fixtureManifest.path, JSON.stringify(fixtureManifest));
    expect(() => h5.plugin.notes.startRun("ai")).toThrow(/配置|保存/);
    h5.plugin.data.settings = {
      provider: "custom",
      endpoint: "https://example.com/v1/chat/completions",
      model: "sample-model",
      secretId: "test-key",
      plan: "free",
    };
    h5.secrets.set("test-key", "test-only-secret");
    h5.plugin.installedManifests = async () => [fixtureManifest];
    h5.plugin.notes.getCatalog = async () => new Map([["calendar", { repo: "example/calendar", description: "View dates." }]]);
    let body!: { model: string; messages: Array<{ content: string }> };
    h5.plugin.notes.http = async (options) => {
      if (options.method === "POST") {
        body = JSON.parse(options.body!);
        expect(options.headers?.Authorization).toBe("Bearer test-only-secret");
        return { json: { choices: [{ message: { content: '{"alias":"日期日历","description":"查看日期并切换日历。"}' } }] } } as never;
      }
      return { text: "# Calendar\nDisplay dates." } as never;
    };
    const aiRes = await h5.plugin.generateOne("calendar", "ai");
    expect(body.model).toBe("sample-model");
    expect(body.messages[1].content).toContain("Display dates");
    expect(aiRes.source).toBe("https://github.com/example/calendar");
    expect(aiRes.fingerprint).toBe(fingerprint(fixtureManifest));
    expect(JSON.stringify(h5.plugin.data)).not.toContain("test-only-secret");
  });

  test("免费翻译同时补全名称和说明并保留已有个人别名与品牌原文", async () => {
    const h1 = createTestHost();
    const m1 = { ...fixtureManifest, id: "unknown-plugin", name: "Age Crypto" };
    h1.files.set(m1.path, JSON.stringify(m1));
    h1.plugin.installedManifests = async () => [m1];
    const calls: string[] = [];
    h1.plugin.notes.translate = async (text) => {
      calls.push(text);
      return text === "Age Crypto" ? "age 加密" : "使用 age 加密笔记。";
    };
    const result = await h1.plugin.generateOne("unknown-plugin", "translation");
    expect(result.alias).toBe("age 加密");
    expect(calls).toEqual([m1.description, "Age Crypto"]);

    const h2 = createTestHost();
    h2.files.set(fixtureManifest.path, JSON.stringify(fixtureManifest));
    h2.plugin.installedManifests = async () => [fixtureManifest];
    h2.plugin.data.entries.calendar = { alias: "我的日历", description: "个人说明" };
    h2.plugin.notes.translate = async () => "查看日期";
    const r2 = await h2.plugin.generateOne("calendar", "translation");
    expect(r2.alias).toBe("我的日历");

    const h3 = createTestHost();
    const m3 = { ...fixtureManifest, id: "new-brand", name: "Brand" };
    h3.files.set(m3.path, JSON.stringify(m3));
    h3.plugin.installedManifests = async () => [m3];
    h3.plugin.notes.translate = async (text) => (text !== "Brand" ? "查看日期。" : "Brand");
    const r3 = await h3.plugin.generateOne("new-brand", "translation");
    expect(r3.alias).toBe("");
    expect(r3.description).toBe("查看日期。");
    expect(r3.warning).toMatch(/名称/);

    const data = parseData(null);
    expect(needsTranslation(data, { id: "new-chinese", name: "中文插件", description: "中文介绍。" })).toBe(false);
    data.entries["new-chinese"] = { alias: "", description: "" };
    expect(needsTranslation(data, { id: "new-chinese", name: "English", description: "English" })).toBe(false);
  });

  test("analyzePluginNote 统一识别已有中文来源，避免内置/原生/已有缓存插件重复触发批量生成", async () => {
    expect(isChineseDescription("为 Obsidian 提供 Markdown / YAML Frontmatter 增强管理功能。")).toBe(true);
    expect(isChineseDescription("Support Chinese (中文) and English markdown editing in Obsidian vault.")).toBe(false);

    const data = parseData(null);
    data.entries.customPlugin = { alias: "我的插件", description: "自定义备注。" };
    data.cache.aiPlugin = {
      alias: "AI 插件",
      description: "由 AI 生成的中文说明。",
      kind: "ai",
      fingerprint: "old-fp",
      source: "https://github.com/example/ai",
      createdAt: 1,
      model: "gpt",
      warning: "",
    };
    data.cache.freeBrandPlugin = {
      alias: "",
      description: "通过免费翻译保留的品牌名说明。",
      kind: "translation",
      fingerprint: "free-fp",
      source: "本地插件介绍",
      createdAt: 1,
      model: "",
      warning: "",
    };

    const customAnalysis = analyzePluginNote(data, {
      id: "customPlugin",
      name: "Custom Plugin",
      description: "English description",
      version: "1.0.0",
    });
    expect(customAnalysis.status).toBe("custom");
    expect(customAnalysis.needsNote).toBe(false);

    const aiAnalysis = analyzePluginNote(data, {
      id: "aiPlugin",
      name: "AI Plugin",
      description: "English description",
      version: "2.0.0",
    });
    expect(aiAnalysis.status).toBe("ai");
    expect(aiAnalysis.needsNote).toBe(false);
    expect(aiAnalysis.staleCache).toBe(true);
    expect(needsAIAnalysis(data, { id: "aiPlugin", name: "AI Plugin", description: "English description", version: "2.0.0" })).toBe(false);

    const freeAnalysis = analyzePluginNote(data, {
      id: "freeBrandPlugin",
      name: "BrandTool",
      description: "Brand tool for notes.",
      version: "1.0.0",
    });
    expect(freeAnalysis.status).toBe("translation");
    expect(freeAnalysis.needsNote).toBe(false);
    expect(needsTranslation(data, { id: "freeBrandPlugin", name: "BrandTool", description: "Brand tool for notes." })).toBe(false);
    expect(needsAIAnalysis(data, { id: "freeBrandPlugin", name: "BrandTool", description: "Brand tool for notes.", version: "1.0.0" })).toBe(false);

    const builtinAnalysis = analyzePluginNote(data, {
      id: "dataview",
      name: "Dataview",
      description: "Query your Obsidian notes.",
      version: "0.5.0",
    });
    expect(builtinAnalysis.status).toBe("builtin");
    expect(builtinAnalysis.needsNote).toBe(false);
    expect(needsAIAnalysis(data, { id: "dataview", name: "Dataview", description: "Query your Obsidian notes.", version: "0.5.0" })).toBe(false);

    const nativeAnalysis = analyzePluginNote(data, {
      id: "native-zh",
      name: "NativeHelper",
      description: "为 Obsidian 提供自动格式化与 Markdown 表格对齐功能。",
      version: "1.0.0",
    });
    expect(nativeAnalysis.status).toBe("native");
    expect(nativeAnalysis.needsNote).toBe(false);
    expect(needsAIAnalysis(data, { id: "native-zh", name: "NativeHelper", description: "为 Obsidian 提供自动格式化与 Markdown 表格对齐功能。", version: "1.0.0" })).toBe(false);

    const missingAnalysis = analyzePluginNote(data, {
      id: "unknown-en",
      name: "Unknown En",
      description: "Pure English plugin description.",
      version: "1.0.0",
    });
    expect(missingAnalysis.status).toBe("missing");
    expect(missingAnalysis.needsNote).toBe(true);
    expect(needsAIAnalysis(data, { id: "unknown-en", name: "Unknown En", description: "Pure English plugin description.", version: "1.0.0" })).toBe(true);

    // generateBatch("ai") 仅处理真正缺少中文译注的插件
    const host = createTestHost();
    host.plugin.data.settings = {
      provider: "custom",
      endpoint: "https://example.com/v1/chat/completions",
      model: "sample-model",
      secretId: "k",
      plan: "free",
    };
    host.secrets.set("k", "sk");
    host.plugin.data.entries.customPlugin = data.entries.customPlugin;
    host.plugin.data.cache.freeBrandPlugin = data.cache.freeBrandPlugin;
    host.plugin.installedManifests = async () => [
      { id: "customPlugin", name: "Custom", description: "En", version: "1.0", path: ".obsidian/plugins/customPlugin/manifest.json" },
      { id: "dataview", name: "Dataview", description: "Query notes", version: "0.5", path: ".obsidian/plugins/dataview/manifest.json" },
      { id: "freeBrandPlugin", name: "BrandTool", description: "En", version: "1.0", path: ".obsidian/plugins/freeBrandPlugin/manifest.json" },
      { id: "native-zh", name: "Native", description: "这是用于 Obsidian 的中文插件说明。", version: "1.0", path: ".obsidian/plugins/native-zh/manifest.json" },
      { id: "unknown-en", name: "Unknown En", description: "English desc", version: "1.0", path: ".obsidian/plugins/unknown-en/manifest.json" },
    ];
    const generatedIds: string[] = [];
    host.plugin.notes.generate = async (manifest) => {
      generatedIds.push(manifest.id);
      return {} as never;
    };
    const batchAi = await host.plugin.generateBatch("ai");
    expect(generatedIds).toEqual(["unknown-en"]);
    expect(batchAi.done).toBe(1);
  });
});
