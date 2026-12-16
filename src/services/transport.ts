import type { SecretStorage } from "obsidian";
import {
  abortError,
  isRecord,
  requestWithAbort,
  safeReadJson,
  type TranslationEngineConfig,
  type TranslationTransport,
} from "../shared";

export const DEEPLX_CONCURRENCY = 4;
import { SERVICES, type ServiceId, type ServiceProfile } from "./registry";
import { checkedSettings, resolveApiKey, serviceError, serviceUrl, validateProfile } from "./validation";

async function jsonRequest(
  url: string,
  headers: Record<string, string>,
  body: object | undefined,
  signal: AbortSignal,
): Promise<unknown> {
  const result = await requestWithAbort(
    {
      url,
      method: body ? "POST" : "GET",
      headers,
      contentType: "application/json",
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
    {
      timeoutMs: 30000,
      signal,
    },
  );
  const parsed = safeReadJson(result);
  if (result.status >= 400) {
    throw serviceError(result.status, parsed.ok ? parsed.value : null);
  }
  if (!parsed.ok) {
    throw new Error("服务返回的内容不是 JSON");
  }
  return parsed.value;
}

const bearer = (apiKey: string): Record<string, string> => (apiKey ? { Authorization: `Bearer ${apiKey}` } : {});

async function translateMachineItems(
  id: "deepl" | "deeplx",
  url: string,
  apiKey: string,
  items: Array<{ id: string; text: string }>,
  signal: AbortSignal,
  langs: { deeplSource?: string; deeplTarget: string; deeplxSource: string; deeplxTarget: string } = {
    deeplSource: "EN",
    deeplTarget: "ZH-HANS",
    deeplxSource: "EN",
    deeplxTarget: "ZH",
  },
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  if (id === "deepl") {
    const payload: Record<string, unknown> = {
      text: items.map((i) => i.text),
      target_lang: langs.deeplTarget,
    };
    if (langs.deeplSource) payload.source_lang = langs.deeplSource;
    const response = await jsonRequest(
      url,
      { Authorization: `DeepL-Auth-Key ${apiKey}` },
      payload,
      signal,
    );
    if (!isRecord(response) || !Array.isArray(response.translations) || response.translations.length !== items.length) {
      throw new Error("翻译服务返回的词条数量不匹配");
    }
    const translations: unknown[] = response.translations;
    items.forEach((item, i) => {
      const translation = translations[i];
      if (!isRecord(translation) || typeof translation.text !== "string") {
        throw new Error("翻译服务返回的译文格式无效");
      }
      result[item.id] = translation.text;
    });
  } else {
    if (!items.length) return result;
    if (signal.aborted) throw abortError();
    const innerAbort = new AbortController();
    const onAbort = () => innerAbort.abort();
    signal.addEventListener("abort", onAbort, { once: true });
    let nextIndex = 0;
    let firstError: unknown;
    let hasError = false;
    const worker = async () => {
      while (!hasError && !innerAbort.signal.aborted) {
        const index = nextIndex++;
        if (index >= items.length) return;
        const item = items[index];
        try {
          const response = await jsonRequest(
            url,
            bearer(apiKey),
            { text: item.text, source_lang: langs.deeplxSource, target_lang: langs.deeplxTarget },
            innerAbort.signal,
          );
          if (!isRecord(response) || response.code !== 200 || typeof response.data !== "string") {
            throw new Error("DeepLX 未返回有效译文");
          }
          result[item.id] = response.data;
        } catch (error) {
          if (!hasError) {
            hasError = true;
            firstError = error;
            innerAbort.abort();
          }
          return;
        }
      }
    };
    try {
      const workerCount = Math.min(DEEPLX_CONCURRENCY, items.length);
      await Promise.all(Array.from({ length: workerCount }, () => worker()));
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
    if (signal.aborted) throw abortError();
    if (hasError) throw firstError;
  }
  return result;
}

export function serviceTransport(id: ServiceId, profile: ServiceProfile, apiKey: string): TranslationTransport {
  const snapshot = { ...profile };
  return async (body, signal) => {
    const url = validateProfile(id, snapshot, apiKey);
    if (SERVICES[id].kind === "ai") return jsonRequest(url, bearer(apiKey), body, signal);
    const request = body as { messages: { role: string; content: string }[] };
    const items = JSON.parse(request.messages.find((m) => m.role === "user")!.content) as { id: string; text: string }[];
    const result = await translateMachineItems(id as "deepl" | "deeplx", url, apiKey, items, signal);
    return { choices: [{ message: { content: JSON.stringify(result) } }] };
  };
}

export async function testMachineServiceConnection(
  id: "deepl" | "deeplx",
  profile: ServiceProfile,
  apiKey: string,
  signal: AbortSignal,
): Promise<string> {
  const url = validateProfile(id, profile, apiKey);
  const result = await translateMachineItems(
    id,
    url,
    apiKey,
    [{ id: "0", text: "The connection works." }],
    signal,
  );
  const text = result["0"]?.trim();
  if (!text) throw new Error("翻译服务未返回有效译文");
  return text;
}

export async function listServiceModels(
  id: ServiceId,
  profile: ServiceProfile,
  apiKey: string,
  signal: AbortSignal,
): Promise<string[]> {
  if (SERVICES[id].kind !== "ai") return [];
  const url = validateProfile(id, profile, apiKey, true);
  const response = await jsonRequest(url, bearer(apiKey), undefined, signal);
  if (!isRecord(response) || !Array.isArray(response.data)) {
    throw new Error("服务未返回模型列表，可手动填写模型名称");
  }
  const models: unknown[] = response.data;
  return [...new Set(models.flatMap((m) => (isRecord(m) && typeof m.id === "string" && m.id.trim() ? [m.id] : [])))].sort();
}

export async function fetchServiceModels(
  id: ServiceId,
  profile: ServiceProfile,
  secretStorage?: Pick<SecretStorage, "getSecret">,
): Promise<string[]> {
  const checked = checkedSettings({ ...profile, provider: id });
  const apiKey = resolveApiKey(id, checked, secretStorage, false);
  const controller = new AbortController();
  return await listServiceModels(id, checked, apiKey, controller.signal);
}

export function engineConfig(id: ServiceId, profile: ServiceProfile, apiKey: string): TranslationEngineConfig {
  return {
    endpoint: serviceUrl(id, profile),
    apiKey,
    model: SERVICES[id].kind === "ai" ? profile.model : id,
    language: "简体中文",
    online: true,
    glossary: {},
  };
}
