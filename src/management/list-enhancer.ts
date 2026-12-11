import { Notice, type App } from "obsidian";
import type { PluginData } from "../data";
import { pendingUpdates, type ReleaseNotesMode } from "../release-notes";
import { getAppSetting, type InstalledManifestInfo, type ManagementConfig } from "../shared";
import { PluginCardManager } from "./card-view";
import { cleanListParent, refreshListParent, type ListState } from "./list-toolbar";
import { ROW_SELECTOR, SIDE_SELECTOR } from "./model";
import { cleanSideParent, refreshSideParent, type SideItemMeta, type SideState } from "./sidebar-enhancer";
import { ViewportLockController } from "./viewport-lock";

export type { ListState, SideItemMeta, SideState };

export interface DocumentState {
  win: Window;
  observer: MutationObserver | null;
  sides: Map<HTMLElement, SideState>;
  lists: Map<HTMLElement, ListState>;
  managementIds: Set<string>;
  viewport: ViewportLockController;
  hold: (event: Event) => void;
  cancelHold: () => void;
  keyCancel: (event: KeyboardEvent) => void;
}

export interface ListEnhancerHost {
  app: App;
  getData(): PluginData;
  isStopped(): boolean;
  installedManifests(): Promise<InstalledManifestInfo[]>;
  saveManagement(change: (current: ManagementConfig) => ManagementConfig): Promise<void>;
  openGroupManager(): void;
  openReleaseNotes(id: string, mode?: ReleaseNotesMode): void;
  openPluginSettings(id: string): void;
}

/**
 * Watches settings documents, coordinates sidebar and plugin-list enhancements,
 * and delegates card DOM rendering to PluginCardManager.
 */
export class PluginListEnhancer {
  documents = new Map<Document, DocumentState>();
  managementCatalog = new Map<string, InstalledManifestInfo>();
  private managementScanAt = 0;
  private managementScanPending = false;
  private managementRescanRequested = false;
  private updateIndex: Record<string, string> | null = null;
  readonly cards: PluginCardManager;

  constructor(private host: ListEnhancerHost) {
    this.cards = new PluginCardManager({
      app: host.app,
      getData: () => host.getData(),
      getCatalog: () => this.managementCatalog,
      openReleaseNotes: (id, mode) => host.openReleaseNotes(id, mode),
      openPluginSettings: (id) => host.openPluginSettings(id),
      saveManagement: (change) => host.saveManagement(change),
      managementAction: (op) => this.managementAction(op),
    });
  }

  managementAction(operation: () => Promise<void>): Promise<void> {
    return operation().catch((error: Error) => {
      new Notice(`插件索引：${error.message}`);
      this.refreshAll();
    });
  }

  scanManagementCatalog(force = false): void {
    if (this.managementScanPending) {
      if (force) this.managementRescanRequested = true;
      return;
    }
    if (!force && Date.now() - this.managementScanAt < 30000) return;
    this.managementScanPending = true;
    this.managementScanAt = Date.now();
    this.host
      .installedManifests()
      .then((items) => {
        if (!this.host.isStopped()) {
          this.managementCatalog = new Map(items.map((m) => [m.id, m]));
          this.refreshAll();
        }
      })
      .catch(() => {
        // Missing metadata leaves native names and unknown dates usable.
      })
      .finally(() => {
        this.managementScanPending = false;
        if (this.managementRescanRequested && !this.host.isStopped()) {
          this.managementRescanRequested = false;
          this.scanManagementCatalog(true);
        }
      });
  }

  watchDocument(doc: Document): void {
    if (this.host.isStopped() || !doc?.body || this.documents.has(doc)) return;
    const win = doc.defaultView;
    if (!win) return;
    const viewport = new ViewportLockController(win);
    const state: DocumentState = {
      win,
      observer: null,
      sides: new Map(),
      lists: new Map(),
      managementIds: new Set(),
      viewport,
      hold: () => {},
      cancelHold: () => {},
      keyCancel: () => {},
    };
    state.hold = (event: Event) => {
      const tab = getAppSetting(this.host.app)?.activeTab;
      const targetEl = event.target as HTMLElement | null;
      const item = targetEl?.closest?.<HTMLElement>("[data-setting-id]");
      const mouse = event as MouseEvent;
      if (
        event.type === "click" &&
        mouse.button === 0 &&
        !mouse.ctrlKey &&
        !mouse.metaKey &&
        !mouse.shiftKey &&
        !mouse.altKey &&
        item?.closest(SIDE_SELECTOR) &&
        item.dataset.settingId === tab?.id &&
        tab?.containerEl?.ownerDocument === doc &&
        !targetEl?.closest("button,input,select,textarea,a")
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      state.viewport.hold(doc, event);
    };
    state.cancelHold = () => state.viewport.release(false);
    doc.addEventListener("pointerdown", state.hold, true);
    doc.addEventListener("click", state.hold, true);
    doc.addEventListener("wheel", state.cancelHold, { capture: true, passive: true });
    doc.addEventListener("touchmove", state.cancelHold, { capture: true, passive: true });
    state.keyCancel = (event: KeyboardEvent) => state.viewport.handleKeyCancel(event);
    doc.addEventListener("keydown", state.keyCancel, true);
    state.observer = new win.MutationObserver((records) => {
      const relevant = records.some((record) => {
        const target = record.target as HTMLElement;
        if (target.nodeType === 1 && target.closest(".pzn-note, .pzn-alias, .pzn-manager, .pzn-side-alias")) return false;
        if (record.type === "attributes") {
          return (
            target.matches(ROW_SELECTOR) ||
            target.matches("[data-setting-id]") ||
            target.matches(`${ROW_SELECTOR} .checkbox-container`)
          );
        }
        if (target.nodeType === 1 && (target.closest(ROW_SELECTOR) || target.closest(SIDE_SELECTOR))) return true;
        return [...record.addedNodes, ...record.removedNodes].some((node) => {
          if (node.nodeType !== 1) return false;
          const el = node as Element;
          return (
            el.matches(`${ROW_SELECTOR}, ${SIDE_SELECTOR}`) ||
            Boolean(el.querySelector('.setting-item[data-plugin-id], [data-section="community-plugins"]'))
          );
        });
      });
      if (relevant) this.refreshDocument(doc);
    });
    this.documents.set(doc, state);
    this.refreshDocument(doc);
  }

  refreshAll(): void {
    for (const doc of this.documents.keys()) this.refreshDocument(doc);
  }

  refreshDocument(doc: Document): void {
    const state = this.documents.get(doc);
    if (!state || this.host.isStopped()) return;
    state.observer?.disconnect();
    try {
      this.updateIndex = pendingUpdates(this.host.app);
      this.cards.pruneDocument(doc);
      for (const row of doc.querySelectorAll<HTMLElement>(ROW_SELECTOR)) {
        let mount = this.cards.mounts.get(row);
        if (!mount) mount = this.cards.mountRow(row) ?? undefined;
        if (mount) this.cards.updateRow(mount, this.updateIndex);
      }
      this.refreshManagement(doc, state);
      state.viewport.restore();
      state.viewport.handleUninstallCheck();
    } finally {
      state.observer?.observe(doc.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-plugin-id", "data-setting-id", "class"],
      });
    }
  }

  refreshManagement(doc: Document, state: DocumentState): void {
    for (const [ownerDocument, owner] of this.documents) {
      if (ownerDocument === doc) continue;
      for (const [parent, side] of owner.sides) {
        if (parent.ownerDocument === doc) {
          this.cleanSide(parent, side);
          owner.sides.delete(parent);
        }
      }
      for (const [parent, list] of owner.lists) {
        if (parent.ownerDocument === doc) {
          this.cleanList(parent, list);
          owner.lists.delete(parent);
        }
      }
    }
    const data = this.host.getData();
    const m = data.management;
    const lists = new Set([...doc.querySelectorAll<HTMLElement>(ROW_SELECTOR)].map((r) => r.parentElement!));
    for (const [parent, list] of state.lists) {
      if (parent.ownerDocument !== doc || !parent.isConnected || !lists.has(parent)) {
        this.cleanList(parent, list);
        state.lists.delete(parent);
      }
    }
    for (const [parent, side] of state.sides) {
      if (parent.ownerDocument !== doc || !parent.isConnected || !parent.matches(SIDE_SELECTOR)) {
        this.cleanSide(parent, side);
        state.sides.delete(parent);
      }
    }
    const sideParents = [...doc.querySelectorAll<HTMLElement>(SIDE_SELECTOR)];
    if (lists.size || sideParents.length) {
      const ids = new Set(
        [...doc.querySelectorAll<HTMLElement>(ROW_SELECTOR)]
          .map((row) => row.dataset.pluginId || "")
          .concat(
            [...doc.querySelectorAll<HTMLElement>(`${SIDE_SELECTOR} [data-setting-id]`)].map(
              (item) => item.dataset.settingId || "",
            ),
          ),
      );
      const added = [...ids].some((id) => id && !state.managementIds.has(id));
      state.managementIds = ids;
      this.scanManagementCatalog(added);
    }

    const onSearchInput = () => this.refreshDocument(doc);
    for (const parent of sideParents) {
      refreshSideParent(doc, state.sides, parent, {
        data,
        catalog: this.managementCatalog,
        sidebarSort: m.sidebarSort,
        onSearchInput,
      });
    }

    for (const parent of lists) {
      refreshListParent(doc, state.lists, parent, {
        data,
        catalog: this.managementCatalog,
        updateIndex: this.updateIndex,
        cards: this.cards,
        onSearchInput,
        onOpenGroupManager: () => this.host.openGroupManager(),
        onUpdateManagement: (change) => void this.managementAction(() => this.host.saveManagement(change)),
      });
    }
  }

  cleanSide(parent: HTMLElement, side: SideState): void {
    cleanSideParent(parent, side);
  }

  cleanList(parent: HTMLElement, list: ListState): void {
    cleanListParent(parent, list, this.cards);
  }

  unwatchDocument(doc: Document): void {
    const state = this.documents.get(doc);
    if (!state) return;
    state.observer?.disconnect();
    state.viewport.release();
    doc.removeEventListener("pointerdown", state.hold, true);
    doc.removeEventListener("click", state.hold, true);
    doc.removeEventListener("wheel", state.cancelHold, true);
    doc.removeEventListener("touchmove", state.cancelHold, true);
    doc.removeEventListener("keydown", state.keyCancel, true);
    for (const [parent, side] of state.sides) this.cleanSide(parent, side);
    for (const [parent, list] of state.lists) this.cleanList(parent, list);
    this.cards.unmountDocument(doc);
    this.documents.delete(doc);
  }

  dispose(): void {
    for (const doc of [...this.documents.keys()]) this.unwatchDocument(doc);
  }
}
