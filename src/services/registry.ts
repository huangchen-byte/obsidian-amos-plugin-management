export type ServiceId =
  | "deepseek"
  | "qwen"
  | "glm"
  | "siliconflow"
  | "kimi"
  | "openai"
  | "openrouter"
  | "ollama"
  | "custom"
  | "deepl"
  | "deeplx";

export interface ServiceDefinition {
  id: ServiceId;
  name: string;
  kind: "ai" | "machine";
  endpoint: string;
  baseUrl: string;
  models: string[];
  keyUrl?: string;
  help: string;
}

export interface ServiceProfile {
  provider: ServiceId;
  endpoint: string;
  model: string;
  secretId: string;
  plan: "free" | "pro";
}

export const PROVIDERS: ServiceDefinition[] = [
  {
    id: "deepseek",
    name: "DeepSeek",
    kind: "ai",
    endpoint: "https://api.deepseek.com/chat/completions",
    baseUrl: "https://api.deepseek.com",
    models: ["deepseek-flash", "deepseek-v4-pro"],
    keyUrl: "https://platform.deepseek.com",
    help: "使用 DeepSeek 开放平台的 API Key。",
  },
  {
    id: "qwen",
    name: "通义千问 · 北京",
    kind: "ai",
    endpoint: "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    models: ["qwen-plus", "qwen-max"],
    keyUrl: "https://bailian.console.aliyun.com",
    help: "使用北京地域的百炼标准 API Key。其他地域可在高级选项修改地址。",
  },
  {
    id: "glm",
    name: "智谱 GLM",
    kind: "ai",
    endpoint: "https://open.bigmodel.cn/api/paas/v4/chat/completions",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    models: ["glm-4.7-flash", "glm-5.3"],
    keyUrl: "https://bigmodel.cn",
    help: "使用标准模型 API 的密钥，编程套餐密钥与地址可能不同。",
  },
  {
    id: "siliconflow",
    name: "硅基流动",
    kind: "ai",
    endpoint: "https://api.siliconflow.cn/v1/chat/completions",
    baseUrl: "https://api.siliconflow.cn/v1",
    models: ["deepseek-ai/DeepSeek-V4-Flash", "Pro/deepseek-ai/DeepSeek-V4"],
    keyUrl: "https://cloud.siliconflow.cn",
    help: "使用硅基流动账户的 API Key；可填写账户实际可用的其他模型。",
  },
  {
    id: "kimi",
    name: "Kimi · 中国",
    kind: "ai",
    endpoint: "https://api.moonshot.cn/v1/chat/completions",
    baseUrl: "https://api.moonshot.cn/v1",
    models: ["kimi-k3.1-pro", "kimi-k3.1-pro-highspeed"],
    keyUrl: "https://platform.moonshot.cn",
    help: "使用 Kimi 开放平台的 API Key；国际账户请在高级选项修改地址。",
  },
  {
    id: "openai",
    name: "OpenAI",
    kind: "ai",
    endpoint: "https://api.openai.com/v1/chat/completions",
    baseUrl: "https://api.openai.com/v1",
    models: ["gpt-4.1-mini"],
    keyUrl: "https://platform.openai.com/api-keys",
    help: "使用 API 平台的密钥；ChatGPT 网页版订阅不等于 API 额度。",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    kind: "ai",
    endpoint: "https://openrouter.ai/api/v1/chat/completions",
    baseUrl: "https://openrouter.ai/api/v1",
    models: [],
    keyUrl: "https://openrouter.ai/keys",
    help: "使用 OpenRouter 的 API Key，支持获取模型列表或手填模型名称。",
  },
  {
    id: "ollama",
    name: "本地模型 · Ollama",
    kind: "ai",
    endpoint: "http://localhost:11434/v1/chat/completions",
    baseUrl: "http://localhost:11434/v1",
    models: [],
    help: "先启动本机 Ollama，再填写已安装的模型名称；通常无需密钥。",
  },
  {
    id: "custom",
    name: "自定义兼容接口",
    kind: "ai",
    endpoint: "",
    baseUrl: "",
    models: [],
    help: "填写兼容 Chat Completions 的服务地址和模型名称。",
  },
  {
    id: "deepl",
    name: "DeepL（界面汉化 / 划词整句）",
    kind: "machine",
    endpoint: "https://api-free.deepl.com/v2/translate",
    baseUrl: "https://api-free.deepl.com",
    models: [],
    help: "用于插件界面汉化与划词整句翻译；不支持生成插件译注。",
  },
  {
    id: "deeplx",
    name: "DeepLX（界面汉化 / 划词整句）",
    kind: "machine",
    endpoint: "http://localhost:1188/translate",
    baseUrl: "http://localhost:1188",
    models: [],
    help: "用于插件界面汉化与划词整句翻译，填写你的 DeepLX 实例地址；不支持生成插件译注。",
  },
];

export const SERVICES: Record<ServiceId, ServiceDefinition> = Object.fromEntries(
  PROVIDERS.map((item) => [item.id, item]),
) as Record<ServiceId, ServiceDefinition>;

export const DEFAULT_SETTINGS: ServiceProfile = {
  provider: "deepseek",
  endpoint: "",
  model: "",
  secretId: "",
  plan: "free",
};

export function providerFor(id: string): ServiceDefinition {
  return PROVIDERS.find((item) => item.id === id) || PROVIDERS.find((item) => item.id === "custom")!;
}

export function defaultProfile(id: ServiceId): ServiceProfile {
  const def = providerFor(id);
  return {
    provider: def.id,
    endpoint: def.endpoint,
    model: def.models[0] || "",
    secretId: "",
    plan: "free",
  };
}

export function inferProvider(endpoint: string): ServiceId {
  if (!endpoint) return "deepseek";
  const matched = PROVIDERS.find(
    (p) =>
      (p.endpoint && p.endpoint === endpoint) ||
      (p.baseUrl && endpoint.replace(/\/(chat\/completions|models|translate|v2\/translate)\/?$/, "") === p.baseUrl),
  );
  return matched ? matched.id : "custom";
}

export function settingsSignature(
  settings: Pick<ServiceProfile, "endpoint" | "model" | "secretId"> & { provider?: string; plan?: string },
): string {
  return JSON.stringify([settings.endpoint, settings.model, settings.secretId, settings.provider || "", settings.plan || "free"]);
}

export function legacySettingsSignature(settings: Pick<ServiceProfile, "endpoint" | "model" | "secretId">): string {
  return JSON.stringify([settings.endpoint, settings.model, settings.secretId]);
}
