import {
  isRecord,
  requestWithAbort,
  safeReadJson,
  type TranslationEngineConfig,
  type TranslationTransport,
} from "../shared";
import { SERVICES, type ServiceId, type ServiceProfile } from "./registry";
import { serviceError, serviceUrl, validateProfile } from "./validation";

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

export function serviceTransport(id: ServiceId, profile: ServiceProfile, apiKey: string): TranslationTransport {
  const snapshot = { ...profile };
  return async (body, signal) => {
    const url = validateProfile(id, snapshot, apiKey);
    if (SERVICES[id].kind === "ai") return jsonRequest(url, bearer(apiKey), body, signal);
    const request = body as { messages: { role: string; content: string }[] };
    const items = JSON.parse(request.messages.find((m) => m.role === "user")!.content) as { id: string; text: string }[];
    const result: Record<string, string> = {};
    if (id === "deepl") {
      const response = await jsonRequest(
        url,
        { Authorization: `DeepL-Auth-Key ${apiKey}` },
        { text: items.map((i) => i.text), source_lang: "EN", target_lang: "ZH-HANS" },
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
      for (const item of items) {
        const response = await jsonRequest(
          url,
          bearer(apiKey),
          { text: item.text, source_lang: "EN", target_lang: "ZH" },
          signal,
        );
        if (!isRecord(response) || response.code !== 200 || typeof response.data !== "string") {
          throw new Error("DeepLX 未返回有效译文");
        }
        result[item.id] = response.data;
      }
    }
    return { choices: [{ message: { content: JSON.stringify(result) } }] };
  };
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
