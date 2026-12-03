export const SORT_MODES: Array<[string, string]> = [
  ["default", "默认顺序"],
  ["az", "原名 A → Z"],
  ["za", "原名 Z → A"],
  ["new", "插件更新时间：最新优先"],
  ["old", "插件更新时间：最早优先"],
];

export const STATUS_OPTIONS: Array<[string, string]> = [
  ["all", "全部"],
  ["enabled", "已启用"],
  ["disabled", "已禁用"],
  ["update", "待更新"],
];

export function element<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className = "",
  text = "",
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function setSelectOptions(select: HTMLSelectElement, options: Array<[string, string]>): void {
  select.replaceChildren();
  for (const [value, text] of options) {
    const option = element(select.ownerDocument, "option", "", text);
    option.value = value;
    select.append(option);
  }
}

export function optionsSelect(doc: Document, label: string, options: Array<[string, string]>) {
  const wrapper = element(doc, "label", "pzn-sort-label");
  wrapper.append(element(doc, "span", "pzn-filter-key", label));
  const select = element(doc, "select", "dropdown");
  setSelectOptions(select, options);
  wrapper.append(select);
  return { wrapper, select };
}

export function sortSelect(doc: Document, label: string) {
  const wrapper = element(doc, "label", "pzn-sort-label", label);
  const select = element(doc, "select", "dropdown");
  for (const [value, text] of SORT_MODES) {
    const option = element(doc, "option", "", text);
    option.value = value;
    select.append(option);
  }
  wrapper.append(select);
  return { wrapper, select };
}

export function formatDate(ms: number | null | undefined): string {
  if (!Number.isFinite(ms) || (ms ?? 0) <= 0) return "—";
  const date = new Date(ms!);
  if (Number.isNaN(date.getTime())) return "—";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())}`;
}
