import { setIcon, type App } from "obsidian";
import type { PluginData } from "../data";
import { displayAlias, displayDescription, getNote, isChineseDescription } from "../notes";
import { updateTargetOf, updateVersionOf, type ReleaseNotesMode } from "../release-notes";
import {
  createNullRecord,
  element,
  formatDate,
  mergeNullRecord,
  type InstalledManifestInfo,
  type ManagementConfig,
} from "../shared";
import { ROW_SELECTOR, rowEnabled } from "./model";

export interface MountItem {
  id: string;
  row: HTMLElement;
  originalName: string;
  nameEl: Element;
  number: HTMLElement;
  alias: HTMLElement;
  box: HTMLElement;
  description: HTMLElement;
  original: Element | null;
  marker: Comment | null;
  details: HTMLDetailsElement;
  groupLabel: HTMLElement;
  groupSelect: HTMLSelectElement;
  version: HTMLElement;
  nativeVersion: HTMLElement | null;
  updateChip: HTMLElement;
  badge: HTMLElement;
  dates: HTMLElement;
  installed: HTMLElement;
  updated: HTMLElement;
  gear: HTMLButtonElement;
}

export interface CardViewHost {
  app: App;
  getData(): PluginData;
  getCatalog(): Map<string, InstalledManifestInfo>;
  openReleaseNotes(id: string, mode?: ReleaseNotesMode): void;
  openPluginSettings(id: string): void;
  saveManagement(change: (current: ManagementConfig) => ManagementConfig): Promise<void>;
  managementAction(operation: () => Promise<void>): Promise<void>;
}

/**
 * Mounts, updates, and cleanly unmounts enhanced Chinese plugin card elements
 * on each community-plugin row in Obsidian's settings DOM.
 */
export class PluginCardManager {
  mounts = new Map<HTMLElement, MountItem>();

  constructor(private host: CardViewHost) {}

  pruneDocument(doc: Document): void {
    for (const [row, mount] of this.mounts) {
      if (row.ownerDocument !== doc) continue;
      if (
        !row.isConnected ||
        !row.matches(ROW_SELECTOR) ||
        row.dataset.pluginId !== mount.id ||
        !mount.box.isConnected ||
        !row.contains(mount.nameEl)
      ) {
        this.unmount(row, mount);
      }
    }
  }

  unmountDocument(doc: Document): void {
    for (const [row, mount] of this.mounts) {
      if (row.ownerDocument === doc) this.unmount(row, mount);
    }
  }

  mountRow(row: HTMLElement): MountItem | null {
    const id = row.dataset.pluginId;
    const info = row.querySelector(".setting-item-info");
    const nameEl = info?.querySelector(".setting-item-name");
    if (!id || !info || !nameEl) return null;
    const doc = row.ownerDocument;
    const number = element(doc, "span", "pzn-row-number pzn-manager");
    number.setAttribute("aria-label", "列表序号");
    number.hidden = true;
    row.prepend(number);
    row.classList.add("pzn-numbered-row");
    const originalName =
      [...nameEl.childNodes]
        .filter((node) => node.nodeType === 3)
        .map((node) => node.textContent)
        .join("")
        .trim() || id;
    const alias = element(doc, "span", "pzn-alias");
    const box = element(doc, "div", "pzn-note");
    const description = element(doc, "div", "pzn-description");
    nameEl.append(alias);
    box.append(description);
    const stop = (event: Event) => event.stopPropagation();
    box.addEventListener("click", stop);
    box.addEventListener("contextmenu", stop);
    nameEl.after(box);
    const original = info.querySelector(":scope > .setting-item-description");
    const marker = original ? doc.createComment("amos-extension-manager-original") : null;
    const details = element(doc, "details", "pzn-original");
    details.append(element(doc, "summary", "", "原文说明"));
    if (original && marker) {
      original.before(marker);
      details.append(original);
      box.append(details);
    }
    const control = row.querySelector(".setting-item-control");
    const version = element(doc, "span", "pzn-card-version");
    version.setAttribute("role", "button");
    version.tabIndex = -1;
    version.addEventListener("contextmenu", stop);
    version.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!version.classList.contains("is-clickable")) return;
      this.host.openReleaseNotes(id, "history");
    });
    version.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      if (version.classList.contains("is-clickable")) this.host.openReleaseNotes(id, "history");
    });
    const updateChip = element(doc, "span", "pzn-card-update");
    const badge = element(doc, "span", "pzn-card-badge");
    updateChip.setAttribute("role", "button");
    updateChip.tabIndex = -1;
    updateChip.addEventListener("contextmenu", stop);
    updateChip.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!updateChip.classList.contains("is-clickable")) return;
      this.host.openReleaseNotes(id);
    });
    updateChip.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      if (updateChip.classList.contains("is-clickable")) this.host.openReleaseNotes(id);
    });
    nameEl.append(version, updateChip, badge);
    const dates = element(doc, "div", "pzn-card-dates");
    const installed = element(doc, "span", "pzn-card-date");
    const updated = element(doc, "span", "pzn-card-date");
    dates.append(updated, installed);
    const gear = element(doc, "button", "pzn-card-settings clickable-icon");
    gear.type = "button";
    setIcon(gear, "settings");
    gear.append(element(doc, "span", "pzn-sr-only", `打开 ${originalName} 的设置`));
    gear.addEventListener("contextmenu", stop);
    gear.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.host.openPluginSettings(id);
    });
    const groupLabel = element(doc, "label", "pzn-row-group pzn-manager");
    groupLabel.append(element(doc, "span", "pzn-sr-only", `${originalName} 所属分组`));
    const groupSelect = element(doc, "select", "dropdown");
    groupLabel.append(groupSelect);
    groupSelect.onclick = (event) => event.stopPropagation();
    groupSelect.onchange = () =>
      void this.host.managementAction(() =>
        this.host.saveManagement((m) => ({
          ...m,
          assignments: mergeNullRecord(m.assignments, { [id]: groupSelect.value }),
        })),
      );
    control?.prepend(gear);
    control?.prepend(groupLabel);
    if (control) control.prepend(dates);
    else box.after(dates);
    const mount: MountItem = {
      id,
      row,
      originalName,
      nameEl,
      number,
      alias,
      box,
      description,
      original,
      marker,
      details,
      groupLabel,
      groupSelect,
      version,
      nativeVersion: null,
      updateChip,
      badge,
      dates,
      installed,
      updated,
      gear,
    };
    this.mounts.set(row, mount);
    return mount;
  }

  updateRow(mount: MountItem, updateIndex: Record<string, string> | null): void {
    const data = this.host.getData();
    const m = data.management;
    const options = JSON.stringify(m.groups);
    if (mount.groupSelect.dataset.options !== options) {
      mount.groupSelect.replaceChildren();
      for (const g of [...m.groups, { id: "", name: "未分组" }]) {
        const option = element(mount.row.ownerDocument, "option", "", g.name);
        option.value = g.id;
        mount.groupSelect.append(option);
      }
      mount.groupSelect.dataset.options = options;
    }
    mount.groupSelect.value = m.assignments[mount.id] || "";
    if (!mount.row.contains(mount.number)) mount.row.prepend(mount.number);
    const control = mount.row.querySelector(".setting-item-control");
    if (control && !control.contains(mount.groupLabel)) control.prepend(mount.groupLabel);
    if (control && !control.contains(mount.gear)) control.prepend(mount.gear);
    if (!mount.nameEl.contains(mount.alias)) mount.nameEl.append(mount.alias);
    const nativeVersion = mount.nameEl.querySelector<HTMLElement>(":scope > .u-numeric");
    if (mount.nativeVersion && mount.nativeVersion !== nativeVersion) {
      mount.nativeVersion.classList.remove("pzn-native-version-hidden");
    }
    mount.nativeVersion = nativeVersion;
    const meta = this.host.getCatalog().get(mount.id);
    const versionText = meta?.version ? `v${meta.version}` : (nativeVersion?.textContent || "").trim();
    const hasVersion = Boolean(versionText);
    if (nativeVersion && hasVersion) {
      nativeVersion.classList.add("pzn-native-version-hidden");
      if (mount.version.previousElementSibling !== nativeVersion) nativeVersion.after(mount.version);
    } else {
      nativeVersion?.classList.remove("pzn-native-version-hidden");
      if (!mount.nameEl.contains(mount.version)) mount.nameEl.append(mount.version);
    }
    if (mount.version.nextElementSibling !== mount.updateChip) mount.version.after(mount.updateChip);
    if (!mount.nameEl.contains(mount.badge)) mount.nameEl.append(mount.badge);
    if (control) {
      if (!control.contains(mount.dates)) control.prepend(mount.dates);
    } else if (!mount.row.contains(mount.dates)) {
      mount.box.after(mount.dates);
    }
    const enabled = rowEnabled(mount.row);
    const badgeText = enabled ? "启用中" : "已禁用";
    if (mount.badge.textContent !== badgeText) mount.badge.textContent = badgeText;
    mount.badge.classList.toggle("is-enabled", enabled);
    mount.version.textContent = versionText;
    mount.version.hidden = !hasVersion;
    mount.version.classList.toggle("is-clickable", hasVersion);
    mount.version.tabIndex = hasVersion ? 0 : -1;
    mount.version.setAttribute("aria-label", hasVersion ? `查看 ${mount.originalName} ${versionText} 的更新说明` : "");
    mount.version.title = hasVersion ? `查看 ${versionText} 的更新说明与版本历史` : "";
    const updateVersion = updateVersionOf(mount.row, updateIndex ?? createNullRecord<string>());
    const updateText = updateVersion && updateVersion !== "?" ? `↑ v${updateVersion}` : "待更新";
    mount.updateChip.textContent = updateVersion ? updateText : "";
    mount.updateChip.hidden = !updateVersion;
    const updatable = Boolean(updateVersion) && Boolean(updateTargetOf(this.host.app, mount.id));
    mount.updateChip.classList.toggle("is-clickable", updatable);
    mount.updateChip.tabIndex = updatable ? 0 : -1;
    mount.updateChip.setAttribute("aria-label", updatable ? `查看 ${mount.originalName} 的更新说明` : "");
    mount.updateChip.title = updateVersion
      ? updatable
        ? updateVersion !== "?"
          ? `可更新至 v${updateVersion}，点击查看更新说明`
          : "有新版本可用，点击查看更新说明"
        : updateVersion !== "?"
          ? `可更新至 v${updateVersion}`
          : "有新版本可用"
      : "";
    mount.installed.textContent = `安装时间：${formatDate(meta?.ctime)}`;
    mount.updated.textContent = `更新时间：${formatDate(meta?.mtime)}`;
    const note = getNote(data, mount.id);
    const translatedName = displayAlias(note.alias, mount.originalName);
    const alias = translatedName || "";
    if (mount.alias.textContent !== alias) mount.alias.textContent = alias;
    mount.alias.hidden = !alias;
    const originalText = mount.original?.textContent || "";
    const localChinese =
      !Object.hasOwn(data.entries, mount.id) && isChineseDescription(originalText) ? originalText : "";
    const description = displayDescription(note.description || localChinese);
    const hasChinese = Boolean(description);
    const text = description || "尚无中文说明，可在插件设置「插件译注」中补全或编辑。";
    if (mount.description.textContent !== text) mount.description.textContent = text;
    mount.description.classList.toggle("pzn-empty", !hasChinese);
    if (!hasChinese) mount.details.open = true;
  }

  unmount(row: HTMLElement, mount: MountItem): void {
    if (mount.original && mount.marker?.parentNode) mount.marker.replaceWith(mount.original);
    mount.alias.remove();
    mount.number.remove();
    row.classList.remove("pzn-numbered-row");
    mount.box.remove();
    mount.groupLabel.remove();
    mount.gear.remove();
    mount.dates.remove();
    mount.nativeVersion?.classList.remove("pzn-native-version-hidden");
    mount.nativeVersion = null;
    mount.version.remove();
    mount.updateChip.remove();
    mount.badge.remove();
    this.mounts.delete(row);
  }
}
