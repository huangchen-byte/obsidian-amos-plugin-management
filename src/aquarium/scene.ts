import type { AquariumConfig } from "./config";
import { clamp } from "./math";
import { AsciiRenderer } from "./renderer";
import { AquariumSimulation } from "./simulation";

export const AQUARIUM_HOST_CLASS = "amos-aquarium-host";
export const AQUARIUM_CANVAS_CLASS = "amos-aquarium-canvas";

const STEP = 1 / 60;
const MAX_STEPS = 4;
const ZONE_REMEASURE_FRAMES = 45;
const FALLBACK_FONT = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

type Rgb = readonly [number, number, number];

const DARK_VEIL_FALLBACK: Rgb = [30, 30, 30];
const LIGHT_VEIL_FALLBACK: Rgb = [255, 255, 255];

interface Zone {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

function parseRgb(color: string, fallback: Rgb): Rgb {
  const trimmed = color.trim();
  const rgbMatch = /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/i.exec(trimmed);
  if (rgbMatch) {
    return [
      clamp(Math.round(Number(rgbMatch[1])), 0, 255),
      clamp(Math.round(Number(rgbMatch[2])), 0, 255),
      clamp(Math.round(Number(rgbMatch[3])), 0, 255),
    ];
  }
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed);
  if (hexMatch) {
    const hex = hexMatch[1];
    if (hex.length === 3) {
      return [
        Number.parseInt(hex[0] + hex[0], 16),
        Number.parseInt(hex[1] + hex[1], 16),
        Number.parseInt(hex[2] + hex[2], 16),
      ];
    }
    return [
      Number.parseInt(hex.slice(0, 2), 16),
      Number.parseInt(hex.slice(2, 4), 16),
      Number.parseInt(hex.slice(4, 6), 16),
    ];
  }
  return fallback;
}

function rgba(rgb: Rgb, alpha: number): string {
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${clamp(alpha, 0, 1).toFixed(3)})`;
}

/**
 * 绑定在一个空白标签页容器上的背景画布。
 * 负责画布尺寸、主题明暗与遮罩取色、指针交互、固定步长动画循环与绘制。
 */
export class AquariumScene {
  readonly canvas: HTMLCanvasElement;
  readonly simulation: AquariumSimulation;
  readonly renderer: AsciiRenderer;
  private readonly doc: Document;
  private readonly win: Window & typeof globalThis;
  private probe: HTMLElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private raf = 0;
  private lastTime = 0;
  private acc = 0;
  private frameCount = 0;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private zone: Zone | null = null;
  private dark = true;
  private veilRgb: Rgb = DARK_VEIL_FALLBACK;
  private disposed = false;

  private readonly onPointerMove = (e: PointerEvent): void => {
    const rect = this.host.getBoundingClientRect();
    this.simulation.pointer.x = e.clientX - rect.left;
    this.simulation.pointer.y = e.clientY - rect.top;
    this.simulation.pointer.active = true;
  };

  private readonly onPointerDown = (e: PointerEvent): void => {
    const rect = this.host.getBoundingClientRect();
    this.simulation.splash(e.clientX - rect.left, e.clientY - rect.top);
  };

  private readonly onPointerLeave = (): void => {
    this.simulation.pointer.active = false;
  };

  private readonly onVisibilityChange = (): void => {
    this.lastTime = 0;
    this.acc = 0;
  };

  constructor(
    private readonly host: HTMLElement,
    private readonly getConfig: () => AquariumConfig,
    rng?: () => number,
  ) {
    this.doc = host.ownerDocument;
    this.win = (this.doc.defaultView ?? window) as Window & typeof globalThis;
    this.simulation = new AquariumSimulation(rng);
    this.canvas = this.doc.createElement("canvas");
    this.canvas.className = AQUARIUM_CANVAS_CLASS;
    this.canvas.setAttribute("aria-hidden", "true");
    this.renderer = new AsciiRenderer(this.canvas);
  }

  start(): void {
    this.host.classList.add(AQUARIUM_HOST_CLASS);
    this.host.prepend(this.canvas);
    this.probe = this.doc.createElement("span");
    this.probe.className = "amos-aquarium-probe";
    this.probe.setAttribute("aria-hidden", "true");
    this.host.append(this.probe);

    const Observer = this.win.ResizeObserver ?? (typeof ResizeObserver === "function" ? ResizeObserver : null);
    if (Observer) {
      this.resizeObserver = new Observer(() => this.handleResize());
      this.resizeObserver.observe(this.host);
    }

    this.host.addEventListener("pointermove", this.onPointerMove, { passive: true });
    this.host.addEventListener("pointerdown", this.onPointerDown, { passive: true });
    this.host.addEventListener("pointerleave", this.onPointerLeave);
    this.doc.addEventListener("visibilitychange", this.onVisibilityChange);

    this.refreshTheme();
    this.syncConfig();
    this.handleResize();
    this.simulation.warmup(this.isAnimating() ? 2 : 4, STEP);
    this.draw(STEP);
    if (this.isAnimating()) this.scheduleLoop();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelLoop();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.host.removeEventListener("pointermove", this.onPointerMove);
    this.host.removeEventListener("pointerdown", this.onPointerDown);
    this.host.removeEventListener("pointerleave", this.onPointerLeave);
    this.doc.removeEventListener("visibilitychange", this.onVisibilityChange);
    this.canvas.remove();
    this.probe?.remove();
    this.probe = null;
    this.host.classList.remove(AQUARIUM_HOST_CLASS);
    this.simulation.fish.length = 0;
    this.simulation.sharks.length = 0;
    this.simulation.events.length = 0;
  }

  isAnimating(): boolean {
    const config = this.getConfig();
    return config.enabled && !config.paused && !this.prefersReducedMotion();
  }

  /** 配置变化后调用：同步模拟参数，并按「静止画面」状态启停动画循环。 */
  refresh(): void {
    if (this.disposed) return;
    const reseeded = this.syncConfig();
    if (reseeded && !this.isAnimating()) {
      this.simulation.warmup(4, STEP);
    }
    if (this.isAnimating()) {
      this.scheduleLoop();
    } else {
      this.cancelLoop();
      this.draw(STEP);
    }
  }

  /** 主题切换后重新读取明暗模式、界面底色与等宽字体。 */
  refreshTheme(): void {
    if (this.disposed || !this.probe) return;
    const body = this.doc.body;
    const hasDark = body?.classList.contains("theme-dark") ?? false;
    const hasLight = body?.classList.contains("theme-light") ?? false;

    const read = (property: string, name: "backgroundColor" | "fontFamily", fallback: string): string => {
      const probe = this.probe!;
      probe.style.backgroundColor = "";
      probe.style.fontFamily = "";
      probe.style[name] = `var(${property})`;
      const computed = this.win.getComputedStyle(probe)[name];
      return computed || fallback;
    };

    const font = read("--font-monospace", "fontFamily", FALLBACK_FONT) || FALLBACK_FONT;
    this.renderer.setFontFamily(font);

    const rawBg = read("--background-primary", "backgroundColor", "");
    if (hasDark) {
      this.dark = true;
    } else if (hasLight) {
      this.dark = false;
    } else if (rawBg && rawBg !== "transparent" && rawBg !== "rgba(0, 0, 0, 0)") {
      const rgb = parseRgb(rawBg, DARK_VEIL_FALLBACK);
      const luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
      this.dark = luma < 140;
    } else {
      this.dark = true;
    }

    const fallbackBg = this.dark ? DARK_VEIL_FALLBACK : LIGHT_VEIL_FALLBACK;
    this.veilRgb = rawBg && rawBg !== "transparent" && rawBg !== "rgba(0, 0, 0, 0)" ? parseRgb(rawBg, fallbackBg) : fallbackBg;
    this.renderer.setDark(this.dark);

    if (!this.isAnimating()) this.draw(STEP);
  }

  private syncConfig(): boolean {
    const config = this.getConfig();
    this.renderer.setGridScale(config.grid);
    return this.simulation.configure({
      sharkCount: config.sharkCount,
      sharkScale: config.sharkScale,
      fishDensity: config.fishDensity,
      speed: config.speed,
    });
  }

  private prefersReducedMotion(): boolean {
    try {
      return Boolean(this.win.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
    } catch {
      return false;
    }
  }

  private scheduleLoop(): void {
    if (this.raf || this.disposed) return;
    this.lastTime = 0;
    this.acc = 0;
    this.raf = this.win.requestAnimationFrame((time) => this.frame(time));
  }

  private cancelLoop(): void {
    if (this.raf) this.win.cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.lastTime = 0;
    this.acc = 0;
  }

  private frame(time: number): void {
    this.raf = 0;
    if (this.disposed) return;
    if (!this.host.isConnected) return;
    if (!this.isAnimating()) {
      this.draw(STEP);
      return;
    }
    if (this.doc.hidden) {
      this.lastTime = 0;
      this.acc = 0;
      this.raf = this.win.requestAnimationFrame((next) => this.frame(next));
      return;
    }

    const dt = this.lastTime ? Math.min(Math.max(0, (time - this.lastTime) / 1000), 0.25) : STEP;
    this.lastTime = time;
    this.acc += dt;
    let steps = 0;
    while (this.acc >= STEP && steps < MAX_STEPS) {
      this.simulation.step(STEP);
      this.acc -= STEP;
      steps++;
    }
    if (steps === MAX_STEPS) this.acc = 0;

    this.draw(steps > 0 ? steps * STEP : dt);
    this.raf = this.win.requestAnimationFrame((next) => this.frame(next));
  }

  private handleResize(): void {
    const width = Math.max(0, Math.round(this.host.clientWidth));
    const height = Math.max(0, Math.round(this.host.clientHeight));
    const dpr = Math.min(this.win.devicePixelRatio || 1, 2);
    if (width === this.width && height === this.height && dpr === this.dpr) return;
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.renderer.resize(width, height, dpr);
    this.simulation.resize(width, height, this.renderer.cw, this.renderer.ch);
    this.measureZone();
    if (!this.isAnimating()) this.draw(STEP);
  }

  /** 找到空白页中间的按钮区，用于绘制「按钮区遮罩」。 */
  private measureZone(): void {
    const target = this.host.querySelector<HTMLElement>(".empty-state");
    const hostRect = this.host.getBoundingClientRect();
    const rect = target?.getBoundingClientRect();
    if (rect && rect.width > 0 && rect.height > 0) {
      this.zone = {
        cx: rect.left - hostRect.left + rect.width / 2,
        cy: rect.top - hostRect.top + rect.height / 2,
        rx: rect.width / 2 + 90,
        ry: rect.height / 2 + 70,
      };
      return;
    }
    this.zone = this.width > 0 ? { cx: this.width / 2, cy: this.height / 2, rx: 190, ry: 170 } : null;
  }

  draw(dt = STEP): void {
    const ctx = this.renderer.ctx;
    if (!ctx || this.disposed || this.width <= 0 || this.height <= 0) return;
    const config = this.getConfig();
    this.frameCount++;
    if (this.frameCount % ZONE_REMEASURE_FRAMES === 0) this.measureZone();

    this.renderer.setDark(this.dark);
    this.renderer.setGridScale(config.grid);
    this.renderer.render(this.simulation, dt);

    // 界面遮罩：按设定百分比把主题底色铺在海洋之上，保持单层遮罩不叠加
    const veil = clamp(config.veil / 100, 0, 1);
    if (veil > 0) {
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.fillStyle = rgba(this.veilRgb, veil);
      ctx.fillRect(0, 0, this.width, this.height);
    }

    // 按钮区遮罩：在空白页中间按钮周围加强底色遮罩，确保文字清晰
    const buttonVeil = clamp(config.buttonVeil / 100, 0, 1);
    const extra = veil < 1 ? Math.max(0, (buttonVeil - veil) / (1 - veil)) : 0;
    if (extra > 0 && this.zone) {
      const zone = this.zone;
      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.translate(zone.cx, zone.cy);
      ctx.scale(zone.rx, zone.ry);
      const fade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      fade.addColorStop(0, rgba(this.veilRgb, extra));
      fade.addColorStop(0.55, rgba(this.veilRgb, extra));
      fade.addColorStop(1, rgba(this.veilRgb, 0));
      ctx.fillStyle = fade;
      ctx.fillRect(-1, -1, 2, 2);
      ctx.restore();
    }
  }
}
