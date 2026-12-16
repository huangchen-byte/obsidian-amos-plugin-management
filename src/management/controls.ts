import { element, setSelectOptions } from "../shared";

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

export function optionsSelect(doc: Document, label: string, options: Array<[string, string]>) {
  const wrapper = element(doc, "label", "pzn-filter-label");
  wrapper.append(element(doc, "span", "pzn-filter-key", label));
  const select = element(doc, "select", "dropdown");
  setSelectOptions(select, options);
  wrapper.append(select);
  return { wrapper, select };
}

export function sortSelect(doc: Document, label: string) {
  const wrapper = element(doc, "label", "pzn-sort-label", label);
  const select = element(doc, "select", "dropdown");
  setSelectOptions(select, SORT_MODES);
  wrapper.append(select);
  return { wrapper, select };
}
