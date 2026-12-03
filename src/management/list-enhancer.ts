import { Notice, type App, type Modal } from "obsidian";
import { displayAlias, getNote } from "../notes/model";
import { pendingUpdates, updateVersionOf } from "../release-notes";
import { STATUS_OPTIONS, element, optionsSelect, setSelectOptions, sortSelect } from "../shared/dom";
import type { InstalledManifestInfo, ManagementConfig, PluginData } from "../shared/types";
import { PluginCardManager } from "./card-view";
import { ROW_SELECTOR, SIDE_SELECTOR, groupScopeStat, rowEnabled, sortPlugins } from "./model";
import { ViewportLockController } from "./viewport-lock";

export interface SideItemMeta {
  order: string;
  title: Element;
  number: HTMLElement;
  alias: HTMLElement;
  haystack?: string;
}

export interface ListState {
  toolbar: HTMLElement;
  sort: { wrapper: HTMLElement; select: HTMLSelectElement };
  search: HTMLInputElement;
  statusSelect: { wrapper: HTMLElement; select: HTMLSelectElement };
  groupFilter: { wrapper: HTMLElement; select: HTMLSelectElement };
  statsTotal: HTMLElement;
  statsEnabled: HTMLElement;
  statsDisabled: HTMLElement;
  statsUpdate: HTMLElement;
  statButtons: HTMLElement[];
  statsGroup: HTMLElement;
  status: HTMLElement;
  nativeSearch: Element | null | undefined;
  headers: HTMLElement[];
  items: Map<HTMLElement, { order: string }>;
}

export interface DocumentState {
  win: Window;
  observer: MutationObserver | null;
  sides: Map<HTMLElement, { filter: HTMLElement; input: HTMLInputElement; items: Map<HTMLElement, SideItemMeta> }>;
  lists: Map<HTMLElement, ListState>;
  managementIds: Set<string>;
  viewport: ViewportLockController;
  hold: (event: Event) => void;
  cancelHold: () => void;
  keyCancel: (event: KeyboardEvent) => void;
}

export interface ListEnhancerHost {
  app: App;
  getData(): PluginData;
  isStopped(): boolean;
  getEditors(): Set<Modal>;
  installedManifests(): Promise<InstalledManifestInfo[]>;
  saveManagement(change: (current: ManagementConfig) => ManagementConfig): Promise<void>;
  openNoteEditor(id: string, originalName: string): void;
  openGroupManager(): void;
  openReleaseNotes(id: string): void;
  openPluginSettings(id: string): void;
}

/**
 * Watches settings documents, injects the sidebar filter/numbering and plugin-list
 * toolbar (search, sort, status/group filters, stats), and coordinates PluginCardManager.
 */
export class PluginListEnhancer {
  documents = new Map<Document, DocumentState>();
  managementCatalog = new Map<string, InstalledManifestInfo>();
  private managementScanAt = 0;
  private managementScanPending = false;
  private managementRescanRequested = false;
  private updateIndex: Record<string, string> | null = null;
  readonly cards: PluginCardManager;

  constructor(private host: ListEnhancerHost) {
    this.cards = new PluginCardManager({
      app: host.app,
      getData: () => host.getData(),
      getCatalog: () => this.managementCatalog,
      getEditors: () => host.getEditors(),
      openNoteEditor: (id, name) => host.openNoteEditor(id, name),
      openReleaseNotes: (id) => host.openReleaseNotes(id),
      openPluginSettings: (id) => host.openPluginSettings(id),
      saveManagement: (change) => host.saveManagement(change),
      managementAction: (op) => this.managementAction(op),
    });
  }

  managementAction(operation: () => Promise<void>): Promise<void> {
    return operation().catch((error: Error) => {
      new Notice(`插件索引：${error.message}`);
      this.refreshAll();
    });
  }

  scanManagementCatalog(force = false): void {
    if (this.managementScanPending) {
      if (force) this.managementRescanRequested = true;
      return;
    }
    if (!force && Date.now() - this.managementScanAt < 30000) return;
    this.managementScanPending = true;
    this.managementScanAt = Date.now();
    this.host
      .installedManifests()
      .then((items) => {
        if (!this.host.isStopped()) {
          this.managementCatalog = new Map(items.map((m) => [m.id, m]));
          this.refreshAll();
        }
      })
      .catch(() => {
        // Missing metadata leaves native names and unknown dates usable.
      })
      .finally(() => {
        this.managementScanPending = false;
        if (this.managementRescanRequested && !this.host.isStopped()) {
          this.managementRescanRequested = false;
          this.scanManagementCatalog(true);
        }
      });
  }

  watchDocument(doc: Document): void {
    if (this.host.isStopped() || !doc?.body || this.documents.has(doc)) return;
    const win = doc.defaultView;
    if (!win) return;
    const viewport = new ViewportLockController(win);
    const state: DocumentState = {
      win,
      observer: null,
      sides: new Map(),
      lists: new Map(),
      managementIds: new Set(),
      viewport,
      hold: () => {},
      cancelHold: () => {},
      keyCancel: () => {},
    };
    state.hold = (event: Event) => {
      const tab = (this.host.app as unknown as { setting?: { activeTab?: { id: string; containerEl?: HTMLElement } } })
        .setting?.activeTab;
      const targetEl = event.target as HTMLElement | null;
      const item = targetEl?.closest?.<HTMLElement>("[data-setting-id]");
      const mouse = event as MouseEvent;
      if (
        event.type === "click" &&
        mouse.button === 0 &&
        !mouse.ctrlKey &&
        !mouse.metaKey &&
        !mouse.shiftKey &&
        !mouse.altKey &&
        item?.closest(SIDE_SELECTOR) &&
        item.dataset.settingId === tab?.id &&
        tab?.containerEl?.ownerDocument === doc &&
        !targetEl?.closest("button,input,select,textarea,a")
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      state.viewport.hold(doc, event);
    };
    state.cancelHold = () => state.viewport.release(false);
    doc.addEventListener("pointerdown", state.hold, true);
    doc.addEventListener("click", state.hold, true);
    doc.addEventListener("wheel", state.cancelHold, { capture: true, passive: true });
    doc.addEventListener("touchmove", state.cancelHold, { capture: true, passive: true });
    state.keyCancel = (event: KeyboardEvent) => state.viewport.handleKeyCancel(event);
    doc.addEventListener("keydown", state.keyCancel, true);
    state.observer = new win.MutationObserver((records) => {
      const relevant = records.some((record) => {
        const target = record.target as HTMLElement;
        if (target.nodeType === 1 && target.closest(".pzn-note, .pzn-alias, .pzn-manager, .pzn-side-alias")) return false;
        if (record.type === "attributes") {
          return (
            target.matches(ROW_SELECTOR) ||
            target.matches("[data-setting-id]") ||
            target.matches(`${ROW_SELECTOR} .checkbox-container`)
          );
        }
        if (target.nodeType === 1 && (target.closest(ROW_SELECTOR) || target.closest(SIDE_SELECTOR))) return true;
        return [...record.addedNodes, ...record.removedNodes].some((node) => {
          if (node.nodeType !== 1) return false;
          const el = node as Element;
          return (
            el.matches(`${ROW_SELECTOR}, ${SIDE_SELECTOR}`) ||
            Boolean(el.querySelector('.setting-item[data-plugin-id], [data-section="community-plugins"]'))
          );
        });
      });
      if (relevant) this.refreshDocument(doc);
    });
    this.documents.set(doc, state);
    this.refreshDocument(doc);
  }

  refreshAll(): void {
    for (const doc of this.documents.keys()) this.refreshDocument(doc);
  }

  refreshDocument(doc: Document): void {
    const state = this.documents.get(doc);
    if (!state || this.host.isStopped()) return;
    state.observer?.disconnect();
    try {
      this.updateIndex = pendingUpdates(this.host.app);
      this.cards.pruneDocument(doc);
      for (const row of doc.querySelectorAll<HTMLElement>(ROW_SELECTOR)) {
        let mount = this.cards.mounts.get(row);
        if (!mount) mount = this.cards.mountRow(row) ?? undefined;
        if (mount) this.cards.updateRow(mount, this.updateIndex);
      }
      this.refreshManagement(doc, state);
      state.viewport.restore();
      state.viewport.handleUninstallCheck();
    } finally {
      state.observer?.observe(doc.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-plugin-id", "data-setting-id", "class"],
      });
    }
  }

  refreshManagement(doc: Document, state: DocumentState): void {
    for (const [ownerDocument, owner] of this.documents) {
      if (ownerDocument === doc) continue;
      for (const [parent, side] of owner.sides) {
        if (parent.ownerDocument === doc) {
          this.cleanSide(parent, side);
          owner.sides.delete(parent);
        }
      }
      for (const [parent, list] of owner.lists) {
        if (parent.ownerDocument === doc) {
          this.cleanList(parent, list);
          owner.lists.delete(parent);
        }
      }
    }
    const data = this.host.getData();
    const m = data.management;
    const lists = new Set([...doc.querySelectorAll<HTMLElement>(ROW_SELECTOR)].map((r) => r.parentElement!));
    for (const [parent, list] of state.lists) {
      if (parent.ownerDocument !== doc || !parent.isConnected || !lists.has(parent)) {
        this.cleanList(parent, list);
        state.lists.delete(parent);
      }
    }
    for (const [parent, side] of state.sides) {
      if (parent.ownerDocument !== doc || !parent.isConnected || !parent.matches(SIDE_SELECTOR)) {
        this.cleanSide(parent, side);
        state.sides.delete(parent);
      }
    }
    const sideParents = [...doc.querySelectorAll<HTMLElement>(SIDE_SELECTOR)];
    if (lists.size || sideParents.length) {
      const ids = new Set(
        [...doc.querySelectorAll<HTMLElement>(ROW_SELECTOR)]
          .map((row) => row.dataset.pluginId || "")
          .concat(
            [...doc.querySelectorAll<HTMLElement>(`${SIDE_SELECTOR} [data-setting-id]`)].map(
              (item) => item.dataset.settingId || "",
            ),
          ),
      );
      const added = [...ids].some((id) => id && !state.managementIds.has(id));
      state.managementIds = ids;
      this.scanManagementCatalog(added);
    }

    for (const parent of sideParents) {
      this.refreshSideParent(doc, state, parent, data, m.sidebarSort);
    }

    for (const parent of lists) {
      this.refreshListParent(doc, state, parent, data);
    }
  }

  private refreshSideParent(
    doc: Document,
    state: DocumentState,
    parent: HTMLElement,
    data: PluginData,
    sidebarSort: string,
  ): void {
    let side = state.sides.get(parent);
    if (!side) {
      const filter = element(doc, "div", "pzn-side-search pzn-manager");
      const input = element(doc, "input");
      input.type = "search";
      input.placeholder = "搜索插件…";
      input.setAttribute("aria-label", "搜索侧栏插件");
      const label = element(doc, "span", "pzn-sr-only", "搜索侧栏插件");
      filter.append(label, input);
      input.oninput = () => this.refreshDocument(doc);
      side = { filter, input, items: new Map() };
      state.sides.set(parent, side);
    }
    if (!side.filter.isConnected) parent.before(side.filter);
    parent.classList.add("pzn-ordered");
    const items = [...parent.children].filter((e): e is HTMLElement => e.hasAttribute("data-setting-id"));
    for (const [item, old] of side.items) {
      if (!items.includes(item)) {
        old.alias.remove();
        old.number.remove();
        old.title.classList.remove("pzn-side-numbered");
        item.style.order = old.order;
        side.items.delete(item);
      }
    }
    const sortable: Array<{ item: HTMLElement; name: string; ctime?: number | null; mtime?: number | null; index: number }> = [];
    for (const [index, item] of items.entries()) {
      const title = item.querySelector(".vertical-tab-nav-item-title") || item;
      let saved = side.items.get(item);
      if (!saved) {
        const number = element(doc, "span", "pzn-side-number pzn-manager");
        number.setAttribute("aria-label", "侧栏序号");
        saved = { order: item.style.order, title, number, alias: element(doc, "span", "pzn-side-alias") };
        side.items.set(item, saved);
      }
      if (saved.title !== title) saved.title.classList.remove("pzn-side-numbered");
      saved.title = title;
      title.classList.add("pzn-side-numbered");
      if (!title.contains(saved.number)) title.prepend(saved.number);
      if (!title.contains(saved.alias)) title.append(saved.alias);
      const id = item.dataset.settingId || "";
      const note = getNote(data, id);
      const meta = this.managementCatalog.get(id);
      const name =
        meta?.name ||
        [...title.childNodes]
          .filter((n) => n.nodeType === 3)
          .map((n) => n.textContent)
          .join("")
          .trim() ||
        id;
      const alias = displayAlias(note.alias, name);
      if (saved.alias.textContent !== alias) saved.alias.textContent = alias;
      saved.alias.hidden = !alias;
      saved.haystack = `${name} ${alias} ${id}`.toLowerCase();
      sortable.push({ item, name, ctime: meta?.ctime, mtime: meta?.mtime, index });
    }
    sortPlugins(sortable, sidebarSort).forEach(({ item }, index) => {
      item.style.order = String(index);
      side!.items.get(item)!.number.textContent = String(index + 1).padStart(2, "0");
    });
    const sideQuery = side.input.value.trim().toLowerCase();
    for (const [item, saved] of side.items) {
      item.classList.toggle("pzn-side-hidden", Boolean(sideQuery) && !(saved.haystack || "").includes(sideQuery));
    }
  }

  private refreshListParent(doc: Document, state: DocumentState, parent: HTMLElement, data: PluginData): void {
    const m = data.management;
    let list = state.lists.get(parent);
    if (!list) {
      const root = parent.closest(".setting-group") || parent;
      const nativeSearch = root.querySelector('input[type="search"]')?.closest(".search-input-container");
      if (nativeSearch?.querySelector("input")?.value) return;
      const toolbar = element(doc, "div", "pzn-manager pzn-list-toolbar");
      const searchLabel = element(doc, "label", "pzn-list-search");
      searchLabel.append(element(doc, "span", "pzn-sr-only", "搜索插件名称、中文别名"));
      const search = element(doc, "input");
      search.type = "search";
      search.placeholder = "搜索插件名称、中文别名…";
      searchLabel.append(search);
      const controls = element(doc, "div", "pzn-list-controls");
      const sort = sortSelect(doc, "排序");
      const statusSelect = optionsSelect(doc, "状态", STATUS_OPTIONS);
      const groupFilter = optionsSelect(doc, "分组", [["all", "全部分组"]]);
      const manage = element(doc, "button", "pzn-manage-groups", "管理分组");
      manage.type = "button";
      manage.onclick = () => this.host.openGroupManager();
      controls.append(sort.wrapper, statusSelect.wrapper, groupFilter.wrapper, manage);
      toolbar.append(searchLabel, controls);
      const stats = element(doc, "div", "pzn-list-stats");
      const statLabel = (cls: string, filter: string, title: string) => {
        const label = element(doc, "span", `pzn-stat pzn-stat-filter ${cls}`);
        label.dataset.statusFilter = filter;
        label.title = title;
        label.setAttribute("role", "button");
        label.tabIndex = 0;
        label.setAttribute("aria-pressed", "false");
        const activate = () =>
          void this.managementAction(() =>
            this.host.saveManagement((v) => ({
              ...v,
              statusFilter: filter,
              hideDisabled: filter === "enabled",
            })),
          );
        label.addEventListener("click", activate);
        label.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            activate();
          }
        });
        return label;
      };
      const statsTotal = statLabel("pzn-stat-total", "all", "显示全部插件");
      const statsEnabled = statLabel("pzn-stat-enabled", "enabled", "只显示已启用的插件");
      const statsDisabled = statLabel("pzn-stat-disabled", "disabled", "只显示已禁用的插件");
      const statsUpdate = statLabel("pzn-stat-update", "update", "只显示待更新的插件");
      const statButtons = [statsTotal, statsEnabled, statsDisabled, statsUpdate];
      const statsGroup = element(doc, "span", "pzn-stat pzn-stat-group");
      stats.append(...statButtons, statsGroup);
      const status = element(doc, "div", "pzn-manager pzn-list-status");
      status.setAttribute("role", "status");
      toolbar.append(stats, status);
      list = {
        toolbar,
        sort,
        search,
        statusSelect,
        groupFilter,
        statsTotal,
        statsEnabled,
        statsDisabled,
        statsUpdate,
        statButtons,
        statsGroup,
        status,
        nativeSearch,
        headers: [],
        items: new Map(),
      };
      state.lists.set(parent, list);
      search.oninput = () => this.refreshDocument(doc);
      sort.select.onchange = () =>
        void this.managementAction(() => this.host.saveManagement((v) => ({ ...v, listSort: sort.select.value })));
      statusSelect.select.onchange = () =>
        void this.managementAction(() =>
          this.host.saveManagement((v) => ({
            ...v,
            statusFilter: statusSelect.select.value,
            hideDisabled: statusSelect.select.value === "enabled",
          })),
        );
      groupFilter.select.onchange = () =>
        void this.managementAction(() =>
          this.host.saveManagement((v) => ({ ...v, groupFilter: groupFilter.select.value })),
        );
    }
    if (!parent.contains(list.toolbar)) parent.prepend(list.toolbar);
    list.nativeSearch?.classList.add("pzn-native-search");
    parent.classList.add("pzn-ordered", "pzn-plugin-list");
    list.sort.select.value = m.listSort;
    const updates = this.updateIndex || Object.create(null);
    const rows = [...parent.children].filter((e): e is HTMLElement => e.matches(ROW_SELECTOR));
    const updateVersions = new Map<HTMLElement, string>();
    for (const row of rows) {
      const version = updateVersionOf(row, updates);
      if (version) updateVersions.set(row, version);
    }
    setSelectOptions(list.statusSelect.select, [
      ["all", "全部"],
      ["enabled", `已启用 ${rows.filter((row) => rowEnabled(row)).length}`],
      ["disabled", `已禁用 ${rows.filter((row) => !rowEnabled(row)).length}`],
      ["update", updateVersions.size > 0 ? `待更新 ${updateVersions.size}` : "待更新"],
    ]);
    list.statusSelect.select.value = m.statusFilter;
    for (const button of list.statButtons) {
      const active = button.dataset.statusFilter === m.statusFilter;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    }
    setSelectOptions(list.groupFilter.select, [
      ["all", "全部分组"],
      ["", "未分组"],
      ...m.groups.map((g): [string, string] => [g.id, g.name]),
    ]);
    list.groupFilter.select.value = m.groupFilter;
    for (const [row, saved] of list.items) {
      if (!rows.includes(row)) {
        row.style.order = saved.order;
        row.classList.remove("pzn-row-hidden");
        list.items.delete(row);
      }
    }
    let enabledCount = 0;
    for (const row of rows) if (rowEnabled(row)) enabledCount += 1;
    list.statsTotal.textContent = `总计 ${rows.length}`;
    list.statsEnabled.textContent = `启用 ${enabledCount}`;
    list.statsDisabled.textContent = `禁用 ${rows.length - enabledCount}`;
    list.statsUpdate.textContent = `待更新 ${updateVersions.size}`;
    list.statsUpdate.hidden = updateVersions.size === 0;
    const scope = groupScopeStat(
      m,
      rows.map((row) => row.dataset.pluginId || ""),
    );
    list.statsGroup.hidden = !scope;
    list.statsGroup.textContent = scope ? `${scope.name} · ${scope.count}` : "";
    list.statsGroup.title = scope ? `当前分组：${scope.name}，共 ${scope.count} 个插件` : "";

    const query = list.search.value.trim().toLowerCase();
    const statusOk = (row: HTMLElement) => {
      if (m.statusFilter === "all") return true;
      if (m.statusFilter === "update") return updateVersions.has(row);
      return m.statusFilter === "enabled" ? rowEnabled(row) : !rowEnabled(row);
    };
    const matchesQuery = (item: { row: HTMLElement; id: string; name: string }) => {
      if (!query) return true;
      const alias = getNote(data, item.id).alias || "";
      const description = this.cards.mounts.get(item.row)?.description?.textContent || "";
      return `${item.name} ${alias} ${description}`.toLowerCase().includes(query);
    };
    const sortable = rows.map((row, index) => {
      if (!list!.items.has(row)) list!.items.set(row, { order: row.style.order });
      const id = row.dataset.pluginId || "";
      const mount = this.cards.mounts.get(row);
      const meta = this.managementCatalog.get(id);
      return { row, id, name: meta?.name || mount?.originalName || id, ctime: meta?.ctime, mtime: meta?.mtime, index };
    });
    const sorted = sortPlugins(sortable, m.listSort);
    for (const h of list.headers) h.remove();
    list.headers = [];
    const scoped = m.groupFilter === "all" ? null : m.groupFilter;
    const inGroup = (item: { id: string }) => scoped === null || (m.assignments[item.id] || "") === scoped;
    const found = new Set(sorted.filter((item) => inGroup(item) && statusOk(item.row) && matchesQuery(item)));
    const matches = found.size;
    let order = 0;
    let visibleIndex = 0;
    for (const item of sorted) {
      item.row.style.order = String(order++);
      const visible = found.has(item);
      item.row.classList.toggle("pzn-row-hidden", !visible);
      const number = this.cards.mounts.get(item.row)?.number;
      if (number) {
        number.hidden = !visible;
        if (visible) number.textContent = String(++visibleIndex).padStart(2, "0");
      }
    }
    let message = "";
    if (matches === 0) {
      message =
        m.statusFilter === "update" && updateVersions.size === 0
          ? "没有检测到待更新的插件。点上方「检查更新」拉取最新版本信息。"
          : "没有找到匹配的插件。";
    } else if (["new", "old"].includes(m.listSort)) {
      message = "按插件文件更新时间排序；时间未知的插件置后。重新安装或手动覆盖插件文件会刷新该时间。";
    } else if (m.statusFilter === "update") {
      message = `${updateVersions.size} 个插件有新版本，点卡片上的「更新」按钮即可升级。`;
    }
    list.status.textContent = message;
    list.status.hidden = !message;
  }

  cleanSide(parent: HTMLElement, side: DocumentState["sides"] extends Map<HTMLElement, infer V> ? V : never): void {
    parent.classList.remove("pzn-ordered");
    side.filter.remove();
    for (const [item, saved] of side.items) {
      saved.alias.remove();
      saved.number.remove();
      saved.title.classList.remove("pzn-side-numbered");
      item.classList.remove("pzn-side-hidden");
      item.style.order = saved.order;
    }
  }

  cleanList(parent: HTMLElement, list: ListState): void {
    parent.classList.remove("pzn-ordered", "pzn-plugin-list");
    list.toolbar.remove();
    list.nativeSearch?.classList.remove("pzn-native-search");
    for (const h of list.headers) h.remove();
    for (const [row, saved] of list.items) {
      row.style.order = saved.order;
      row.classList.remove("pzn-row-hidden");
      const number = this.cards.mounts.get(row)?.number;
      if (number) number.hidden = true;
    }
  }

  unwatchDocument(doc: Document): void {
    const state = this.documents.get(doc);
    if (!state) return;
    state.observer?.disconnect();
    state.viewport.release();
    doc.removeEventListener("pointerdown", state.hold, true);
    doc.removeEventListener("click", state.hold, true);
    doc.removeEventListener("wheel", state.cancelHold, true);
    doc.removeEventListener("touchmove", state.cancelHold, true);
    doc.removeEventListener("keydown", state.keyCancel, true);
    for (const [parent, side] of state.sides) this.cleanSide(parent, side);
    for (const [parent, list] of state.lists) this.cleanList(parent, list);
    this.cards.unmountDocument(doc);
    this.documents.delete(doc);
  }

  dispose(): void {
    for (const doc of [...this.documents.keys()]) this.unwatchDocument(doc);
  }
}
