import type { App, PluginManifest } from "obsidian";
import type { ServiceId } from "../services";
import type { Clock } from "../shared";
import type { Catalog } from "./catalog";
import { Engine, type Config, type Transport } from "./core";
import { sha256Hex } from "./hash";
import { templateSource } from "./numeric-template";
import { extractLabels } from "./scanner";
import type { TranslationFiles } from "./storage";
import { styleSettingsId, themeId, type ThemeSource } from "./theme-settings";
import { confirmLargeTranslation } from "./translation-confirm";
import { ProgressStore, type ProgressItem, type TranslationProgress } from "./translation-progress";
import type { UiEntry } from "./ui-context";

const BATCH_SIZE = 12;

export interface TranslationJobHost {
  app: App;
  files: TranslationFiles;
  catalog: Catalog;
  clock: Clock;
  signal: AbortSignal;
  isStopped(): boolean;
  report(message: string): void;
}

export interface BatchTranslateOptions {
  engine: Engine;
  store: ProgressStore;
  progress: TranslationProgress;
  missing: ProgressItem[];
  signal: AbortSignal;
  checkCancelled: () => void;
  buildContext: (item: ProgressItem) => string;
  onBatchStart?: (doneCount: number, total: number) => void;
  onBatchSaved?: (missing: ProgressItem[]) => void;
  onTranslated: (item: ProgressItem, value: string) => void;
}

/**
 * Shared 12-item parallel translation loop with incremental checkpoint persistence.
 */
export async function runTranslationBatches(opts: BatchTranslateOptions): Promise<void> {
  const { engine, store, progress, missing, signal, checkCancelled, buildContext, onBatchStart, onBatchSaved, onTranslated } = opts;
  for (let i = 0; i < missing.length; i += BATCH_SIZE) {
    checkCancelled();
    const batch = missing.slice(i, i + BATCH_SIZE);
    onBatchStart?.(i, missing.length);
    checkCancelled();
    const values = await Promise.allSettled(
      batch.map((item) =>
        engine.translate(
          {
            scope: "ui",
            text: item.text,
            context: buildContext(item),
          },
          signal,
        ),
      ),
    );
    batch.forEach((item, j) => {
      const result = values[j];
      if (result.status === "fulfilled") {
        item.value = result.value;
        onTranslated(item, result.value);
      }
    });
    await store.save(progress);
    onBatchSaved?.(missing);
    const failure = values.find((result) => result.status === "rejected");
    if (failure?.status === "rejected") throw failure.reason;
  }
}

export interface ThemeTranslationInput {
  host: TranslationJobHost;
  serviceId: ServiceId;
  config: Config;
  transport: Transport;
  themeName: string;
  currentThemeName: () => string;
  readTheme: () => Promise<ThemeSource>;
  hasStyleSettings: boolean;
}

export async function translateThemeJob(input: ThemeTranslationInput): Promise<{
  theme: ThemeSource;
  total: number;
  translated: number;
}> {
  const { host, serviceId, config, transport, themeName, currentThemeName, readTheme, hasStyleSettings } = input;
  if (!hasStyleSettings) {
    throw new Error("请先安装并启用 Style Settings");
  }
  if (!themeName) throw new Error("当前使用默认主题，没有主题配置可汉化");
  const id = themeId(themeName);
  let engine: Engine | undefined;
  try {
    host.report("正在读取当前主题配置…");
    const theme = await readTheme();
    if (!theme.entries.length) throw new Error("当前主题没有可汉化的英文 Style Settings 配置项");
    const previous = host.catalog.get(id, config.language);
    const store = new ProgressStore(host.files, id, config.language);
    const configHash = sha256Hex(
      JSON.stringify([serviceId, config.endpoint, config.model, config.language, config.glossary]),
    );
    const loaded = await store.load();
    const checkpoint = loaded?.configHash === configHash ? loaded : undefined;
    const strings: Record<string, string> = {};
    const items: ProgressItem[] = theme.entries.map((entry) => {
      const saved = previous?.strings[entry.key];
      const resumed = checkpoint?.items.find((item) => item.key === entry.key && item.text === entry.text);
      const value = saved ?? resumed?.value;
      if (value !== undefined) strings[entry.key] = value;
      return { text: entry.text, role: entry.role, key: entry.key, ...(value === undefined ? {} : { value }) };
    });
    const missing = items.filter((item) => item.value === undefined);
    if (!(await confirmLargeTranslation(host.app, missing.length, host.signal))) {
      throw new Error("已取消翻译，已保存进度可在下次继续");
    }
    const check = () => {
      if (host.signal.aborted || host.isStopped()) throw new Error("已取消翻译，已保存进度可在下次继续");
      if (themeName !== currentThemeName()) throw new Error("当前主题已切换，请返回后继续汉化");
    };
    check();
    const progress = { sourceHash: theme.hash, configHash, items };
    if (missing.length) await store.save(progress);
    engine = new Engine(config, transport, host.clock);
    const byKey = new Map(theme.entries.map((entry) => [entry.key, entry]));
    await runTranslationBatches({
      engine,
      store,
      progress,
      missing,
      signal: host.signal,
      checkCancelled: check,
      buildContext: (item) =>
        `Theme Style Settings; UI role: ${item.role}; ${byKey.get(item.key!)!.context}; preserve identifiers and product names`,
      onBatchStart: (done, total) => host.report(`正在汉化主题：已完成 ${done}/${total} 条`),
      onTranslated: (item, value) => {
        strings[item.key!] = value;
      },
    });
    check();
    const current = await readTheme();
    if (current.hash !== theme.hash) throw new Error("主题配置在汉化期间发生变化，请重新汉化");
    check();
    await host.catalog.save({
      pluginId: id,
      version: theme.hash,
      sourceHash: theme.hash,
      language: config.language,
      enabled: true,
      updatedAt: new Date().toISOString(),
      strings,
    });
    host.report(`已保存 ${items.length} 条；新增翻译 ${missing.length} 条`);
    return { theme, total: items.length, translated: missing.length };
  } finally {
    engine?.dispose();
  }
}

export interface PluginTranslationInput {
  host: TranslationJobHost;
  pluginId: string;
  manifest: PluginManifest & { dir?: string };
  names: Set<string>;
  observedLabels: Set<string> | undefined;
  observedContexts: Map<string, UiEntry> | undefined;
  rememberSettings: () => void;
  serviceId: ServiceId;
  config: Config;
  transport: Transport;
}

export async function translatePluginJob(input: PluginTranslationInput): Promise<{ total: number; translated: number }> {
  const {
    host,
    pluginId: id,
    manifest,
    names,
    observedLabels,
    observedContexts,
    rememberSettings,
    serviceId,
    config,
    transport,
  } = input;
  if (!config.endpoint || !config.model) throw new Error("请先保存翻译服务地址和模型");
  const language = config.language;
  let engine: Engine | undefined;
  try {
    host.report("正在扫描插件界面词条…");
    const path = `${manifest.dir || `${host.app.vault.configDir}/plugins/${id}`}/main.js`;
    const source = await host.app.vault.adapter.read(path);
    const hash = sha256Hex(source);
    rememberSettings();
    const extracted = await extractLabels(source, names, host.signal);
    const templates = extracted.filter((text) => text.includes("⟦BA0⟧"));
    const normalize = (text: string) => templateSource(text, templates);
    const labels = [...new Set([...extracted, ...[...(observedLabels || [])].map(normalize)])];
    const previous = host.catalog.get(id, language);
    const progressStore = new ProgressStore(host.files, id, language);
    const configHash = sha256Hex(
      JSON.stringify([serviceId, config.endpoint, config.model, language, config.glossary]),
    );
    const loaded = await progressStore.load();
    const checkpoint = loaded?.configHash === configHash ? loaded : undefined;
    if (checkpoint?.sourceHash === hash) {
      for (const item of checkpoint.items) if (!labels.includes(item.text)) labels.push(item.text);
    }
    const strings = { ...previous?.strings };
    const contexts = Object.fromEntries(
      Object.entries(previous?.contexts || {}).map(([role, entries]) => [role, { ...entries }]),
    );
    const roles = new Map<string, Set<string>>();
    for (const entry of observedContexts?.values() || []) {
      const text = normalize(entry.text);
      const set = roles.get(text) || new Set<string>();
      set.add(entry.role);
      roles.set(text, set);
    }
    const candidates = new Set(labels);
    const resumed = (checkpoint?.items || []).filter((item) => candidates.has(item.text));
    for (const item of resumed) {
      if (item.role) {
        const set = roles.get(item.text) || new Set<string>();
        set.add(item.role);
        roles.set(item.text, set);
      }
      if (item.value === undefined) continue;
      if (item.role) {
        contexts[item.role] ||= {};
        if (!Object.hasOwn(contexts[item.role], item.text)) contexts[item.role][item.text] = item.value;
      }
      if (!Object.hasOwn(strings, item.text)) strings[item.text] = item.value;
    }
    const missing: ProgressItem[] = labels.flatMap((text) => {
      const observed = roles.get(text);
      return observed?.size
        ? [...observed].filter((role) => !Object.hasOwn(contexts[role] || {}, text)).map((role) => ({ text, role }))
        : Object.hasOwn(strings, text)
          ? []
          : [{ text, role: "" }];
    });
    if (!labels.length) throw new Error("没有识别到可翻译的英文词条；请先打开目标插件设置页，再返回补翻");
    if (!(await confirmLargeTranslation(host.app, missing.length, host.signal))) {
      throw new Error("已取消翻译，已保存进度可在下次继续");
    }
    if (host.signal.aborted || host.isStopped()) throw new Error("已取消翻译，已保存进度可在下次继续");
    const progress = {
      sourceHash: hash,
      configHash,
      items: [...resumed.filter((item) => item.value !== undefined), ...missing],
    };
    if (missing.length) await progressStore.save(progress);
    engine = new Engine(config, transport, host.clock);
    host.report(`正在汉化：已完成 0/${missing.length} 条，本次仅处理剩余词条`);
    await runTranslationBatches({
      engine,
      store: progressStore,
      progress,
      missing,
      signal: host.signal,
      checkCancelled: () => {
        if (host.signal.aborted) throw new Error("已取消翻译，已保存进度可在下次继续");
      },
      buildContext: ({ role }) =>
        `Plugin interface: ${id}; UI role: ${role || "unspecified"}; keep product names unchanged; preserve numeric placeholder tokens exactly`,
      onTranslated: ({ text, role }, value) => {
        if (role) {
          contexts[role] ||= {};
          contexts[role][text] = value;
        }
        if (!Object.hasOwn(strings, text)) strings[text] = value;
      },
      onBatchSaved: (items) =>
        host.report(`正在汉化：已完成 ${items.filter((item) => item.value !== undefined).length}/${items.length} 条`),
    });
    if (host.signal.aborted || host.isStopped()) throw new Error("已取消翻译，已保存进度可在下次继续");
    const currentSource = await host.app.vault.adapter.read(path);
    if (sha256Hex(currentSource) !== hash) throw new Error("插件代码在汉化期间发生变化，请重新汉化");
    if (host.signal.aborted || host.isStopped()) throw new Error("已取消翻译，已保存进度可在下次继续");
    await host.catalog.save({
      pluginId: id,
      version: manifest.version,
      sourceHash: hash,
      language,
      enabled: true,
      updatedAt: new Date().toISOString(),
      strings,
      contexts,
    });
    const total = Object.keys(strings).length;
    host.report(`已保存 ${total} 条；新增翻译 ${missing.length} 条`);
    return { total, translated: missing.length };
  } finally {
    engine?.dispose();
  }
}

export { styleSettingsId };
