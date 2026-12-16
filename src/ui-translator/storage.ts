import { Platform, type DataAdapter } from "obsidian";
import { sha256Hex } from "./hash";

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

export function legacyDesktopDirectory(vaultIdentity: string, base?: string): string | undefined {
  if (!Platform.isDesktopApp && !base) return undefined;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Node path/os used only on desktop.
    const paths = require("node:path") as typeof import("node:path");
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Node path/os used only on desktop.
    const os = require("node:os") as typeof import("node:os");
    const config = base ?? (process.env.APPDATA || paths.join(os.homedir(), ".config"));
    return paths.join(config, "ObsidianBilingualAssistant", sha256Hex(vaultIdentity).slice(0, 20));
  } catch {
    return undefined;
  }
}

/** Read-only check for existing desktop dictionary from chinese-ui-translator / bilingual-assistant. */
export async function readLegacyDesktopTranslations(vaultIdentity: string, base?: string): Promise<string | undefined> {
  const dir = legacyDesktopDirectory(vaultIdentity, base);
  if (!dir) return undefined;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Desktop read-only migration helper.
    const fs = require("node:fs/promises") as typeof import("node:fs/promises");
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Desktop read-only migration helper.
    const paths = require("node:path") as typeof import("node:path");
    return await fs.readFile(paths.join(dir, "translations.json"), "utf8");
  } catch {
    return undefined;
  }
}
