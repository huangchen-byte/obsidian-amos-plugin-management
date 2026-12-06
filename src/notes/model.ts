import { BUILTINS } from "../builtins";
import { record, type InstalledManifestInfo, type NoteEntry, type PluginData } from "../shared/types";

export const LIMITS = { alias: 80, description: 800 } as const;
export const CATALOG_URL = "https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/community-plugins.json";
export const DAILY_BUDGET = 4500;
export const HAN = /[\u3400-\u9fff]/;

export function isChineseDescription(text: string): boolean {
  const han = (text.match(/[\u3400-\u9fff]/g) || []).length;
  const latin = (text.match(/[a-zA-Z]/g) || []).length;
  const latinWords = (text.match(/[a-zA-Z]+/g) || []).length;
  return han > 0 && (han >= latin || (han >= 4 && han > latinWords && han * 5 >= latin));
}

export function validText(value: unknown, field: "alias" | "description"): string {
  if (typeof value !== "string" || value.length > LIMITS[field]) {
    throw new Error(`${field === "alias" ? "中文别名" : "用途说明"}格式错误或超出长度限制`);
  }
  return value.trim();
}

export function fingerprint(manifest: Pick<InstalledManifestInfo, "id" | "name" | "description" | "version">): string {
  return JSON.stringify([manifest.id, manifest.name, manifest.description, manifest.version]);
}

export function chunks(text: string, maxBytes = 450): string[] {
  const result: string[] = [];
  let part = "";
  let size = 0;
  for (const char of text) {
    const length = new TextEncoder().encode(char).length;
    if (size + length > maxBytes) {
      result.push(part);
      part = "";
      size = 0;
    }
    part += char;
    size += length;
  }
  if (part) result.push(part);
  return result;
}

export function translatedText(value: unknown): string {
  if (typeof value !== "string") throw new Error("翻译服务未返回有效文字");
  const entities: Record<string, string> = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    "#39": "'",
  };
  return value
    .replace(/&(amp|lt|gt|quot|apos|#39);/g, (_match, key: string) => entities[key] ?? _match)
    .replace(/保管库|保险库|金库/g, "笔记库")
    .trim();
}

export function aiNote(content: unknown): NoteEntry {
  if (typeof content !== "string" || content.length > 20000) throw new Error("AI 未返回有效长度的文字内容");
  const plain = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(plain);
  } catch {
    throw new Error("AI 返回格式不正确，请重试或更换模型");
  }
  if (!record(parsed)) throw new Error("AI 返回格式不正确");
  const note = { alias: validText(parsed.alias, "alias"), description: validText(parsed.description, "description") };
  if (!HAN.test(note.description) || !note.description) throw new Error("AI 未提供有效中文说明");
  return note;
}

export function getNote(data: Pick<PluginData, "entries" | "cache">, id: string): NoteEntry {
  if (Object.hasOwn(data.entries, id)) return data.entries[id];
  if (data.cache?.[id]) return data.cache[id];
  const preset = BUILTINS.get(id);
  return { alias: preset?.[0] ?? "", description: preset?.[1] ?? "" };
}

export function displayAlias(alias: string, originalName: string): string {
  let text = String(alias || "").trim();
  const original = String(originalName || "").trim();
  if (original && text.toLowerCase().startsWith(original.toLowerCase())) {
    const rest = text.slice(original.length);
    if (!rest || /^[\s:：·—–\-（(]/u.test(rest)) {
      text = rest.replace(/^[\s:：·—–\-]+/u, "");
    }
  }
  return HAN.test(text) ? text : "";
}

export function displayDescription(description: string): string {
  return String(description || "")
    .replace(
      /(?:除此之外|除插件简介外|除插件自述外)[，,]\s*(?:资料未提供更多细节|没有更多功能细节可供说明|没有更多功能细节|未提供更多细节)[。.!！]?(?=\s*$)/u,
      "",
    )
    .replace(
      /(?:该插件尚未经 Obsidian 团队人工审核|以上依据插件简介，README 摘要为空，具体用法与范围未在资料中说明|资料中没有更详细的说明，具体用法尚不明确|由于缺少 README 说明，更详细的功能与兼容性信息无法确认|该插件说明只提到同步用途，未提供更多功能细节或版本兼容性信息)[。.!！]?(?=\s*$)/u,
      "",
    )
    .trim();
}

export type NoteStatusKind = "custom" | "ai" | "translation" | "builtin" | "native" | "missing";

export interface PluginNoteAnalysis {
  status: NoteStatusKind;
  needsNote: boolean;
  missingAlias: boolean;
  missingDescription: boolean;
  alias: string;
  description: string;
  sourceLabel: string;
  staleCache: boolean;
}

/**
 * Classifies a plugin's Chinese note coverage using the same fallback precedence as card-view.
 */
export function analyzePluginNote(
  data: Pick<PluginData, "entries" | "cache">,
  manifest: Pick<InstalledManifestInfo, "id" | "name" | "description"> & { version?: string },
): PluginNoteAnalysis {
  const note = getNote(data, manifest.id);
  const alias = displayAlias(note.alias, manifest.name);
  const noteDesc = displayDescription(note.description);
  const nativeDesc = isChineseDescription(manifest.description) ? manifest.description.trim() : "";

  if (Object.hasOwn(data.entries, manifest.id)) {
    return {
      status: "custom",
      needsNote: false,
      missingAlias: false,
      missingDescription: false,
      alias,
      description: noteDesc,
      sourceLabel: "个人备注",
      staleCache: false,
    };
  }

  const effectiveDesc = noteDesc || nativeDesc;
  const missingAlias = Boolean(manifest.name && !alias && !HAN.test(manifest.name));

  if (!effectiveDesc) {
    return {
      status: "missing",
      needsNote: true,
      missingAlias,
      missingDescription: true,
      alias,
      description: "",
      sourceLabel: "缺少译注",
      staleCache: false,
    };
  }

  const cached = data.cache?.[manifest.id];
  const cachedDesc = cached ? displayDescription(cached.description) : "";
  const builtin = BUILTINS.get(manifest.id);
  const builtinDesc = builtin ? displayDescription(builtin[1]) : "";

  let status: NoteStatusKind;
  let sourceLabel: string;
  let staleCache = false;

  if (cached && cachedDesc) {
    status = cached.kind === "ai" ? "ai" : "translation";
    sourceLabel = cached.kind === "ai" ? "AI 生成" : "免费翻译";
    staleCache = Boolean(
      manifest.version &&
        cached.fingerprint &&
        cached.fingerprint !==
          fingerprint({
            id: manifest.id,
            name: manifest.name,
            description: manifest.description,
            version: manifest.version,
          }),
    );
  } else if (builtin && builtinDesc) {
    status = "builtin";
    sourceLabel = "内置资料";
  } else {
    status = "native";
    sourceLabel = "原生中文";
  }

  return {
    status,
    needsNote: false,
    missingAlias,
    missingDescription: false,
    alias,
    description: effectiveDesc,
    sourceLabel,
    staleCache,
  };
}

export function needsTranslation(
  data: Pick<PluginData, "entries" | "cache">,
  manifest: Pick<InstalledManifestInfo, "id" | "name" | "description">,
): boolean {
  return analyzePluginNote(data, manifest).needsNote;
}

export function needsAIAnalysis(
  data: Pick<PluginData, "entries" | "cache">,
  manifest: Pick<InstalledManifestInfo, "id" | "name" | "description" | "version">,
): boolean {
  return analyzePluginNote(data, manifest).needsNote;
}
