import { ROW_SELECTOR } from "./model";

export interface ViewportLock {
  scroller: HTMLElement;
  list: HTMLElement;
  minHeight: string;
  top: number;
  id?: string;
  rowTop?: number;
  uninstall: boolean;
  removedId?: string;
  sideScroll: Array<[Element, number]>;
  timer?: number;
}

/**
 * Locks and restores scroll position across Obsidian's plugin-row re-renders
 * when toggling a plugin or uninstalling one from the community plugins list.
 */
export class ViewportLockController {
  lock: ViewportLock | null = null;

  constructor(private win: Window) {}

  release(restore = true): void {
    const lock = this.lock;
    if (!lock) return;
    this.win.clearTimeout(lock.timer);
    if (lock.list.isConnected) lock.list.style.minHeight = lock.minHeight;
    if (restore) this.restore();
    this.lock = null;
  }

  restore(): void {
    const lock = this.lock;
    if (!lock || !lock.scroller.isConnected) return;
    const row = [...lock.scroller.querySelectorAll<HTMLElement>(ROW_SELECTOR)].find(
      (r) => r.dataset.pluginId === lock.id,
    );
    if (row && row.getClientRects().length) {
      lock.scroller.scrollTop += row.getBoundingClientRect().top - (lock.rowTop || 0);
    } else {
      lock.scroller.scrollTop = lock.top;
    }
    for (const [el, top] of lock.sideScroll) if (el.isConnected) el.scrollTop = top;
  }

  hold(doc: Document, event: Event): void {
    const targetEl = event.target as HTMLElement | null;
    const checkbox = targetEl?.closest?.(".checkbox-container");
    const action = targetEl?.closest?.("button, .clickable-icon");
    const removalCandidate = !checkbox ? action?.closest(".setting-item-control") : null;
    const target = checkbox || removalCandidate;
    const row = target?.closest<HTMLElement>(ROW_SELECTOR);
    if (!row) {
      if (event.type === "pointerdown" && !this.lock?.uninstall) this.release(false);
      return;
    }
    if (event.type === "click" && this.lock?.removedId === row.dataset.pluginId) return;
    this.release(false);
    const scroller = row.closest<HTMLElement>(".vertical-tab-content");
    if (!scroller) return;
    const list = row.parentElement;
    if (!list) return;
    const rowTop = row.getBoundingClientRect().top;
    const neighbors = removalCandidate
      ? [...list.querySelectorAll<HTMLElement>(ROW_SELECTOR)]
          .filter((candidate) => candidate !== row && candidate.getClientRects().length)
          .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
      : [];
    const anchor = removalCandidate
      ? neighbors.find((candidate) => candidate.getBoundingClientRect().top > rowTop) || neighbors.at(-1)
      : row;
    this.lock = {
      scroller,
      list,
      minHeight: list.style.minHeight,
      top: scroller.scrollTop,
      id: anchor?.dataset.pluginId,
      rowTop: anchor?.getBoundingClientRect().top,
      uninstall: Boolean(removalCandidate),
      removedId: row.dataset.pluginId,
      sideScroll: [...doc.querySelectorAll(".vertical-tab-header")].map((el) => [el, el.scrollTop]),
    };
    list.style.minHeight = `${list.getBoundingClientRect().height}px`;
    this.lock.timer = this.win.setTimeout(() => this.release(), removalCandidate ? 15000 : 800);
  }

  handleUninstallCheck(): void {
    const lock = this.lock;
    if (
      lock?.uninstall &&
      ![...lock.scroller.querySelectorAll<HTMLElement>(ROW_SELECTOR)].some(
        (row) => row.dataset.pluginId === lock.removedId,
      )
    ) {
      this.win.clearTimeout(lock.timer);
      lock.timer = this.win.setTimeout(() => this.release(), 250);
    }
  }

  handleKeyCancel(event: KeyboardEvent): void {
    const targetEl = event.target as HTMLElement | null;
    if (
      ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(event.key) ||
      (["Enter", " "].includes(event.key) && targetEl?.closest?.(".checkbox-container"))
    ) {
      this.release(false);
    }
  }
}
