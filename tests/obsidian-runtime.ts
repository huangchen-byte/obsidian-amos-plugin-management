import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

export const Platform = { isDesktop: true, isDesktopApp: true, isMobile: false };

export function normalizePath(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/$/, "");
}

export function requireApiVersion(_version: string): boolean {
  return true;
}

export function setIcon(_el: HTMLElement, _icon: string): void {}

export function parseYaml(text: string): unknown {
  // Use js-yaml from chinese-ui-translator or a lightweight YAML subset if unavailable;
  // fallback parser handles Style Settings @settings blocks cleanly without extra devDependencies.
  try {
    return require("js-yaml").load(text);
  } catch {
    return parseSimpleSettingsYaml(text);
  }
}

function parseSimpleSettingsYaml(text: string): Record<string, unknown> {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const root: Record<string, unknown> = {};
  const settings: Array<Record<string, unknown>> = [];
  let inSettings = false;
  let current: Record<string, unknown> | null = null;
  let inOptions = false;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw.trim() || raw.trim().startsWith("#")) continue;
    const indent = raw.search(/\S/);
    const trimmed = raw.trim();

    if (indent === 0) {
      inSettings = false;
      inOptions = false;
      const m = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(trimmed);
      if (!m) throw new Error("Invalid YAML");
      if (m[1] === "settings") {
        inSettings = true;
        root.settings = settings;
      } else {
        if (m[2].startsWith("[") && !m[2].endsWith("]")) throw new Error("Invalid YAML");
        root[m[1]] = m[2];
      }
      continue;
    }

    if (inSettings && trimmed.startsWith("- ") && indent <= 4) {
      inOptions = false;
      current = {};
      settings.push(current);
      const rest = trimmed.slice(2).trim();
      const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(rest);
      if (kv) current[kv[1]] = kv[2];
      continue;
    }

    if (inSettings && current) {
      if (inOptions && trimmed.startsWith("- ")) {
        const opts = (current.options as unknown[]) || (current.options = []);
        const rest = trimmed.slice(2).trim();
        const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(rest);
        if (kv) {
          const obj: Record<string, unknown> = { [kv[1]]: kv[2] };
          while (i + 1 < lines.length && lines[i + 1].search(/\S/) > indent + 1) {
            const nextTrim = lines[i + 1].trim();
            if (nextTrim.startsWith("- ")) break;
            const nkv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(nextTrim);
            if (nkv) {
              obj[nkv[1]] = nkv[2];
              i++;
            } else {
              break;
            }
          }
          opts.push(obj);
        } else {
          opts.push(rest);
        }
        continue;
      }
      inOptions = false;
      const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(trimmed);
      if (kv) {
        const key = kv[1];
        const val = kv[2];
        if (key === "options") {
          inOptions = true;
          current.options = [];
        } else if (val === ">-" || val === ">" || val === "|" || val === "|-") {
          const folded: string[] = [];
          while (i + 1 < lines.length && lines[i + 1].search(/\S/) > indent) {
            folded.push(lines[++i].trim());
          }
          current[key] = folded.join(" ");
        } else {
          current[key] = val;
        }
      }
    }
  }
  return root;
}

export let requestHandler: (options: unknown) => Promise<unknown> = async () => {
  throw new Error("测试未配置网络响应");
};

export function setRequestHandler(fn: (options: unknown) => Promise<unknown>) {
  requestHandler = fn;
}

export function requestUrl(options: unknown): Promise<unknown> {
  return requestHandler(options);
}

export class FileSystemAdapter {
  constructor(private basePath = "/mock-vault") {}
  getBasePath() {
    return this.basePath;
  }
}

export class Component {
  load() {}
  unload() {}
  register(_cb: () => void) {}
}

export const noticeMessages: string[] = [];

export function resetNotices() {
  noticeMessages.length = 0;
}

export class Notice {
  constructor(
    public message: string,
    public timeout?: number,
  ) {
    noticeMessages.push(message);
  }
}

export class Modal {
  modalEl: HTMLElement;
  contentEl: HTMLElement;
  titleEl: HTMLElement;
  constructor(public app: unknown) {
    const doc = typeof document !== "undefined" ? document : ({ createElement: () => ({}) } as unknown as Document);
    this.modalEl = doc.createElement("div");
    this.titleEl = doc.createElement("div");
    this.contentEl = doc.createElement("div");
    this.modalEl.append(this.titleEl, this.contentEl);
  }
  setTitle(title: string) {
    this.titleEl.textContent = title;
  }
  open() {
    this.onOpen();
  }
  close() {
    this.onClose();
  }
  onOpen() {}
  onClose() {}
}

export class Plugin {
  app: any;
  manifest: any;
  constructor(app?: any, manifest?: any) {
    this.app = app;
    this.manifest = manifest;
  }
  register(_cb: () => void) {}
  registerEvent(_ref: unknown) {}
  registerInterval(id: number) {
    return id;
  }
  addSettingTab(_tab: unknown) {}
  addCommand(_cmd: unknown) {}
  async loadData(): Promise<unknown> {
    return null;
  }
  async saveData(_data: unknown): Promise<void> {}
}

export class PluginSettingTab {
  containerEl: HTMLElement;
  constructor(
    public app: any,
    public plugin: any,
  ) {
    const doc = typeof document !== "undefined" ? document : ({ createElement: () => ({}) } as unknown as Document);
    this.containerEl = doc.createElement("div");
  }
  display() {}
  hide() {}
}

export class SecretComponent {
  private value = "";
  private changeCb?: (value: string) => void;
  inputEl: HTMLInputElement | null = null;
  constructor(
    public app: unknown,
    public containerEl: HTMLElement,
  ) {
    if (containerEl?.ownerDocument?.createElement) {
      const input = containerEl.ownerDocument.createElement("input");
      input.type = "text";
      input.className = "secret-component-input";
      input.addEventListener("change", () => {
        this.value = input.value;
        this.changeCb?.(input.value);
      });
      containerEl.append(input);
      this.inputEl = input;
    }
  }
  setValue(value: string) {
    this.value = value;
    if (this.inputEl) this.inputEl.value = value;
    return this;
  }
  onChange(cb: (value: string) => void) {
    this.changeCb = cb;
    return this;
  }
  trigger(value: string) {
    this.value = value;
    if (this.inputEl) this.inputEl.value = value;
    this.changeCb?.(value);
  }
  getValue() {
    return this.value;
  }
}

export class Setting {
  settingEl: HTMLElement;
  infoEl: HTMLElement;
  nameEl: HTMLElement;
  descEl: HTMLElement;
  controlEl: HTMLElement;
  constructor(containerEl: HTMLElement) {
    const doc = containerEl.ownerDocument || document;
    this.settingEl = doc.createElement("div");
    this.settingEl.className = "setting-item";
    this.infoEl = doc.createElement("div");
    this.infoEl.className = "setting-item-info";
    this.nameEl = doc.createElement("div");
    this.nameEl.className = "setting-item-name";
    this.descEl = doc.createElement("div");
    this.descEl.className = "setting-item-description";
    this.controlEl = doc.createElement("div");
    this.controlEl.className = "setting-item-control";
    this.infoEl.append(this.nameEl, this.descEl);
    this.settingEl.append(this.infoEl, this.controlEl);
    containerEl.append(this.settingEl);
  }
  setName(name: string) {
    this.nameEl.textContent = name;
    return this;
  }
  setDesc(desc: string) {
    this.descEl.textContent = desc;
    return this;
  }
  setHeading() {
    this.settingEl.classList.add("setting-item-heading");
    return this;
  }
  addButton(cb: (btn: any) => void) {
    const doc = this.controlEl.ownerDocument || document;
    const el = doc.createElement("button");
    el.type = "button";
    const api = {
      buttonEl: el,
      setButtonText(text: string) {
        el.textContent = text;
        return api;
      },
      setCta() {
        el.classList.add("mod-cta");
        return api;
      },
      setDisabled(disabled: boolean) {
        el.disabled = disabled;
        return api;
      },
      onClick(handler: () => void) {
        el.addEventListener("click", handler);
        return api;
      },
    };
    this.controlEl.append(el);
    cb(api);
    return this;
  }
  addText(cb: (text: any) => void) {
    const doc = this.controlEl.ownerDocument || document;
    const el = doc.createElement("input");
    el.type = "text";
    const api = {
      inputEl: el,
      setValue(v: string) {
        el.value = v;
        return api;
      },
      setPlaceholder(v: string) {
        el.placeholder = v;
        return api;
      },
      setDisabled(disabled: boolean) {
        el.disabled = disabled;
        return api;
      },
      onChange(handler: (v: string) => void) {
        el.addEventListener("input", () => handler(el.value));
        return api;
      },
    };
    this.controlEl.append(el);
    cb(api);
    return this;
  }
  addDropdown(cb: (dropdown: any) => void) {
    const doc = this.controlEl.ownerDocument || document;
    const el = doc.createElement("select");
    el.className = "dropdown";
    const api = {
      selectEl: el,
      addOption(value: string, text: string) {
        const opt = doc.createElement("option");
        opt.value = value;
        opt.textContent = text;
        el.append(opt);
        return api;
      },
      addOptions(options: Record<string, string>) {
        for (const [value, text] of Object.entries(options)) api.addOption(value, text);
        return api;
      },
      setValue(v: string) {
        el.value = v;
        return api;
      },
      setDisabled(disabled: boolean) {
        el.disabled = disabled;
        return api;
      },
      onChange(handler: (v: string) => void) {
        el.addEventListener("change", () => handler(el.value));
        return api;
      },
    };
    this.controlEl.append(el);
    cb(api);
    return this;
  }
  addToggle(cb: (toggle: any) => void) {
    const doc = this.controlEl.ownerDocument || document;
    const el = doc.createElement("input");
    el.type = "checkbox";
    const api = {
      toggleEl: el,
      setValue(v: boolean) {
        el.checked = v;
        return api;
      },
      setDisabled(disabled: boolean) {
        el.disabled = disabled;
        return api;
      },
      onChange(handler: (v: boolean) => void) {
        el.addEventListener("change", () => handler(el.checked));
        return api;
      },
    };
    this.controlEl.append(el);
    cb(api);
    return this;
  }
  addComponent(cb: (el: HTMLElement) => void) {
    cb(this.controlEl);
    return this;
  }
}

export const MarkdownRenderer = {
  async render(_app: unknown, markdown: string, el: HTMLElement) {
    el.textContent = markdown;
  },
};
