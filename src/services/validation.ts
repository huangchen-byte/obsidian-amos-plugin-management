import type { SecretStorage } from "obsidian";
import { isRecord } from "../ui-translator/validation";
import {
  PROVIDERS,
  SERVICES,
  inferProvider,
  type ServiceId,
  type ServiceProfile,
} from "./registry";

export function isLocalEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

export function endpointUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("接口地址格式不正确，请填写完整 URL");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error("接口须使用 HTTPS；本机服务可用 HTTP，地址中不能包含密钥或查询参数");
  }
  url.pathname = url.pathname.replace(/\/$/, "");
  if (!url.pathname.endsWith("/chat/completions")) url.pathname += "/chat/completions";
  return url.toString();
}

export function serviceUrl(id: ServiceId, profile: Pick<ServiceProfile, "endpoint" | "plan">, models = false): string {
  if (id === "deepl") {
    const base = profile.plan === "pro" ? "https://api.deepl.com" : "https://api-free.deepl.com";
    const url = new URL(base);
    url.pathname = "/v2/translate";
    return url.href;
  }
  if (id === "deeplx") {
    let url: URL;
    try {
      url = new URL(profile.endpoint.trim());
    } catch {
      throw new Error("请填写有效的服务地址");
    }
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error("请填写有效的 HTTP(S) 服务地址");
    }
    const cleanPath = url.pathname.replace(/\/$/, "");
    url.pathname = cleanPath.endsWith("/translate") ? cleanPath : cleanPath + "/translate";
    return url.href;
  }
  const chatUrl = endpointUrl(profile.endpoint);
  if (!models) return chatUrl;
  const url = new URL(chatUrl);
  url.pathname = url.pathname.replace(/\/chat\/completions\/?$/, "") + "/models";
  return url.href;
}

export function checkedSettings(raw: unknown): ServiceProfile {
  if (!isRecord(raw)) throw new Error("AI 设置格式错误");
  const provider: ServiceId = PROVIDERS.some((p) => p.id === raw.provider)
    ? (raw.provider as ServiceId)
    : inferProvider(typeof raw.endpoint === "string" ? raw.endpoint : "");
  const plan: "free" | "pro" = raw.plan === "pro" ? "pro" : "free";
  const result: ServiceProfile = {
    provider,
    endpoint: "",
    model: "",
    secretId: "",
    plan,
  };
  for (const key of ["endpoint", "model", "secretId"] as const) {
    const val = raw[key] === undefined ? "" : raw[key];
    if (typeof val !== "string" || val.length > 2048) throw new Error("AI 设置格式错误");
    result[key] = val.trim();
  }
  if (result.endpoint) {
    result.endpoint =
      provider === "deepl" || provider === "deeplx"
        ? serviceUrl(provider, { endpoint: result.endpoint, plan })
        : endpointUrl(result.endpoint);
  } else if (provider === "deepl") {
    result.endpoint = serviceUrl("deepl", { endpoint: "", plan });
  }
  if (result.model.length > 160 || (result.secretId && !/^[a-z0-9-]+$/.test(result.secretId))) {
    throw new Error("模型或密钥名称格式错误");
  }
  return result;
}

/**
 * Prevent silently reusing a saved API key across different endpoint origins
 * for the same provider.
 */
export function assertOriginKeySafe(previous: ServiceProfile | undefined, next: ServiceProfile): void {
  if (!previous?.endpoint || !next.endpoint || !next.secretId) return;
  if (previous.secretId !== next.secretId) return;
  let prevOrigin: string;
  let nextOrigin: string;
  try {
    prevOrigin = new URL(previous.endpoint).origin;
    nextOrigin = new URL(next.endpoint).origin;
  } catch {
    return;
  }
  if (prevOrigin !== nextOrigin) {
    throw new Error("服务地址域名已变更，为防止密钥发送到其他主机，请先解除或重新选择密钥。");
  }
}

export function serviceError(status: number, body: unknown): Error & { userFacing?: boolean; status?: number } {
  const errObj = isRecord(body) && isRecord(body.error) ? body.error : null;
  const detail = `${errObj?.code || ""} ${errObj?.type || ""} ${errObj?.message || ""}`.toLowerCase();
  let message: string;
  if (status === 402 || status === 456 || /insufficient_quota|insufficient_balance|余额不足|欠费|credit balance/.test(detail)) {
    message = "服务账户余额或额度不足，请到服务商控制台检查。";
  } else if (status === 401) {
    message = "API Key 不正确或与所选服务商不匹配，请重新填写。";
  } else if (status === 403) {
    message = "密钥没有调用权限，请确认模型权限、套餐和地域。";
  } else if (status === 404 || /model_not_found|模型不存在|model.*not (found|exist|available)/.test(detail)) {
    message = "这个模型或接口地址不可用，请换一个模型或检查高级选项。";
  } else if (status === 429) {
    message = "服务请求过于频繁或额度已受限，请稍后重试。";
  } else if (status >= 500) {
    message = "服务商暂时不可用，请稍后重试。";
  } else {
    message = `服务不接受当前请求（HTTP ${status}），请检查模型和接口类型。`;
  }
  const error = new Error(message) as Error & { userFacing?: boolean; status?: number };
  error.userFacing = true;
  error.status = status;
  return error;
}

export function resolveApiKey(
  id: ServiceId,
  profile: ServiceProfile,
  secretStorage?: Pick<SecretStorage, "getSecret">,
  requireKey = true,
): string {
  if (profile.secretId) {
    if (!secretStorage) throw new Error("Obsidian 钥匙串不可用，请升级或重启 Obsidian");
    let key: string | null;
    try {
      key = secretStorage.getSecret(profile.secretId);
    } catch {
      throw new Error("无法读取 Obsidian 钥匙串，请检查密钥关联");
    }
    if (!key) throw new Error("关联的密钥不存在或为空，请在「AI引擎配置」中重新选择");
    return key;
  }
  if (requireKey && id !== "custom" && id !== "ollama" && id !== "deeplx") {
    throw new Error("请先选择或添加 API Key");
  }
  return "";
}

export function validateProfile(
  id: ServiceId,
  profile: ServiceProfile,
  apiKey: string,
  models = false,
): string {
  const url = serviceUrl(id, profile, models);
  if (id !== "custom" && id !== "ollama" && id !== "deeplx" && !apiKey.trim()) {
    throw new Error("请先选择或添加 API Key");
  }
  if (SERVICES[id].kind === "ai" && !models && !profile.model.trim()) {
    throw new Error("请选择或填写模型");
  }
  return url;
}
