import { Notice, Setting } from "obsidian";
import { displayAlias, getNote } from "../notes/model";
import { element } from "../shared/dom";
import { themeId } from "../ui-translator/theme-settings";
import type { SettingsPanelContext } from "./types";

export type UiFilterMode = "auto" | "untranslated" | "translated" | "all";
export type ResolvedUiFilter = "untranslated" | "translated" | "all";

export interface UiPanelState {
  uiQuery: string;
  uiFilter: UiFilterMode;
  isServiceBusy(): boolean;
}

function effectiveUiFilter(filter: UiFilterMode, untranslatedCount: number): ResolvedUiFilter {
  if (filter !== "auto") return filter;
  return untranslatedCount > 0 ? "untranslated" : "all";
}

export function renderUiPanel(
  panel: HTMLElement,
  ctx: SettingsPanelContext,
  state: UiPanelState,
): { renderTheme: () => void; renderPlugins: () => void } {
  const doc = panel.ownerDocument;
  const p = ctx.owner;
  const ui = p.uiTranslator;

  if (ui.hasConflict()) {
    const banner = element(doc, "div", "ba-conflict-banner");
    banner.setAttribute("role", "alert");
    banner.append(
      element(doc, "strong", "", `检测到旧版插件「${ui.conflictId}」仍在启用`),
      element(
        doc,
        "p",
        "",
        "为避免两个插件同时改写 Obsidian 界面造成冲突，本插件已暂停界面汉化。请前往「第三方插件」停用旧版插件并重新加载 Obsidian 后即可启用。",
      ),
    );
    panel.append(banner);
  }

  const status = ctx.statusCard(panel);
  new Setting(status)
    .setName("启用已保存的界面汉化")
    .setDesc(
      ui.importedCount > 0
        ? `随时切换插件与主题界面的中英文显示，已保存的词典会保留（已自动导入 ${ui.importedCount} 套旧词典）。`
        : "随时切换插件与主题界面的中英文显示，已保存的词典会保留。",
    )
    .addToggle((t) =>
      t
        .setValue(p.data.uiEnabled)
        .setDisabled(ui.hasConflict())
        .onChange(async (value) => {
          try {
            await p.setUiEnabled(value);
          } catch (e) {
            new Notice((e as Error).message);
            t.setValue(p.data.uiEnabled);
          }
        }),
    );

  const themeCard = ctx.collapsibleCard(
    panel,
    "ui-theme",
    "当前主题汉化",
    "汉化当前主题在 Style Settings 中的标题、说明和选项。",
    true,
  );
  const renderTheme = () => {
    themeCard.body.replaceChildren();
    const name = ui.currentThemeName();
    if (!name) {
      themeCard.body.append(element(doc, "p", "pzn-card-note", "当前使用默认主题，没有主题配置可汉化。"));
      return;
    }
    const id = themeId(name);
    const pack = ui.getPack(id);
    const row = new Setting(themeCard.body)
      .setName(name)
      .setDesc(
        ui.busyId === id
          ? ui.progress
          : pack
            ? `${pack.enabled ? "中文已启用" : "已恢复英文"} · 已保存 ${Object.keys(pack.strings).length} 条`
            : "未汉化 · 需配合 Style Settings 生效",
      );
    row.addButton((b) =>
      b
        .setButtonText(pack ? "补翻新增" : "汉化")
        .setDisabled(ui.hasConflict() || !!ui.busyId || state.isServiceBusy() || Boolean(p.activeRun))
        .onClick(async () => {
          const job = ui.translateTheme(() => renderTheme());
          renderTheme();
          try {
            const r = await job;
            new Notice(`${name}：已保存 ${r.total} 条，新增翻译 ${r.translated} 条`);
          } catch (e) {
            new Notice((e as Error).message);
          } finally {
            renderTheme();
          }
        }),
    );
    if (pack) {
      row.addButton((b) =>
        b
          .setButtonText(pack.enabled ? "恢复英文" : "启用中文")
          .setDisabled(ui.hasConflict() || !!ui.busyId || Boolean(p.activeRun))
          .onClick(async () => {
            try {
              await ui.setEnabled(id, !pack.enabled);
              renderTheme();
            } catch (e) {
              new Notice((e as Error).message);
            }
          }),
      );
    }
    if (ui.busyId === id) {
      new Setting(themeCard.body)
        .setName("主题汉化进行中")
        .setDesc(ui.progress)
        .addButton((b) => b.setButtonText("取消").onClick(() => ui.cancel()));
    }
    themeCard.body.append(
      element(doc, "p", "pzn-card-note", "主题更新后可补翻新增。仅翻译配置文字，不修改主题文件或选项值；浏览设置不会联网。"),
    );
  };
  renderTheme();

  const pluginsCard = ctx.collapsibleCard(
    panel,
    "ui-plugins-list",
    "插件汉化",
    "查找英文插件，生成或管理已保存的界面中文词典。",
    true,
  );
  pluginsCard.card.classList.add("pzn-ui-list-card");

  const toolbar = element(doc, "div", "pzn-notes-toolbar");
  const filterGroup = element(doc, "div", "pzn-filter-pills");
  filterGroup.setAttribute("role", "group");
  filterGroup.setAttribute("aria-label", "按汉化状态筛选");

  const makeFilterBtn = (mode: ResolvedUiFilter, label: string) => {
    const btn = element(doc, "button", "pzn-filter-pill", label);
    btn.type = "button";
    btn.dataset.filter = mode;
    btn.setAttribute("aria-pressed", "false");
    btn.addEventListener("click", () => {
      state.uiFilter = mode;
      renderPlugins();
    });
    filterGroup.append(btn);
    return btn;
  };
  const filterButtons: Record<ResolvedUiFilter, HTMLButtonElement> = {
    untranslated: makeFilterBtn("untranslated", "未汉化"),
    translated: makeFilterBtn("translated", "已汉化"),
    all: makeFilterBtn("all", "全部"),
  };

  const searchInput = element(doc, "input", "pzn-notes-search");
  searchInput.type = "search";
  searchInput.placeholder = "搜索插件名称、中文别名或 ID";
  searchInput.setAttribute("aria-label", "搜索插件汉化");
  searchInput.value = state.uiQuery;
  searchInput.addEventListener("input", () => {
    state.uiQuery = searchInput.value;
    renderPlugins();
  });
  toolbar.append(filterGroup, searchInput);

  const uiProgress = element(doc, "div", "pzn-task");
  const uiProgressText = element(doc, "span");
  uiProgressText.setAttribute("role", "status");
  const cancelBtn = element(doc, "button", "pzn-text-button", "取消");
  cancelBtn.type = "button";
  cancelBtn.addEventListener("click", () => ui.cancel());
  uiProgress.append(uiProgressText, cancelBtn);
  uiProgress.hidden = true;

  const listSummary = element(doc, "p", "pzn-notes-summary", "正在本地识别插件界面语言…");
  listSummary.setAttribute("aria-live", "polite");
  const listGrid = element(doc, "div", "pzn-notes-grid pzn-ui-grid");
  pluginsCard.body.append(toolbar, uiProgress, listSummary, listGrid);

  let candidates = ui.manifests().filter((m) => ui.getPack(m.id));
  let ready = false;
  let hiddenChinese = 0;
  let hiddenUnknown = 0;

  const renderPlugins = () => {
    if (searchInput.value !== state.uiQuery) searchInput.value = state.uiQuery;

    const pluginUiRunning = Boolean(ui.busyId && !ui.busyId.startsWith("theme:"));
    uiProgress.hidden = !pluginUiRunning;
    uiProgressText.textContent = pluginUiRunning ? ui.progress || "正在汉化插件界面…" : "";

    let untranslatedCount = 0;
    let enabledCount = 0;
    let disabledCount = 0;
    const rows = candidates.map((manifest) => {
      const pack = ui.getPack(manifest.id);
      if (!pack) untranslatedCount++;
      else if (pack.enabled) enabledCount++;
      else disabledCount++;
      const alias = displayAlias(getNote(p.data, manifest.id).alias, manifest.name);
      return { manifest, pack, alias };
    });
    const translatedCount = enabledCount + disabledCount;
    const resolvedFilter = effectiveUiFilter(state.uiFilter, untranslatedCount);

    filterButtons.untranslated.textContent = `未汉化 (${untranslatedCount})`;
    filterButtons.translated.textContent = `已汉化 (${translatedCount})`;
    filterButtons.all.textContent = `全部 (${candidates.length})`;
    for (const mode of ["untranslated", "translated", "all"] as const) {
      filterButtons[mode].setAttribute("aria-pressed", String(resolvedFilter === mode));
    }

    if (ready) {
      const detailParts: string[] = [];
      if (enabledCount > 0) detailParts.push(`中文已启用 ${enabledCount}`);
      if (disabledCount > 0) detailParts.push(`已恢复英文 ${disabledCount}`);
      const detailText = detailParts.length ? `（${detailParts.join(" · ")}）` : "";
      listSummary.textContent = `未汉化 ${untranslatedCount} 个；已汉化 ${translatedCount} 个${detailText}；已隐藏 ${hiddenChinese} 个中文或内置中文支持的插件${
        hiddenUnknown ? `，${hiddenUnknown} 个未能确定语言` : ""
      }。识别只在本地进行。`;
    }

    listGrid.replaceChildren();
    const query = state.uiQuery.trim().toLowerCase();
    const matching = rows
      .filter(({ pack }) => {
        if (resolvedFilter === "untranslated") return !pack;
        if (resolvedFilter === "translated") return Boolean(pack);
        return true;
      })
      .filter(({ manifest, alias }) => {
        if (!query) return true;
        return `${manifest.name}\n${manifest.id}\n${alias}`.toLowerCase().includes(query);
      })
      .sort((a, b) => {
        if (Boolean(a.pack) !== Boolean(b.pack)) return a.pack ? 1 : -1;
        return a.manifest.name.localeCompare(b.manifest.name);
      });

    if (!matching.length && (ready || query || state.uiFilter !== "auto")) {
      const emptyText =
        candidates.length === 0
          ? "没有检测到需要汉化的英文插件。"
          : query
            ? "没有匹配的插件，试试其他名称或 ID。"
            : resolvedFilter === "untranslated"
              ? "全部待汉化英文插件均已生成中文词典。"
              : resolvedFilter === "translated"
                ? "暂未保存任何插件的界面中文词典。"
                : "当前筛选下没有可显示的插件。";
      listGrid.append(element(doc, "p", "ba-empty", emptyText));
      return;
    }

    for (const { manifest, pack, alias } of matching) {
      const count = pack ? Object.keys(pack.strings).length : 0;
      const isThisRunning = ui.busyId === manifest.id;
      const statusKey = !pack ? "untranslated" : pack.enabled ? "enabled" : "disabled";
      const badgeLabel = !pack ? "未汉化" : pack.enabled ? "中文已启用" : "已恢复英文";
      const badgeClass = !pack
        ? "pzn-note-badge is-missing"
        : pack.enabled
          ? "pzn-note-badge is-enabled"
          : "pzn-note-badge";

      const tile = element(doc, "article", "pzn-note-tile pzn-ui-tile");
      tile.dataset.status = statusKey;
      tile.dataset.pluginId = manifest.id;

      const head = element(doc, "div", "pzn-note-tile-head");
      const nameEl = element(doc, "div", "pzn-note-tile-name", manifest.name || manifest.id);
      nameEl.title = `${manifest.name} (${manifest.id})`;
      const badge = element(doc, "span", badgeClass, badgeLabel);
      head.append(nameEl, badge);

      const body = element(doc, "div", "pzn-note-tile-body");
      if (alias) {
        const aliasEl = element(doc, "div", "pzn-note-tile-alias", alias);
        aliasEl.title = alias;
        body.append(aliasEl);
      }

      const descText = isThisRunning
        ? ui.progress || "正在汉化界面…"
        : !pack
          ? "未汉化 · 点击汉化将扫描并翻译界面"
          : `已保存 ${count} 条词条`;
      const descEl = element(doc, "p", !pack && !isThisRunning ? "pzn-note-tile-desc is-missing" : "pzn-note-tile-desc", descText);
      descEl.title = descText;
      body.append(descEl);

      if (pack && pack.version !== manifest.version && !isThisRunning) {
        body.append(element(doc, "span", "pzn-note-tile-hint", "插件版本变化，可补翻"));
      }

      const actions = element(doc, "div", "pzn-note-tile-actions");
      const translateBtn = element(
        doc,
        "button",
        "",
        isThisRunning ? "汉化中…" : pack ? "补翻新增" : "汉化",
      );
      translateBtn.type = "button";
      translateBtn.disabled = ui.hasConflict() || !!ui.busyId || state.isServiceBusy() || Boolean(p.activeRun);
      translateBtn.addEventListener("click", async () => {
        const job = ui.translatePlugin(manifest.id, () => renderPlugins());
        renderPlugins();
        try {
          const r = await job;
          new Notice(`${manifest.name}：已保存 ${r.total} 条，新增翻译 ${r.translated} 条`);
        } catch (e) {
          new Notice((e as Error).message);
        } finally {
          renderPlugins();
        }
      });
      actions.append(translateBtn);

      if (pack) {
        const toggleBtn = element(doc, "button", "", pack.enabled ? "恢复英文" : "启用中文");
        toggleBtn.type = "button";
        toggleBtn.disabled = ui.hasConflict() || !!ui.busyId || Boolean(p.activeRun);
        toggleBtn.addEventListener("click", async () => {
          try {
            await ui.setEnabled(manifest.id, !pack.enabled);
            renderPlugins();
          } catch (e) {
            new Notice((e as Error).message);
          }
        });
        actions.append(toggleBtn);
      }

      tile.append(head, body, actions);
      listGrid.append(tile);
    }
  };

  renderPlugins();
  void ui.englishPlugins().then((result) => {
    if (!listSummary.isConnected) return;
    candidates = result.visible;
    hiddenChinese = result.chinese;
    hiddenUnknown = result.unknown;
    ready = true;
    renderPlugins();
  });

  const help = ctx.section(panel, "ui-help", "使用说明", "了解汉化范围、词典保存与原文保护。");
  help.body.append(
    element(
      doc,
      "p",
      "",
      "点击“汉化”后才会请求翻译服务。词典和续译进度保存在本插件目录，之后打开界面直接本地应用。插件名字、笔记和插件文件保持原样。",
    ),
    element(
      doc,
      "p",
      "",
      "若某插件设置页仍有漏翻，可先打开该插件设置页展开选项，再回到本页点击“补翻新增”。运行时动态拼接文本或图片内文字可能无法覆盖。",
    ),
  );

  return { renderTheme, renderPlugins };
}
