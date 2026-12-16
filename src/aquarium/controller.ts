import type { App, WorkspaceLeaf } from "obsidian";
import type { AquariumConfig } from "./config";
import { AquariumScene } from "./scene";

export interface AquariumHost {
  app: App;
  isStopped(): boolean;
  getConfig(): AquariumConfig;
}

export function isEmptyLeaf(leaf: WorkspaceLeaf): boolean {
  const view = leaf.view as { getViewType?: () => string; containerEl?: HTMLElement } | undefined;
  return view?.getViewType?.() === "empty" && Boolean(view.containerEl);
}

/** 管理所有「新标签页」空白页上的背景画布：出现时挂载，视图被替换、关闭或功能关闭时销毁。 */
export class AquariumController {
  readonly scenes = new Map<HTMLElement, AquariumScene>();

  constructor(private readonly host: AquariumHost) {}

  /** 扫描所有叶子，让挂载状态与当前空白页一致。 */
  sync(): void {
    const wanted = new Set<HTMLElement>();
    if (!this.host.isStopped() && this.host.getConfig().enabled) {
      this.host.app.workspace.iterateAllLeaves((leaf) => {
        if (!isEmptyLeaf(leaf)) return;
        const el = (leaf.view as { containerEl: HTMLElement }).containerEl;
        wanted.add(el);
        if (this.scenes.has(el)) return;
        const scene = new AquariumScene(el, () => this.host.getConfig());
        this.scenes.set(el, scene);
        scene.start();
      });
    }
    for (const [el, scene] of [...this.scenes]) {
      if (wanted.has(el) && el.isConnected) continue;
      scene.dispose();
      this.scenes.delete(el);
    }
  }

  /** 设置改变后调用（含滑块拖动时的即时预览）。 */
  refresh(): void {
    this.sync();
    for (const scene of this.scenes.values()) scene.refresh();
  }

  refreshTheme(): void {
    for (const scene of this.scenes.values()) scene.refreshTheme();
  }

  dispose(): void {
    for (const scene of this.scenes.values()) scene.dispose();
    this.scenes.clear();
  }
}
