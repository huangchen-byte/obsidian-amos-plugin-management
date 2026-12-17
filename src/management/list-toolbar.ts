import type { PluginData } from "../data";
import { displayAlias, getNote } from "../notes";
import { updateVersionOf } from "../release-notes";
import {
  createNullRecord,
  element,
  setSelectOptions,
  type InstalledManifestInfo,
  type ManagementConfig,
} from "../shared";
import type { PluginCardManager } from "./card-view";
import { STATUS_OPTIONS, optionsSelect, sortSelect } from "./controls";
import { ROW_SELECTOR, groupScopeStat, rowEnabled, sortPlugins } from "./model";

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
  items: Map<HTMLElement, { order: string }>;
}

export interface ListRefreshContext {
  data: PluginData;
  catalog: Map<string, InstalledManifestInfo>;
  updateIndex: Record<string, string> | null;
  cards: PluginCardManager;
  onSearchInput: () => void;
  onOpenGroupManager: () => void;
  onUpdateManagement: (change: (current: ManagementConfig) => ManagementConfig) => void;
}

function createListState(doc: Document, parent: HTMLElement, ctx: ListRefreshContext): ListState | null {
  const root = parent.closest(".setting-group") || parent;
  const nativeSearch = root.querySelector('input[type="search"]')?.closest(".search-input-container");
  if (nativeSearch?.querySelector("input")?.value) return null;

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
  manage.onclick = ctx.onOpenGroupManager;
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
    const activate = () => ctx.onUpdateManagement((v) => ({ ...v, statusFilter: filter }));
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

  search.oninput = ctx.onSearchInput;
  sort.select.onchange = () => ctx.onUpdateManagement((v) => ({ ...v, listSort: sort.select.value }));
  statusSelect.select.onchange = () =>
    ctx.onUpdateManagement((v) => ({ ...v, statusFilter: statusSelect.select.value }));
  groupFilter.select.onchange = () =>
    ctx.onUpdateManagement((v) => ({ ...v, groupFilter: groupFilter.select.value }));

  return {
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
    items: new Map(),
  };
}

/**
 * Mounts and refreshes the community-plugin list toolbar (search, sort, status/group filters, stats)
 * and reorders/filters plugin rows accordingly.
 */
export function refreshListParent(
  doc: Document,
  lists: Map<HTMLElement, ListState>,
  parent: HTMLElement,
  ctx: ListRefreshContext,
): void {
  const { data, catalog, cards } = ctx;
  const m = data.management;
  let list = lists.get(parent);
  if (!list) {
    const created = createListState(doc, parent, ctx);
    if (!created) return;
    list = created;
    lists.set(parent, list);
  }
  if (!parent.contains(list.toolbar)) parent.prepend(list.toolbar);
  list.nativeSearch?.classList.add("pzn-native-search");
  parent.classList.add("pzn-ordered", "pzn-plugin-list");
  parent.closest(".setting-group")?.classList.add("pzn-plugin-list-group");
  list.sort.select.value = m.listSort;

  const updates = ctx.updateIndex ?? createNullRecord<string>();
  const rows = [...parent.children].filter((e): e is HTMLElement => e.matches(ROW_SELECTOR));
  const updateVersions = new Map<HTMLElement, string>();
  let enabledCount = 0;
  for (const row of rows) {
    if (rowEnabled(row)) enabledCount += 1;
    const version = updateVersionOf(row, updates);
    if (version) updateVersions.set(row, version);
  }

  setSelectOptions(list.statusSelect.select, [
    ["all", "全部"],
    ["enabled", `已启用 ${enabledCount}`],
    ["disabled", `已禁用 ${rows.length - enabledCount}`],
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
    const rawAlias = getNote(data, item.id).alias || "";
    const alias = displayAlias(rawAlias, item.name) || rawAlias;
    const description = cards.mounts.get(item.row)?.description?.textContent || "";
    return `${item.name} ${alias} ${description}`.toLowerCase().includes(query);
  };
  const currentList = list;
  const sortable = rows.map((row, index) => {
    if (!currentList.items.has(row)) currentList.items.set(row, { order: row.style.order });
    const id = row.dataset.pluginId || "";
    const mount = cards.mounts.get(row);
    const meta = catalog.get(id);
    return { row, id, name: meta?.name || mount?.originalName || id, ctime: meta?.ctime, mtime: meta?.mtime, index };
  });
  const sorted = sortPlugins(sortable, m.listSort);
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
    const number = cards.mounts.get(item.row)?.number;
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

export function cleanListParent(parent: HTMLElement, list: ListState, cards: PluginCardManager): void {
  parent.classList.remove("pzn-ordered", "pzn-plugin-list");
  parent.closest(".setting-group")?.classList.remove("pzn-plugin-list-group");
  list.toolbar.remove();
  list.nativeSearch?.classList.remove("pzn-native-search");
  for (const [row, saved] of list.items) {
    row.style.order = saved.order;
    row.classList.remove("pzn-row-hidden");
    const number = cards.mounts.get(row)?.number;
    if (number) number.hidden = true;
  }
}
