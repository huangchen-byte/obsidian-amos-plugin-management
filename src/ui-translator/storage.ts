import type { DataAdapter } from "obsidian";

export interface TranslationFiles {
  read(name: string): Promise<string | undefined>;
  write(name: string, data: string): Promise<void>;
}

export function vaultTranslationFiles(adapter: DataAdapter, directory: string): TranslationFiles {
  const cleanDir = directory.replace(/\/+$/, "");
  return {
    async read(name) {
      const target = `${cleanDir}/${name}`;
      if (await adapter.exists(target)) return adapter.read(target);
    },
    async write(name, data) {
      const target = `${cleanDir}/${name}`;
      if (!(await adapter.exists(cleanDir))) {
        try {
          await adapter.mkdir(cleanDir);
        } catch {
          // Concurrent creation or existing folder.
        }
      }
      if (await adapter.exists(target)) await adapter.process(target, () => data);
      else await adapter.write(target, data);
    },
  };
}
