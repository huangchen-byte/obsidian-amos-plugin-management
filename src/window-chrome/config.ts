import { record, type WindowConfig } from "../shared/types";

export const WINDOW_DEFAULTS = Object.freeze({
  defaultWidth: 1200,
  defaultHeight: 850,
  contentWidth: "full" as const,
  navMode: "custom" as const,
  navWidthPx: 260,
});

export const CONTENT_WIDTH_CLASSES: Record<string, string | null> = {
  follow: "amos-settings-width-follow",
  full: "amos-settings-width-full",
  default: null,
};

export const NAV_MODE_CLASSES: Record<string, string | null> = {
  custom: "amos-settings-nav-custom",
  follow: "amos-settings-nav-follow",
  official: null,
};

export const NAV_WIDTH_MIN = 210;
export const NAV_WIDTH_MAX = 420;
export const NAV_WIDTH_STEP = 10;
export const SETTINGS_MEMORY_KEY = "amos-settings-window";
export const WINDOW_VARS_STYLE_ID = "pzn-settings-window-vars";

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "string" ? Number.parseFloat(value) : typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function windowData(raw: unknown): WindowConfig {
  const value = record(raw) ? raw : {};
  return {
    defaultWidth: clampNumber(value.defaultWidth, 400, 7680, WINDOW_DEFAULTS.defaultWidth),
    defaultHeight: clampNumber(value.defaultHeight, 300, 4320, WINDOW_DEFAULTS.defaultHeight),
    contentWidth:
      typeof value.contentWidth === "string" && Object.hasOwn(CONTENT_WIDTH_CLASSES, value.contentWidth)
        ? (value.contentWidth as WindowConfig["contentWidth"])
        : WINDOW_DEFAULTS.contentWidth,
    navMode:
      typeof value.navMode === "string" && Object.hasOwn(NAV_MODE_CLASSES, value.navMode)
        ? (value.navMode as WindowConfig["navMode"])
        : WINDOW_DEFAULTS.navMode,
    navWidthPx: clampNumber(value.navWidthPx, NAV_WIDTH_MIN, NAV_WIDTH_MAX, WINDOW_DEFAULTS.navWidthPx),
  };
}

export function clearChromeClasses(body: HTMLElement | null | undefined): void {
  if (!body) return;
  for (const cls of [...body.classList]) {
    if (cls.startsWith("amos-settings-width-") || cls.startsWith("amos-settings-nav-")) body.classList.remove(cls);
  }
}

function findNavWidthStyles(doc: Document): Element[] {
  if (typeof doc.querySelectorAll === "function") {
    const found = [...doc.querySelectorAll(`#${WINDOW_VARS_STYLE_ID}`)];
    if (found.length) return found;
  }
  if (typeof doc.getElementById === "function") {
    const single = doc.getElementById(WINDOW_VARS_STYLE_ID);
    if (single) return [single];
  }
  return [];
}

export function applyNavWidthVar(doc: Document | null | undefined, px: number | null): void {
  if (!doc) return;
  const existing = findNavWidthStyles(doc);
  if (px === null) {
    for (const node of existing) node.remove();
    return;
  }
  const css = `:root { --amos-settings-nav-width: ${px}px; }`;
  if (existing.length) {
    const [first, ...duplicates] = existing;
    for (const dup of duplicates) dup.remove();
    if (first.textContent !== css) first.textContent = css;
    return;
  }
  if (typeof doc.createElement !== "function") return;
  const style = doc.createElement("style");
  style.id = WINDOW_VARS_STYLE_ID;
  style.textContent = css;
  doc.head?.append(style);
}
