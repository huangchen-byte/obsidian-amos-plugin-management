import { setIcon, type App, type Modal } from "obsidian";
import { displayAlias, displayDescription, getNote, isChineseDescription } from "../notes/model";
import { rowUpdateButton, updateTargetOf, updateVersionOf } from "../release-notes";
import { element, formatDate } from "../shared/dom";
import type { InstalledManifestInfo, ManagementConfig, PluginData } from "../shared/types";
import { ROW_SELECTOR, rowEnabled } from "./model";

export interface MountItem {
  id: string;
  row: HTMLElement;
  originalName: string;
  nameEl: Element;
  number: HTMLElement;
  alias: HTMLElement;
  edit: HTMLButtonElement;
  box: HTMLElement;
  description: HTMLElement;
  origin: HTMLElement;
  original: Element | null;
  marker: Comment | null;
  details: HTMLDetailsElement;
  groupLabel: HTMLElement;
  groupSelect: HTMLSelectElement;
  notesButton: HTMLButtonElement;
  version: HTMLElement;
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
  getEditors(): Set<Modal>;
  openNoteEditor(id: string, originalName: string): void;
  openReleaseNotes(id: string): void;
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
    const origin = element(doc, "div", "pzn-source");
    const edit = element(doc, "button", "pzn-edit");
    edit.type = "button";
    setIcon(edit, "pencil");
    edit.append(element(doc, "span", "pzn-sr-only", "编辑中文备注"));
    nameEl.insertBefore(edit, nameEl.firstElementChild);
    nameEl.append(alias);
    box.append(description, origin);
    const stop = (event: Event) => event.stopPropagation();
    box.addEventListener("click", stop);
    box.addEventListener("contextmenu", stop);
    edit.addEventListener("contextmenu", stop);
    edit.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.host.openNoteEditor(id, originalName);
    });
    nameEl.after(box);
    const original = info.querySelector(":scope > .setting-item-description");
    const marker = original ? doc.createComment("plugin-zh-notes-original") : null;
    const details = element(doc, "details", "pzn-original");
    details.append(element(doc, "summary", "", "原文说明"));
    if (original && marker) {
      original.before(marker);
      details.append(original);
      box.append(details);
    }
    const control = row.querySelector(".setting-item-control");
    const version = element(doc, "span", "pzn-card-version");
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
          assignments: Object.assign(Object.create(null), m.assignments, { [id]: groupSelect.value }),
        })),
      );
    const notesButton = element(doc, "button", "pzn-release-button pzn-manager", "更新说明");
    notesButton.type = "button";
    notesButton.title = "查看这次更新改了什么";
    notesButton.addEventListener("contextmenu", stop);
    notesButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.host.openReleaseNotes(id);
    });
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
      edit,
      box,
      description,
      origin,
      original,
      marker,
      details,
      groupLabel,
      groupSelect,
      notesButton,
      version,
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
    if (!mount.nameEl.contains(mount.edit)) mount.nameEl.insertBefore(mount.edit, mount.nameEl.firstElementChild);
    if (!mount.nameEl.contains(mount.alias)) mount.nameEl.append(mount.alias);
    if (!mount.nameEl.contains(mount.version)) mount.nameEl.append(mount.version, mount.badge);
    if (!mount.nameEl.contains(mount.updateChip)) mount.version.after(mount.updateChip);
    const controlNow = mount.row.querySelector(".setting-item-control");
    if (controlNow) {
      if (!controlNow.contains(mount.dates)) controlNow.prepend(mount.dates);
    } else if (!mount.row.contains(mount.dates)) {
      mount.box.after(mount.dates);
    }
    const meta = this.host.getCatalog().get(mount.id);
    const enabled = rowEnabled(mount.row);
    const badgeText = enabled ? "启用中" : "已禁用";
    if (mount.badge.textContent !== badgeText) mount.badge.textContent = badgeText;
    mount.badge.classList.toggle("is-enabled", enabled);
    const versionText = meta?.version ? `v${meta.version}` : "";
    mount.version.textContent = versionText;
    mount.version.hidden = !versionText || Boolean(mount.nameEl.querySelector(":scope > .u-numeric"));
    const updateVersion = updateVersionOf(mount.row, updateIndex || Object.create(null));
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
    const nativeUpdate = updatable ? rowUpdateButton(mount.row) : null;
    if (nativeUpdate && nativeUpdate.parentElement) {
      if (mount.notesButton.nextElementSibling !== nativeUpdate) nativeUpdate.before(mount.notesButton);
    } else if (mount.notesButton.isConnected) {
      mount.notesButton.remove();
    }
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
    const text = description || "尚无中文说明，可添加自己的使用备注。";
    if (mount.description.textContent !== text) mount.description.textContent = text;
    mount.description.classList.toggle("pzn-empty", !hasChinese);
    mount.origin.hidden = true;
    if (!hasChinese) mount.details.open = true;
  }

  unmount(row: HTMLElement, mount: MountItem): void {
    if (mount.original && mount.marker?.parentNode) mount.marker.replaceWith(mount.original);
    mount.alias.remove();
    mount.number.remove();
    row.classList.remove("pzn-numbered-row");
    mount.edit.remove();
    mount.box.remove();
    mount.groupLabel.remove();
    mount.notesButton.remove();
    mount.gear.remove();
    mount.dates.remove();
    mount.version.remove();
    mount.updateChip.remove();
    mount.badge.remove();
    this.mounts.delete(row);
  }
}
