import { Notice, Setting } from "obsidian";
import { element } from "../shared/dom";
import { themeId } from "../ui-translator/theme-settings";
import type { SettingsPanelContext } from "./types";

export interface UiPanelState {
  uiQuery: string;
  isServiceBusy(): boolean;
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

  const status = element(doc, "div", "ba-settings-status");
  new Setting(status)
    .setName("显示已保存的中文")
    .setDesc(
      ui.importedCount > 0
        ? `随时切换中英文，已保存的词典会保留（已自动导入 ${ui.importedCount} 套旧词典）。`
        : "随时切换中英文，已保存的词典会保留。",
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
  panel.append(status);

  const themeSection = ctx.section(
    panel,
    "theme",
    "当前主题汉化",
    "汉化当前主题在 Style Settings 中的标题、说明和选项。",
    true,
  );
  const renderTheme = () => {
    themeSection.body.replaceChildren();
    const name = ui.currentThemeName();
    if (!name) {
      themeSection.body.append(element(doc, "p", "", "当前使用默认主题，没有主题配置可汉化。"));
      return;
    }
    const id = themeId(name);
    const pack = ui.getPack(id);
    const row = new Setting(themeSection.body)
      .setName(name)
      .setDesc(
        ui.busyId === id
          ? ui.progress
          : pack
            ? `${pack.enabled ? "中文已启用" : "已恢复英文"} · 已保存 ${Object.keys(pack.strings).length} 条`
            : "未汉化 · 需要启用 Style Settings",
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
      new Setting(themeSection.body)
        .setName("主题汉化进行中")
        .setDesc(ui.progress)
        .addButton((b) => b.setButtonText("取消").onClick(() => ui.cancel()));
    }
    themeSection.body.append(
      element(doc, "p", "", "主题更新后可补翻新增。仅翻译配置文字，不修改主题文件或选项值；浏览设置不会联网。"),
    );
  };
  renderTheme();

  const pluginsSection = ctx.section(
    panel,
    "ui-plugins",
    "插件汉化",
    "查找英文插件，生成或管理已保存的界面中文词典。",
    true,
  );
  const search = new Setting(pluginsSection.body).setName("查找插件");
  const listSummary = element(doc, "p", "ba-list-summary", "正在本地识别插件界面语言…");
  listSummary.setAttribute("aria-live", "polite");
  const list = element(doc, "div", "ba-plugin-list");
  pluginsSection.body.append(listSummary, list);

  let candidates = ui.manifests().filter((m) => ui.getPack(m.id));
  let ready = false;
  const renderPlugins = () => {
    list.replaceChildren();
    const matching = candidates.filter((m) =>
      (m.name + " " + m.id).toLowerCase().includes(state.uiQuery.toLowerCase()),
    );
    if (ready && !matching.length) {
      list.append(
        element(
          doc,
          "p",
          "ba-empty",
          state.uiQuery ? "没有匹配的插件，试试其他名称。" : "没有检测到需要汉化的英文插件。",
        ),
      );
    }
    for (const manifest of matching) {
      const pack = ui.getPack(manifest.id);
      const count = pack ? Object.keys(pack.strings).length : 0;
      const desc =
        ui.busyId === manifest.id
          ? ui.progress
          : !pack
            ? "未汉化"
            : `${pack.enabled ? "中文已启用" : "已恢复英文"} · 已保存 ${count} 条${
                pack.version !== manifest.version ? " · 插件版本变化，可补翻" : ""
              }`;
      const row = new Setting(list).setName(manifest.name).setDesc(desc);
      row.addButton((b) =>
        b
          .setButtonText(pack ? "补翻新增" : "汉化")
          .setDisabled(ui.hasConflict() || !!ui.busyId || state.isServiceBusy() || Boolean(p.activeRun))
          .onClick(async () => {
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
          }),
      );
      if (pack) {
        row.addButton((b) =>
          b
            .setButtonText(pack.enabled ? "恢复英文" : "启用中文")
            .setDisabled(ui.hasConflict() || !!ui.busyId || Boolean(p.activeRun))
            .onClick(async () => {
              try {
                await ui.setEnabled(manifest.id, !pack.enabled);
                renderPlugins();
              } catch (e) {
                new Notice((e as Error).message);
              }
            }),
        );
      }
    }
    if (ui.busyId && !ui.busyId.startsWith("theme:")) {
      new Setting(list)
        .setName("汉化进行中")
        .setDesc(ui.progress)
        .addButton((b) => b.setButtonText("取消").onClick(() => ui.cancel()));
    }
  };

  search.addText((t) =>
    t
      .setPlaceholder("插件名称或 ID")
      .setValue(state.uiQuery)
      .onChange((v) => {
        state.uiQuery = v;
        renderPlugins();
      }),
  );
  renderPlugins();
  void ui.englishPlugins().then((result) => {
    if (!listSummary.isConnected) return;
    candidates = result.visible;
    ready = true;
    listSummary.textContent = `显示 ${candidates.length} 个英文或已汉化插件；已隐藏 ${result.chinese} 个中文或内置中文支持的插件${
      result.unknown ? `，${result.unknown} 个未能确定语言` : ""
    }。识别只在本地进行。`;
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
