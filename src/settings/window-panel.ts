import { Notice, Setting } from "obsidian";
import { element } from "../shared/dom";
import type { WindowConfig } from "../shared/types";
import {
  NAV_WIDTH_MAX,
  NAV_WIDTH_MIN,
  NAV_WIDTH_STEP,
  WINDOW_DEFAULTS,
  clampNumber,
} from "../window-chrome";
import type { SettingsTabHost } from "./types";

export function renderWindowPanel(panel: HTMLElement, plugin: SettingsTabHost): void {
  const doc = panel.ownerDocument;
  const stack = element(doc, "div", "pzn-window-cards");
  panel.append(stack);

  const card = (title: string, desc: string) => {
    const box = element(doc, "div", "pzn-card");
    new Setting(box).setName(title).setHeading();
    if (desc) box.append(element(doc, "p", "pzn-muted", desc));
    stack.append(box);
    return box;
  };
  const fields = (parent: HTMLElement) => {
    const grid = element(doc, "div", "pzn-form-fields");
    parent.append(grid);
    const field = (text: string, control: HTMLElement) => {
      const label = element(doc, "label", "pzn-field");
      label.append(element(doc, "span", "pzn-field-name", text), control);
      grid.append(label);
      return label;
    };
    return { grid, field };
  };
  const select = (value: string, options: Array<[string, string]>) => {
    const el = element(doc, "select", "dropdown");
    for (const [id, text] of options) {
      const option = element(doc, "option", "", text);
      option.value = id;
      el.append(option);
    }
    el.value = value;
    return el;
  };
  const number = (value: number, min: number, max: number) => {
    const el = element(doc, "input");
    el.type = "number";
    el.min = String(min);
    el.max = String(max);
    el.step = "10";
    el.value = String(value);
    return el;
  };

  /* 卡片 1：尺寸记忆 */
  const memory = card("窗口尺寸记忆", "记住拖动后的窗口大小与位置，下次打开设置直接恢复；首次使用按下面的宽高预置。");
  const { field } = fields(memory);
  const width = number(plugin.windowConfig.defaultWidth, 400, 7680);
  const height = number(plugin.windowConfig.defaultHeight, 300, 4320);
  field("默认宽度（px）", width);
  field("默认高度（px）", height);
  const commitSize = () =>
    plugin
      .saveWindowConfig({
        defaultWidth: clampNumber(width.value, 400, 7680, WINDOW_DEFAULTS.defaultWidth),
        defaultHeight: clampNumber(height.value, 300, 4320, WINDOW_DEFAULTS.defaultHeight),
      })
      .then(() => {
        width.value = String(plugin.windowConfig.defaultWidth);
        height.value = String(plugin.windowConfig.defaultHeight);
      })
      .catch((error: Error) => new Notice(`保存失败：${error.message}`));
  width.addEventListener("change", () => void commitSize());
  height.addEventListener("change", () => void commitSize());
  const memoryRow = element(doc, "div", "pzn-window-actions");
  const remembered = element(doc, "span", "pzn-muted", "");
  const refreshRemembered = () => {
    const size = plugin.rememberedWindowSize();
    remembered.textContent = `当前记忆 ${size.width} × ${size.height}`;
  };
  refreshRemembered();
  const reset = element(doc, "button", "pzn-text-button", "重置为默认");
  reset.type = "button";
  reset.addEventListener("click", () => {
    plugin.resetSettingsWindowMemory();
    refreshRemembered();
  });
  memoryRow.append(remembered, reset);
  memory.append(memoryRow);

  /* 卡片 2：界面优化 */
  const optimize = card("界面优化", "内容区与左侧导航的宽度档位；「官方默认」不覆盖任何样式。");
  const optimizeFields = fields(optimize);
  const contentWidth = select(plugin.windowConfig.contentWidth, [
    ["follow", "跟随窗口 90%（推荐）"],
    ["full", "全宽 100%"],
    ["default", "官方默认 700px 居中"],
  ]);
  contentWidth.addEventListener("change", () => {
    void plugin.saveWindowConfig({ contentWidth: contentWidth.value as WindowConfig["contentWidth"] });
  });
  optimizeFields.field("内容宽度", contentWidth);
  const navMode = select(plugin.windowConfig.navMode, [
    ["custom", "自定义宽度（拖动滑块）"],
    ["follow", "跟随窗口 25%（无封顶）"],
    ["official", "官方默认（封顶 250px）"],
  ]);
  optimizeFields.field("左侧导航宽度", navMode);

  const sliderField = element(doc, "label", "pzn-field pzn-field-wide");
  sliderField.append(element(doc, "span", "pzn-field-name", "左栏宽度"));
  const sliderRow = element(doc, "div", "pzn-slider-row");
  const range = element(doc, "input", "pzn-slider");
  range.type = "range";
  range.min = String(NAV_WIDTH_MIN);
  range.max = String(NAV_WIDTH_MAX);
  range.step = String(NAV_WIDTH_STEP);
  range.value = String(plugin.windowConfig.navWidthPx);
  range.setAttribute("aria-label", "左侧导航宽度");
  const value = element(doc, "span", "pzn-slider-value", `${plugin.windowConfig.navWidthPx}px`);
  sliderRow.append(range, value);
  sliderField.append(sliderRow);
  optimizeFields.grid.append(sliderField);
  const fillPercent = () =>
    `${Math.round(((Number(range.value) - NAV_WIDTH_MIN) / (NAV_WIDTH_MAX - NAV_WIDTH_MIN)) * 100)}%`;
  const syncSlider = () => {
    const custom = plugin.windowConfig.navMode === "custom";
    sliderField.dataset.disabled = String(!custom);
    range.disabled = !custom;
    range.value = String(plugin.windowConfig.navWidthPx);
    value.textContent = `${plugin.windowConfig.navWidthPx}px`;
    range.style.setProperty("--pzn-slider-fill", fillPercent());
  };
  syncSlider();
  navMode.addEventListener("change", () => {
    void plugin.saveWindowConfig({ navMode: navMode.value as WindowConfig["navMode"] });
    syncSlider();
  });
  range.addEventListener("input", () => {
    const px = clampNumber(range.value, NAV_WIDTH_MIN, NAV_WIDTH_MAX, plugin.windowConfig.navWidthPx);
    value.textContent = `${px}px`;
    range.style.setProperty("--pzn-slider-fill", fillPercent());
    plugin.windowConfig.navWidthPx = px;
    plugin.applyWindowChrome(true);
  });
  range.addEventListener("change", () => {
    void plugin.saveWindowConfig({ navWidthPx: plugin.windowConfig.navWidthPx });
  });

  optimize.append(
    element(
      doc,
      "p",
      "pzn-muted pzn-small",
      "原 Amos Toolkit 的「设置窗口尺寸记忆」与「界面优化」已并入这里；MCP 样式探测服务已下线。",
    ),
  );
}
