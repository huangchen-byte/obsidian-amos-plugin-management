import { aquariumData, type AquariumConfig } from "../aquarium";
import { fingertipData, type FingertipConfig } from "../fingertip";
import { managementData } from "../management";
import { validText } from "../notes";
import { DEFAULT_SETTINGS, PROVIDERS, checkedSettings, type ServiceId, type ServiceProfile } from "../services";
import {
  createNullRecord,
  isRecord,
  type CacheEntry,
  type ManagementConfig,
  type NoteEntry,
  type WindowConfig,
} from "../shared";
import { windowData } from "../window-chrome";

export interface PluginData {
  schemaVersion: number;
  entries: Record<string, NoteEntry>;
  cache: Record<string, CacheEntry>;
  settings: ServiceProfile;
  profiles: Partial<Record<ServiceId, ServiceProfile>>;
  connection: { signature: string; checkedAt: number } | null;
  usage: { date: string; chars: number };
  management: ManagementConfig;
  window: WindowConfig;
  uiEnabled: boolean;
  uiTranslations?: Record<string, unknown>;
  fingertip: FingertipConfig;
  aquarium: AquariumConfig;
}

export function parseData(raw: unknown): PluginData {
  const entries = createNullRecord<NoteEntry>();
  const empty: PluginData = {
    schemaVersion: 2,
    entries,
    cache: createNullRecord<CacheEntry>(),
    settings: { ...DEFAULT_SETTINGS, provider: "deepseek" },
    profiles: createNullRecord<ServiceProfile>(),
    connection: null,
    usage: { date: "", chars: 0 },
    management: managementData(null),
    window: windowData(null),
    uiEnabled: true,
    fingertip: fingertipData(null),
    aquarium: aquariumData(null),
  };
  if (raw === null || raw === undefined) return empty;
  if (!isRecord(raw) || ![1, 2].includes(raw.schemaVersion as number) || !isRecord(raw.entries)) {
    throw new Error("备注文件格式不兼容；已停止加载，避免覆盖原数据");
  }
  for (const [id, entry] of Object.entries(raw.entries)) {
    if (!isRecord(entry)) throw new Error("备注条目格式错误");
    entries[id] = {
      alias: validText(entry.alias, "alias"),
      description: validText(entry.description, "description"),
    };
  }
  empty.management = managementData(raw.management);
  empty.window = windowData(raw.window);
  empty.uiEnabled = raw.uiEnabled !== false;
  empty.fingertip = fingertipData(raw.fingertip);
  empty.aquarium = aquariumData(raw.aquarium);
  if (isRecord(raw.uiTranslations)) empty.uiTranslations = raw.uiTranslations;
  if (raw.schemaVersion === 1) return empty;
  empty.settings = checkedSettings(raw.settings);
  if (isRecord(raw.profiles)) {
    for (const [id, profile] of Object.entries(raw.profiles)) {
      if (!PROVIDERS.some((p) => p.id === id) || !isRecord(profile)) continue;
      empty.profiles[id as ServiceId] = checkedSettings({ ...profile, provider: id });
    }
  }
  if (empty.settings.endpoint) empty.profiles[empty.settings.provider] = { ...empty.settings };
  if (
    isRecord(raw.connection) &&
    typeof raw.connection.signature === "string" &&
    typeof raw.connection.checkedAt === "number" &&
    Number.isFinite(raw.connection.checkedAt)
  ) {
    empty.connection = { signature: raw.connection.signature.slice(0, 5000), checkedAt: raw.connection.checkedAt };
  }
  if (
    isRecord(raw.usage) &&
    typeof raw.usage.date === "string" &&
    typeof raw.usage.chars === "number" &&
    Number.isFinite(raw.usage.chars) &&
    raw.usage.chars >= 0
  ) {
    empty.usage = { date: raw.usage.date, chars: raw.usage.chars };
  }
  if (isRecord(raw.cache)) {
    for (const [id, cached] of Object.entries(raw.cache)) {
      try {
        if (
          !isRecord(cached) ||
          !["translation", "ai"].includes(cached.kind as string) ||
          typeof cached.fingerprint !== "string" ||
          typeof cached.source !== "string" ||
          !Number.isFinite(cached.createdAt)
        ) {
          continue;
        }
        empty.cache[id] = {
          alias: validText(cached.alias, "alias"),
          description: validText(cached.description, "description"),
          kind: cached.kind as "translation" | "ai",
          fingerprint: cached.fingerprint,
          source: cached.source.slice(0, 400),
          createdAt: cached.createdAt as number,
          model: typeof cached.model === "string" ? cached.model.slice(0, 160) : "",
          warning: typeof cached.warning === "string" ? cached.warning.slice(0, 300) : "",
        };
      } catch {
        // Generated cache is rebuildable; personal notes are not discarded.
      }
    }
  }
  return empty;
}

export interface DataStoreHost {
  isStopped(): boolean;
  saveData(data: PluginData): Promise<void>;
  onCommitted?(): void;
}

/**
 * Serializes PluginData mutations so concurrent writes never clobber one another
 * and disk write failures leave in-memory state untouched.
 */
export class DataStore {
  data: PluginData;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(
    private host: DataStoreHost,
    initialData?: PluginData,
  ) {
    this.data = initialData ?? parseData(null);
  }

  resetQueue(): void {
    this.writeQueue = Promise.resolve();
  }

  commit(change: (data: PluginData) => PluginData): Promise<void> {
    const task = this.writeQueue.then(async () => {
      if (this.host.isStopped()) throw new Error("插件已停用，请重新启用后再保存");
      const next = change(this.data);
      await this.host.saveData(next);
      this.data = next;
      if (!this.host.isStopped()) this.host.onCommitted?.();
    });
    this.writeQueue = task.catch(() => {});
    return task;
  }
}
