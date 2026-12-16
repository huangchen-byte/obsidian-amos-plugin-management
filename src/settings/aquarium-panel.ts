import { Notice, Setting } from "obsidian";
import {
  AQUARIUM_DEFAULTS,
  AQUARIUM_LIMITS,
  clampAquariumValue,
  type AquariumConfig,
  type AquariumNumericKey,
} from "../aquarium";
import { element } from "../shared";
import type { SettingsPanelContext } from "./types";

interface SliderSpec {
  key: AquariumNumericKey;
  name: string;
  desc: string;
  format: (value: number) => string;
}

const percent = (value: number): string => `${Math.round(value)}%`;
const times = (value: number): string => `${value.toFixed(2)}×`;
const count = (value: number): string => String(Math.round(value));

const SLIDERS: SliderSpec[] = [
  { key: "veil", name: "界面遮罩", desc: "越大海水越淡、文字越清楚；越小鲨鱼越明显（默认 40%）。", format: percent },
  {
    key: "buttonVeil",
    name: "按钮区遮罩",
    desc: "空白页中间按钮列表周围的遮罩浓度，太小会影响按钮文字的可读性。",
    format: percent,
  },
  {
    key: "sharkCount",
    name: "鲨鱼数量",
    desc: "0 表示只留海水与鱼群；默认 6 条，超过 8 条后会继续加入更多不同体型的种类。",
    format: count,
  },
  { key: "sharkScale", name: "鲨鱼体型", desc: "相对默认体长的倍率。", format: times },
  { key: "fishDensity", name: "鱼群密度", desc: "0 表示没有小鱼，只有鲨鱼；45 与原始版本相当。", format: percent },
  { key: "speed", name: "游速", desc: "整体时间流速，1 是原始速度。", format: times },
  { key: "grid", name: "网格浓度", desc: "背景网格线的明显程度，0 表示完全去掉。", format: times },
];

export function renderAquariumPanel(panel: HTMLElement, ctx: SettingsPanelContext): void {
  const doc = panel.ownerDocument;
  const plugin = ctx.owner;
  const card = ctx.card(
    panel,
    "背景鲨鱼",
    "在空白标签页（没有打开笔记时）的背景中游动 ASCII 鲨鱼与鱼群。改动即时生效，不需要重载 Obsidian。",
  );

  const sliderSettings: Setting[] = [];
  const sliderInputs: HTMLInputElement[] = [];
  const syncDisabled = () => {
    const enabled = plugin.data.aquarium.enabled;
    for (const setting of sliderSettings) setting.settingEl.dataset.disabled = String(!enabled);
    for (const input of sliderInputs) input.disabled = !enabled;
  };
  const save = (patch: Partial<AquariumConfig>) =>
    plugin.saveAquariumConfig(patch).catch((error: Error) => new Notice(`保存失败：${error.message}`));

  const renderSlider = (spec: SliderSpec) => {
    const limit = AQUARIUM_LIMITS[spec.key];
    const setting = new Setting(card.body).setName(spec.name).setDesc(spec.desc);
    setting.settingEl.dataset.aquariumKey = spec.key;
    const row = element(doc, "div", "pzn-slider-row");
    const range = element(doc, "input", "pzn-slider");
    range.type = "range";
    range.min = String(limit.min);
    range.max = String(limit.max);
    range.step = String(limit.step);
    range.value = String(plugin.data.aquarium[spec.key]);
    range.setAttribute("aria-label", spec.name);
    const output = element(doc, "span", "pzn-slider-value", spec.format(plugin.data.aquarium[spec.key]));
    const paint = () => {
      const value = clampAquariumValue(spec.key, range.value);
      output.textContent = spec.format(value);
      const fill = Math.round(((value - limit.min) / (limit.max - limit.min)) * 100);
      range.style.setProperty("--pzn-slider-fill", `${fill}%`);
      return value;
    };
    paint();
    range.addEventListener("input", () => plugin.previewAquariumConfig({ [spec.key]: paint() }));
    range.addEventListener("change", () => void save({ [spec.key]: paint() }));
    row.append(range, output);
    setting.controlEl.append(row);
    sliderSettings.push(setting);
    sliderInputs.push(range);
  };

  const renderRows = () => {
    card.body.replaceChildren();
    sliderSettings.length = 0;
    sliderInputs.length = 0;

    new Setting(card.body)
      .setName("启用背景")
      .setDesc("关掉后画面恢复成默认外观，设置会保留。")
      .addToggle((toggle) =>
        toggle.setValue(plugin.data.aquarium.enabled).onChange((value: boolean) => {
          plugin.previewAquariumConfig({ enabled: value });
          syncDisabled();
          void save({ enabled: value });
        }),
      );

    for (const spec of SLIDERS) renderSlider(spec);
    syncDisabled();

    new Setting(card.body)
      .setName("静止画面")
      .setDesc("不播放动画，只保留一帧。省电，也适合截图。")
      .addToggle((toggle) =>
        toggle.setValue(plugin.data.aquarium.paused).onChange((value: boolean) => {
          plugin.previewAquariumConfig({ paused: value });
          void save({ paused: value });
        }),
      );

    new Setting(card.body)
      .setName("恢复默认")
      .setDesc("把以上所有选项恢复为初始值。")
      .addButton((button) =>
        button.setButtonText("恢复默认").onClick(() => {
          plugin.previewAquariumConfig({ ...AQUARIUM_DEFAULTS });
          void save({ ...AQUARIUM_DEFAULTS }).then(renderRows);
        }),
      );
  };
  renderRows();
}
