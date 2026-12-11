import { beforeEach, describe, expect, test } from "vitest";
import {
  DEEPLX_CONCURRENCY,
  PROVIDERS,
  assertOriginKeySafe,
  checkedSettings,
  defaultProfile,
  endpointUrl,
  isLocalEndpoint,
  listServiceModels,
  resolveApiKey,
  serviceError,
  serviceTransport,
  serviceUrl,
} from "../src/services";
import { parseData } from "../src/data";
import { createTestHost } from "./fixtures";
import { setRequestHandler } from "./obsidian-runtime";

beforeEach(() => {
  setRequestHandler(async () => {
    throw new Error("测试未配置网络响应");
  });
});

describe("统一翻译与 AI 服务配置", () => {
  test("所有预置服务提供独立 ID 及可校验地址", () => {
    expect(PROVIDERS.length).toBe(11);
    expect(new Set(PROVIDERS.map((p) => p.id)).size).toBe(11);
    for (const provider of PROVIDERS) {
      if (provider.kind === "ai" && provider.endpoint) {
        expect(endpointUrl(provider.endpoint)).toBe(provider.endpoint);
      }
    }
  });

  test("URL 校验、本地端点识别、密钥解析与错误脱敏", () => {
    expect(endpointUrl("https://example.com/v1")).toBe("https://example.com/v1/chat/completions");
    expect(serviceUrl("openrouter", defaultProfile("openrouter"), true)).toBe("https://openrouter.ai/api/v1/models");
    expect(serviceUrl("deepl", { ...defaultProfile("deepl"), plan: "pro" })).toBe("https://api.deepl.com/v2/translate");
    expect(serviceUrl("deeplx", { endpoint: "http://127.0.0.1:1188", plan: "free" })).toBe(
      "http://127.0.0.1:1188/translate",
    );
    expect(isLocalEndpoint("http://127.0.0.1:11434/v1/chat/completions")).toBe(true);
    expect(isLocalEndpoint("https://api.openai.com/v1/chat/completions")).toBe(false);

    for (const bad of [
      "http://example.com/v1",
      "https://user:pass@example.com",
      "https://example.com/v1?key=value",
      "file:///tmp/a",
    ]) {
      expect(() => endpointUrl(bad)).toThrow();
    }

    expect(() => resolveApiKey("deepseek", defaultProfile("deepseek"), { getSecret: () => null }, true)).toThrow(
      /API Key/,
    );
    expect(resolveApiKey("ollama", defaultProfile("ollama"), { getSecret: () => null }, true)).toBe("");

    expect(serviceError(401, { error: { message: "secret-leak" } }).message).toMatch(/API Key/);
    expect(serviceError(401, { error: { message: "secret-leak" } }).message).not.toContain("secret-leak");
    expect(serviceError(429, { error: { code: "insufficient_quota" } }).message).toMatch(/余额或额度/);
    expect(serviceError(502, {}).message).toMatch(/暂时不可用/);
  });

  test("DeepL 与 DeepLX 协议正确且拒绝格式错误响应", async () => {
    setRequestHandler(async () => ({
      status: 200,
      json: { translations: [{ text: "第一项" }, { text: "第二项" }] },
    }));
    const req = {
      messages: [{ role: "user", content: JSON.stringify([{ id: "0", text: "First" }, { id: "1", text: "Second" }]) }],
    };
    const res = (await serviceTransport("deepl", defaultProfile("deepl"), "KEY")(
      req,
      new AbortController().signal,
    )) as { choices: Array<{ message: { content: string } }> };
    expect(JSON.parse(res.choices[0].message.content)).toEqual({ "0": "第一项", "1": "第二项" });

    setRequestHandler(async () => ({ status: 200, json: { translations: [{ text: 123 }] } }));
    await expect(
      serviceTransport("deepl", defaultProfile("deepl"), "KEY")(req, new AbortController().signal),
    ).rejects.toThrow(/翻译服务/);

    expect(() =>
      resolveApiKey("deepseek", { ...defaultProfile("deepseek"), secretId: "missing" }, { getSecret: () => null }, true),
    ).toThrow(/AI引擎配置/);

    setRequestHandler(async () => ({ status: 200, json: { code: 200, data: "本地译文" } }));
    const resX = (await serviceTransport("deeplx", defaultProfile("deeplx"), "TOKEN")(
      { messages: [{ role: "user", content: JSON.stringify([{ id: "0", text: "First" }]) }] },
      new AbortController().signal,
    )) as { choices: Array<{ message: { content: string } }> };
    expect(JSON.parse(resX.choices[0].message.content)).toEqual({ "0": "本地译文" });

    setRequestHandler(async () => ({ status: 200, json: { code: 500, data: "" } }));
    await expect(
      serviceTransport("deeplx", defaultProfile("deeplx"), "TOKEN")(
        { messages: [{ role: "user", content: JSON.stringify([{ id: "0", text: "First" }]) }] },
        new AbortController().signal,
      ),
    ).rejects.toThrow(/DeepLX/);

    // DeepLX 并发池验证：8 条词条峰值并发 > 1 且 <= DEEPLX_CONCURRENCY
    let dxInFlight = 0;
    let dxPeak = 0;
    setRequestHandler(async (opts) => {
      dxInFlight++;
      dxPeak = Math.max(dxPeak, dxInFlight);
      await new Promise((r) => setTimeout(r, 10));
      dxInFlight--;
      const body = JSON.parse((opts as { body: string }).body) as { text: string };
      return { status: 200, json: { code: 200, data: "译-" + body.text } };
    });
    const batchItems = Array.from({ length: 8 }, (_, i) => ({ id: String(i), text: `Item ${i}` }));
    const dxBatchRes = (await serviceTransport("deeplx", defaultProfile("deeplx"), "TOKEN")(
      { messages: [{ role: "user", content: JSON.stringify(batchItems) }] },
      new AbortController().signal,
    )) as { choices: Array<{ message: { content: string } }> };
    const dxParsed = JSON.parse(dxBatchRes.choices[0].message.content) as Record<string, string>;
    expect(dxPeak).toBeGreaterThan(1);
    expect(dxPeak).toBeLessThanOrEqual(DEEPLX_CONCURRENCY);
    expect(dxParsed["0"]).toBe("译-Item 0");
    expect(dxParsed["7"]).toBe("译-Item 7");

    // DeepLX 并发池遇到错误立即中止同批在飞请求与待处理队列；外部取消返回 AbortError
    const seenDxTexts: string[] = [];
    const slowTimers: ReturnType<typeof setTimeout>[] = [];
    setRequestHandler(
      (opts) =>
        new Promise((resolve) => {
          const body = JSON.parse((opts as { body: string }).body) as { text: string };
          seenDxTexts.push(body.text);
          if (body.text === "Boom") {
            setTimeout(() => resolve({ status: 200, json: { code: 500, data: "" } }), 5);
            return;
          }
          slowTimers.push(setTimeout(() => resolve({ status: 200, json: { code: 200, data: body.text } }), 500));
        }),
    );
    const startFail = Date.now();
    await expect(
      serviceTransport("deeplx", defaultProfile("deeplx"), "TOKEN")(
        {
          messages: [
            {
              role: "user",
              content: JSON.stringify([
                { id: "0", text: "Slow 1" },
                { id: "1", text: "Boom" },
                { id: "2", text: "Slow 2" },
                { id: "3", text: "Slow 3" },
                { id: "4", text: "Never 4" },
                { id: "5", text: "Never 5" },
              ]),
            },
          ],
        },
        new AbortController().signal,
      ),
    ).rejects.toThrow(/DeepLX/);
    const elapsedFail = Date.now() - startFail;
    slowTimers.forEach((t) => clearTimeout(t));
    expect(elapsedFail).toBeLessThan(200);
    expect(seenDxTexts).not.toContain("Never 4");
    expect(seenDxTexts).not.toContain("Never 5");

    const extAbort = new AbortController();
    extAbort.abort();
    await expect(
      serviceTransport("deeplx", defaultProfile("deeplx"), "TOKEN")(
        { messages: [{ role: "user", content: JSON.stringify([{ id: "0", text: "First" }]) }] },
        extAbort.signal,
      ),
    ).rejects.toThrow(/取消|Abort/i);
  });

  test("AI 模型列表去重排序；跨主机复用密钥被拦截；多服务商档案隔离且无明文密钥", async () => {
    setRequestHandler(async () => ({
      status: 200,
      json: { data: [{ id: "model-b" }, { id: "model-a" }, { id: "model-b" }, { id: "" }] },
    }));
    const models = await listServiceModels("openrouter", defaultProfile("openrouter"), "KEY", new AbortController().signal);
    expect(models).toEqual(["model-a", "model-b"]);

    // Legacy custom profile migration
    const migrated = parseData({
      schemaVersion: 2,
      entries: { a: { alias: "旧名称", description: "旧说明" } },
      settings: {
        provider: "custom",
        endpoint: "https://custom.example/v1/chat/completions",
        model: "old-model",
        secretId: "old-key",
        plan: "free",
      },
    });
    expect(migrated.settings.provider).toBe("custom");
    expect(migrated.profiles.custom?.secretId).toBe("old-key");
    expect(migrated.entries.a.alias).toBe("旧名称");

    // assertOriginKeySafe pure checks
    const prev = checkedSettings({
      provider: "custom",
      endpoint: "https://first.example/v1",
      model: "m",
      secretId: "key-one",
    });
    expect(() =>
      assertOriginKeySafe(
        prev,
        checkedSettings({ provider: "custom", endpoint: "https://second.example/v1", model: "m", secretId: "key-one" }),
      ),
    ).toThrow(/域名已变更/);
    expect(() =>
      assertOriginKeySafe(
        prev,
        checkedSettings({ provider: "custom", endpoint: "https://first.example/v2", model: "m", secretId: "key-one" }),
      ),
    ).not.toThrow();
    expect(() =>
      assertOriginKeySafe(
        prev,
        checkedSettings({ provider: "custom", endpoint: "https://second.example/v1", model: "m", secretId: "key-two" }),
      ),
    ).not.toThrow();

    // saveServiceProfile enforces origin protection and profile isolation
    const { plugin, secrets } = createTestHost();
    secrets.set("deepseek-secret", "qa-first-key");
    secrets.set("qwen-secret", "qa-second-key");
    secrets.set("custom-secret", "qa-origin-key");

    await plugin.saveServiceProfile("deepseek", {
      provider: "deepseek",
      endpoint: PROVIDERS[0].endpoint,
      model: "deepseek-flash",
      secretId: "deepseek-secret",
      plan: "free",
    });
    await plugin.saveServiceProfile("qwen", {
      provider: "qwen",
      endpoint: PROVIDERS[1].endpoint,
      model: "qwen-plus",
      secretId: "qwen-secret",
      plan: "free",
    });
    expect(plugin.data.profiles.deepseek?.secretId).toBe("deepseek-secret");
    expect(plugin.data.settings.secretId).toBe("qwen-secret");
    expect(JSON.stringify(plugin.data)).not.toContain("qa-first-key");
    expect(JSON.stringify(plugin.data)).not.toContain("qa-second-key");

    await plugin.saveServiceProfile("custom", {
      provider: "custom",
      endpoint: "https://first.example/v1",
      model: "m",
      secretId: "custom-secret",
      plan: "free",
    });
    await expect(
      plugin.saveServiceProfile("custom", {
        provider: "custom",
        endpoint: "https://second.example/v1",
        model: "m",
        secretId: "custom-secret",
        plan: "free",
      }),
    ).rejects.toThrow(/域名已变更/);
    expect(plugin.data.settings.endpoint.startsWith("https://first.example")).toBe(true);
  });
});
