import { isRecord } from "../shared";

/** 空白标签页背景鲨鱼的持久化配置。百分比类字段保存 0–100 的数值，倍率类字段保存小数。 */
export interface AquariumConfig {
  /** 是否启用背景 */
  enabled: boolean;
  /** 界面遮罩（%）：越大海水越淡，界面文字越清楚 */
  veil: number;
  /** 按钮区遮罩（%）：空白页中间按钮区域的遮罩浓度 */
  buttonVeil: number;
  /** 鲨鱼数量，0 表示只留海水与鱼群 */
  sharkCount: number;
  /** 鲨鱼体型倍率 */
  sharkScale: number;
  /** 鱼群密度（%），0 表示没有小鱼 */
  fishDensity: number;
  /** 整体时间流速倍率 */
  speed: number;
  /** 背景网格线浓度倍率，0 表示去掉网格 */
  grid: number;
  /** 静止画面：不播放动画，只保留一帧 */
  paused: boolean;
}

export const AQUARIUM_DEFAULTS: Readonly<AquariumConfig> = Object.freeze({
  enabled: true,
  veil: 40,
  buttonVeil: 88,
  sharkCount: 6,
  sharkScale: 1,
  fishDensity: 45,
  speed: 1,
  grid: 1,
  paused: false,
});

export interface NumericLimit {
  min: number;
  max: number;
  step: number;
  decimals: number;
}

export const AQUARIUM_LIMITS = Object.freeze({
  veil: { min: 0, max: 100, step: 1, decimals: 0 },
  buttonVeil: { min: 0, max: 100, step: 1, decimals: 0 },
  sharkCount: { min: 0, max: 12, step: 1, decimals: 0 },
  sharkScale: { min: 0.4, max: 2, step: 0.05, decimals: 2 },
  fishDensity: { min: 0, max: 100, step: 1, decimals: 0 },
  speed: { min: 0.2, max: 3, step: 0.05, decimals: 2 },
  grid: { min: 0, max: 3, step: 0.05, decimals: 2 },
} satisfies Record<string, NumericLimit>);

export type AquariumNumericKey = keyof typeof AQUARIUM_LIMITS;

export function clampAquariumValue(key: AquariumNumericKey, value: unknown): number {
  const limit: NumericLimit = AQUARIUM_LIMITS[key];
  const fallback = AQUARIUM_DEFAULTS[key];
  const n = typeof value === "string" ? Number.parseFloat(value) : typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  const factor = 10 ** limit.decimals;
  return Math.min(limit.max, Math.max(limit.min, Math.round(n * factor) / factor));
}

/** 把任意输入整理成合法配置；缺失或非法字段回落到默认值，保证旧版 data.json 可安全加载。 */
export function aquariumData(raw: unknown): AquariumConfig {
  const value = isRecord(raw) ? raw : {};
  return {
    enabled: typeof value.enabled === "boolean" ? value.enabled : AQUARIUM_DEFAULTS.enabled,
    veil: clampAquariumValue("veil", value.veil),
    buttonVeil: clampAquariumValue("buttonVeil", value.buttonVeil),
    sharkCount: clampAquariumValue("sharkCount", value.sharkCount),
    sharkScale: clampAquariumValue("sharkScale", value.sharkScale),
    fishDensity: clampAquariumValue("fishDensity", value.fishDensity),
    speed: clampAquariumValue("speed", value.speed),
    grid: clampAquariumValue("grid", value.grid),
    paused: typeof value.paused === "boolean" ? value.paused : AQUARIUM_DEFAULTS.paused,
  };
}
