import { Notice, Setting } from "obsidian";
import type {
  FingertipAccent,
  FingertipConfig,
  FingertipPhoneticMode,
  FingertipTriggerMode,
  FingertipTtsService,
} from "../fingertip";
import { element } from "../shared/dom";
import type { SettingsPanelContext } from "./types";

/**
 * Renders the 「划词翻译」 settings tab with conflict guard, master toggle, and lookup/TTS sections.
 */
export function renderFingertipPanel(panel: HTMLElement, ctx: SettingsPanelContext): { render: () => void } {
  const doc = panel.ownerDocument;
  const p = ctx.owner;

  const bannerHost = element(doc, "div");
  const statusHost = element(doc, "div", "ba-settings-status");
  const sectionsHost = element(doc, "div", "ba-settings");
  panel.append(bannerHost, statusHost, sectionsHost);

  const lookupSection = ctx.section(
    sectionsHost,
    "fingertip-lookup",
    "触发与显示",
    "选择划词触发方式，以及弹窗中音标和考试类别标签的显示。",
    true,
  );
  const ttsSection = ctx.section(
    sectionsHost,
    "fingertip-tts",
    "发音设置",
    "选择查词朗读音频来源、默认口音以及是否自动发音。",
    true,
  );

  const updateConfig = async (patch: Partial<FingertipConfig>) => {
    try {
      await p.saveFingertipConfig(patch);
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error));
    } finally {
      render();
    }
  };

  const render = () => {
    const cfg = p.data.fingertip;
    const conflict = p.fingertip.hasConflict();

    bannerHost.replaceChildren();
    if (conflict) {
      const banner = element(doc, "div", "ba-conflict-banner");
      banner.setAttribute("role", "alert");
      banner.append(
        element(doc, "strong", "", `检测到旧版插件「${p.fingertip.conflictId}」仍在启用`),
        element(
          doc,
          "p",
          "",
          "为避免两个插件同时响应划词并弹出重复悬浮窗，本插件已暂停划词翻译。请前往「第三方插件」停用旧版插件并重新加载 Obsidian 后即可启用。",
        ),
      );
      bannerHost.append(banner);
    }

    statusHost.replaceChildren();
    const baseDesc = "按住 Ctrl 或直接划选文本调用有道词典查词与发音。";
    new Setting(statusHost)
      .setName("启用划词翻译")
      .setDesc(p.fingertip.importedLegacy ? `${baseDesc}（已自动导入原 fingertip-translation 设置）` : baseDesc)
      .addToggle((t) =>
        t
          .setValue(cfg.enabled)
          .setDisabled(conflict)
          .onChange((value) => {
            void updateConfig({ enabled: value });
          }),
      );

    lookupSection.body.replaceChildren();
    new Setting(lookupSection.body)
      .setName("划词触发方式")
      .setDesc("设置如何触发翻译悬浮窗")
      .addDropdown((d) =>
        d
          .addOption("ctrl", "Ctrl + 划选（推荐）")
          .addOption("auto", "直接划选")
          .setValue(cfg.triggerMode)
          .setDisabled(conflict)
          .onChange((value) => {
            void updateConfig({ triggerMode: value as FingertipTriggerMode });
          }),
      );

    new Setting(lookupSection.body)
      .setName("显示音标")
      .setDesc("是否在翻译结果中显示音标")
      .addToggle((t) =>
        t
          .setValue(cfg.showPhonetic)
          .setDisabled(conflict)
          .onChange((value) => {
            void updateConfig({ showPhonetic: value });
          }),
      );

    new Setting(lookupSection.body)
      .setName("音标显示模式")
      .setDesc("选择显示单个口音还是同时显示美式和英式音标")
      .addDropdown((d) =>
        d
          .addOption("both", "同时显示美式和英式")
          .addOption("single", "跟随发音口音设置")
          .setValue(cfg.phoneticMode)
          .setDisabled(conflict || !cfg.showPhonetic)
          .onChange((value) => {
            void updateConfig({ phoneticMode: value as FingertipPhoneticMode });
          }),
      );

    new Setting(lookupSection.body)
      .setName("显示单词类别")
      .setDesc("是否显示 CET4、CET6、TOEFL、考研等考试标签")
      .addToggle((t) =>
        t
          .setValue(cfg.showCategory)
          .setDisabled(conflict)
          .onChange((value) => {
            void updateConfig({ showCategory: value });
          }),
      );

    ttsSection.body.replaceChildren();
    new Setting(ttsSection.body)
      .setName("发音来源")
      .setDesc("选择发音服务")
      .addDropdown((d) =>
        d
          .addOption("youdao", "有道音频（推荐，失败回退浏览器 TTS）")
          .addOption("browser", "浏览器 TTS")
          .setValue(cfg.ttsService)
          .setDisabled(conflict)
          .onChange((value) => {
            void updateConfig({ ttsService: value as FingertipTtsService });
          }),
      );

    new Setting(ttsSection.body)
      .setName("自动发音")
      .setDesc("翻译成功后自动播放发音")
      .addToggle((t) =>
        t
          .setValue(cfg.autoPlayTTS)
          .setDisabled(conflict)
          .onChange((value) => {
            void updateConfig({ autoPlayTTS: value });
          }),
      );

    new Setting(ttsSection.body)
      .setName("发音口音")
      .setDesc("选择发音的默认口音")
      .addDropdown((d) =>
        d
          .addOption("us", "美式英语 (US)")
          .addOption("uk", "英式英语 (UK)")
          .setValue(cfg.accent)
          .setDisabled(conflict)
          .onChange((value) => {
            void updateConfig({ accent: value as FingertipAccent });
          }),
      );
  };

  render();
  return { render };
}
