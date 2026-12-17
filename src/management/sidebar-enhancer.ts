import type { PluginData } from "../data";
import { displayAlias, getNote } from "../notes";
import { element, type InstalledManifestInfo } from "../shared";
import { sortPlugins } from "./model";

export interface SideItemMeta {
  order: string;
  title: Element;
  number: HTMLElement;
  alias: HTMLElement;
  haystack?: string;
}

export interface SideState {
  filter: HTMLElement;
  input: HTMLInputElement;
  items: Map<HTMLElement, SideItemMeta>;
}

export interface SidebarRefreshContext {
  data: PluginData;
  catalog: Map<string, InstalledManifestInfo>;
  sidebarSort: string;
  onSearchInput: () => void;
}

/**
 * Mounts and refreshes the sidebar search input, item numbering, Chinese aliases, and sorting.
 */
export function refreshSideParent(
  doc: Document,
  sides: Map<HTMLElement, SideState>,
  parent: HTMLElement,
  ctx: SidebarRefreshContext,
): void {
  let side = sides.get(parent);
  if (!side) {
    const filter = element(doc, "div", "pzn-side-search pzn-manager");
    const input = element(doc, "input");
    input.type = "search";
    input.placeholder = "搜索插件…";
    input.setAttribute("aria-label", "搜索侧栏插件");
    const label = element(doc, "span", "pzn-sr-only", "搜索侧栏插件");
    filter.append(label, input);
    input.oninput = ctx.onSearchInput;
    side = { filter, input, items: new Map() };
    sides.set(parent, side);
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
    const note = getNote(ctx.data, id);
    const meta = ctx.catalog.get(id);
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
  const currentSide = side;
  sortPlugins(sortable, ctx.sidebarSort).forEach(({ item }, index) => {
    item.style.order = String(index);
    const savedItem = currentSide.items.get(item);
    if (savedItem) savedItem.number.textContent = String(index + 1).padStart(2, "0");
  });
  const sideQuery = side.input.value.trim().toLowerCase();
  for (const [item, saved] of side.items) {
    item.classList.toggle("pzn-side-hidden", Boolean(sideQuery) && !(saved.haystack || "").includes(sideQuery));
  }
}

export function cleanSideParent(parent: HTMLElement, side: SideState): void {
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
