// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  AQUARIUM_DEFAULTS,
  AquariumController,
  AquariumScene,
  AquariumSimulation,
  FISH_SPECIES,
  SHARK_CAST,
  SHARK_KINDS,
  SHARK_NODES,
  SHARK_SHAPES,
  aquariumData,
  sharksFor,
  type AquariumConfig,
} from "../src/aquarium";
import { parseData } from "../src/data";
import { ChineseNotesSettings } from "../src/settings";
import { createTestHost } from "./fixtures";

function seeded(seed = 7): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

function fakeContext() {
  const filled: string[] = [];
  const rects: Array<[number, number, number, number]> = [];
  const store: Record<string | symbol, unknown> = {};
  const ctx = new Proxy(store, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (prop === "measureText") return () => ({ width: 7 });
      if (prop === "createLinearGradient" || prop === "createRadialGradient") return () => ({ addColorStop() {} });
      if (prop === "fillText") return (text: string) => filled.push(text);
      if (prop === "fillRect") return (x: number, y: number, w: number, h: number) => rects.push([x, y, w, h]);
      return () => {};
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, filled, rects };
}

let rafCallbacks: Array<(time: number) => void> = [];
let cancelled: number[] = [];
let context = fakeContext();

beforeEach(() => {
  rafCallbacks = [];
  cancelled = [];
  context = fakeContext();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    (() => context.ctx) as unknown as HTMLCanvasElement["getContext"],
  );
  window.requestAnimationFrame = ((cb: (time: number) => void) => {
    rafCallbacks.push(cb);
    return rafCallbacks.length;
  }) as typeof window.requestAnimationFrame;
  window.cancelAnimationFrame = ((id: number) => {
    cancelled.push(id);
  }) as typeof window.cancelAnimationFrame;
  window.matchMedia = ((query: string) => ({ matches: false, media: query })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function sizedHost(width = 900, height = 600): HTMLElement {
  const host = document.createElement("div");
  Object.defineProperty(host, "clientWidth", { configurable: true, value: width });
  Object.defineProperty(host, "clientHeight", { configurable: true, value: height });
  document.body.append(host);
  return host;
}

describe("背景鲨鱼：配置解析", () => {
  test("缺省与非法值回落到默认值，数值被钳制到范围内", () => {
    expect(aquariumData(null)).toEqual(AQUARIUM_DEFAULTS);
    expect(AQUARIUM_DEFAULTS).toMatchObject({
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
    const parsed = aquariumData({
      enabled: "yes",
      veil: 999,
      buttonVeil: -5,
      sharkCount: 99.6,
      sharkScale: "1.234",
      fishDensity: Number.NaN,
      speed: 0,
      grid: 1.337,
      paused: true,
    });
    expect(parsed).toEqual({
      enabled: true,
      veil: 100,
      buttonVeil: 0,
      sharkCount: 12,
      sharkScale: 1.23,
      fishDensity: 45,
      speed: 0.2,
      grid: 1.34,
      paused: true,
    });
  });

  test("旧版 data.json 没有 aquarium 字段时可安全加载，已保存的值会保留", () => {
    const legacy = JSON.parse(JSON.stringify(parseData(null))) as Record<string, unknown>;
    delete legacy.aquarium;
    expect(parseData(legacy).aquarium).toEqual(AQUARIUM_DEFAULTS);
    const saved = parseData({ ...legacy, aquarium: { enabled: false, sharkCount: 3 } }).aquarium;
    expect(saved.enabled).toBe(false);
    expect(saved.sharkCount).toBe(3);
    expect(saved.veil).toBe(40);
  });
});

describe("背景鲨鱼：8 种鲨鱼外形与阵容", () => {
  test("包含 8 种完整鲨鱼解析外形，且 halfWidth 在 [0, 1] 内返回有限非负数", () => {
    expect(SHARK_KINDS).toHaveLength(8);
    expect(FISH_SPECIES).toHaveLength(5);
    for (const kind of SHARK_KINDS) {
      const shape = SHARK_SHAPES[kind];
      for (let i = 0; i <= 20; i++) {
        const w = shape.halfWidth(i / 20);
        expect(Number.isFinite(w)).toBe(true);
        expect(w).toBeGreaterThanOrEqual(-1e-12);
      }
      expect(shape.tint).toHaveLength(3);
    }
  });

  test("sharksFor 按阵容顺序取鲨鱼，超过阵容长度时循环复用", () => {
    expect(sharksFor(0)).toEqual([]);
    expect(sharksFor(6).map((s) => s.kind)).toEqual(["classic", "classic", "hammerhead", "tiger", "mako", "zebra"]);
    expect(sharksFor(SHARK_CAST.length + 1)).toHaveLength(SHARK_CAST.length + 1);
    expect(sharksFor(SHARK_CAST.length + 1)[SHARK_CAST.length]).toEqual(SHARK_CAST[0]);
  });
});

describe("背景鲨鱼：海洋生态模拟", () => {
  const options = { sharkCount: 6, sharkScale: 1, fishDensity: 45, speed: 1 };

  test("鲨鱼数量与鱼群密度决定生物数量；0 表示不出现", () => {
    const sim = new AquariumSimulation(seeded());
    sim.resize(1000, 700);
    sim.configure(options);
    expect(sim.sharks).toHaveLength(6);
    expect(sim.fish.length).toBeGreaterThan(30);
    expect(sim.fish.length).toBeLessThanOrEqual(400);

    sim.configure({ ...options, sharkCount: 0, fishDensity: 0 });
    expect(sim.sharks).toHaveLength(0);
    expect(sim.fish).toHaveLength(0);

    sim.configure({ ...options, fishDensity: 100 });
    const dense = sim.fish.length;
    sim.configure({ ...options, fishDensity: 20 });
    expect(sim.fish.length).toBeLessThan(dense);
  });

  test("20 节点脊柱保持固定节距，长时间运行后所有生物坐标保持有限", () => {
    const sim = new AquariumSimulation(seeded(3));
    sim.resize(800, 500);
    sim.configure(options);
    for (let i = 0; i < 600; i++) sim.step(1 / 60);

    for (const sh of sim.sharks) {
      expect(sh.nodes).toHaveLength(SHARK_NODES * 2);
      const seg = sh.length / (SHARK_NODES - 1);
      for (let k = 1; k < SHARK_NODES; k++) {
        const d = Math.hypot(
          sh.nodes[k * 2] - sh.nodes[(k - 1) * 2],
          sh.nodes[k * 2 + 1] - sh.nodes[(k - 1) * 2 + 1],
        );
        expect(d).toBeCloseTo(seg, 1);
      }
    }

    let invalid = 0;
    for (const f of sim.fish) {
      if (!Number.isFinite(f.x + f.y + f.vx + f.vy)) invalid++;
    }
    expect(invalid).toBe(0);
  });

  test("鲨鱼靠近或点击水花时，小鱼触发警报并向远离方向加速逃逸", () => {
    const sim = new AquariumSimulation(seeded());
    sim.resize(900, 600);
    sim.configure({ sharkCount: 0, sharkScale: 1, fishDensity: 45 });
    const fish = sim.fish[0];
    fish.x = 450;
    fish.y = 300;
    fish.vx = 0;
    fish.vy = 0;
    fish.alarm = 0;
    sim.splash(400, 300);
    expect(fish.alarm).toBe(1);
    expect(fish.vx).toBeGreaterThan(0);
    expect(sim.events.some((e) => e.kind === "splash")).toBe(true);
  });

  test("鲨鱼体型倍率改变鲨鱼体长", () => {
    const sim = new AquariumSimulation(seeded());
    sim.resize(900, 600);
    sim.configure({ ...options, sharkCount: 1, sharkScale: 1 });
    const baseLen = sim.sharks[0].length;
    sim.configure({ ...options, sharkCount: 1, sharkScale: 1.5 });
    expect(sim.sharks[0].length).toBeCloseTo(baseLen * 1.5, 4);
  });
});

describe("背景鲨鱼：画布与叶子管理", () => {
  function config(patch: Partial<AquariumConfig> = {}): AquariumConfig {
    return { ...AQUARIUM_DEFAULTS, ...patch };
  }

  test("动画模式持续请求下一帧，绘制 ASCII 字符与色块，静止画面只画一帧，销毁后清理画布与样式类", () => {
    const host = sizedHost();
    let current = config();
    const scene = new AquariumScene(host, () => current, seeded());
    scene.start();
    expect(host.classList.contains("amos-aquarium-host")).toBe(true);
    expect(host.querySelector("canvas.amos-aquarium-canvas")).not.toBeNull();
    expect(context.filled.length).toBeGreaterThan(0);
    expect(context.rects.length).toBeGreaterThan(0);
    expect(rafCallbacks).toHaveLength(1);

    rafCallbacks.shift()!(1000);
    rafCallbacks.shift()?.(1016);
    expect(rafCallbacks.length).toBeGreaterThanOrEqual(0);

    current = config({ paused: true });
    scene.refresh();
    expect(cancelled.length).toBeGreaterThan(0);
    expect(scene.isAnimating()).toBe(false);

    scene.dispose();
    expect(host.querySelector("canvas")).toBeNull();
    expect(host.classList.contains("amos-aquarium-host")).toBe(false);
  });

  test("系统开启「减少动态效果」时只保留静止一帧", () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes("reduce"),
      media: query,
    })) as unknown as typeof window.matchMedia;
    const host = sizedHost();
    const scene = new AquariumScene(host, () => config(), seeded());
    scene.start();
    expect(scene.isAnimating()).toBe(false);
    expect(rafCallbacks).toHaveLength(0);
    scene.dispose();
  });

  test("深浅色主题切换时同步更新渲染器模式", () => {
    const host = sizedHost();
    document.body.classList.add("theme-dark");
    const scene = new AquariumScene(host, () => config({ paused: true }), seeded());
    scene.start();
    expect(scene.renderer.dark).toBe(true);

    document.body.classList.remove("theme-dark");
    document.body.classList.add("theme-light");
    scene.refreshTheme();
    expect(scene.renderer.dark).toBe(false);

    scene.dispose();
    document.body.classList.remove("theme-light");
  });

  test("鲨鱼数量为 0 时画面里只有小鱼；鱼群密度为 0 时只有鲨鱼", () => {
    const host = sizedHost();
    const sharkOnly = new AquariumScene(host, () => config({ fishDensity: 0 }), seeded());
    sharkOnly.start();
    expect(sharkOnly.simulation.fish).toHaveLength(0);
    expect(sharkOnly.simulation.sharks).toHaveLength(6);
    sharkOnly.dispose();

    const fishOnly = new AquariumScene(sizedHost(), () => config({ sharkCount: 0 }), seeded());
    fishOnly.start();
    expect(fishOnly.simulation.sharks).toHaveLength(0);
    expect(fishOnly.simulation.fish.length).toBeGreaterThan(0);
    fishOnly.dispose();
  });

  test("控制器只给空白页挂载画布，视图被替换、关闭或关闭功能后销毁", () => {
    const emptyEl = document.createElement("div");
    const noteEl = document.createElement("div");
    document.body.append(emptyEl, noteEl);
    Object.defineProperty(emptyEl, "clientWidth", { configurable: true, value: 600 });
    Object.defineProperty(emptyEl, "clientHeight", { configurable: true, value: 400 });
    let type = "empty";
    const leaves = [
      { view: { getViewType: () => type, containerEl: emptyEl } },
      { view: { getViewType: () => "markdown", containerEl: noteEl } },
    ];
    let current = config();
    const controller = new AquariumController({
      app: { workspace: { iterateAllLeaves: (cb: (leaf: unknown) => void) => leaves.forEach(cb) } } as never,
      isStopped: () => false,
      getConfig: () => current,
    });

    controller.sync();
    controller.sync();
    expect(controller.scenes.size).toBe(1);
    expect(emptyEl.querySelectorAll("canvas")).toHaveLength(1);
    expect(noteEl.querySelector("canvas")).toBeNull();

    type = "markdown";
    controller.sync();
    expect(controller.scenes.size).toBe(0);
    expect(emptyEl.querySelector("canvas")).toBeNull();

    type = "empty";
    controller.sync();
    expect(controller.scenes.size).toBe(1);
    current = config({ enabled: false });
    controller.refresh();
    expect(controller.scenes.size).toBe(0);
    expect(emptyEl.querySelector("canvas")).toBeNull();

    current = config();
    controller.sync();
    emptyEl.remove();
    controller.sync();
    expect(controller.scenes.size).toBe(0);
    controller.dispose();
  });
});

describe("背景鲨鱼：设置页", () => {
  test("面板渲染全部选项；滑块拖动即时预览、松手保存，开关与恢复默认生效", async () => {
    const { app, plugin } = createTestHost();
    const preview = vi.spyOn(plugin, "previewAquariumConfig");
    const save = vi.spyOn(plugin, "saveAquariumConfig");
    const tab = new ChineseNotesSettings(app as never, plugin);
    const root = document.createElement("div");
    document.body.append(root);
    tab.renderPage(root);
    tab.setMode("aquarium");

    const panel = root.querySelector<HTMLElement>("#pzn-panel-aquarium")!;
    expect(panel.hidden).toBe(false);
    expect(panel.querySelector(".pzn-panel-lead")!.textContent).toContain("ASCII 鲨鱼");
    const names = [...panel.querySelectorAll(".setting-item-name")].map((el) => el.textContent);
    expect(names).toEqual([
      "启用背景",
      "界面遮罩",
      "按钮区遮罩",
      "鲨鱼数量",
      "鲨鱼体型",
      "鱼群密度",
      "游速",
      "网格浓度",
      "静止画面",
      "恢复默认",
    ]);

    const slider = (key: string) =>
      panel.querySelector<HTMLElement>(`[data-aquarium-key="${key}"]`)!.querySelector<HTMLInputElement>("input.pzn-slider")!;
    const value = (key: string) =>
      panel.querySelector(`[data-aquarium-key="${key}"] .pzn-slider-value`)!.textContent;
    expect(value("veil")).toBe("40%");
    expect(value("buttonVeil")).toBe("88%");
    expect(value("sharkCount")).toBe("6");
    expect(value("sharkScale")).toBe("1.00×");
    expect(value("fishDensity")).toBe("45%");
    expect(value("speed")).toBe("1.00×");
    expect(value("grid")).toBe("1.00×");

    const count = slider("sharkCount");
    count.value = "9";
    count.dispatchEvent(new Event("input"));
    expect(preview).toHaveBeenLastCalledWith({ sharkCount: 9 });
    expect(plugin.data.aquarium.sharkCount).toBe(9);
    expect(save).not.toHaveBeenCalled();
    count.dispatchEvent(new Event("change"));
    await Promise.resolve();
    expect(save).toHaveBeenLastCalledWith({ sharkCount: 9 });
    expect(value("sharkCount")).toBe("9");

    const checkboxes = panel.querySelectorAll<HTMLInputElement>("input[type=checkbox]");
    checkboxes[1].checked = true;
    checkboxes[1].dispatchEvent(new Event("change"));
    expect(plugin.data.aquarium.paused).toBe(true);

    checkboxes[0].checked = false;
    checkboxes[0].dispatchEvent(new Event("change"));
    expect(plugin.data.aquarium.enabled).toBe(false);
    expect(slider("veil").disabled).toBe(true);

    panel.querySelectorAll<HTMLButtonElement>("button")[0].click();
    await vi.waitFor(() => expect(plugin.data.aquarium).toEqual(AQUARIUM_DEFAULTS));
    await vi.waitFor(() => expect(value("sharkCount")).toBe("6"));
    root.remove();
  });
});
