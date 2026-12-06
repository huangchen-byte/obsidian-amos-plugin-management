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
import type { SettingsPanelContext } from "./types";

export function renderWindowPanel(panel: HTMLElement, ctx: SettingsPanelContext): void {
  const doc = panel.ownerDocument;
  const plugin = ctx.owner;

  const createNumberInput = (parent: HTMLElement, value: number, min: number, max: number) => {
    const el = element(doc, "input");
    el.type = "number";
    el.min = String(min);
    el.max = String(max);
    el.step = "10";
    el.value = String(value);
    parent.append(el);
    return el;
  };

  /* 卡片 1：窗口尺寸记忆 */
  const memoryCard = ctx.card(
    panel,
    "窗口尺寸记忆",
    "拖动设置窗口后自动记住尺寸与位置，下次打开直接恢复；下方默认值用于首次打开或重置记忆之后。",
  );
  const widthSetting = new Setting(memoryCard.body)
    .setName("默认宽度（px）")
    .setDesc(`首次打开或重置记忆后生效（范围 400–7680 px，默认 ${WINDOW_DEFAULTS.defaultWidth} px）`);
  const widthInput = createNumberInput(widthSetting.controlEl, plugin.windowConfig.defaultWidth, 400, 7680);

  const heightSetting = new Setting(memoryCard.body)
    .setName("默认高度（px）")
    .setDesc(`首次打开或重置记忆后生效（范围 300–4320 px，默认 ${WINDOW_DEFAULTS.defaultHeight} px）`);
  const heightInput = createNumberInput(heightSetting.controlEl, plugin.windowConfig.defaultHeight, 300, 4320);

  const commitSize = () =>
    plugin
      .saveWindowConfig({
        defaultWidth: clampNumber(widthInput.value, 400, 7680, WINDOW_DEFAULTS.defaultWidth),
        defaultHeight: clampNumber(heightInput.value, 300, 4320, WINDOW_DEFAULTS.defaultHeight),
      })
      .then(() => {
        widthInput.value = String(plugin.windowConfig.defaultWidth);
        heightInput.value = String(plugin.windowConfig.defaultHeight);
      })
      .catch((error: Error) => new Notice(`保存失败：${error.message}`));

  widthInput.addEventListener("change", () => void commitSize());
  heightInput.addEventListener("change", () => void commitSize());

  const memorySetting = new Setting(memoryCard.body).setName("当前记忆尺寸");
  memorySetting.settingEl.classList.add("pzn-window-memory");
  const refreshRemembered = () => {
    const size = plugin.rememberedWindowSize();
    memorySetting.setDesc(`当前已记忆：${size.width} × ${size.height} px`);
  };
  refreshRemembered();
  memorySetting.addButton((b) =>
    b.setButtonText("重置为默认").onClick(() => {
      plugin.resetSettingsWindowMemory();
      refreshRemembered();
    }),
  );

  /* 卡片 2：内容与导航宽度 */
  const layoutCard = ctx.card(
    panel,
    "内容与导航宽度",
    "调节设置窗口内容区与左侧导航栏宽度，改动即时生效；选择「官方默认」时不注入额外样式。",
  );

  new Setting(layoutCard.body)
    .setName("内容宽度")
    .setDesc("控制设置页面主体区域的最大宽度档位")
    .addDropdown((d) =>
      d
        .addOption("full", "全宽 100%（默认）")
        .addOption("follow", "跟随窗口 90%")
        .addOption("default", "官方默认 700px 居中")
        .setValue(plugin.windowConfig.contentWidth)
        .onChange((value) => {
          void plugin.saveWindowConfig({ contentWidth: value as WindowConfig["contentWidth"] });
        }),
    );

  let sliderSetting!: Setting;
  let range!: HTMLInputElement;
  let sliderValue!: HTMLElement;

  const fillPercent = () =>
    `${Math.round(((Number(range.value) - NAV_WIDTH_MIN) / (NAV_WIDTH_MAX - NAV_WIDTH_MIN)) * 100)}%`;

  const syncSlider = () => {
    const custom = plugin.windowConfig.navMode === "custom";
    sliderSetting.settingEl.dataset.disabled = String(!custom);
    range.disabled = !custom;
    range.value = String(plugin.windowConfig.navWidthPx);
    sliderValue.textContent = `${plugin.windowConfig.navWidthPx}px`;
    range.style.setProperty("--pzn-slider-fill", fillPercent());
  };

  new Setting(layoutCard.body)
    .setName("左侧导航宽度")
    .setDesc("控制设置窗口左侧导航栏的宽度模式")
    .addDropdown((d) =>
      d
        .addOption("custom", "自定义宽度（默认，滑块调节）")
        .addOption("follow", "跟随窗口 25%（无封顶）")
        .addOption("official", "官方默认（封顶 250px）")
        .setValue(plugin.windowConfig.navMode)
        .onChange((value) => {
          void plugin.saveWindowConfig({ navMode: value as WindowConfig["navMode"] });
          syncSlider();
        }),
    );

  sliderSetting = new Setting(layoutCard.body)
    .setName("自定义左栏宽度")
    .setDesc("仅「自定义宽度」可用，拖动即时预览，松手自动保存（210–420px）");
  const sliderRow = element(doc, "div", "pzn-slider-row");
  range = element(doc, "input", "pzn-slider");
  range.type = "range";
  range.min = String(NAV_WIDTH_MIN);
  range.max = String(NAV_WIDTH_MAX);
  range.step = String(NAV_WIDTH_STEP);
  range.value = String(plugin.windowConfig.navWidthPx);
  range.setAttribute("aria-label", "左侧导航宽度");
  sliderValue = element(doc, "span", "pzn-slider-value", `${plugin.windowConfig.navWidthPx}px`);
  sliderRow.append(range, sliderValue);
  sliderSetting.controlEl.append(sliderRow);

  syncSlider();
  range.addEventListener("input", () => {
    const px = clampNumber(range.value, NAV_WIDTH_MIN, NAV_WIDTH_MAX, plugin.windowConfig.navWidthPx);
    sliderValue.textContent = `${px}px`;
    range.style.setProperty("--pzn-slider-fill", fillPercent());
    plugin.windowConfig.navWidthPx = px;
    plugin.applyWindowChrome(true);
  });
  range.addEventListener("change", () => {
    void plugin.saveWindowConfig({ navWidthPx: plugin.windowConfig.navWidthPx });
  });

  layoutCard.body.append(
    element(doc, "p", "pzn-card-note", "宽度档位通过向窗口注入样式类与 CSS 变量生效，需配合 Amos 美化包等对应 CSS 片段使用。"),
  );
}
