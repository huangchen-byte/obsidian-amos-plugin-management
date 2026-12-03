import { SORT_MODES } from "../shared/dom";
import { record, type GroupItem, type ManagementConfig } from "../shared/types";

export const ROW_SELECTOR = ".mod-settings .setting-item[data-plugin-id]";
export const SIDE_SELECTOR = '.mod-settings [data-section="community-plugins"]';

export function managementData(raw: unknown): ManagementConfig {
  const value = record(raw) ? raw : {};
  const groups: GroupItem[] = [];
  for (const g of Array.isArray(value.groups) ? value.groups : []) {
    if (
      !record(g) ||
      typeof g.id !== "string" ||
      !/^[a-z0-9-]{1,80}$/.test(g.id) ||
      typeof g.name !== "string" ||
      !g.name.trim() ||
      g.name.length > 30 ||
      g.name.trim() === "未分组" ||
      groups.some((item) => item.id === g.id || item.name === (g.name as string).trim())
    ) {
      continue;
    }
    groups.push({ id: g.id, name: g.name.trim() });
  }
  const assignments: Record<string, string> = Object.create(null);
  if (record(value.assignments)) {
    for (const [id, group] of Object.entries(value.assignments)) {
      if (/^[a-zA-Z0-9_-]+$/.test(id) && typeof group === "string" && groups.some((g) => g.id === group)) {
        assignments[id] = group;
      }
    }
  }
  const statusFilter =
    typeof value.statusFilter === "string" && ["all", "enabled", "disabled", "update"].includes(value.statusFilter)
      ? value.statusFilter
      : value.hideDisabled === true
        ? "enabled"
        : "all";
  const groupFilter =
    value.groupFilter === "all" ||
    value.groupFilter === "" ||
    (typeof value.groupFilter === "string" && groups.some((g) => g.id === value.groupFilter))
      ? (value.groupFilter as string)
      : "all";
  return {
    sidebarSort:
      typeof value.sidebarSort === "string" && SORT_MODES.some(([id]) => id === value.sidebarSort)
        ? value.sidebarSort
        : "default",
    listSort:
      typeof value.listSort === "string" && SORT_MODES.some(([id]) => id === value.listSort)
        ? value.listSort
        : "default",
    grouped: value.grouped === true,
    hideDisabled: statusFilter === "enabled",
    statusFilter,
    groupFilter,
    groups,
    assignments,
    collapsed: [
      ...new Set(
        (Array.isArray(value.collapsed) ? value.collapsed : []).filter(
          (id): id is string => typeof id === "string" && (id === "" || groups.some((g) => g.id === id)),
        ),
      ),
    ],
  };
}

export function sortPlugins<T extends { name: string; mtime?: number | null; index: number }>(
  items: T[],
  mode: string,
): T[] {
  return [...items].sort((a, b) => {
    if (mode === "az" || mode === "za") {
      const result = a.name.localeCompare(b.name, "en", { sensitivity: "base", numeric: true });
      return (mode === "za" ? -result : result) || a.index - b.index;
    }
    if (mode === "new" || mode === "old") {
      const at = Number.isFinite(a.mtime) && (a.mtime ?? 0) > 0;
      const bt = Number.isFinite(b.mtime) && (b.mtime ?? 0) > 0;
      if (at !== bt) return at ? -1 : 1;
      if (at && a.mtime !== b.mtime) return mode === "new" ? b.mtime! - a.mtime! : a.mtime! - b.mtime!;
    }
    return a.index - b.index;
  });
}

export function rowEnabled(row: Element): boolean {
  const toggle = row.querySelector(".setting-item-control .checkbox-container");
  return !toggle || toggle.classList.contains("is-enabled");
}

export function groupScopeStat(
  management: ManagementConfig,
  ids: string[],
): { name: string; count: number } | null {
  const filter = management.groupFilter;
  if (filter === "all") return null;
  const name = filter === "" ? "未分组" : management.groups.find((g) => g.id === filter)?.name;
  if (!name) return null;
  const count = ids.filter((id) => (management.assignments[id] || "") === filter).length;
  return { name, count };
}

export function applyGroupChange(current: ManagementConfig, id: string | null, name: string | null): ManagementConfig {
  const m = managementData(current);
  if (id !== null && !m.groups.some((g) => g.id === id)) {
    throw new Error("分组已不存在，请重新打开管理窗口。");
  }
  if (name === null) {
    m.groups = m.groups.filter((g) => g.id !== id);
  } else {
    const clean = name.trim();
    if (!clean || clean.length > 30 || clean === "未分组") {
      throw new Error("请填写 1–30 字的分组名称，不能使用“未分组”。");
    }
    if (m.groups.some((g) => g.id !== id && g.name === clean)) {
      throw new Error("分组名称已存在。");
    }
    if (id === null) {
      m.groups.push({ id: `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`, name: clean });
    } else {
      m.groups = m.groups.map((g) => (g.id === id ? { ...g, name: clean } : g));
    }
  }
  return managementData(m);
}

export function applyGroupMove(current: ManagementConfig, id: string, delta: number): ManagementConfig {
  const m = managementData(current);
  const index = m.groups.findIndex((g) => g.id === id);
  if (index < 0) throw new Error("分组已不存在，请重新打开管理窗口。");
  const target = index + delta;
  if (target < 0 || target >= m.groups.length) return m;
  const groups = [...m.groups];
  const [moved] = groups.splice(index, 1);
  groups.splice(target, 0, moved);
  return managementData({ ...m, groups });
}
