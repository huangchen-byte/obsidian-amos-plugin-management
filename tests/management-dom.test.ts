// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test, vi } from "vitest";
import {
  PluginCardManager,
  PluginListEnhancer,
  ViewportLockController,
  applyGroupChange,
  applyGroupMove,
  groupScopeStat,
  managementData,
  rowEnabled,
  sortPlugins,
} from "../src/management";
import { createPluginRowDom, createSidebarDom, createTestHost } from "./fixtures";

describe("管理模型纯函数与分组变更", () => {
  test("排序、开关识别、分组增删改排与统计徽标", async () => {
    const items = [
      { name: "Plugin 10", index: 0, mtime: null },
      { name: "Plugin 2", index: 1, mtime: 200 },
      { name: "Alpha", index: 2, mtime: 100 },
      { name: "beta", index: 3, mtime: 200 },
    ];
    expect(sortPlugins(items, "new").map((i) => i.index)).toEqual([1, 3, 2, 0]);
    expect(sortPlugins(items, "old").map((i) => i.index)).toEqual([2, 1, 3, 0]);
    expect(sortPlugins(items, "az").map((i) => i.index)).toEqual([2, 3, 1, 0]);

    const row = (toggle: unknown) => ({ querySelector: () => toggle }) as unknown as Element;
    const toggle = (enabled: boolean) => ({ classList: { contains: (name: string) => name === "is-enabled" && enabled } });
    expect(rowEnabled(row(toggle(true)))).toBe(true);
    expect(rowEnabled(row(toggle(false)))).toBe(false);
    expect(rowEnabled(row(null))).toBe(true);

    const { plugin } = createTestHost();
    await plugin.changeGroup(null, "甲");
    await plugin.changeGroup(null, "乙");
    expect(plugin.data.management.groups.map((g) => g.name)).toEqual(["甲", "乙"]);
    const [a, b] = plugin.data.management.groups.map((g) => g.id);
    await plugin.moveGroup(b, -1);
    expect(plugin.data.management.groups.map((g) => g.name)).toEqual(["乙", "甲"]);
    await plugin.moveGroup(b, -1);
    expect(plugin.data.management.groups.map((g) => g.name)).toEqual(["乙", "甲"]);
    await plugin.changeGroup(a, "甲改");
    expect(plugin.data.management.groups.map((g) => g.name)).toEqual(["乙", "甲改"]);
    await expect(plugin.changeGroup(null, "未分组")).rejects.toThrow(/未分组/);
    await plugin.changeGroup(a, null);
    expect(plugin.data.management.groups).toHaveLength(1);

    // Pure helpers
    let m = applyGroupChange(managementData(null), null, "核心");
    m = applyGroupChange(m, null, "效率");
    m = applyGroupMove(m, m.groups[1].id, -1);
    expect(m.groups.map((g) => g.name)).toEqual(["效率", "核心"]);

    const statConfig = {
      ...managementData(null),
      groups: [
        { id: "g-a", name: "核心" },
        { id: "g-b", name: "效率" },
      ],
      assignments: { dataview: "g-a", templater: "g-a", calendar: "g-b" },
    };
    const ids = ["dataview", "templater", "calendar", "quickadd"];
    expect(groupScopeStat({ ...statConfig, groupFilter: "all" }, ids)).toBeNull();
    expect(groupScopeStat({ ...statConfig, groupFilter: "" }, ids)).toEqual({ name: "未分组", count: 1 });
    expect(groupScopeStat({ ...statConfig, groupFilter: "g-a" }, ids)).toEqual({ name: "核心", count: 2 });
    expect(groupScopeStat({ ...statConfig, groupFilter: "g-gone" }, ids)).toBeNull();
  });
});

describe("PluginCardManager 卡片 DOM 挂载、更新与彻底卸载", () => {
  test("mountRow / updateRow 渲染别名、说明、版本、时间、更新徽标及按钮，unmount 无残留", async () => {
    const { app, plugin } = createTestHost({
      updates: {
        dataview: { repo: "blacksmithgu/obsidian-dataview", version: "0.5.70" },
      },
    });
    const container = document.createElement("div");
    const row = createPluginRowDom(document, {
      id: "dataview",
      name: "Dataview",
      description: "Query your vault.",
      enabled: true,
      updateButtonText: "更新",
    });
    container.append(row);
    document.body.append(container);

    try {
      const catalog = new Map([
        [
          "dataview",
          {
            id: "dataview",
            name: "Dataview",
            description: "Query your vault.",
            version: "0.5.68",
            path: ".obsidian/plugins/dataview/manifest.json",
            ctime: new Date(2026, 0, 10).getTime(),
            mtime: new Date(2026, 2, 5).getTime(),
          },
        ],
      ]);
      const openReleaseNotes = vi.fn();
      const openPluginSettings = vi.fn();
      const saveManagement = vi.fn(async () => {});
      const cards = new PluginCardManager({
        app: app as never,
        getData: () => plugin.data,
        getCatalog: () => catalog,
        openReleaseNotes,
        openPluginSettings,
        saveManagement,
        managementAction: async (op) => op(),
      });

      const mount = cards.mountRow(row)!;
      expect(mount).not.toBeNull();
      cards.updateRow(mount, { dataview: "0.5.70" });

      expect(row.classList.contains("pzn-numbered-row")).toBe(true);
      expect(row.querySelector(".pzn-edit")).toBeNull();
      expect(mount.alias.textContent).toBe("笔记数据查询");
      expect(mount.version.textContent).toBe("v0.5.68");
      expect(mount.updateChip.textContent).toBe("↑ v0.5.70");
      expect(mount.updateChip.classList.contains("is-clickable")).toBe(true);
      expect(mount.badge.textContent).toBe("启用中");
      expect(mount.installed.textContent).toBe("安装时间：2026/01/10");
      expect(mount.updated.textContent).toBe("更新时间：2026/03/05");
      expect(row.querySelector(".pzn-release-button")).toBeNull();
      expect(row.querySelector(".pzn-original .setting-item-description")?.textContent).toBe("Query your vault.");

      mount.updateChip.click();
      expect(openReleaseNotes).toHaveBeenCalledWith("dataview");
      expect(mount.version.classList.contains("is-clickable")).toBe(true);
      expect(mount.version.title).toContain("更新说明与版本历史");
      mount.version.click();
      expect(openReleaseNotes).toHaveBeenCalledWith("dataview", "history");
      mount.version.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      expect(openReleaseNotes).toHaveBeenCalledTimes(3);
      mount.gear.click();
      expect(openPluginSettings).toHaveBeenCalledWith("dataview");

      // Native .u-numeric version node is hidden cleanly and replaced in-place by clickable mount.version
      const nativeNumeric = document.createElement("span");
      nativeNumeric.className = "u-numeric";
      nativeNumeric.textContent = "v0.5.68";
      mount.nameEl.insertBefore(nativeNumeric, mount.version);
      cards.updateRow(mount, { dataview: "0.5.70" });
      expect(nativeNumeric.classList.contains("pzn-native-version-hidden")).toBe(true);
      expect(mount.version.hidden).toBe(false);
      expect(mount.version.previousElementSibling).toBe(nativeNumeric);
      expect(mount.version.classList.contains("is-clickable")).toBe(true);

      // Unmount must restore original description and leave zero .pzn-* elements including .pzn-card-update
      cards.unmount(row, mount);
      expect(cards.mounts.size).toBe(0);
      expect(row.classList.contains("pzn-numbered-row")).toBe(false);
      expect(row.querySelector(".setting-item-info > .setting-item-description")?.textContent).toBe("Query your vault.");
      expect(row.querySelectorAll('[class*="pzn-"]').length).toBe(0);

      // 无中文说明且无内置资料时，占位文案不再引导内联编辑按钮，而是引导去设置页「插件译注」
      row.dataset.pluginId = "unknown-plugin";
      const missingMount = cards.mountRow(row)!;
      cards.updateRow(missingMount, {});
      expect(missingMount.description.textContent).toContain("「插件译注」");
      cards.unmount(row, missingMount);
      expect(row.querySelectorAll('[class*="pzn-"]').length).toBe(0);
    } finally {
      container.remove();
    }
  });
});

describe("PluginListEnhancer 工具栏筛选、侧栏增强、跨文档释放与视口滚动锁", () => {
  test("列表工具栏搜索、状态胶囊筛选、待更新空态提示、侧栏筛选及卸载清理", async () => {
    const { app, plugin } = createTestHost();
    const settingsModal = document.createElement("div");
    settingsModal.className = "mod-settings";
    const tabContent = document.createElement("div");
    tabContent.className = "vertical-tab-content";
    const listGroup = document.createElement("div");
    listGroup.className = "setting-group";

    const rowA = createPluginRowDom(document, { id: "dataview", name: "Dataview", description: "Data queries", enabled: true });
    const rowB = createPluginRowDom(document, { id: "calendar", name: "Calendar", description: "Date view", enabled: false });
    listGroup.append(rowA, rowB);
    tabContent.append(listGroup);

    const sidebar = createSidebarDom(document, [
      { id: "dataview", name: "Dataview" },
      { id: "calendar", name: "Calendar" },
    ]);
    settingsModal.append(sidebar, tabContent);
    document.body.append(settingsModal);

    try {
      await plugin.changeGroup(null, "核心");
      plugin.watchDocument(document);

      const toolbar = listGroup.querySelector(".pzn-list-toolbar")!;
      expect(toolbar).not.toBeNull();
      expect(toolbar.querySelector(".pzn-stat-total")!.textContent).toBe("总计 2");
      expect(toolbar.querySelector(".pzn-stat-enabled")!.textContent).toBe("启用 1");
      expect(toolbar.querySelector(".pzn-stat-disabled")!.textContent).toBe("禁用 1");

      // Search by Chinese alias
      const searchInput = toolbar.querySelector<HTMLInputElement>(".pzn-list-search input")!;
      searchInput.value = "笔记数据";
      searchInput.dispatchEvent(new Event("input"));
      expect(rowA.classList.contains("pzn-row-hidden")).toBe(false);
      expect(rowB.classList.contains("pzn-row-hidden")).toBe(true);

      // Clear search and click "disabled" stat filter pill
      searchInput.value = "";
      searchInput.dispatchEvent(new Event("input"));
      toolbar.querySelector<HTMLElement>(".pzn-stat-disabled")!.click();
      await vi.waitFor(() => {
        expect(plugin.data.management.statusFilter).toBe("disabled");
        expect(rowA.classList.contains("pzn-row-hidden")).toBe(true);
        expect(rowB.classList.contains("pzn-row-hidden")).toBe(false);
      });

      // Switch to "update" when no updates exist -> empty guidance status
      const statusDropdown = toolbar.querySelectorAll<HTMLSelectElement>("select.dropdown")[1];
      statusDropdown.value = "update";
      statusDropdown.dispatchEvent(new Event("change"));
      await vi.waitFor(() => {
        expect(toolbar.querySelector<HTMLElement>(".pzn-list-status")!.textContent).toContain("没有检测到待更新的插件");
      });

      // Sidebar search filters items
      const sideInput = settingsModal.querySelector<HTMLInputElement>(".pzn-side-search input")!;
      sideInput.value = "cal";
      sideInput.dispatchEvent(new Event("input"));
      const sideItems = [...sidebar.querySelectorAll<HTMLElement>("[data-setting-id]")];
      expect(sideItems[0].classList.contains("pzn-side-hidden")).toBe(true);
      expect(sideItems[1].classList.contains("pzn-side-hidden")).toBe(false);

      // Dispose restores DOM cleanly
      plugin.dispose();
      expect(listGroup.querySelector(".pzn-list-toolbar")).toBeNull();
      expect(settingsModal.querySelector(".pzn-side-search")).toBeNull();
      expect(rowA.classList.contains("pzn-row-hidden")).toBe(false);
    } finally {
      settingsModal.remove();
    }
  });

  test("跨文档切换时自动清理旧文档挂载的侧栏和列表增强", () => {
    const { plugin } = createTestHost();
    const enhancer = new PluginListEnhancer({
      app: plugin.app,
      getData: () => plugin.data,
      isStopped: () => false,
      installedManifests: async () => [],
      saveManagement: async () => {},
      openGroupManager: () => {},
      openReleaseNotes: () => {},
      openPluginSettings: () => {},
    });

    const oldDoc = {} as Document;
    const newDoc = { querySelectorAll: () => [] } as unknown as Document;
    const sideParent = { ownerDocument: newDoc, isConnected: true } as unknown as HTMLElement;
    const listParent = { ownerDocument: newDoc, isConnected: true } as unknown as HTMLElement;
    const previous = {
      sides: new Map([[sideParent, {} as never]]),
      lists: new Map([[listParent, {} as never]]),
    } as never;
    const current = { sides: new Map(), lists: new Map() } as never;
    enhancer.documents = new Map([
      [oldDoc, previous],
      [newDoc, current],
    ]);
    const released: string[] = [];
    enhancer.cleanSide = () => released.push("side");
    enhancer.cleanList = () => released.push("list");
    enhancer.refreshManagement(newDoc, current);
    expect(released).toEqual(["side", "list"]);
  });

  test("ViewportLockController 锁定开关与卸载锚点、恢复滚动并响应滚轮与按键取消", () => {
    const settingsModal = document.createElement("div");
    settingsModal.className = "mod-settings";
    const scroller = document.createElement("div");
    scroller.className = "vertical-tab-content";
    const list = document.createElement("div");
    const row1 = createPluginRowDom(document, { id: "one", name: "One" });
    const row2 = createPluginRowDom(document, { id: "two", name: "Two" });
    list.append(row1, row2);
    scroller.append(list);
    settingsModal.append(scroller);
    document.body.append(settingsModal);

    try {
      let row1Top = 120;
      const row2Top = 240;
      row1.getClientRects = () => ([{}] as unknown as DOMRectList);
      row2.getClientRects = () => ([{}] as unknown as DOMRectList);
      row1.getBoundingClientRect = () => ({ top: row1Top, height: 80 } as DOMRect);
      row2.getBoundingClientRect = () => ({ top: row2Top, height: 80 } as DOMRect);
      list.getBoundingClientRect = () => ({ height: 300 } as DOMRect);
      scroller.scrollTop = 500;

      const controller = new ViewportLockController(window);
      const toggle = row1.querySelector(".checkbox-container")!;
      controller.hold(document, { type: "pointerdown", target: toggle } as unknown as Event);
      expect(controller.lock?.id).toBe("one");
      expect(list.style.minHeight).toBe("300px");

      // Simulate Obsidian re-render shifting row1 down by +45px
      row1Top = 165;
      controller.restore();
      expect(scroller.scrollTop).toBe(545);

      controller.release(false);
      expect(controller.lock).toBeNull();
      expect(list.style.minHeight).toBe("");

      // Uninstall click anchors to next neighbor row2
      const uninstallBtn = row1.querySelector(".clickable-icon")!;
      controller.hold(document, { type: "pointerdown", target: uninstallBtn } as unknown as Event);
      expect(controller.lock?.uninstall).toBe(true);
      expect(controller.lock?.id).toBe("two");

      // Keyboard navigation cancels lock
      controller.handleKeyCancel(new KeyboardEvent("keydown", { key: "ArrowDown" }));
      expect(controller.lock).toBeNull();
    } finally {
      settingsModal.remove();
    }
  });
});

describe("管理列表与侧栏隐藏规则样式层叠", () => {
  test("卡片隐藏类与侧栏隐藏类在无 !important 条件下仍能压过布局显示规则", () => {
    const root = path.resolve(import.meta.dirname, "..");
    const normalizeLf = (text: string) => text.replace(/\r\n/g, "\n");
    const pluginListCss = normalizeLf(fs.readFileSync(path.join(root, "src", "styles", "plugin-list.css"), "utf8"));
    const cardGridCss = normalizeLf(fs.readFileSync(path.join(root, "src", "styles", "card-grid.css"), "utf8"));
    const builtCss = normalizeLf(fs.readFileSync(path.join(root, "styles.css"), "utf8"));

    expect(pluginListCss).not.toMatch(/!important/);
    expect(cardGridCss).not.toMatch(/!important/);

    const cardFlexIndex = builtCss.indexOf(".pzn-plugin-list > .setting-item.pzn-numbered-row {\n  display: flex;");
    const cardHiddenIndex = builtCss.indexOf(".pzn-plugin-list > .setting-item.pzn-numbered-row.pzn-row-hidden {\n  display: none;");
    expect(cardFlexIndex).toBeGreaterThanOrEqual(0);
    expect(cardHiddenIndex).toBeGreaterThan(cardFlexIndex);

    // Strip @container rules that jsdom's CSS parser does not support before verifying computed styles.
    const sanitizeForJsdom = (css: string) => css.replace(/@container\b[^{]*\{[\s\S]*?\n\}/g, "");
    const styleEl = document.createElement("style");
    styleEl.textContent = `
      .mod-settings .vertical-tab-nav-item.is-active { display: flex; }
      ${sanitizeForJsdom(pluginListCss)}
      ${sanitizeForJsdom(cardGridCss)}
    `;

    const settingsModal = document.createElement("div");
    settingsModal.className = "mod-settings";
    const list = document.createElement("div");
    list.className = "pzn-ordered pzn-plugin-list";
    const row = createPluginRowDom(document, { id: "dataview", name: "Dataview", enabled: true });
    row.classList.add("pzn-numbered-row");
    list.append(row);

    const sideItem = document.createElement("div");
    sideItem.className = "vertical-tab-nav-item is-active";
    settingsModal.append(sideItem, list);

    document.head.append(styleEl);
    document.body.append(settingsModal);
    try {
      expect(getComputedStyle(row).display).toBe("flex");
      row.classList.add("pzn-row-hidden");
      expect(getComputedStyle(row).display).toBe("none");
      row.classList.remove("pzn-row-hidden");
      expect(getComputedStyle(row).display).toBe("flex");

      expect(getComputedStyle(sideItem).display).toBe("flex");
      sideItem.classList.add("pzn-side-hidden");
      expect(getComputedStyle(sideItem).display).toBe("none");
    } finally {
      settingsModal.remove();
      styleEl.remove();
    }
  });
});
