import { vi } from "vitest";
import { FileSystemAdapter } from "obsidian";
import PluginChineseNotes from "../src/main";
import { parseData } from "../src/data";

export interface TestHostOptions {
  vaultBasePath?: string;
  manifests?: Record<string, unknown>;
  enabledPlugins?: string[];
  plugins?: Record<string, unknown>;
  updates?: Record<string, unknown>;
  theme?: string;
}

export function createTestHost(options: TestHostOptions = {}) {
  const files = new Map<string, string>();
  const secrets = new Map<string, string>();
  const localStorageMap = new Map<string, unknown>();
  const commands: Array<{ id: string; name: string; callback: () => void }> = [];
  const activeSettingTabCalls: string[] = [];
  const openSpy = vi.fn();
  const workspaceEvents = new Map<string, Array<(...args: unknown[]) => void>>();

  const app = {
    vault: {
      configDir: ".obsidian",
      adapter: Object.assign(
        new (FileSystemAdapter as unknown as { new (p?: string): FileSystemAdapter })(
          options.vaultBasePath ?? "/test-vault",
        ),
        {
          exists: async (p: string) => files.has(p),
          read: async (p: string) => {
            const val = files.get(p);
            if (val === undefined) throw new Error("ENOENT: " + p);
            return val;
          },
          write: async (p: string, d: string) => {
            files.set(p, d);
          },
          process: async (p: string, fn: (d: string) => string) => {
            files.set(p, fn(files.get(p) || ""));
          },
          mkdir: async () => {},
          list: async (dir: string) => {
            const prefix = dir.endsWith("/") ? dir : `${dir}/`;
            const folders = new Set<string>();
            const listedFiles: string[] = [];
            for (const key of files.keys()) {
              if (!key.startsWith(prefix)) continue;
              const rest = key.slice(prefix.length);
              const slash = rest.indexOf("/");
              if (slash >= 0) folders.add(`${prefix}${rest.slice(0, slash)}`);
              else listedFiles.push(key);
            }
            return { folders: [...folders], files: listedFiles };
          },
          stat: async (p: string) => (files.has(p) ? { type: "file", ctime: 1000, mtime: 2000 } : null),
        },
      ),
    },
    secretStorage: {
      getSecret: (id: string) => secrets.get(id) ?? null,
      setSecret: (id: string, val: string) => {
        secrets.set(id, val);
      },
    },
    setting: {
      open: openSpy,
      openTabById: vi.fn((id: string) => activeSettingTabCalls.push(id)),
      popoutStorageKey: null as string | null,
      activeTab: undefined as { id: string; containerEl?: HTMLElement } | undefined,
    },
    customCss: {
      theme: options.theme ?? "",
    },
    plugins: {
      manifests: options.manifests ?? {},
      enabledPlugins: new Set<string>(options.enabledPlugins ?? []),
      plugins: options.plugins ?? {},
      updates: options.updates ?? {},
    },
    workspace: {
      containerEl: typeof document !== "undefined" ? document.createElement("div") : ({} as HTMLElement),
      on: (event: string, cb: (...args: unknown[]) => void) => {
        const list = workspaceEvents.get(event) || [];
        list.push(cb);
        workspaceEvents.set(event, list);
        return { event, cb };
      },
      trigger: (event: string, ...args: unknown[]) => {
        for (const cb of workspaceEvents.get(event) || []) cb(...args);
      },
      iterateAllLeaves: () => {},
      onLayoutReady: () => {},
    },
    loadLocalStorage: (key: string) => localStorageMap.get(key) ?? null,
    saveLocalStorage: (key: string, val: unknown) => {
      localStorageMap.set(key, val);
    },
  };

  const plugin = new PluginChineseNotes(
    app as never,
    {
      id: "amos-extension-manager",
      name: "Amos Extension Manager",
      version: "1.0.0",
      dir: ".obsidian/plugins/amos-extension-manager",
    } as never,
  );
  plugin.data = parseData(null);
  plugin.saveData = async () => {};
  plugin.addCommand = (cmd: { id: string; name: string; callback: () => void }) => {
    commands.push(cmd);
    return cmd as never;
  };

  return {
    app,
    plugin,
    files,
    secrets,
    localStorageMap,
    commands,
    activeSettingTabCalls,
    openSpy,
  };
}

export interface PluginRowFixtureOptions {
  id: string;
  name: string;
  description?: string;
  enabled?: boolean;
  updateButtonText?: string;
  updateTooltip?: string;
}

export function createPluginRowDom(doc: Document, opts: PluginRowFixtureOptions): HTMLElement {
  const row = doc.createElement("div");
  row.className = "setting-item";
  row.dataset.pluginId = opts.id;

  const info = doc.createElement("div");
  info.className = "setting-item-info";
  const nameEl = doc.createElement("div");
  nameEl.className = "setting-item-name";
  nameEl.textContent = opts.name;
  info.append(nameEl);

  if (opts.description !== undefined) {
    const desc = doc.createElement("div");
    desc.className = "setting-item-description";
    desc.textContent = opts.description;
    info.append(desc);
  }

  const control = doc.createElement("div");
  control.className = "setting-item-control";

  if (opts.updateButtonText) {
    const upd = doc.createElement("button");
    upd.type = "button";
    upd.textContent = opts.updateButtonText;
    if (opts.updateTooltip) upd.setAttribute("aria-label", opts.updateTooltip);
    control.append(upd);
  }

  const toggle = doc.createElement("div");
  toggle.className = opts.enabled === false ? "checkbox-container" : "checkbox-container is-enabled";
  control.append(toggle);

  const uninstall = doc.createElement("button");
  uninstall.type = "button";
  uninstall.className = "clickable-icon";
  uninstall.setAttribute("aria-label", "Uninstall");
  control.append(uninstall);

  row.append(info, control);
  return row;
}

export function createSidebarDom(doc: Document, items: Array<{ id: string; name: string }>): HTMLElement {
  const section = doc.createElement("div");
  section.setAttribute("data-section", "community-plugins");
  for (const item of items) {
    const nav = doc.createElement("div");
    nav.className = "vertical-tab-nav-item";
    nav.dataset.settingId = item.id;
    const title = doc.createElement("div");
    title.className = "vertical-tab-nav-item-title";
    title.textContent = item.name;
    nav.append(title);
    section.append(nav);
  }
  return section;
}
