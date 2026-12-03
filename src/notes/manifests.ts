import type { App } from "obsidian";
import { record, type InstalledManifestInfo } from "../shared/types";

export async function readManifest(app: App, path: string): Promise<InstalledManifestInfo | null> {
  let m: unknown;
  try {
    m = JSON.parse(await app.vault.adapter.read(path));
  } catch {
    return null;
  }
  if (!record(m) || typeof m.id !== "string" || typeof m.name !== "string" || !/^[a-zA-Z0-9_-]+$/.test(m.id)) {
    return null;
  }
  return {
    id: m.id,
    name: m.name.slice(0, 160),
    description: String(m.description || "").slice(0, 3000),
    version: String(m.version || "").slice(0, 80),
    path,
  };
}

export async function installedManifests(app: App): Promise<InstalledManifestInfo[]> {
  const adapter = app.vault.adapter;
  const directory = `${app.vault.configDir}/plugins`;
  if (!(await adapter.exists(directory))) return [];
  const { folders } = await adapter.list(directory);
  const found = new Map<string, InstalledManifestInfo>();
  for (const folder of folders) {
    const path = `${folder}/manifest.json`;
    if (!(await adapter.exists(path))) continue;
    const m = await readManifest(app, path);
    if (m) {
      try {
        const statOf = async (target: string) => {
          try {
            return (await adapter.stat(target)) || null;
          } catch {
            return null;
          }
        };
        const [dirStat, manifestStat, mainStat] = await Promise.all([
          statOf(folder),
          statOf(`${folder}/manifest.json`),
          statOf(`${folder}/main.js`),
        ]);
        const ok = dirStat?.type === "folder";
        m.ctime = ok && Number.isFinite(dirStat.ctime) && dirStat.ctime > 0 ? dirStat.ctime : null;
        const fileTimes = [manifestStat?.mtime, mainStat?.mtime].filter(
          (time): time is number => Number.isFinite(time) && (time ?? 0) > 0,
        );
        const dirTime = ok && Number.isFinite(dirStat.mtime) && dirStat.mtime > 0 ? dirStat.mtime : 0;
        m.mtime = fileTimes.length ? Math.max(...fileTimes) : dirTime || null;
      } catch {
        m.ctime = null;
        m.mtime = null;
      }
      found.set(m.id, m);
    }
  }
  return [...found.values()];
}
